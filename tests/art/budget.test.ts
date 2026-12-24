/**
 * Art budgets for the laundry room (P75, docs/ART.md section 6, docs/DESIGN.md §12).
 *
 * Reads the `budget` the packer writes into `public/maps/laundry/art.json` and holds the
 * bundle to `ART_BUDGET`: ≤ 40 MB on disk without the `props/` and `room/` sources, ≤ 300
 * static draw calls, ≤ 400 k static triangles on the low preset and ≤ 1 M on high. The
 * bundle has one level of detail, so the low and high presets draw the same statics and
 * the low limit is the one that binds.
 *
 * The manifest's numbers are checked against the files (the budget is not a stale copy):
 * bytes against everything shipped, draw calls (one per primitive per node) and triangles
 * (instancing multiplied out) against every scene file, P74's decals and scatter included.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
} from 'three';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { ART_BUDGET, parseArtManifest, resolveArtUrl } from '../../src/render/art/manifest';
import { mergeStaticMeshes } from '../../src/render/art/merge';
import { readGlb, type GlbSummary } from './gltf';

const ROOT = new URL('../../', import.meta.url).pathname;
const DIR = `${ROOT}public/maps/laundry`;
const MANIFEST_URL = '/maps/laundry/art.json';
const SOURCE_DIRS = ['props', 'room'];

const raw = JSON.parse(readFileSync(`${DIR}/art.json`, 'utf8') as string) as {
  notes?: { quality?: string };
};
const manifest = parseArtManifest(raw);
const fileOf = (file: string): string => `${ROOT}public${resolveArtUrl(MANIFEST_URL, file)}`;
const sizeOf = (path: string): number => statSync(path).size as number;

function walk(dir: string): string[] {
  return (readdirSync(dir) as string[]).flatMap((n) => {
    const p = `${dir}/${n}`;
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Draw calls (primitives per mesh node) and triangles, instancing multiplied out. */
function drawStats(glb: GlbSummary): { drawCalls: number; triangles: number } {
  let drawCalls = 0;
  let triangles = 0;
  for (const node of glb.document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const instancing = node.getExtension('EXT_mesh_gpu_instancing') as unknown as {
      listAttributes(): { getCount(): number }[];
    } | null;
    const instances = instancing?.listAttributes()[0]?.getCount() ?? 1;
    for (const prim of mesh.listPrimitives()) {
      drawCalls++;
      const indices = prim.getIndices();
      const count = indices ? indices.getCount() : (prim.getAttribute('POSITION')?.getCount() ?? 0);
      triangles += Math.floor(count / 3) * instances;
    }
  }
  return { drawCalls, triangles };
}

/**
 * A scene file as three.js objects, the way `GLTFLoader` builds it: a mesh per
 * primitive per node at the node's world matrix, an `InstancedMesh` for
 * `EXT_mesh_gpu_instancing`, one material object per glTF material (decals
 * transparent). Only the attributes the merge compares are copied.
 */
function sceneOf(glb: GlbSummary): Group {
  const root = new Group();
  const materials = new Map<string, MeshBasicMaterial>();
  const materialOf = (name: string): MeshBasicMaterial => {
    let m = materials.get(name);
    if (!m) {
      m = new MeshBasicMaterial({ name, transparent: name.startsWith('decal-') });
      materials.set(name, m);
    }
    return m;
  };
  const NAMES: Record<string, string> = {
    POSITION: 'position',
    NORMAL: 'normal',
    TEXCOORD_0: 'uv',
    TEXCOORD_1: 'uv1',
  };
  for (const node of glb.document.getRoot().listNodes()) {
    const gmesh = node.getMesh();
    if (!gmesh) continue;
    const instancing = node.getExtension('EXT_mesh_gpu_instancing') as unknown as {
      listAttributes(): { getCount(): number }[];
    } | null;
    for (const prim of gmesh.listPrimitives()) {
      const geometry = new BufferGeometry();
      for (const semantic of prim.listSemantics()) {
        const a = prim.getAttribute(semantic)!;
        const name = NAMES[semantic] ?? semantic;
        geometry.setAttribute(name, new BufferAttribute(a.getArray()!, a.getElementSize()));
      }
      const indices = prim.getIndices();
      if (indices) geometry.setIndex(new BufferAttribute(indices.getArray()!, 1));
      const material = materialOf(prim.getMaterial()?.getName() ?? '');
      const count = instancing?.listAttributes()[0]?.getCount();
      const mesh =
        count !== undefined
          ? new InstancedMesh(geometry, material, count)
          : new Mesh(geometry, material);
      mesh.name = node.getName();
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(new Matrix4().fromArray(node.getWorldMatrix()));
      root.add(mesh);
    }
  }
  return root;
}

/**
 * Static draw calls the art renderer issues per pass once `mergeStaticMeshes`
 * has merged each file per material (P92): the bake's 94 slot meshes, P74's
 * 23 decals as 12 (one per decal material) and the 5 instanced scatter kinds.
 */
const RUNTIME_STATIC_DRAW_CALLS = 111;

describe('laundry art budgets (P75)', () => {
  it('records its budget in the manifest, within ART_BUDGET', () => {
    const { bytes, drawCalls, triangles } = manifest.budget;
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThanOrEqual(ART_BUDGET.bundleBytes);
    expect(drawCalls).toBeGreaterThan(0);
    expect(drawCalls).toBeLessThanOrEqual(ART_BUDGET.drawCalls);
    expect(triangles).toBeGreaterThan(0);
    expect(triangles).toBeLessThanOrEqual(ART_BUDGET.trianglesLow);
    expect(triangles).toBeLessThanOrEqual(ART_BUDGET.trianglesHigh);
  });

  it('is the production bake', () => {
    expect(raw.notes?.quality).toBe('production');
    expect(manifest.lightmaps.every((l) => l.size >= ART_BUDGET.lightmapAtlas)).toBe(true);
    expect(manifest.lightmaps.every((l) => l.size <= ART_BUDGET.lightmapAtlasMax)).toBe(true);
  });

  it('fits 40 MB on disk without the props/ and room/ sources, and the manifest bytes are those files', () => {
    const shipped = walk(DIR).filter((p) => !SOURCE_DIRS.some((d) => p.startsWith(`${DIR}/${d}/`)));
    const total = shipped.reduce((sum, p) => sum + sizeOf(p), 0);
    expect(total, `${shipped.length} files`).toBeLessThanOrEqual(ART_BUDGET.bundleBytes);
    // The packer counts what the client loads; `decals/detail.json` is P74's generator record.
    expect(manifest.budget.bytes).toBe(total - sizeOf(`${DIR}/decals/detail.json`));
  });

  it('counts the draw calls and triangles the scene really has', async () => {
    let drawCalls = 0;
    let triangles = 0;
    for (const s of manifest.scene) {
      const d = drawStats(await readGlb(fileOf(s.file)));
      drawCalls += d.drawCalls;
      triangles += d.triangles;
    }
    expect(drawCalls).toBe(manifest.budget.drawCalls);
    expect(triangles).toBe(manifest.budget.triangles);
  });

  it('draws the statics in one call per material per file after the load merge (P92)', async () => {
    let drawCalls = 0;
    let triangles = 0;
    for (const s of manifest.scene) {
      const root = sceneOf(await readGlb(fileOf(s.file)));
      // `SceneView.installArt` merges the probe-lit files; `scene.glb` is one mesh per slot.
      if (s.lightmap === undefined) {
        const before = root.children.length;
        expect(mergeStaticMeshes(root).before).toBe(before);
      } else {
        expect(mergeStaticMeshes(root.clone()).after).toBe(root.children.length);
      }
      root.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        drawCalls++;
        const g = o.geometry as BufferGeometry;
        const n = Math.floor((g.index ? g.index.count : g.getAttribute('position').count) / 3);
        triangles += n * (o instanceof InstancedMesh ? o.count : 1);
      });
    }
    expect(drawCalls).toBe(RUNTIME_STATIC_DRAW_CALLS);
    expect(drawCalls).toBeLessThan(manifest.budget.drawCalls);
    expect(drawCalls).toBeLessThanOrEqual(ART_BUDGET.drawCalls);
    // Merging never adds or drops a triangle.
    expect(triangles).toBe(manifest.budget.triangles);
  });

  it('lists P74 decals and scatter as scene files, so the budget counts them', () => {
    const files = manifest.scene.map((f) => f.file);
    expect(files).toEqual(['scene.glb', 'decals/decals.glb', 'decals/scatter.glb']);
    expect(manifest.scene.filter((f) => f.lightmap !== undefined)).toHaveLength(1);
  });
});
