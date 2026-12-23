/**
 * Merge a loaded scene file's static meshes per material (P92; docs/DESIGN.md
 * §12 "merged static geometry per material"). The bake already writes one mesh
 * per material slot into `scene.glb`, but P74's decal file has one mesh per
 * placed decal: seven scuff patches are seven draw calls with one material.
 * `SceneView.installArt` runs it on the probe-lit files (decals, scatter).
 *
 * Meshes merge when they share a material and every flag that changes how they
 * draw (shadows, render order, culling, visibility), and their geometries have
 * the same attributes. Instanced meshes, multi-material meshes and loners are
 * left as they are. The merged mesh sits at the root in the root's space, takes
 * the first part's `userData` and its name without the `-<n>` suffix, and keeps
 * the art flags (`matrixAutoUpdate` off). Merged-away geometries are disposed.
 */
import {
  InstancedMesh,
  Matrix4,
  Mesh,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface MergeReport {
  /** Meshes before the merge. */
  readonly before: number;
  /** Meshes after it (one draw call each). */
  readonly after: number;
}

/** What has to match for two meshes to draw as one. */
function drawKey(mesh: Mesh): string {
  const attrs = Object.entries(mesh.geometry.attributes)
    .map(([name, a]) => `${name}:${a.itemSize}:${a.normalized ? 1 : 0}`)
    .sort()
    .join(',');
  return [
    (mesh.material as Material).uuid,
    mesh.castShadow ? 1 : 0,
    mesh.receiveShadow ? 1 : 0,
    mesh.renderOrder,
    mesh.frustumCulled ? 1 : 0,
    mesh.geometry.index ? 'i' : 'n',
    attrs,
  ].join('|');
}

/** A copy of `mesh`'s geometry in `root`'s space, winding kept for mirrored parts. */
function bakedGeometry(mesh: Mesh, toRoot: Matrix4): BufferGeometry {
  const g = mesh.geometry.clone();
  const m = new Matrix4().multiplyMatrices(toRoot, mesh.matrixWorld);
  g.applyMatrix4(m);
  if (m.determinant() < 0 && g.index) {
    const idx = g.index.array;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const t = idx[i + 1]!;
      idx[i + 1] = idx[i + 2]!;
      idx[i + 2] = t;
    }
  }
  // Morph targets and groups do not survive a merge; art statics have none.
  g.clearGroups();
  return g;
}

/** Merge `root`'s same-material static meshes; see the module comment. */
export function mergeStaticMeshes(root: Object3D): MergeReport {
  root.updateMatrixWorld(true);
  const buckets = new Map<string, Mesh[]>();
  let before = 0;
  root.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    before++;
    if (child instanceof InstancedMesh || Array.isArray(child.material) || !child.visible) return;
    if (child.children.length > 0) return;
    const key = drawKey(child);
    const list = buckets.get(key);
    if (list) list.push(child);
    else buckets.set(key, [child]);
  });
  const toRoot = new Matrix4().copy(root.matrixWorld).invert();
  let removed = 0;
  for (const parts of buckets.values()) {
    if (parts.length < 2) continue;
    const baked = parts.map((p) => bakedGeometry(p, toRoot));
    const merged = mergeGeometries(baked, false);
    for (const g of baked) g.dispose();
    if (!merged) continue;
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    const first = parts[0]!;
    const mesh = new Mesh(merged, first.material);
    mesh.name = first.name.replace(/-\d+$/, '');
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.renderOrder = first.renderOrder;
    mesh.frustumCulled = first.frustumCulled;
    mesh.userData = { ...first.userData, merged: parts.length };
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    for (const p of parts) {
      p.removeFromParent();
      p.geometry.dispose();
    }
    root.add(mesh);
    mesh.updateMatrixWorld(true);
    removed += parts.length - 1;
  }
  return { before, after: before - removed };
}
