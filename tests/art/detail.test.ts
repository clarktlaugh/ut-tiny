/**
 * The laundry room's signature detail (P74): decal textures and their index,
 * the decal quads (`decals.glb`) and the instanced scatter (`scatter.glb`),
 * all under `public/maps/laundry/decals/`, plus the record `detail.json` the
 * scene assembly writes (`tools/art/blender/detail/`).
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import type { Box3 } from '../../src/sim/types';
import { LAUNDRY_ROOM } from '../../src/maps/laundry-room';
import type { InstancedMesh } from '@gltf-transform/extensions';
import { isMaterialId } from '../../src/render/art/manifest';
import { readGlb, readSidecar } from './gltf';

const ROOT = new URL('../../', import.meta.url).pathname;
const DIR = `${ROOT}public/maps/laundry/decals`;
const MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const DIR_BUDGET = 3_000_000;
const INSTANCE_BUDGET = 400;
const DECAL_ID = /^decal(-[a-z0-9]+)+$/;
const FACES = ['+x', '-x', '+y', '+z', '-z'];

interface IndexEntry {
  name: string;
  material: string;
  file: string;
  kind: 'label' | 'print' | 'wear';
  size: { w: number; h: number };
  pixels: { w: number; h: number };
  roughness: number;
  bytes: number;
  placements: {
    target: string;
    face: string;
    at: { x: number; y: number; z: number };
    rotate?: number;
    scale?: number;
  }[];
}

interface DetailRecord {
  decals: {
    file: string;
    triangles: number;
    placed: {
      name: string;
      material: string;
      target: string;
      object: string;
      triangles: number;
      center: { x: number; y: number; z: number };
    }[];
  };
  scatter: {
    file: string;
    seed: number;
    budget: number;
    instances: number;
    kinds: Record<string, { count: number; material: string; triangles: number }>;
  };
}

const index = JSON.parse(readFileSync(`${DIR}/index.json`, 'utf8')) as {
  version: number;
  decals: IndexEntry[];
  totalBytes: number;
};
const record = JSON.parse(readFileSync(`${DIR}/detail.json`, 'utf8')) as DetailRecord;

/** Bounds of an imported object `<prop>:<part>`, from the prop's (or the shell's) sidecar. */
function partBounds(target: string): Box3 | undefined {
  const [prop, part] = target.split(':') as [string, string];
  const file =
    prop === 'shell'
      ? `${ROOT}public/maps/laundry/room/shell.bounds.json`
      : `${ROOT}public/maps/laundry/props/${prop}.bounds.json`;
  if (!existsSync(file)) return undefined;
  return readSidecar(file).parts[part];
}

function inside(p: { x: number; y: number; z: number }, b: Box3, pad: number): boolean {
  return (['x', 'y', 'z'] as const).every((k) => p[k] >= b.min[k] - pad && p[k] <= b.max[k] + pad);
}

describe('decal textures and index', () => {
  it('lists every decal once, each a KTX2 file in the directory', () => {
    expect(index.version).toBe(1);
    expect(index.decals.length).toBeGreaterThanOrEqual(10);
    const names = index.decals.map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
    for (const d of index.decals) {
      const path = `${DIR}/${d.file}`;
      expect(existsSync(path), d.file).toBe(true);
      expect(d.file).toBe(`${d.name}.ktx2`);
      const head = [...(readFileSync(path) as Uint8Array).subarray(0, 12)];
      expect(head, `${d.file} is KTX2`).toEqual(MAGIC);
      expect(statSync(path).size).toBe(d.bytes);
    }
    // Nothing in the directory that the index does not name, but the GLBs and records.
    const extra = (readdirSync(DIR) as string[]).filter(
      (f) =>
        !['index.json', 'detail.json', 'decals.glb', 'scatter.glb'].includes(f) &&
        !names.includes(f.replace(/\.ktx2$/, '')),
    );
    expect(extra).toEqual([]);
  });

  it('covers the labels, panel prints, badge, outlet plate and wear masks the packet asks for', () => {
    const names = index.decals.map((d) => d.name);
    for (const n of [
      'label-detergent',
      'label-bleach',
      'print-sheets',
      'panel-washer',
      'panel-dryer',
      'badge-quellvane',
      'print-outlet',
      'wear-scuffs',
      'wear-rust-ring',
      'wear-detergent-drip',
      'wear-fingerprints',
      'wear-lint-trap',
    ]) {
      expect(names).toContain(n);
    }
  });

  it('names material slots decal-<name>', () => {
    for (const d of index.decals) {
      expect(d.material).toBe(`decal-${d.name}`);
      expect(d.material).toMatch(DECAL_ID);
    }
  });

  it('gives real-meter sizes, power-of-two textures and placement hints', () => {
    for (const d of index.decals) {
      expect(d.size.w).toBeGreaterThan(0.005);
      expect(d.size.h).toBeGreaterThan(0.005);
      expect(Math.max(d.size.w, d.size.h)).toBeLessThan(1);
      for (const px of [d.pixels.w, d.pixels.h]) expect(Math.log2(px) % 1).toBe(0);
      expect(d.roughness).toBeGreaterThanOrEqual(0);
      expect(d.roughness).toBeLessThanOrEqual(1);
      expect(d.placements.length).toBeGreaterThan(0);
      for (const p of d.placements) {
        expect(FACES).toContain(p.face);
        const b = partBounds(p.target);
        expect(b, `${d.name}: target ${p.target}`).toBeDefined();
        expect(inside(p.at, b!, 1), `${d.name}: at ${JSON.stringify(p.at)} near ${p.target}`).toBe(
          true,
        );
      }
    }
  });

  it('keeps the decals directory within 3 MB', () => {
    const total = (readdirSync(DIR) as string[]).reduce(
      (a: number, f: string) => a + (statSync(`${DIR}/${f}`).size as number),
      0,
    );
    expect(total).toBeLessThanOrEqual(DIR_BUDGET);
  });
});

describe('decal quads (decals.glb)', () => {
  it('has one mesh per placement, each with a decal slot from the index and a Lightmap UV', async () => {
    const glb = await readGlb(`${DIR}/decals.glb`);
    const indexMaterials = new Set(index.decals.map((d) => d.material));
    const placements = index.decals.reduce((a, d) => a + d.placements.length, 0);
    const meshes = glb.document
      .getRoot()
      .listNodes()
      .filter((n) => n.getMesh());
    expect(meshes.length).toBe(placements);
    expect(record.decals.placed.length).toBe(placements);
    for (const m of glb.materials) {
      expect(m).toMatch(DECAL_ID);
      expect(indexMaterials.has(m), m).toBe(true);
    }
    expect(new Set(glb.materials)).toEqual(indexMaterials);
    for (const node of meshes) {
      for (const prim of node.getMesh()!.listPrimitives()) {
        expect(prim.getAttribute('TEXCOORD_0'), node.getName()).not.toBeNull();
        expect(prim.getAttribute('TEXCOORD_1'), node.getName()).not.toBeNull();
      }
    }
  });

  it('sits on its target part: centres within the part bounds, a hair off the surface', () => {
    for (const p of record.decals.placed) {
      expect(p.material).toMatch(DECAL_ID);
      const b = partBounds(p.target);
      expect(b, p.target).toBeDefined();
      // 0.3 m game slack: the 0.02 m lift and bevels; anything farther is a misplaced decal.
      expect(inside(p.center, b!, 0.3), `${p.object} at ${JSON.stringify(p.center)}`).toBe(true);
    }
  });
});

describe('instanced scatter (scatter.glb)', () => {
  it('stays within the 400-instance budget', () => {
    const sum = Object.values(record.scatter.kinds).reduce((a, k) => a + k.count, 0);
    expect(record.scatter.instances).toBe(sum);
    expect(sum).toBeLessThanOrEqual(INSTANCE_BUDGET);
    expect(record.scatter.budget).toBe(INSTANCE_BUDGET);
  });

  it('has lint, dust bunnies, socks, clothespins and detergent granules with valid material ids', () => {
    expect(Object.keys(record.scatter.kinds).sort()).toEqual(
      ['clothespin', 'dust', 'granule', 'lint', 'sock'].sort(),
    );
    for (const k of Object.values(record.scatter.kinds)) {
      expect(isMaterialId(k.material), k.material).toBe(true);
      expect(k.count).toBeGreaterThan(0);
    }
  });

  it('draws each kind as one EXT_mesh_gpu_instancing node with one primitive', async () => {
    const glb = await readGlb(`${DIR}/scatter.glb`);
    const root = glb.document.getRoot();
    expect(root.listExtensionsUsed().map((e) => e.extensionName)).toContain(
      'EXT_mesh_gpu_instancing',
    );
    const counts: Record<string, number> = {};
    for (const node of root.listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const inst = node.getExtension<InstancedMesh>('EXT_mesh_gpu_instancing');
      expect(inst, `${node.getName()} is instanced`).not.toBeNull();
      expect(mesh.listPrimitives().length, node.getName()).toBe(1);
      const material = mesh.listPrimitives()[0]!.getMaterial()!.getName();
      counts[material] = (counts[material] ?? 0) + inst!.getAttribute('TRANSLATION')!.getCount();
    }
    const want = Object.fromEntries(
      Object.values(record.scatter.kinds).map((k) => [k.material, k.count]),
    );
    expect(counts).toEqual(want);
  });

  it('puts floor items on the floor clear of gameplay markers, granules on the shelf', async () => {
    // meshopt quantization moves each kind's mesh centre into the instance transforms, so
    // TRANSLATION is the centre of the instance; its bottom is centre + scale.y × min.y of the
    // (normalized) positions. Instances only turn about +Y, so y does not mix with x and z.
    const glb = await readGlb(`${DIR}/scatter.glb`);
    const markers = [
      ...LAUNDRY_ROOM.spawns.map((s) => s.position),
      ...LAUNDRY_ROOM.pickups.map((p) => p.position),
      ...(LAUNDRY_ROOM.jumpPads ?? []).map((j) => j.position),
    ];
    for (const node of glb.document.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const prim = mesh.listPrimitives()[0]!;
      const material = prim.getMaterial()!.getName();
      const minY = prim.getAttribute('POSITION')!.getMinNormalized([0, 0, 0])[1]!;
      const inst = node.getExtension<InstancedMesh>('EXT_mesh_gpu_instancing')!;
      const tr = inst.getAttribute('TRANSLATION')!;
      const sc = inst.getAttribute('SCALE')!;
      const rot = inst.getAttribute('ROTATION')!;
      for (let i = 0; i < tr.getCount(); i++) {
        const [x, y, z] = tr.getElement(i, [0, 0, 0]) as [number, number, number];
        const [qx, , qz] = rot.getElement(i, [0, 0, 0, 1]) as [number, number, number, number];
        expect(Math.abs(qx) + Math.abs(qz), `${material} #${i} turns about +Y only`).toBeLessThan(
          1e-3,
        );
        const bottom = y + sc.getElement(i, [0, 0, 0])[1]! * minY;
        expect(Math.abs(x) <= 60 && Math.abs(z) <= 50, `${material} #${i} in the room`).toBe(true);
        if (material === 'plastic-granule') {
          expect(Math.abs(bottom - 72), `granule #${i} on the shelf top`).toBeLessThan(0.1);
          continue;
        }
        if (bottom > 1) {
          expect(Math.abs(bottom - 34), `${material} #${i} on the dryer top`).toBeLessThan(0.1);
          continue;
        }
        expect(Math.abs(bottom), `${material} #${i} on the floor`).toBeLessThan(0.1);
        for (const m of markers) {
          if (Math.abs(m.y - bottom) > 4) continue;
          const d = Math.hypot(m.x - x, m.z - z);
          // Placed 4 m clear by origin; the centre sits up to ~0.5 m off it for a sock.
          expect(d, `${material} #${i} clear of a marker`).toBeGreaterThanOrEqual(3.4);
        }
      }
    }
  });
});
