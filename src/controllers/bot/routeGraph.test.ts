/**
 * The route graph must agree with the navmesh on what is reachable, stay
 * close to its path costs, avoid pad triggers it does not use, and answer
 * fast enough to plan inside a tick.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HOME_THEATER } from '../../maps/home-theater';
import { KIDS_BEDROOM } from '../../maps/kids-bedroom';
import { KITCHEN } from '../../maps/kitchen';
import { LAUNDRY_LANDMARKS, LAUNDRY_ROOM } from '../../maps/laundry-room';
import { NavArea, NavMesh, bakeNavMesh, type NavPath } from '../../nav';
import { span, testRoom, v } from '../../nav/testMaps';
import type { MapDef, Vec3 } from '../../sim/types';
import { HAZARD_PENALTY, firstHit, mapHazards, padHazards } from './hazards';
import { HEURISTIC_WEIGHT, RouteGraph, routeGraphFor } from './routeGraph';

const L = LAUNDRY_LANDMARKS as Record<string, Vec3>;
const names = Object.keys(L);
const pairs: [string, string][] = [];
for (const a of names) for (const b of names) if (a < b) pairs.push([a, b]);

let nav: NavMesh;
let graph: RouteGraph;
const hazards = padHazards(LAUNDRY_ROOM);

beforeAll(() => {
  nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
  graph = new RouteGraph(nav, { hazards });
});

describe('route graph on the laundry room', () => {
  // The build is a one-off at map load, not part of planning (the per-pair
  // timing below covers that). The bound only catches a build that blows up
  // (an accidental quadratic): idle it takes ~1 s, the CI runner under the
  // full parallel suite up to ~2.8 s. So the budget is the larger of 8 s and
  // 60x a reference bake timed right beside it (best of three, so a load spike
  // that slows both moves the budget with it; idle the ratio is ~10-16x).
  it('attaches every link and builds in bounded time', () => {
    let ref = Infinity;
    for (let i = 0; i < 3; i++) {
      const r0 = performance.now();
      new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
      ref = Math.min(ref, performance.now() - r0);
    }
    const t0 = performance.now();
    const g = new RouteGraph(nav);
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(Math.max(8000, ref * 60));
    expect(g.unattachedLinks).toEqual([]);
    expect(g.pointCount).toBeGreaterThan(10_000);
  }, 60_000);

  // The mesh's own A* takes up to ~150 ms per pair, hence the long timeouts.
  it('reaches exactly what the mesh reaches between every pair of landmarks', () => {
    for (const [a, b] of pairs) {
      const mine = graph.findPath(L[a]!, L[b]!);
      const theirs = nav.findPath(L[a]!, L[b]!);
      expect(mine === null, `${a} → ${b}`).toBe(theirs === null);
    }
  }, 60_000);

  it('returns paths shaped like the mesh does: start, walking runs, link landings, goal', () => {
    const p = graph.findPath(L.drain!, L.dryerTop!)!;
    expect(p.waypoints[0]!.position.y).toBeCloseTo(0, 0);
    const links = p.waypoints.filter((w) => w.link);
    expect(links).toHaveLength(1);
    expect(links[0]!.link!.kind).toBe('pad');
    expect(links[0]!.link!.steps).toEqual(['walkOnto']);
    const end = p.waypoints[p.waypoints.length - 1]!.position;
    expect(end.y).toBeCloseTo(34, 0);
  });

  it('costs at most a quarter more than the mesh route, pad detours aside', () => {
    for (const [a, b] of pairs) {
      const mine = graph.findPath(L[a]!, L[b]!);
      const theirs = nav.findPath(L[a]!, L[b]!);
      if (!mine || !theirs) continue;
      // A mesh route straight through a pad trigger is one the graph refuses;
      // entering pads from their entry points also adds a little.
      if (crossesPad(theirs)) continue;
      expect(mine.cost, `${a} → ${b}`).toBeLessThanOrEqual(theirs.cost * 1.25 + 2);
    }
  }, 60_000);

  it('never walks a run through a pad it is not using', () => {
    for (const [a, b] of pairs) {
      const p = graph.findPath(L[a]!, L[b]!);
      if (!p) continue;
      for (let i = 1; i < p.waypoints.length; i++) {
        const prev = p.waypoints[i - 1]!;
        const cur = p.waypoints[i]!;
        if (cur.link) continue;
        // The leg into a pad link start may end inside the pad.
        const next = p.waypoints[i + 1];
        if (next?.link?.kind === 'pad') continue;
        expect(firstHit(prev.position, cur.position, hazards), `${a} → ${b} leg ${i}`).toBeNull();
      }
    }
  });

  it('honours the allowed link kinds', () => {
    const onFoot = graph.findPath(L.drain!, L.dryerTop!, { allowedLinks: new Set() });
    expect(onFoot).not.toBeNull();
    expect(onFoot!.waypoints.some((w) => w.link)).toBe(false);
    // The washer top needs a pad, or the dryer top plus a jump across the gap.
    expect(graph.findPath(L.drain!, L.washerRim!, { allowedLinks: new Set() })).toBeNull();
    const viaJump = graph.findPath(L.drain!, L.washerRim!, { allowedLinks: new Set(['jump']) });
    expect(viaJump!.waypoints.filter((w) => w.link).map((w) => w.link!.kind)).toEqual(['jump']);
  });

  it('answers in a few milliseconds and spreads plans one per tick', () => {
    let worst = 0;
    for (const [a, b] of pairs) {
      const t0 = performance.now();
      graph.findPath(L[a]!, L[b]!);
      worst = Math.max(worst, performance.now() - t0);
    }
    expect(worst).toBeLessThan(60);
    expect(graph.acquire(1)).toBe(true);
    expect(graph.acquire(1)).toBe(false);
    expect(graph.acquire(2)).toBe(true);
  });

  // P84: the iron is a damage volume; a route landing at one end must walk it.
  it('plans from the iron heel to the table top through the graph', () => {
    const heel = nav.nearest(v(L.ironTop!.x, L.ironTop!.y + 0.6, 26), 1, 1);
    expect(heel).toBeGreaterThanOrEqual(0);
    expect(nav.data.area[heel]).toBe(NavArea.damage);
    const from = nav.position(heel);
    expect(Math.abs(from.z - 26)).toBeLessThan(0.5);
    const fallback = vi.spyOn(nav, 'findPath');
    const p = graph.findPath(from, L.tableTop!);
    expect(fallback).not.toHaveBeenCalled();
    expect(p).not.toBeNull();
    expect(p!.waypoints.some((w) => w.link?.kind === 'drop')).toBe(true);
    const end = p!.waypoints[p!.waypoints.length - 1]!.position;
    expect(end.y).toBeCloseTo(L.tableTop!.y, 0);
  });

  it('shares one graph per mesh', () => {
    const shared = routeGraphFor(nav);
    expect(routeGraphFor(nav, { spacing: 8 })).toBe(shared);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('route graph across a damage floor', () => {
  // A 10 m damage band across the whole room, and a raised 6 × 6 m damage
  // platform reachable only through a short walking step from the far side.
  const map = testRoom([span(v(4, 0, 5), v(10, 0.4, 11))], {
    volumes: [
      { kind: 'damage', box: { min: v(-11, -0.5, -5), max: v(11, 1, 5) }, damagePerSecond: 10 },
      { kind: 'damage', box: { min: v(4, 0.2, 5), max: v(10, 1.5, 11) }, damagePerSecond: 10 },
    ],
  });
  let mesh: NavMesh;
  let g: RouteGraph;
  beforeAll(() => {
    mesh = new NavMesh(bakeNavMesh(map));
    g = new RouteGraph(mesh);
  });

  const points: Vec3[] = [];
  for (const z of [-9, -4.6, -3, 0.3, 2.7, 4.4, 8]) {
    for (const x of [-8.1, -2, 0.55, 6.6, 9]) points.push(v(x, 0, z));
  }
  points.push(v(7, 0.4, 8), v(5.3, 0.4, 10.1), v(9.2, 0.4, 5.8));

  it('builds edges between the lattice points inside the damage', () => {
    for (const p of [v(0, 0, 0), v(7, 0.4, 8)]) {
      const node = mesh.nearest(p);
      expect(mesh.data.area[node]).toBe(NavArea.damage);
    }
    // Every lattice point on a damage cell has a neighbour.
    let damagePoints = 0;
    for (let n = 0; n < mesh.nodeCount; n++) {
      const i = g.pointOf(n);
      if (i < 0 || mesh.data.area[n] !== NavArea.damage) continue;
      damagePoints++;
      const edges = (g as unknown as { edges: { to: number }[][] }).edges[i]!;
      expect(edges.length, `point ${i}`).toBeGreaterThan(0);
    }
    expect(damagePoints).toBeGreaterThan(100);
  });

  it('reaches exactly what the mesh reaches, inside and across, without falling back', () => {
    const pairs: [Vec3, Vec3, NavPath | null][] = [];
    for (const a of points)
      for (const b of points) if (a !== b) pairs.push([a, b, mesh.findPath(a, b)]);
    const fallback = vi.spyOn(mesh, 'findPath');
    for (const [a, b, theirs] of pairs) {
      const label = `${JSON.stringify(a)} → ${JSON.stringify(b)}`;
      const mine = g.findPath(a, b);
      expect(fallback, label).not.toHaveBeenCalled();
      expect(mine === null, label).toBe(theirs === null);
      // Within the lattice A*'s greedy bound (HEURISTIC_WEIGHT).
      if (mine && theirs)
        expect(mine.cost, label).toBeLessThanOrEqual(theirs.cost * HEURISTIC_WEIGHT);
    }
    expect(pairs.filter(([, , p]) => p).length).toBeGreaterThan(pairs.length / 2);
  });

  it('keeps damage expensive: a route beside the band does not cut through it', () => {
    // Walking along the band's edge on safe floor beats crossing a corner of it.
    const p = g.findPath(v(-9, 0, -7), v(9, 0, -7))!;
    for (const w of p.waypoints) expect(w.position.z).toBeLessThan(-4.5);
  });
});

describe('route graph with scheduled hazards (P98)', () => {
  // Two rooms joined by a 4 m wide corridor (x ∈ −2..2, z ∈ −3..3) with a
  // scheduled damage strip (the burners) across it: the only way through.
  const walls = [span(v(-11, 0, -3), v(-2, 4, 3)), span(v(2, 0, -3), v(11, 4, 3))];
  const strip = {
    kind: 'damage' as const,
    box: { min: v(-2, -0.5, -0.5), max: v(2, 0.5, 0.5) },
    damagePerSecond: 20,
    schedule: { period: 4, active: 2 },
  };
  const scheduled = testRoom(walls, { volumes: [strip] });
  const steady = testRoom(walls, { volumes: [{ ...strip, schedule: undefined }] });
  let mesh: NavMesh;
  let withHazards: RouteGraph;
  let without: RouteGraph;
  beforeAll(() => {
    mesh = new NavMesh(bakeNavMesh(scheduled));
    withHazards = new RouteGraph(mesh, { hazards: mapHazards(scheduled) });
    without = new RouteGraph(mesh, { hazards: mapHazards(steady) });
  });

  it('crosses the strip, the only path, and pays the hazard penalty for it', () => {
    expect(mapHazards(scheduled)).toHaveLength(1);
    expect(mapHazards(steady)).toHaveLength(0);
    const a = v(0, 0, -8);
    const b = v(0, 0, 8);
    const p = withHazards.findPath(a, b)!;
    const q = without.findPath(a, b)!;
    expect(p).not.toBeNull();
    expect(q).not.toBeNull();
    // Same way through (there is no other), at least one penalised edge more.
    expect(p.cost - q.cost).toBeGreaterThanOrEqual(HAZARD_PENALTY - 1e-6);
    expect(p.waypoints.at(-1)!.position.z).toBeCloseTo(8, 0);
  });

  it('leaves routes that do not cross it alone', () => {
    const a = v(-8, 0, -8);
    const b = v(8, 0, -8);
    expect(withHazards.findPath(a, b)!.cost).toBeCloseTo(without.findPath(a, b)!.cost, 6);
  });

  it('routes round a push volume when there is room', () => {
    const vent = {
      kind: 'push' as const,
      box: { min: v(-3, -0.5, -1), max: v(3, 3, 1) },
      push: { x: 0, y: 30, z: 0 },
    };
    const map = testRoom([], { volumes: [vent] });
    const g = new RouteGraph(new NavMesh(bakeNavMesh(map)), { hazards: mapHazards(map) });
    const p = g.findPath(v(0, 0, -6), v(0, 0, 6))!;
    const hazards = mapHazards(map);
    for (let i = 1; i < p.waypoints.length; i++) {
      const prev = p.waypoints[i - 1]!.position;
      const cur = p.waypoints[i]!.position;
      expect(firstHit(prev, cur, hazards, -1, true), `leg ${i}`).toBeNull();
    }
  });
});

describe('one-way lattice edges (P172)', () => {
  // A bounded walk from one lattice point can reach another without the walk
  // back reaching it (the Kitchen has ~200 such edges, the home theater ~180).
  // Portal routes used to read the walk out of a portal as the walk into it,
  // so a chain step could have no edge and `findPath` threw on `e.detour`.
  // Spawns, pickups and a seeded scatter of mesh nodes, every pair, every map.
  for (const map of [KITCHEN, LAUNDRY_ROOM, KIDS_BEDROOM, HOME_THEATER] as MapDef[]) {
    // Async, yielding after each row: one long synchronous loop starves the
    // worker's RPC under the full parallel suite.
    it(`plans between every pair of spots on ${map.name} without throwing`, async () => {
      const mesh = new NavMesh(bakeNavMesh(map));
      const g = new RouteGraph(mesh, { hazards: mapHazards(map) });
      const spots: Vec3[] = [
        ...map.spawns.map((s) => s.position),
        ...map.pickups.map((p) => v(p.position.x, p.position.y - 1, p.position.z)),
      ];
      let seed = 172;
      for (let k = 0; k < 16; k++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        spots.push(mesh.position(seed % mesh.nodeCount));
      }
      const thrown: string[] = [];
      for (const a of spots) {
        for (const b of spots) {
          try {
            g.findPath(a, b);
          } catch (e) {
            thrown.push(`${JSON.stringify(a)} → ${JSON.stringify(b)}: ${String(e)}`);
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      expect(thrown.slice(0, 5)).toEqual([]);
    }, 120_000);
  }
});

function crossesPad(p: NavPath): boolean {
  for (let i = 1; i < p.waypoints.length; i++) {
    const cur = p.waypoints[i]!;
    if (cur.link || p.waypoints[i + 1]?.link?.kind === 'pad') continue;
    if (firstHit(p.waypoints[i - 1]!.position, cur.position, hazards)) return true;
  }
  return false;
}
