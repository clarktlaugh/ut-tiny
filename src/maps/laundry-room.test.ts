import { beforeAll, describe, expect, it } from 'vitest';
import { bakeNavMesh, nodePosition, type NavMeshData } from '../nav/bake';
import type { NavLinkKind } from '../sim/types';
import { LAUNDRY_ROOM } from './laundry-room';

/** Regions smaller than this are slivers a bot never plans through. */
const BIG_REGION = 100;
const DOWN_LINKS = new Set<NavLinkKind>(['drop', 'pad', 'jump', 'doubleJump']);

let data: NavMeshData;
let mainRegion: number;

beforeAll(() => {
  data = bakeNavMesh(LAUNDRY_ROOM);
  const sizes = new Map<number, number>();
  for (const r of data.region) sizes.set(r, (sizes.get(r) ?? 0) + 1);
  mainRegion = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0]![0];
});

describe('laundry room dead ends (P51)', () => {
  it('snaps every nav link', () => {
    expect(data.unsnappedLinks).toEqual([]);
  });

  it('gives every walking region over 100 nodes a link route to the main floor', () => {
    const sizes = new Map<number, number>();
    for (const r of data.region) sizes.set(r, (sizes.get(r) ?? 0) + 1);
    const out = new Map<number, Set<number>>();
    for (const l of data.links) {
      if (!DOWN_LINKS.has(l.kind)) continue;
      const a = data.region[l.from]!;
      const b = data.region[l.to]!;
      if (a === b) continue;
      (out.get(a) ?? out.set(a, new Set()).get(a)!).add(b);
    }
    const stranded: string[] = [];
    for (const [region, count] of sizes) {
      if (count <= BIG_REGION || region === mainRegion) continue;
      const seen = new Set([region]);
      const queue = [region];
      while (queue.length > 0) {
        const r = queue.pop()!;
        for (const next of out.get(r) ?? []) {
          if (!seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
      }
      if (!seen.has(mainRegion)) {
        let sum = { x: 0, y: 0, z: 0 };
        let n = 0;
        for (let i = 0; i < data.region.length; i++) {
          if (data.region[i] !== region) continue;
          const p = nodePosition(data, i);
          sum = { x: sum.x + p.x, y: sum.y + p.y, z: sum.z + p.z };
          n++;
        }
        stranded.push(
          `region ${region}: ${count} nodes around (${(sum.x / n).toFixed(0)}, ${(sum.y / n).toFixed(0)}, ${(sum.z / n).toFixed(0)})`,
        );
      }
    }
    expect(stranded).toEqual([]);
  });

  it('keeps every drop link under the lethal fall except the washer lid', () => {
    // Fall damage is lethal at 35 m/s (≈ 32 m); the lid top is the one 20 m drop.
    for (const l of data.links) {
      if (l.kind !== 'drop') continue;
      const link = LAUNDRY_ROOM.navLinks[l.index]!;
      expect(link.from.y - link.to.y, `link ${l.index}`).toBeLessThanOrEqual(20.5);
    }
  });

  it('leaves no 0.5 m vent ledge beside the last hose rib', () => {
    const vents = LAUNDRY_ROOM.brushes.filter((b) => b.material === 'metal-vent');
    expect(vents).toHaveLength(1);
    const vent = vents[0]!;
    expect(vent.position.x - vent.size.x / 2).toBeGreaterThanOrEqual(53);
    expect(vent.position.x + vent.size.x / 2).toBeLessThanOrEqual(59);
  });
});
