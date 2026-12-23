/**
 * Art budgets for the laundry room (P75, docs/ART.md section 6, docs/DESIGN.md §12).
 *
 * Reads the `budget` the packer writes into `public/maps/laundry/art.json` and holds the
 * bundle to `ART_BUDGET`: ≤ 40 MB on disk without the `props/` and `room/` sources, ≤ 300
 * static draw calls, ≤ 400 k static triangles on the low preset and ≤ 1 M on high. The
 * bundle has one level of detail, so the low and high presets draw the same statics and
 * the low limit is the one that binds.
 *
 * The manifest's numbers are checked against the files (the budget is not a stale copy),
 * and P74's detail GLBs (decals and instanced scatter, rendered by P81) are counted on top,
 * worst case one draw call per primitive per node, so the room stays inside the budget
 * once they are drawn too.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { ART_BUDGET, parseArtManifest, resolveArtUrl } from '../../src/render/art/manifest';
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

  it('fits 40 MB on disk without the props/ and room/ sources, and the manifest bytes are its files', () => {
    const shipped = walk(DIR).filter((p) => !SOURCE_DIRS.some((d) => p.startsWith(`${DIR}/${d}/`)));
    const total = shipped.reduce((sum, p) => sum + sizeOf(p), 0);
    expect(total, `${shipped.length} files`).toBeLessThanOrEqual(ART_BUDGET.bundleBytes);

    const named = [
      ...manifest.scene.map((s) => s.file),
      ...manifest.lightmaps.map((l) => l.file),
      manifest.probes.file,
      manifest.environment.file,
    ];
    const namedBytes = named.reduce((sum, f) => sum + sizeOf(fileOf(f)), 0);
    expect(manifest.budget.bytes).toBe(namedBytes + sizeOf(`${DIR}/art.json`));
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

  it('stays within the static budgets with P74 decals and scatter drawn as well', async () => {
    let drawCalls = manifest.budget.drawCalls;
    let triangles = manifest.budget.triangles;
    for (const file of ['decals/decals.glb', 'decals/scatter.glb']) {
      const d = drawStats(await readGlb(`${DIR}/${file}`));
      expect(d.drawCalls, file).toBeGreaterThan(0);
      drawCalls += d.drawCalls;
      triangles += d.triangles;
    }
    expect(drawCalls).toBeLessThanOrEqual(ART_BUDGET.drawCalls);
    expect(triangles).toBeLessThanOrEqual(ART_BUDGET.trianglesLow);
  });
});
