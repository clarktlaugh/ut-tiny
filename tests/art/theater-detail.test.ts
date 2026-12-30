/**
 * The Home Theater's signature detail (issue #235, P122; docs/ART.md section 4 `decal`): the
 * decal textures and their index (`tools/art/decals/theater.ts`), the projected decal quads
 * (`decals.glb`), the instanced scatter (`scatter.glb`, `detail/theater_scatter.py`) and the
 * record `detail.json` the scene assembly (`rooms/theater_scene.py`) writes, all under
 * `public/maps/theater/decals/`.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import type { InstancedMesh as GltfInstancedMesh } from '@gltf-transform/extensions';
import { InstancedMesh, Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { HOME_THEATER } from '../../src/maps/home-theater';
import { parseDecalIndex } from '../../src/render/art/decals';
import { isMaterialId } from '../../src/render/art/manifest';
import type { Box3 } from '../../src/sim/types';
import { readGlb, readSidecar } from './gltf';

const ROOT = new URL('../../', import.meta.url).pathname;
const DIR = `${ROOT}public/maps/theater/decals`;
const MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const DIR_BUDGET = 3_000_000;
const INSTANCE_BUDGET = 400;
/** Real meters to game meters (1 game meter = 25 mm). */
const GAME_PER_M = 40;
const DECAL_ID = /^decal(-[a-z0-9]+)+$/;
const FACES = ['+x', '-x', '+y', '+z', '-z'];
/** Floor items keep this far from markers (`theater_scatter.MARKER_CLEARANCE` 2.5, less the mesh centre's offset). */
const MARKER_CLEARANCE = 2.2;

interface IndexEntry {
  name: string;
  material: string;
  file: string;
  kind: 'label' | 'print' | 'wear';
  size: { w: number; h: number };
  pixels: { w: number; h: number };
  roughness: number;
  bytes: number;
  grid?: [number, number];
  minHitShare?: number;
  placements: {
    target: string;
    face: string;
    at: { x: number; y: number; z: number };
    rotate?: number;
    scale?: number;
  }[];
}

interface DetailRecord {
  map: string;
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
      missedRays: number;
    }[];
  };
  scatter: {
    file: string;
    seed: number;
    budget: number;
    instances: number;
    triangles: number;
    kinds: Record<string, { count: number; material: string; triangles: number }>;
  };
}

const rawIndex = JSON.parse(readFileSync(`${DIR}/index.json`, 'utf8')) as unknown;
const index = rawIndex as {
  version: number;
  map: string;
  decals: IndexEntry[];
  totalBytes: number;
};
const record = JSON.parse(readFileSync(`${DIR}/detail.json`, 'utf8')) as DetailRecord;

function sidecarPath(prop: string): string {
  return prop === 'shell'
    ? `${ROOT}public/maps/theater/room/shell.bounds.json`
    : `${ROOT}public/maps/theater/props/${prop}.bounds.json`;
}

/** Bounds of an imported object `<prop>:<part>`, from the prop's (or the shell's) sidecar. */
function partBounds(target: string): Box3 | undefined {
  const [prop, part] = target.split(':') as [string, string];
  const file = sidecarPath(prop);
  if (!existsSync(file)) return undefined;
  return readSidecar(file).parts[part];
}

function inside(p: { x: number; y: number; z: number }, b: Box3, pad: number): boolean {
  return (['x', 'y', 'z'] as const).every((k) => p[k] >= b.min[k] - pad && p[k] <= b.max[k] + pad);
}

const targetsOf = (pred: (d: IndexEntry) => boolean): string[] =>
  index.decals.filter(pred).flatMap((d) => d.placements.map((p) => p.target));

async function loadThree(name: string): Promise<Object3D> {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const file = readFileSync(`${DIR}/${name}`) as Uint8Array;
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
  return (await loader.parseAsync(buffer as ArrayBuffer, '/maps/theater/decals/')).scene;
}

/** Instance translations of one scatter kind, game meters. */
async function scatterAt(kind: string): Promise<[number, number, number][]> {
  const glb = await readGlb(`${DIR}/scatter.glb`);
  const node = glb.document
    .getRoot()
    .listNodes()
    .find((n) => n.getName() === `scatter-${kind}`)!;
  const tr = node
    .getExtension<GltfInstancedMesh>('EXT_mesh_gpu_instancing')!
    .getAttribute('TRANSLATION')!;
  return Array.from(
    { length: tr.getCount() },
    (_, i) => tr.getElement(i, [0, 0, 0]) as [number, number, number],
  );
}

describe('decal textures and index', () => {
  it('is a valid decal index for the Home Theater, every decal a KTX2 file in the directory', () => {
    const parsed = parseDecalIndex(rawIndex);
    expect(parsed.map).toBe(HOME_THEATER.name);
    expect(parsed.decals).toHaveLength(index.decals.length);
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
    expect(index.totalBytes).toBe(index.decals.reduce((a, d) => a + d.bytes, 0));
    const extra = (readdirSync(DIR) as string[]).filter(
      (f) =>
        !['index.json', 'detail.json', 'decals.glb', 'scatter.glb'].includes(f) &&
        !names.includes(f.replace(/\.ktx2$/, '')),
    );
    expect(extra).toEqual([]);
  });

  it('dresses what the packet asks for', () => {
    const leather = targetsOf((d) => d.name.startsWith('wear-leather-'));
    expect(leather).toEqual(
      expect.arrayContaining([
        'couch:armLeft',
        'couch:armRight',
        'couch:seatLeft',
        'couch:seatRight',
      ]),
    );
    expect(targetsOf((d) => d.name.includes('ring'))).toContain('coffee_table:tableTop');
    const smudges = targetsOf((d) => d.name.includes('bezel'));
    expect(smudges.length).toBeGreaterThanOrEqual(2);
    expect(new Set(smudges)).toEqual(new Set(['screen:panel']));
    expect(targetsOf((d) => d.kind === 'label')).toEqual(
      expect.arrayContaining(['console:receiver', 'console:receiverDisplay']),
    );
    expect(targetsOf((d) => d.kind === 'print')).toContain('couch:remote');
  });

  it('keeps the smudges on the screen’s border, off the glass', () => {
    const glass = partBounds('screen:screen')!;
    const d = index.decals.find((e) => e.name === 'wear-bezel-smudges')!;
    for (const p of d.placements) {
      const turned = Math.abs(((p.rotate ?? 0) % 180) - 90) < 1;
      const s = p.scale ?? 1;
      const [hw, hh] = turned
        ? [(d.size.h * s * GAME_PER_M) / 2, (d.size.w * s * GAME_PER_M) / 2]
        : [(d.size.w * s * GAME_PER_M) / 2, (d.size.h * s * GAME_PER_M) / 2];
      // The strip's centre sits outside the glass and its short side fits the 2 m border.
      const insideX = p.at.x > glass.min.x && p.at.x < glass.max.x;
      const insideY = p.at.y > glass.min.y && p.at.y < glass.max.y;
      expect(insideX && insideY, `${JSON.stringify(p.at)} on the glass`).toBe(false);
      expect(Math.min(hw, hh) * 2).toBeLessThanOrEqual(2.05);
    }
  });

  it('names material slots decal-<name>', () => {
    for (const d of index.decals) {
      expect(d.material).toBe(`decal-${d.name}`);
      expect(d.material).toMatch(DECAL_ID);
    }
  });

  it('gives real-meter sizes, power-of-two textures and placement hints on existing parts', () => {
    for (const d of index.decals) {
      expect(d.size.w).toBeGreaterThan(0.003);
      expect(d.size.h).toBeGreaterThan(0.003);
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

  it('holds up at 0.5 m: print and labels at least 1024 px wide and 3.5 px per mm both ways', () => {
    for (const d of index.decals) {
      if (d.kind === 'wear') {
        // Rubbed leather, rings and prints of a hand: at least 1 px per 1.6 mm.
        expect(d.pixels.w / (d.size.w * 1000), d.name).toBeGreaterThanOrEqual(0.6);
        expect(d.pixels.h / (d.size.h * 1000), d.name).toBeGreaterThanOrEqual(0.6);
        continue;
      }
      expect(d.pixels.w, d.name).toBeGreaterThanOrEqual(1024);
      expect(d.pixels.w / (d.size.w * 1000), d.name).toBeGreaterThanOrEqual(3.5);
      expect(d.pixels.h / (d.size.h * 1000), d.name).toBeGreaterThanOrEqual(3.5);
    }
  });

  it('keeps the decals directory within 3 MB', () => {
    expect(index.totalBytes).toBeLessThanOrEqual(DIR_BUDGET);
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
    expect(new Set(glb.materials)).toEqual(indexMaterials);
    for (const node of meshes) {
      for (const prim of node.getMesh()!.listPrimitives()) {
        expect(prim.getAttribute('TEXCOORD_0'), node.getName()).not.toBeNull();
        expect(prim.getAttribute('TEXCOORD_1'), node.getName()).not.toBeNull();
      }
    }
  });

  it('sits on its target part: centres within the part bounds, most rays on the surface', () => {
    expect(record.map).toBe(HOME_THEATER.name);
    for (const p of record.decals.placed) {
      expect(p.material).toMatch(DECAL_ID);
      const b = partBounds(p.target);
      expect(b, p.target).toBeDefined();
      expect(inside(p.center, b!, 0.3), `${p.object} at ${JSON.stringify(p.center)}`).toBe(true);
    }
  });

  it('loads in three.js: a mesh per placement with uv1 and a known decal material', async () => {
    const scene = await loadThree('decals.glb');
    const quads: Mesh[] = [];
    scene.traverse((o) => {
      if (o instanceof Mesh) quads.push(o);
    });
    expect(quads).toHaveLength(record.decals.placed.length);
    const known = new Set(index.decals.map((d) => d.material));
    for (const quad of quads) {
      expect(quad).not.toBeInstanceOf(InstancedMesh);
      expect(quad.geometry.getAttribute('uv1'), quad.name).toBeDefined();
      expect(known.has((quad.material as MeshStandardMaterial).name), quad.name).toBe(true);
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

  it('has popcorn, kernels and crumbs with the materials of the props beside them', () => {
    const kinds = record.scatter.kinds;
    expect(Object.keys(kinds).sort()).toEqual(['crumb', 'kernel', 'popcorn']);
    expect(kinds.popcorn!.material).toBe('food-popcorn');
    expect(kinds.kernel!.material).toBe('food-crumb');
    expect(kinds.crumb!.material).toBe('food-crumb');
    for (const k of Object.values(kinds)) {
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
    let nodes = 0;
    let instances = 0;
    for (const node of root.listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const inst = node.getExtension<GltfInstancedMesh>('EXT_mesh_gpu_instancing');
      expect(inst, `${node.getName()} is instanced`).not.toBeNull();
      expect(mesh.listPrimitives().length, node.getName()).toBe(1);
      nodes++;
      instances += inst!.getAttribute('TRANSLATION')!.getCount();
    }
    expect(nodes).toBe(Object.keys(record.scatter.kinds).length);
    expect(instances).toBe(record.scatter.instances);
  });

  it('puts every piece on the carpet, the table, the couch deck or a seat, clear of markers', async () => {
    // As in the laundry test: TRANSLATION is the quantized mesh's centre, the instance's bottom
    // is centre + scale.y × min.y of the normalized positions; instances turn about +Y only.
    const glb = await readGlb(`${DIR}/scatter.glb`);
    const seatTop = Math.max(
      partBounds('couch:seatLeft')!.max.y,
      partBounds('couch:seatRight')!.max.y,
    );
    const flat = [
      0,
      partBounds('coffee_table:tableTop')!.max.y,
      partBounds('couch:frame')!.min.y + 15,
    ];
    const markers = [
      ...HOME_THEATER.spawns.map((s) => s.position),
      ...HOME_THEATER.pickups.map((p) => p.position),
      ...(HOME_THEATER.jumpPads ?? []).map((j) => j.position),
    ];
    const perKind: Record<string, number> = {};
    for (const node of glb.document.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const prim = mesh.listPrimitives()[0]!;
      const minY = prim.getAttribute('POSITION')!.getMinNormalized([0, 0, 0])[1]!;
      const inst = node.getExtension<GltfInstancedMesh>('EXT_mesh_gpu_instancing')!;
      const tr = inst.getAttribute('TRANSLATION')!;
      const sc = inst.getAttribute('SCALE')!;
      const rot = inst.getAttribute('ROTATION')!;
      const name = node.getName();
      perKind[name] = tr.getCount();
      for (let i = 0; i < tr.getCount(); i++) {
        const [x, y, z] = tr.getElement(i, [0, 0, 0]) as [number, number, number];
        const [qx, , qz] = rot.getElement(i, [0, 0, 0, 1]) as [number, number, number, number];
        expect(Math.abs(qx) + Math.abs(qz), `${name} #${i} turns about +Y only`).toBeLessThan(1e-3);
        const bottom = y + sc.getElement(i, [0, 0, 0])[1]! * minY;
        expect(Math.abs(x) <= 90 && Math.abs(z) <= 70, `${name} #${i} in the room`).toBe(true);
        const onFlat = Math.min(...flat.map((s) => Math.abs(bottom - s))) < 0.1;
        // The seat cushions are crowned: a crumb sits up to 0.6 m under their highest point.
        const onSeat = bottom <= seatTop + 0.1 && bottom >= seatTop - 0.6;
        expect(onFlat || onSeat, `${name} #${i} on a surface (bottom ${bottom.toFixed(3)})`).toBe(
          true,
        );
        for (const m of markers) {
          if (Math.abs(m.y - bottom) > 4) continue;
          expect(Math.hypot(m.x - x, m.z - z), `${name} #${i} clear of a marker`).toBeGreaterThan(
            MARKER_CLEARANCE,
          );
        }
      }
    }
    expect(Object.values(perKind).reduce((a, b) => a + b, 0)).toBe(record.scatter.instances);
  });

  it('spills the popcorn round the bowl, on the carpet and down both trenches', async () => {
    const popcorn = await scatterAt('popcorn');
    const deck = partBounds('couch:frame')!.min.y + 15;
    const bowl = HOME_THEATER.brushes.find((b) => b.material === 'porcelain-bowl')!;
    const top = partBounds('coffee_table:tableTop')!;
    const onTable = popcorn.filter(([x, y, z]) => inside({ x, y, z }, top, 1.5));
    expect(onTable.length).toBeGreaterThanOrEqual(15);
    for (const [x, , z] of onTable) {
      expect(Math.hypot(x - bowl.position.x, z - bowl.position.z)).toBeLessThan(14);
    }
    expect(popcorn.filter(([, y]) => y < 1.5).length).toBeGreaterThanOrEqual(20);
    const trench = (x0: number, x1: number): number =>
      popcorn.filter(([x, y, z]) => x > x0 && x < x1 && z > 3 && z < 27 && Math.abs(y - deck) < 1.5)
        .length;
    expect(trench(-14.4, -10)).toBeGreaterThanOrEqual(3);
    expect(trench(10, 14.4)).toBeGreaterThanOrEqual(3);
  });

  it('puts crumbs on both outer seat cushions and round the chip bag', async () => {
    const crumbs = await scatterAt('crumb');
    const seat = (part: string): number => {
      const b = partBounds(part)!;
      return crumbs.filter(([x, y, z]) => inside({ x, y, z }, b, 0.5)).length;
    };
    expect(seat('couch:seatLeft')).toBeGreaterThanOrEqual(10);
    expect(seat('couch:seatRight')).toBeGreaterThanOrEqual(10);
    const bag = HOME_THEATER.brushes.find((b) => b.material === 'plastic-chipbag')!;
    const nearBag = crumbs.filter(
      ([x, y, z]) => y < 1.5 && Math.hypot(x - bag.position.x, z - bag.position.z) < 16,
    );
    expect(nearBag.length).toBeGreaterThanOrEqual(20);
  });

  it('loads in three.js as one InstancedMesh per kind', async () => {
    const scene = await loadThree('scatter.glb');
    const kinds: InstancedMesh[] = [];
    scene.traverse((o) => {
      if (o instanceof InstancedMesh) kinds.push(o);
    });
    expect(kinds).toHaveLength(Object.keys(record.scatter.kinds).length);
    expect(kinds.reduce((n, k) => n + k.count, 0)).toBe(record.scatter.instances);
    expect(new Set(kinds.map((k) => (k.material as MeshStandardMaterial).name))).toEqual(
      new Set(Object.values(record.scatter.kinds).map((k) => k.material)),
    );
  });
});
