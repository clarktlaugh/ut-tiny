/**
 * The committed art bundle of every registered map with `MapDef.art` set (issue #143,
 * P96, docs/ART.md "The bake pattern"); the laundry room's own numbers are pinned in `PINS`.
 *
 * `public/maps/<dir>/art.json` must parse with `parseArtManifest`, name files that exist,
 * describe `probes.bin` exactly (dims × 27 float32 of finite, non-negative ambient light),
 * point at KTX2 textures of the expected shape (an RGBM16 UASTC atlas with a full mip
 * chain, an RGBA16F equirectangular environment), and the bundle without the `props/` and
 * `room/` sources must fit the 40 MB budget. `scene.glb` carries every static mesh in game
 * meters inside the room, one draw call per material id, with the atlas UVs in `TEXCOORD_1`.
 * P81 adds the two detail files (P74's decals and scatter) and the decal index to the bundle.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { mapsWithArt } from '../../src/maps';
import type { MapDef } from '../../src/sim/types';
import { parseDecalIndex, resolveDecals } from '../../src/render/art/decals';
import {
  ART_BUDGET,
  PROBE_FLOATS,
  isMaterialId,
  parseArtManifest,
  probeByteLength,
  resolveArtUrl,
} from '../../src/render/art/manifest';
import { readGlb } from './gltf';

const ROOT = new URL('../../', import.meta.url).pathname;
const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const VK_FORMAT_UNDEFINED = 0; // Basis Universal (UASTC / ETC1S) payloads
const VK_FORMAT_R16G16B16A16_SFLOAT = 97;
/** Bundle sources that do not ship as part of the bundle budget. */
const SOURCE_DIRS = ['props', 'room'];

interface Ktx2Header {
  vkFormat: number;
  pixelWidth: number;
  pixelHeight: number;
  faceCount: number;
  levelCount: number;
  supercompression: number;
}

function ktx2Header(path: string): Ktx2Header {
  const buf = readFileSync(path) as Uint8Array;
  for (let i = 0; i < KTX2_MAGIC.length; i++) {
    expect(buf[i], `${path}: KTX2 magic byte ${i}`).toBe(KTX2_MAGIC[i]);
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return {
    vkFormat: view.getUint32(12, true),
    pixelWidth: view.getUint32(20, true),
    pixelHeight: view.getUint32(24, true),
    faceCount: view.getUint32(36, true),
    levelCount: view.getUint32(40, true),
    supercompression: view.getUint32(44, true),
  };
}

function walk(dir: string): string[] {
  return (readdirSync(dir) as string[]).flatMap((n) => {
    const p = `${dir}/${n}`;
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Game-space box around every brush (yawed brushes by their widest footprint). */
function brushBox(map: MapDef): { lo: number[]; hi: number[] } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const b of map.brushes) {
    const w = b.yaw ? Math.hypot(b.size.x, b.size.z) : 0;
    const half = [(w || b.size.x) / 2, b.size.y / 2, (w || b.size.z) / 2];
    const c = [b.position.x, b.position.y, b.position.z];
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, c[k]! - half[k]!);
      hi[k] = Math.max(hi[k]!, c[k]! + half[k]!);
    }
  }
  return { lo, hi };
}

/** Numbers pinned per map once its bundle is committed; a map without a row gets generic checks. */
interface Pins {
  readonly sceneFiles: readonly string[];
  readonly minSceneMaterials: number;
  readonly minSceneTriangles: number;
  readonly minDecalMaterials: number;
  /** Probe grid and scene bounds the bake must stay inside (game meters). */
  readonly probes: { readonly lo: readonly number[]; readonly hi: readonly number[] };
  readonly scene: {
    readonly lo: readonly number[];
    readonly hi: readonly number[];
    readonly minSpan: readonly number[];
  };
}

const PINS: Readonly<Record<string, Pins>> = {
  'laundry-room': {
    sceneFiles: ['scene.glb', 'decals/decals.glb', 'decals/scatter.glb'],
    minSceneMaterials: 50,
    minSceneTriangles: 100_000,
    minDecalMaterials: 10,
    // The grid covers the room's air, inset from the shell (walls at x ±60, z ±50, ceiling 96).
    probes: { lo: [-60, 0, -50], hi: [60, 96, 50] },
    // The shell is 120 × 96 × 100 game meters; a few fixtures sit in or just beyond the
    // slabs (the vent hood outside the back wall).
    scene: { lo: [-70, -5, -60], hi: [70, 100, 60], minSpan: [100, 90, 0] },
  },
};

const MAPS_WITH_ART = mapsWithArt().map((m) => [m.entry.key, m] as const);

describe.each(MAPS_WITH_ART)('%s art bundle', (key, { map, manifest: MANIFEST_URL }) => {
  const DIR = `${ROOT}public${MANIFEST_URL.slice(0, MANIFEST_URL.lastIndexOf('/'))}`;
  const fileOf = (file: string): string => `${ROOT}public${resolveArtUrl(MANIFEST_URL, file)}`;
  const manifestJson: unknown = JSON.parse(readFileSync(`${DIR}/art.json`, 'utf8') as string);
  const manifest = parseArtManifest(manifestJson);
  const pins = PINS[key];
  const box = brushBox(map);
  /** The pinned bounds, or the brushes' box (with `pad` game meters of slack) for a new map. */
  const bounds = (
    pinned: { lo: readonly number[]; hi: readonly number[] } | undefined,
    pad: number,
  ) => pinned ?? { lo: box.lo.map((v) => v - pad), hi: box.hi.map((v) => v + pad) };
  const lit = manifest.scene.find((s) => s.lightmap !== undefined)!;
  const decalsFile = manifest.scene.find((s) => s.file.endsWith('decals.glb'));
  const scatterFile = manifest.scene.find((s) => s.file.endsWith('scatter.glb'));

  it('parses with parseArtManifest and dresses its map', () => {
    expect(manifest.map).toBe(map.name);
    expect(manifest.hideBrushes).toBe(true);
    expect(manifest.exposure).toBeGreaterThan(0);
    // scene.glb is the lightmapped statics; P81's two detail files (P74's decals and scatter)
    // carry no lightmap and are probe-lit.
    if (pins) expect(manifest.scene.map((s) => s.file)).toEqual(pins.sceneFiles);
    expect(manifest.scene[0]?.file).toBe('scene.glb');
    expect(manifest.scene[0]?.lightmap).toBe(0);
    for (const s of manifest.scene.slice(1)) expect(s.lightmap, s.file).toBeUndefined();
    expect(manifest.lightmaps).toHaveLength(1);
    if (manifest.decals || pins) expect(manifest.decals).toEqual({ index: 'decals/index.json' });
  });

  it('references files that exist', () => {
    const files = [
      ...manifest.scene.map((s) => s.file),
      ...manifest.lightmaps.map((l) => l.file),
      manifest.probes.file,
      manifest.environment.file,
      ...(manifest.decals ? [manifest.decals.index] : []),
    ];
    for (const f of files) expect(existsSync(fileOf(f)), f).toBe(true);
    if (!manifest.decals) return;
    // The decal index names a KTX2 next to it for every decal slot of decals.glb.
    const indexUrl = resolveArtUrl(MANIFEST_URL, manifest.decals!.index);
    const index = parseDecalIndex(JSON.parse(readFileSync(fileOf(manifest.decals!.index), 'utf8')));
    const decals = resolveDecals(indexUrl, index);
    for (const d of decals.byMaterial.values()) {
      expect(existsSync(`${ROOT}public${d.url}`), d.url).toBe(true);
    }
  });

  it('names a decal in the index for every decal-* slot, and a shared set for every scatter slot', async () => {
    if (!manifest.decals || !decalsFile || !scatterFile) {
      expect(pins, 'a pinned map ships its decals').toBeUndefined();
      return;
    }
    const index = parseDecalIndex(JSON.parse(readFileSync(fileOf(manifest.decals.index), 'utf8')));
    const slots = new Set(index.decals.map((d) => d.material));
    const decalsGlb = await readGlb(fileOf(decalsFile.file));
    expect(decalsGlb.materials.length).toBeGreaterThan(pins?.minDecalMaterials ?? 0);
    for (const id of decalsGlb.materials) {
      expect(isMaterialId(id), id).toBe(true);
      expect(slots.has(id), `${id} in the decal index`).toBe(true);
      expect(manifest.materials[id], `${id} is not a shared-set material`).toBeUndefined();
    }
    const scatterGlb = await readGlb(fileOf(scatterFile.file));
    for (const id of scatterGlb.materials) {
      const ref = manifest.materials[id];
      expect(ref, `manifest.materials["${id}"]`).toBeDefined();
      expect(existsSync(`${ROOT}public/maps/shared/textures/${ref!.set}`), ref!.set).toBe(true);
    }
  });

  it('stays within the 40 MB bundle budget, sources excluded', () => {
    const files = walk(DIR).filter((p) => !SOURCE_DIRS.some((d) => p.startsWith(`${DIR}/${d}/`)));
    const bytes = files.reduce((sum, p) => sum + (statSync(p).size as number), 0);
    expect(bytes, `${files.length} files`).toBeLessThanOrEqual(ART_BUDGET.bundleBytes);
    expect(manifest.budget.bytes).toBeLessThanOrEqual(ART_BUDGET.bundleBytes);
    expect(manifest.budget.drawCalls).toBeLessThanOrEqual(ART_BUDGET.drawCalls);
    expect(manifest.budget.triangles).toBeLessThanOrEqual(ART_BUDGET.trianglesHigh);
  });

  it('has a probes.bin of dims × 27 float32 with finite, lit coefficients', () => {
    const path = fileOf(manifest.probes.file);
    const bytes = statSync(path).size as number;
    expect(bytes).toBe(probeByteLength(manifest.probes.dims));
    expect(bytes).toBe(manifest.probes.bytes);
    const buf = readFileSync(path) as Uint8Array;
    const data = new Float32Array(buf.buffer, buf.byteOffset, bytes / 4);
    const { x, y, z } = manifest.probes.dims;
    expect(x * y * z).toBeGreaterThanOrEqual(100);
    let lit = 0;
    for (let i = 0; i < x * y * z; i++) {
      const probe = data.subarray(i * PROBE_FLOATS, (i + 1) * PROBE_FLOATS);
      for (const v of probe) expect(Number.isFinite(v), `probe ${i}`).toBe(true);
      // Coefficient 0 is the ambient term: never negative light.
      for (let c = 0; c < 3; c++) expect(probe[c], `probe ${i} ambient`).toBeGreaterThanOrEqual(0);
      if (probe[0]! + probe[1]! + probe[2]! > 0) lit++;
    }
    expect(lit / (x * y * z)).toBeGreaterThan(0.9);
    // The grid covers the room's air, inset from the shell.
    const b = manifest.probes.bounds;
    const want = bounds(pins?.probes, 0);
    expect(b.min.x).toBeGreaterThan(want.lo[0]!);
    expect(b.max.x).toBeLessThan(want.hi[0]!);
    expect(b.min.y).toBeGreaterThan(want.lo[1]!);
    expect(b.max.y).toBeLessThan(want.hi[1]!);
    expect(b.min.z).toBeGreaterThan(want.lo[2]!);
    expect(b.max.z).toBeLessThan(want.hi[2]!);
  });

  it('ships the lightmap atlas as a mipmapped UASTC KTX2 of the manifest size', () => {
    const lm = manifest.lightmaps[0]!;
    expect(lm.encoding).toBe('rgbm16');
    expect(lm.range).toBeGreaterThan(0);
    expect([1024, 2048, 4096]).toContain(lm.size);
    const h = ktx2Header(fileOf(lm.file));
    expect(h.vkFormat).toBe(VK_FORMAT_UNDEFINED);
    expect(h.pixelWidth).toBe(lm.size);
    expect(h.pixelHeight).toBe(lm.size);
    expect(h.faceCount).toBe(1);
    expect(h.levelCount).toBe(Math.log2(lm.size) + 1);
  });

  it('ships the environment as an equirectangular RGBA16F KTX2', () => {
    const h = ktx2Header(fileOf(manifest.environment.file));
    expect(h.vkFormat).toBe(VK_FORMAT_R16G16B16A16_SFLOAT);
    expect(h.faceCount).toBe(1);
    expect(h.pixelWidth).toBe(h.pixelHeight * 2);
    expect(h.pixelWidth).toBeGreaterThanOrEqual(512);
  });

  it('names a shared texture set for every material id the scene uses', async () => {
    const glb = await readGlb(fileOf(lit.file));
    expect(glb.materials.length).toBeGreaterThan(pins?.minSceneMaterials ?? 0);
    for (const id of glb.materials) {
      expect(isMaterialId(id), id).toBe(true);
      const ref = manifest.materials[id];
      expect(ref, `manifest.materials["${id}"]`).toBeDefined();
      expect(existsSync(`${ROOT}public/maps/shared/textures/${ref!.set}`), ref!.set).toBe(true);
    }
  });

  it('has one draw call per material id, in game meters, inside the room', async () => {
    const glb = await readGlb(fileOf(lit.file));
    // The budget counts every scene file: the statics, the decal quads and the scatter with
    // its triangles multiplied by the instance count of each kind.
    const detailPath = `${DIR}/decals/detail.json`;
    const detail = (
      existsSync(detailPath)
        ? JSON.parse(readFileSync(detailPath, 'utf8'))
        : { decals: { triangles: 0, placed: [] }, scatter: { triangles: 0, kinds: {} } }
    ) as {
      decals: { triangles: number; placed: unknown[] };
      scatter: { triangles: number; kinds: Record<string, unknown> };
    };
    // P106: the mover parts (`movers.glb`, the train's cars and their livery) are a scene
    // file of their own, counted whole.
    const moversFile = manifest.scene.find((s) => s.file === 'movers.glb');
    const movers = moversFile ? await readGlb(fileOf(moversFile.file)) : null;
    const moverDraws = movers
      ? movers.document
          .getRoot()
          .listNodes()
          .reduce((n, node) => n + (node.getMesh()?.listPrimitives().length ?? 0), 0)
      : 0;
    expect(
      glb.triangles + (movers?.triangles ?? 0) + detail.decals.triangles + detail.scatter.triangles,
    ).toBe(manifest.budget.triangles);
    expect(glb.triangles).toBeGreaterThan(pins?.minSceneTriangles ?? 0);
    const root = glb.document.getRoot();
    let draws = 0;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const node of root.listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      for (const prim of mesh.listPrimitives()) {
        draws++;
        expect(prim.getAttribute('TEXCOORD_1'), `${node.getName()} TEXCOORD_1`).not.toBeNull();
        // meshopt quantises positions and moves the scale into the node transform.
        const m = node.getWorldMatrix();
        const pos = prim.getAttribute('POSITION')!;
        const el: number[] = [];
        for (let i = 0; i < pos.getCount(); i += 97) {
          pos.getElement(i, el);
          const [x, y, z] = el as [number, number, number];
          const w = [
            m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
            m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
            m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
          ];
          for (let k = 0; k < 3; k++) {
            lo[k] = Math.min(lo[k]!, w[k]!);
            hi[k] = Math.max(hi[k]!, w[k]!);
          }
        }
      }
    }
    expect(
      draws + moverDraws + detail.decals.placed.length + Object.keys(detail.scatter.kinds).length,
    ).toBe(manifest.budget.drawCalls);
    expect(draws).toBe(glb.materials.length);
    // Inside the room: the pinned box, or the brushes' box with 10 m of slack for fixtures
    // in or just beyond the slabs; and spanning most of it.
    const want = bounds(pins?.scene, 10);
    const minSpan = pins?.scene.minSpan ?? box.hi.map((h, k) => 0.8 * (h - box.lo[k]!));
    for (let k = 0; k < 3; k++) {
      expect(lo[k], `min ${'xyz'[k]}`).toBeGreaterThan(want.lo[k]!);
      expect(hi[k], `max ${'xyz'[k]}`).toBeLessThan(want.hi[k]!);
      expect(hi[k]! - lo[k]!, `span ${'xyz'[k]}`).toBeGreaterThan(minSpan[k]!);
    }
  });
});
