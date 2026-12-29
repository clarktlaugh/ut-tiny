/**
 * UV0 density per material slot of a scene GLB (P169): game meters of surface per
 * unit of UV0, the area-weighted median over a slot's triangles of
 * `sqrt(world area / UV area)`. docs/ART.md section 3: UV0 is one unit per real
 * meter, so a box-projected slot measures `MapDef.scale` (40).
 */
import type { Document } from '@gltf-transform/core';

export interface SlotDensity {
  /** Area-weighted median, game meters per UV0 unit. */
  median: number;
  /** World area of the slot's triangles that carry UV0, game square meters. */
  area: number;
}

function cross(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const x = ay * bz - az * by;
  const y = az * bx - ax * bz;
  const z = ax * by - ay * bx;
  return Math.hypot(x, y, z);
}

/** Per-slot UV0 density of every mesh in the document's scenes, in world space. */
export function uv0Density(document: Document): Map<string, SlotDensity> {
  const samples = new Map<string, { ratio: number; area: number }[]>();
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4) continue;
      const pos = prim.getAttribute('POSITION');
      const uv = prim.getAttribute('TEXCOORD_0');
      const slot = prim.getMaterial()?.getName();
      if (!pos || !uv || !slot) continue;
      const indices = prim.getIndices();
      const count = indices ? indices.getCount() : pos.getCount();
      const p: number[][] = [];
      const t: number[][] = [];
      const a = [0, 0, 0];
      const b = [0, 0];
      const list = samples.get(slot) ?? [];
      for (let i = 0; i + 2 < count; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = indices ? indices.getScalar(i + k) : i + k;
          pos.getElement(v, a);
          const [x, y, z] = a as [number, number, number];
          p[k] = [
            m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14],
          ];
          uv.getElement(v, b);
          t[k] = [b[0]!, b[1]!];
        }
        const [p0, p1, p2] = p as [number[], number[], number[]];
        const world =
          cross(
            p1[0]! - p0[0]!,
            p1[1]! - p0[1]!,
            p1[2]! - p0[2]!,
            p2[0]! - p0[0]!,
            p2[1]! - p0[1]!,
            p2[2]! - p0[2]!,
          ) / 2;
        const [t0, t1, t2] = t as [number[], number[], number[]];
        const uvArea =
          Math.abs((t1[0]! - t0[0]!) * (t2[1]! - t0[1]!) - (t2[0]! - t0[0]!) * (t1[1]! - t0[1]!)) /
          2;
        if (!(world > 1e-9) || !(uvArea > 1e-12)) continue;
        list.push({ ratio: Math.sqrt(world / uvArea), area: world });
      }
      samples.set(slot, list);
    }
  }
  const out = new Map<string, SlotDensity>();
  for (const [slot, list] of samples) {
    if (list.length === 0) continue;
    list.sort((x, y) => x.ratio - y.ratio);
    const total = list.reduce((s, x) => s + x.area, 0);
    let acc = 0;
    let median = list[list.length - 1]!.ratio;
    for (const x of list) {
      acc += x.area;
      if (acc >= total / 2) {
        median = x.ratio;
        break;
      }
    }
    out.set(slot, { median, area: total });
  }
  return out;
}
