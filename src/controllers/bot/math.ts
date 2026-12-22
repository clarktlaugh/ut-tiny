/** Small vector helpers for the bot controller (horizontal = x/z plane). */
import type { NavLinkKind, Vec3 } from '../../sim/types';

export function horizontalDistance(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function distance(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Unit horizontal direction from `from` to `to`, or null when they coincide. */
export function horizontalDirection(from: Readonly<Vec3>, to: Readonly<Vec3>): Vec3 | null {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return null;
  return { x: dx / len, y: 0, z: dz / len };
}

/** Unit horizontal vector, or null for a zero vector. */
export function normalizeHorizontal(v: Readonly<Vec3>): Vec3 | null {
  const len = Math.hypot(v.x, v.z);
  if (len < 1e-6) return null;
  return { x: v.x / len, y: 0, z: v.z / len };
}

export function copy(v: Readonly<Vec3>): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

/** Travel estimate that counts height as expensive: ledges need pads or links. */
export function travelDistance(from: Readonly<Vec3>, to: Readonly<Vec3>): number {
  return horizontalDistance(from, to) + 2 * Math.abs(to.y - from.y);
}

/** Walking estimate inside one walking region: ramps cost their climb once. */
export function walkDistance(from: Readonly<Vec3>, to: Readonly<Vec3>): number {
  return horizontalDistance(from, to) + Math.abs(to.y - from.y);
}

/** The slice of a baked navmesh a route estimate reads (`NavMesh` satisfies it). */
export interface RouteCostMesh {
  readonly data: {
    readonly region: ArrayLike<number>;
    readonly links: readonly {
      index: number;
      kind: NavLinkKind;
      from: number;
      to: number;
      cost: number;
    }[];
  };
  nearest(p: Vec3): number;
  position(node: number): Vec3;
}

/** Which links a route estimate may use (`MapDef.navLinks` index and kind). */
export type RouteLinkFilter = (index: number, kind: NavLinkKind) => boolean;

/**
 * Route-length estimates from one start, for scoring pickups (P78). A
 * Dijkstra over the off-mesh link endpoints: links cost what the bake gave
 * them (length plus the kind's penalty), and two points in one walking region
 * are `walkDistance` apart. A destination costs the cheapest way into its
 * region plus the walk from there. Not a path: walking detours inside a region
 * are ignored, so it is a lower bound on the planner's cost but counts every
 * pad, jump and drop a destination needs, which the straight line cannot.
 *
 * One field costs O(L²) for L links (a few hundred microseconds on the
 * laundry room); each query costs O(endpoints in the destination's region).
 * Returns Infinity for a destination off the mesh or not reachable.
 */
export class RouteCostField {
  private readonly mesh: RouteCostMesh;
  private readonly start: Vec3;
  private readonly startRegion: number;
  /** Endpoint positions, region and best cost from the start, grouped by region. */
  private readonly byRegion = new Map<number, { p: Vec3; cost: number }[]>();

  constructor(mesh: RouteCostMesh, from: Readonly<Vec3>, allow: RouteLinkFilter = () => true) {
    this.mesh = mesh;
    const s = mesh.nearest(from);
    this.start = s >= 0 ? mesh.position(s) : copy(from);
    this.startRegion = s >= 0 ? mesh.data.region[s]! : -1;
    if (s < 0) return;
    const { region, links } = mesh.data;
    // Endpoint nodes, deduplicated, with the links leaving each.
    const index = new Map<number, number>();
    const pos: Vec3[] = [];
    const reg: number[] = [];
    const out: { to: number; cost: number }[][] = [];
    const node = (n: number): number => {
      let i = index.get(n);
      if (i === undefined) {
        i = pos.length;
        index.set(n, i);
        pos.push(mesh.position(n));
        reg.push(region[n]!);
        out.push([]);
      }
      return i;
    };
    for (const l of links) {
      if (!allow(l.index, l.kind)) continue;
      const a = node(l.from);
      const b = node(l.to);
      out[a]!.push({ to: b, cost: l.cost });
    }
    const n = pos.length;
    const dist = new Float64Array(n).fill(Infinity);
    const done = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (reg[i] === this.startRegion) dist[i] = walkDistance(this.start, pos[i]!);
    }
    for (;;) {
      let u = -1;
      for (let i = 0; i < n; i++) {
        if (!done[i] && dist[i]! < Infinity && (u < 0 || dist[i]! < dist[u]!)) u = i;
      }
      if (u < 0) break;
      done[u] = 1;
      const du = dist[u]!;
      for (let i = 0; i < n; i++) {
        if (done[i] || reg[i] !== reg[u]) continue;
        const d = du + walkDistance(pos[u]!, pos[i]!);
        if (d < dist[i]!) dist[i] = d;
      }
      for (const e of out[u]!) {
        const d = du + e.cost;
        if (d < dist[e.to]!) dist[e.to] = d;
      }
    }
    for (let i = 0; i < n; i++) {
      if (dist[i] === Infinity) continue;
      const list = this.byRegion.get(reg[i]!) ?? [];
      list.push({ p: pos[i]!, cost: dist[i]! });
      this.byRegion.set(reg[i]!, list);
    }
  }

  /** Estimated route length to a feet position, m, or Infinity. */
  to(position: Readonly<Vec3>): number {
    if (this.startRegion < 0) return Infinity;
    const t = this.mesh.nearest(position);
    if (t < 0) return Infinity;
    const goal = this.mesh.position(t);
    const r = this.mesh.data.region[t]!;
    let best = r === this.startRegion ? walkDistance(this.start, goal) : Infinity;
    for (const e of this.byRegion.get(r) ?? []) {
      const d = e.cost + walkDistance(e.p, goal);
      if (d < best) best = d;
    }
    return best;
  }
}
