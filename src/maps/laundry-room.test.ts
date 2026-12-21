/**
 * P51: the laundry room's dead ends. Every walking region a bot can end up on
 * has a `drop` / `pad` / `jump` link route back to the main floor, the drops
 * are survivable, and the wall vent leaves no half-meter ledge to wedge on.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { bakeNavMesh, nodePosition, type NavMeshData } from '../nav/bake';
import { NavArea } from '../nav/config';
import { NavMesh } from '../nav/navMesh';
import type { NavLinkKind, Vec3 } from '../sim/types';
import { LAUNDRY_LANDMARKS, LAUNDRY_ROOM } from './laundry-room';

/** Regions smaller than this are slivers a bot never plans through. */
const BIG_REGION = 100;
/** Links a bot of any skill can take to get down (translocate needs the disc). */
const DOWN_LINKS = new Set<NavLinkKind>(['drop', 'pad', 'jump', 'doubleJump']);
/** Fall damage is lethal at 35 m/s, about a 32 m drop; the washer lid is the one 20 m drop. */
const MAX_DROP = 20.5;

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

let data: NavMeshData;
let mesh: NavMesh;
let sizes: Map<number, number>;
let mainRegion: number;
/** Regions reachable from each region over down links, including itself. */
let downstream: Map<number, Set<number>>;

function regionAt(p: Vec3): number {
  const node = mesh.nearest(p, 1.5, 1);
  expect(node, `node at (${p.x}, ${p.y}, ${p.z})`).toBeGreaterThanOrEqual(0);
  return data.region[node]!;
}

beforeAll(() => {
  data = bakeNavMesh(LAUNDRY_ROOM);
  mesh = new NavMesh(data);
  sizes = new Map();
  for (const r of data.region) sizes.set(r, (sizes.get(r) ?? 0) + 1);
  mainRegion = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const out = new Map<number, Set<number>>();
  for (const l of data.links) {
    if (!DOWN_LINKS.has(l.kind)) continue;
    const a = data.region[l.from]!;
    const b = data.region[l.to]!;
    if (a !== b) (out.get(a) ?? out.set(a, new Set()).get(a)!).add(b);
  }
  downstream = new Map();
  for (const region of sizes.keys()) {
    const seen = new Set([region]);
    const queue = [region];
    while (queue.length > 0) {
      for (const next of out.get(queue.pop()!) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    downstream.set(region, seen);
  }
});

describe('laundry room dead ends (P51)', () => {
  it('snaps every nav link', () => {
    expect(data.unsnappedLinks).toEqual([]);
    expect(data.links).toHaveLength(LAUNDRY_ROOM.navLinks.length);
  });

  it('gives every walking region over 100 nodes a link route to the main floor', () => {
    const stranded: string[] = [];
    for (const [region, count] of sizes) {
      if (count <= BIG_REGION || region === mainRegion) continue;
      if (downstream.get(region)!.has(mainRegion)) continue;
      // The washer drum is the §7.1 water kill volume, not a ledge: nobody
      // walks out of it, so it needs no link.
      let water = 0;
      let n = 0;
      let sum = { x: 0, y: 0, z: 0 };
      for (let i = 0; i < data.region.length; i++) {
        if (data.region[i] !== region) continue;
        const p = nodePosition(data, i);
        sum = { x: sum.x + p.x, y: sum.y + p.y, z: sum.z + p.z };
        n++;
        if (data.area[i] === NavArea.water) water++;
      }
      if (water === n) continue;
      stranded.push(
        `region ${region}: ${count} nodes around (${(sum.x / n).toFixed(0)}, ${(sum.y / n).toFixed(0)}, ${(sum.z / n).toFixed(0)})`,
      );
    }
    expect(stranded).toEqual([]);
  });

  it('leads down from the shelf, the hose ribs, the towel and both beam halves', () => {
    const L = LAUNDRY_LANDMARKS;
    const places: [string, Vec3][] = [
      ['shelf', L.shelf!],
      ['shelf right end', v(56, 72, -45)],
      ['last hose rib roof', v(56, 50, -47)],
      ['first hose rib roof', v(16, 17.5, -47)],
      ['towel', v(20, 61.2, 0)],
      ['beam left half and cross line', L.clotheslineMid!],
      ['beam right half', v(40, 60.6, 0)],
      ['washer lid', v(20, 54, -43.2)],
    ];
    for (const [name, p] of places) {
      const region = regionAt(p);
      expect(region, name).not.toBe(mainRegion);
      expect(downstream.get(region)!.has(mainRegion), `${name} reaches the main floor`).toBe(true);
    }
    // The drum floor is water and stays cut off by design.
    expect(downstream.get(regionAt(v(20, 20, -32)))!.has(mainRegion)).toBe(false);
  });

  it('walks a Novice down from the shelf to the drain with drop links only', () => {
    const path = mesh.findPath(LAUNDRY_LANDMARKS.shelf!, LAUNDRY_LANDMARKS.drain!, {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
    });
    expect(path).not.toBeNull();
    const kinds = path!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(kinds.length).toBeGreaterThanOrEqual(3);
    expect(new Set(kinds)).toEqual(new Set(['drop']));
    // Every drop on the way is one the fall tables call survivable.
    for (const w of path!.waypoints) {
      if (!w.link) continue;
      const link = LAUNDRY_ROOM.navLinks[w.link.index]!;
      expect(link.from.y - link.to.y).toBeLessThanOrEqual(11.5);
    }
  });

  it('keeps every drop link under the lethal fall, the washer lid being the longest', () => {
    for (const l of data.links) {
      if (l.kind !== 'drop') continue;
      const link = LAUNDRY_ROOM.navLinks[l.index]!;
      expect(link.from.y - link.to.y, `link ${l.index}`).toBeLessThanOrEqual(MAX_DROP);
    }
  });

  it('leaves no 0.5 m vent ledge beside the last hose rib', () => {
    const vents = LAUNDRY_ROOM.brushes.filter((b) => b.material === 'metal-vent');
    expect(vents).toHaveLength(1);
    const vent = vents[0]!;
    const ventTop = vent.position.y + vent.size.y / 2;
    // The last rib's roof segment must cover the vent's footprint at its top edge.
    const rib = LAUNDRY_ROOM.brushes.find(
      (b) =>
        b.material === 'metal-hose' &&
        b.shape === 'box' &&
        b.position.x - b.size.x / 2 <= vent.position.x - vent.size.x / 2 &&
        b.position.x + b.size.x / 2 >= vent.position.x + vent.size.x / 2 &&
        b.position.y - b.size.y / 2 <= ventTop &&
        b.position.y + b.size.y / 2 >= ventTop &&
        b.position.z - b.size.z / 2 <= vent.position.z - vent.size.z / 2 &&
        b.position.z + b.size.z / 2 >= vent.position.z + vent.size.z / 2,
    );
    expect(rib, 'a rib roof buries the vent top').toBeDefined();
    expect(mesh.nearest(v(52.5, 48, -49.5), 0.5, 0.5)).toBe(-1);
  });
});
