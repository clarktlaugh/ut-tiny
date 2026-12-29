/**
 * The Kid's Bedroom's signature detail (issue #218, P105; docs/ART.md section 4 `decal`):
 * the decal textures and their index (`tools/art/decals/bedroom.ts`), the projected decal
 * quads (`decals.glb`), the instanced scatter (`scatter.glb`, `detail/bedroom_scatter.py`)
 * and the record `detail.json` the scene assembly (`rooms/bedroom_scene.py`) writes, all
 * under `public/maps/bedroom/decals/`.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import type { InstancedMesh as GltfInstancedMesh } from '@gltf-transform/extensions';
import { InstancedMesh, Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { KIDS_BEDROOM } from '../../src/maps/kids-bedroom';
import { isMaterialId } from '../../src/render/art/manifest';
import type { Box3 } from '../../src/sim/types';
import { readGlb, readSidecar } from './gltf';

const ROOT = new URL('../../', import.meta.url).pathname;
const DIR = `${ROOT}public/maps/bedroom/decals`;
const MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const DIR_BUDGET = 3_000_000;
const INSTANCE_BUDGET = 400;
const DECAL_ID = /^decal(-[a-z0-9]+)+$/;
const FACES = ['+x', '-x', '+y', '+z', '-z'];
/** The train loop the movers run (game meters) and the clearance the scatter keeps from it. */
const TRACK = { x0: -16, x1: 20, z0: -32, z1: 36 };
const TRACK_CLEARANCE = 4.5;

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
      mover?: number;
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

const index = JSON.parse(readFileSync(`${DIR}/index.json`, 'utf8')) as {
  version: number;
  map: string;
  decals: IndexEntry[];
  totalBytes: number;
};
const record = JSON.parse(readFileSync(`${DIR}/detail.json`, 'utf8')) as DetailRecord;

function sidecarPath(prop: string): string {
  return prop === 'shell'
    ? `${ROOT}public/maps/bedroom/room/shell.bounds.json`
    : `${ROOT}public/maps/bedroom/props/${prop}.bounds.json`;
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

/** Distance (game meters, horizontal) from the train loop's centreline. */
function trackDistance(x: number, z: number): number {
  const dx = Math.max(TRACK.x0 - x, 0, x - TRACK.x1);
  const dz = Math.max(TRACK.z0 - z, 0, z - TRACK.z1);
  if (dx || dz) return Math.hypot(dx, dz);
  return Math.min(x - TRACK.x0, TRACK.x1 - x, z - TRACK.z0, TRACK.z1 - z);
}

async function loadThree(name: string): Promise<Object3D> {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const file = readFileSync(`${DIR}/${name}`) as Uint8Array;
  const buffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
  return (await loader.parseAsync(buffer as ArrayBuffer, '/maps/bedroom/decals/')).scene;
}

describe('decal textures and index', () => {
  it('lists every decal once for the Kid’s Bedroom, each a KTX2 file in the directory', () => {
    expect(index.version).toBe(1);
    expect(index.map).toBe(KIDS_BEDROOM.name);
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

  it('dresses what the packet asks for: crayon on the walls, stickers on the bed and the laptop, chest wear, spines, livery', () => {
    const targets = (pred: (d: IndexEntry) => boolean): string[] =>
      index.decals.filter(pred).flatMap((d) => d.placements.map((p) => p.target));
    const crayon = targets((d) => d.name.startsWith('crayon-'));
    expect(crayon.length).toBeGreaterThanOrEqual(2);
    expect(crayon.every((t) => t.startsWith('shell:wall'))).toBe(true);
    // Knee height: 0.3 to 0.65 m real (12 to 26 game meters) at the centre.
    for (const d of index.decals.filter((e) => e.name.startsWith('crayon-'))) {
      for (const p of d.placements) {
        expect(p.at.y, `${d.name} at knee height`).toBeGreaterThanOrEqual(12);
        expect(p.at.y, `${d.name} at knee height`).toBeLessThanOrEqual(26);
      }
    }
    const stickers = targets((d) => d.name.startsWith('sticker-'));
    expect(stickers).toContain('bed:frame');
    expect(stickers.some((t) => t.startsWith('desk:laptop'))).toBe(true);
    expect(targets((d) => d.kind === 'wear').some((t) => t.startsWith('toy_chest:'))).toBe(true);
    expect(targets((d) => d.name.startsWith('label-spines-'))).toEqual([
      'bookshelf:books',
      'bookshelf:books',
    ]);
    const livery = new Set(targets((d) => d.name.startsWith('print-train-')));
    expect(livery).toEqual(new Set(['train:trainEngine', 'train:trainCar1', 'train:trainCar2']));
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
      if (d.grid)
        for (const c of d.grid) expect(Number.isInteger(c) && c >= 1 && c <= 400).toBe(true);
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

  it('holds up at 0.5 m: print and labels at least 1024 px wide, stickers at least 10 px per mm', () => {
    for (const d of index.decals) {
      if (d.kind === 'wear') continue;
      if (Math.max(d.size.w, d.size.h) <= 0.06) {
        expect(d.pixels.w / (d.size.w * 1000), d.name).toBeGreaterThanOrEqual(10);
      } else {
        expect(d.pixels.w, d.name).toBeGreaterThanOrEqual(1024);
      }
    }
  });

  it('keeps the spine strips on the row of hardbacks', () => {
    const books = partBounds('bookshelf:books')!;
    for (const d of index.decals.filter((e) => e.name.startsWith('label-spines-'))) {
      const p = d.placements[0]!;
      const half = (d.size.w * 40) / 2; // real meters to game meters
      expect(p.at.x - half).toBeGreaterThanOrEqual(books.min.x - 0.05);
      expect(p.at.x + half).toBeLessThanOrEqual(books.max.x + 0.05);
      expect(p.at.y - (d.size.h * 40) / 2).toBeCloseTo(books.min.y, 1);
      expect(p.at.z).toBeCloseTo(books.max.z, 1);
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
    expect(record.map).toBe(KIDS_BEDROOM.name);
    for (const p of record.decals.placed) {
      expect(p.material).toMatch(DECAL_ID);
      const b = partBounds(p.target);
      expect(b, p.target).toBeDefined();
      expect(inside(p.center, b!, 0.3), `${p.object} at ${JSON.stringify(p.center)}`).toBe(true);
    }
  });

  it('names the mover of every decal on a train car, as the train sidecar maps them', () => {
    const movers = (
      JSON.parse(readFileSync(sidecarPath('train'), 'utf8')) as {
        movers: Record<string, { index: number }>;
      }
    ).movers;
    for (const p of record.decals.placed) {
      const node = p.target.split(':')[1]!;
      if (p.target.startsWith('train:') && node in movers) {
        expect(p.mover, p.object).toBe(movers[node]!.index);
        expect(p.mover).toBeLessThan(KIDS_BEDROOM.movers!.length);
      } else {
        expect(p.mover, p.object).toBeUndefined();
      }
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

  it('has dust bunnies, fluff, crumbs, bricks and crayons with valid material ids', () => {
    const kinds = Object.keys(record.scatter.kinds);
    for (const k of ['dustbunny', 'fluff', 'crumb']) expect(kinds).toContain(k);
    expect(kinds.filter((k) => k.startsWith('brick')).length).toBeGreaterThanOrEqual(2);
    expect(kinds.filter((k) => k.startsWith('crayon')).length).toBeGreaterThanOrEqual(2);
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

  it('puts every piece on the carpet, the rug or the desk, clear of markers and the train', async () => {
    // As in the laundry test: TRANSLATION is the quantized mesh's centre, the instance's bottom
    // is centre + scale.y × min.y of the normalized positions; instances turn about +Y only.
    const glb = await readGlb(`${DIR}/scatter.glb`);
    const rug = KIDS_BEDROOM.brushes.find((b) => b.material === 'carpet-rug')!;
    const rugTop = rug.position.y + rug.size.y / 2;
    const deskTop = partBounds('desk:deskTop')!.max.y;
    const markers = [
      ...KIDS_BEDROOM.spawns.map((s) => s.position),
      ...KIDS_BEDROOM.pickups.map((p) => p.position),
      ...(KIDS_BEDROOM.jumpPads ?? []).map((j) => j.position),
    ];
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
      for (let i = 0; i < tr.getCount(); i++) {
        const [x, y, z] = tr.getElement(i, [0, 0, 0]) as [number, number, number];
        const [qx, , qz] = rot.getElement(i, [0, 0, 0, 1]) as [number, number, number, number];
        expect(Math.abs(qx) + Math.abs(qz), `${name} #${i} turns about +Y only`).toBeLessThan(1e-3);
        const bottom = y + sc.getElement(i, [0, 0, 0])[1]! * minY;
        expect(Math.abs(x) <= 70 && Math.abs(z) <= 60, `${name} #${i} in the room`).toBe(true);
        const surfaces = [0, rugTop, deskTop];
        const gap = Math.min(...surfaces.map((s) => Math.abs(bottom - s)));
        expect(gap, `${name} #${i} on a surface (bottom ${bottom.toFixed(3)})`).toBeLessThan(0.1);
        if (Math.abs(bottom - deskTop) > 0.1) {
          // Floor and rug: the cars are 3.5 m wide on a 4 m track. A piece's centre sits up to
          // about 0.1 m off its sampled point (meshopt moves the mesh centre into TRANSLATION).
          expect(trackDistance(x, z), `${name} #${i} clear of the train`).toBeGreaterThan(
            TRACK_CLEARANCE - 0.5,
          );
        }
        for (const m of markers) {
          if (Math.abs(m.y - bottom) > 4) continue;
          expect(Math.hypot(m.x - x, m.z - z), `${name} #${i} clear of a marker`).toBeGreaterThan(
            3.4,
          );
        }
      }
    }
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
