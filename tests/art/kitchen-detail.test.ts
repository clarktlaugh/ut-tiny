/**
 * The Kitchen's signature detail (issue #227, P114; docs/ART.md section 4 `decal`): the decal
 * textures and their index (`tools/art/decals/kitchen.ts`), the projected decal quads
 * (`decals.glb`), the instanced scatter (`scatter.glb`, `detail/kitchen_scatter.py`) and the
 * record `detail.json` the scene assembly (`rooms/kitchen_scene.py`) writes, all under
 * `public/maps/kitchen/decals/`.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import type { InstancedMesh as GltfInstancedMesh } from '@gltf-transform/extensions';
import { InstancedMesh, Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { KITCHEN } from '../../src/maps/kitchen';
import { parseDecalIndex } from '../../src/render/art/decals';
import { isMaterialId } from '../../src/render/art/manifest';
import type { Box3 } from '../../src/sim/types';
import { readGlb, readSidecar } from './gltf';

const ROOT = new URL('../../', import.meta.url).pathname;
const DIR = `${ROOT}public/maps/kitchen/decals`;
const MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const DIR_BUDGET = 3_000_000;
const INSTANCE_BUDGET = 400;
const DECAL_ID = /^decal(-[a-z0-9]+)+$/;
const FACES = ['+x', '-x', '+y', '+z', '-z'];
/** Real meters to game meters (1 game meter = 25 mm). */
const GAME_PER_M = 40;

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
    ? `${ROOT}public/maps/kitchen/room/shell.bounds.json`
    : `${ROOT}public/maps/kitchen/props/${prop}.bounds.json`;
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
  return (await loader.parseAsync(buffer as ArrayBuffer, '/maps/kitchen/decals/')).scene;
}

describe('decal textures and index', () => {
  it('is a valid decal index for the Kitchen, every decal a KTX2 file in the directory', () => {
    const parsed = parseDecalIndex(rawIndex);
    expect(parsed.map).toBe(KITCHEN.name);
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
    expect(targetsOf((d) => d.name.includes('grout'))).toContain('shell:floor');
    const water = targetsOf((d) => d.name.includes('water'));
    expect(water).toContain('cabinets:counterTop');
    expect(targetsOf((d) => d.name.includes('juice'))).toEqual(['shell:tiles']);
    const scorch = targetsOf((d) => d.name.includes('scorch'));
    expect(scorch.filter((t) => t === 'stove:cooktop').length).toBeGreaterThanOrEqual(2);
    const prints = targetsOf((d) => d.name.includes('fridge-prints'));
    expect(prints).toContain('fridge:door');
    expect(targetsOf((d) => d.kind === 'label')).toEqual(
      expect.arrayContaining(['fridge:cereal', 'counter_props:flourBag']),
    );
    const magnets = new Set(targetsOf((d) => d.name.startsWith('print-magnet-')));
    expect(magnets).toEqual(
      new Set(['fridge:magnet1', 'fridge:sideMagnetA', 'fridge:sideMagnetB']),
    );
  });

  it('rings the two scheduled back burners and centres the juice on the spill', () => {
    const scorch = index.decals.find((d) => d.name === 'wear-scorch-ring')!;
    const hot = (KITCHEN.volumes ?? []).filter((v) => v.kind === 'damage' && v.schedule);
    expect(hot.length).toBe(2);
    for (const v of hot) {
      const c = { x: (v.box.min.x + v.box.max.x) / 2, z: (v.box.min.z + v.box.max.z) / 2 };
      expect(
        scorch.placements.some((p) => Math.hypot(p.at.x - c.x, p.at.z - c.z) < 1),
        `a ring round the burner at (${c.x}, ${c.z})`,
      ).toBe(true);
    }
    const spill = KITCHEN.brushes.find((b) => b.material === 'food-juice')!;
    const juice = index.decals.find((d) => d.name === 'wear-juice-drips')!.placements[0]!;
    expect(juice.at.x).toBeCloseTo(spill.position.x, 1);
    expect(juice.at.z).toBeCloseTo(spill.position.z, 1);
    // The halo reaches past the puddle on every side.
    const d = index.decals.find((e) => e.name === 'wear-juice-drips')!;
    expect(d.size.w * GAME_PER_M).toBeGreaterThan(spill.size.x);
    expect(d.size.h * GAME_PER_M).toBeGreaterThan(spill.size.z);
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
      if (d.minHitShare !== undefined) {
        expect(d.minHitShare).toBeGreaterThan(0);
        expect(d.minHitShare).toBeLessThanOrEqual(0.5);
      }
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
        // Stains and prints of a hand: at least 1 px per 1.6 mm.
        expect(d.pixels.w / (d.size.w * 1000), d.name).toBeGreaterThanOrEqual(0.6);
        continue;
      }
      expect(d.pixels.w, d.name).toBeGreaterThanOrEqual(1024);
      expect(d.pixels.w / (d.size.w * 1000), d.name).toBeGreaterThanOrEqual(3.5);
      expect(d.pixels.h / (d.size.h * 1000), d.name).toBeGreaterThanOrEqual(3.5);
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
    expect(new Set(glb.materials)).toEqual(indexMaterials);
    for (const node of meshes) {
      for (const prim of node.getMesh()!.listPrimitives()) {
        expect(prim.getAttribute('TEXCOORD_0'), node.getName()).not.toBeNull();
        expect(prim.getAttribute('TEXCOORD_1'), node.getName()).not.toBeNull();
      }
    }
  });

  it('sits on its target part: centres within the part bounds, a hair off the surface', () => {
    expect(record.map).toBe(KITCHEN.name);
    for (const p of record.decals.placed) {
      expect(p.material).toMatch(DECAL_ID);
      const b = partBounds(p.target);
      expect(b, p.target).toBeDefined();
      expect(inside(p.center, b!, 0.3), `${p.object} at ${JSON.stringify(p.center)}`).toBe(true);
    }
  });

  it('keeps the grout stains on the grout bed, under the tile tops', () => {
    const tiles = partBounds('shell:tiles')!;
    for (const p of record.decals.placed.filter((q) => q.name === 'wear-grout-stain')) {
      expect(p.target).toBe('shell:floor');
      expect(p.center.y).toBeLessThan(tiles.max.y - 0.2);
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

  it('has crumbs, kibble and flour (and oat hoops) with valid material ids', () => {
    const kinds = record.scatter.kinds;
    for (const k of ['crumb', 'kibble', 'flour', 'hoop']) expect(Object.keys(kinds)).toContain(k);
    expect(kinds.crumb!.material).toBe('food-crumb');
    expect(kinds.kibble!.material).toBe('food-kibble');
    expect(kinds.flour!.material).toBe('food-flour');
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

  it('puts every piece on the tiles, the counter, the board or the table, clear of markers', async () => {
    // As in the laundry test: TRANSLATION is the quantized mesh's centre, the instance's bottom
    // is centre + scale.y × min.y of the normalized positions; instances turn about +Y only.
    const glb = await readGlb(`${DIR}/scatter.glb`);
    const surfaces = [
      0,
      partBounds('cabinets:counterTop')!.max.y,
      partBounds('counter_props:board')!.max.y,
      partBounds('table:tableTop')!.max.y,
      partBounds('table:placeMat')!.max.y,
    ];
    const markers = [
      ...KITCHEN.spawns.map((s) => s.position),
      ...KITCHEN.pickups.map((p) => p.position),
      ...(KITCHEN.jumpPads ?? []).map((j) => j.position),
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
        expect(Math.abs(x) <= 80 && Math.abs(z) <= 70, `${name} #${i} in the room`).toBe(true);
        const gap = Math.min(...surfaces.map((s) => Math.abs(bottom - s)));
        expect(gap, `${name} #${i} on a surface (bottom ${bottom.toFixed(3)})`).toBeLessThan(0.1);
        // Flour grains crowd the bag, which is the flour pad; everything else keeps clear.
        if (name.includes('flour')) continue;
        for (const m of markers) {
          if (Math.abs(m.y - bottom) > 4) continue;
          expect(Math.hypot(m.x - x, m.z - z), `${name} #${i} clear of a marker`).toBeGreaterThan(
            3.4,
          );
        }
      }
    }
    expect(Object.values(perKind).reduce((a, b) => a + b, 0)).toBe(record.scatter.instances);
  });

  it('keeps the kibble round the dog bowl and the flour out of the bag’s open end', async () => {
    const glb = await readGlb(`${DIR}/scatter.glb`);
    const at = (kind: string): [number, number][] => {
      const node = glb.document
        .getRoot()
        .listNodes()
        .find((n) => n.getName() === `scatter-${kind}`)!;
      const tr = node
        .getExtension<GltfInstancedMesh>('EXT_mesh_gpu_instancing')!
        .getAttribute('TRANSLATION')!;
      return Array.from({ length: tr.getCount() }, (_, i) => {
        const [x, , z] = tr.getElement(i, [0, 0, 0]) as [number, number, number];
        return [x, z];
      });
    };
    const bowl = KITCHEN.brushes.find((b) => b.material === 'steel-dogbowl')!;
    const kibble = at('kibble');
    const nearBowl = kibble.filter(
      ([x, z]) => Math.hypot(x - bowl.position.x, z - bowl.position.z) < 15,
    );
    expect(nearBowl.length / kibble.length).toBeGreaterThan(0.75);
    const bag = KITCHEN.brushes.find((b) => b.material === 'paper-flourbag')!;
    const flour = at('flour');
    // Mostly east of the bag's middle: blown out of the open end (+x).
    expect(flour.filter(([x]) => x > bag.position.x).length / flour.length).toBeGreaterThan(0.85);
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
