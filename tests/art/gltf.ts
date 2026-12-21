/**
 * Reads a prop GLB (meshopt-compressed) and its `.bounds.json` sidecar for the
 * art tests. `@gltf-transform/core` and `extensions` are pinned root
 * devDependencies (the same versions as `tools/art/package.json`) because the
 * CI `check` job installs only the root package; the Meshopt decoder is the
 * one three.js ships.
 */
// The project has no @types/node; vitest runs in Node, so these imports are safe.
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { readFileSync, statSync } from 'node:fs';
import { NodeIO, type Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Box3, MaterialId, Vec3 } from '../../src/sim/types';

/** `<prop>.bounds.json`, written by `tools/art/blender/lib/export.py`. Game meters, Y-up. */
export interface PropSidecar {
  prop: string;
  map: string | null;
  scale: number;
  /** Game-space position of the prop origin (the GLB's origin) in the map. */
  placement: Vec3;
  /** Bounds of the whole prop, placed. */
  bounds: Box3;
  /** Bounds of every named part (GLB node), placed. */
  parts: Record<string, Box3>;
  /** Material ids used by the slots, sorted. */
  materials: MaterialId[];
  /** Triangles counted in Blender before export. */
  triangles: number;
  glbBytes: number;
}

export interface GlbSummary {
  document: Document;
  /** Node names in scene order. */
  nodeNames: string[];
  /** Material names (slot names), sorted and unique. */
  materials: string[];
  /** Triangles across every mesh primitive, counted once per node that references the mesh. */
  triangles: number;
  /** File size in bytes. */
  bytes: number;
}

let io: NodeIO | undefined;

async function nodeIO(): Promise<NodeIO> {
  if (!io) {
    await MeshoptDecoder.ready;
    io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  }
  return io;
}

/** Triangles of one primitive in TRIANGLES / STRIP / FAN mode. */
function primitiveTriangles(mode: number, vertexCount: number): number {
  if (mode === 4) return Math.floor(vertexCount / 3);
  if (mode === 5 || mode === 6) return Math.max(0, vertexCount - 2);
  return 0;
}

export async function readGlb(path: string): Promise<GlbSummary> {
  const document = await (await nodeIO()).read(path);
  const root = document.getRoot();
  const nodeNames: string[] = [];
  let triangles = 0;
  for (const node of root.listNodes()) {
    nodeNames.push(node.getName());
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      const count = indices ? indices.getCount() : (prim.getAttribute('POSITION')?.getCount() ?? 0);
      triangles += primitiveTriangles(prim.getMode(), count);
    }
  }
  const materials = [...new Set(root.listMaterials().map((m) => m.getName()))].sort();
  return { document, nodeNames, materials, triangles, bytes: statSync(path).size as number };
}

export function readSidecar(path: string): PropSidecar {
  return JSON.parse(readFileSync(path, 'utf8') as string) as PropSidecar;
}

/** Union of boxes. */
export function unionBox(...boxes: Box3[]): Box3 {
  const first = boxes[0];
  if (!first) throw new Error('unionBox needs at least one box');
  const min = { ...first.min };
  const max = { ...first.max };
  for (const b of boxes) {
    for (const k of ['x', 'y', 'z'] as const) {
      min[k] = Math.min(min[k], b.min[k]);
      max[k] = Math.max(max[k], b.max[k]);
    }
  }
  return { min, max };
}
