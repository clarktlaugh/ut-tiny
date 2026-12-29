/**
 * Movers (docs/DESIGN.md §7.3, §7.5, §7.6, §8.1; `MoverDef` in `types.ts`, P97).
 *
 * `MoverSystem` places every mover from the tick and its def alone: a pose is
 * a pure function of `(def, tick)`, so two worlds agree bit for bit and no
 * error accumulates over a long match. Nothing here touches Rapier; the world
 * (`world/simWorld.ts`) moves the colliders, carries riders and resolves
 * contacts with the poses and velocities computed here.
 *
 * - Path movers travel their waypoints at a constant `speed`. A `loop` cycle
 *   is the closed polygon (last waypoint back to the first); a `pingPong`
 *   cycle is there and back along the open polyline. The brush keeps its
 *   `brush.yaw`.
 * - Spin movers turn about `axis` through `pivot` at `rate` rad/s. The brush
 *   centre and orientation at angle θ are `brush.position` and `brush.yaw`
 *   rotated by θ about the axis.
 * - `phase` is the fraction of one cycle completed at tick 0 (a full turn for
 *   a spin, in the direction of `rate`).
 *
 * Velocities are what moved the mover into the tick: the finite difference of
 * the poses at `tick - 1` and `tick`. Carrying a rider by the same rigid
 * transform keeps it glued to the surface exactly, corners included.
 */
import { rotateVec, yawQuat } from './physics/shapes';
import { TICK_DT, type MoverDef, type Quat, type Tick, type Vec3 } from './types';

/** A mover's world transform: brush centre and rotation. */
export interface MoverPose {
  position: Vec3;
  rotation: Quat;
}

/** A pose plus what moved the mover into it. */
export interface MoverKinematics extends MoverPose {
  /** Linear velocity of the brush centre, m/s (pose difference over the last tick). */
  velocity: Vec3;
  /** Axis scaled by the rate, rad/s; zero for a path mover. */
  angularVelocity: Vec3;
}

const IDENTITY: Readonly<Quat> = Object.freeze({ x: 0, y: 0, z: 0, w: 1 });
const ZERO: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: 0 });

// -- Quaternion helpers -------------------------------------------------------

/** Hamilton product `a · b` (apply `b`, then `a`). */
export function quatMultiply(a: Readonly<Quat>, b: Readonly<Quat>): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

/** Inverse of a unit quaternion. */
export function quatConjugate(q: Readonly<Quat>): Quat {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

/** Rotation of `angle` radians about the unit `axis` (right-hand rule). */
export function quatFromAxisAngle(axis: Readonly<Vec3>, angle: number): Quat {
  const h = angle / 2;
  const s = Math.sin(h);
  return { x: axis.x * s, y: axis.y * s, z: axis.z * s, w: Math.cos(h) };
}

function sub(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function addV(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

/** `x mod m` in [0, m) for m > 0. */
function wrap(x: number, m: number): number {
  const r = x % m;
  return r < 0 ? r + m : r;
}

// -- Per-mover motion ---------------------------------------------------------

interface PathTrack {
  kind: 'path';
  /** Points in travel order; for a loop the first is repeated at the end. */
  points: Vec3[];
  /** Cumulative distance at each point. */
  cumulative: number[];
  /** Length of `points` as a polyline. */
  length: number;
  /** Distance of one full cycle (`length`, or twice it for ping-pong). */
  cycle: number;
  pingPong: boolean;
  speed: number;
  rotation: Quat;
}

interface SpinTrack {
  kind: 'spin';
  pivot: Vec3;
  axis: Vec3;
  rate: number;
  /** Brush centre relative to the pivot at θ = 0. */
  arm: Vec3;
  /** Brush rotation at θ = 0. */
  base: Quat;
}

interface StaticTrack {
  kind: 'static';
  position: Vec3;
  rotation: Quat;
}

type Track = PathTrack | SpinTrack | StaticTrack;

function buildTrack(def: Readonly<MoverDef>): { track: Track; phase: number } {
  const phase = Number.isFinite(def.phase) ? wrap(def.phase ?? 0, 1) : 0;
  const rotation = yawQuat(def.brush.yaw ?? 0);
  const still: StaticTrack = { kind: 'static', position: { ...def.brush.position }, rotation };
  const m = def.motion;
  if (m.kind === 'path') {
    const pts = m.waypoints.map((p) => ({ ...p }));
    if (pts.length < 2 || !(m.speed > 0)) return { track: still, phase };
    if (m.mode === 'loop') pts.push({ ...pts[0]! });
    const cumulative = [0];
    for (let i = 1; i < pts.length; i++) {
      const d = sub(pts[i]!, pts[i - 1]!);
      cumulative.push(cumulative[i - 1]! + Math.hypot(d.x, d.y, d.z));
    }
    const length = cumulative[cumulative.length - 1]!;
    if (!(length > 0)) return { track: still, phase };
    const pingPong = m.mode === 'pingPong';
    return {
      track: {
        kind: 'path',
        points: pts,
        cumulative,
        length,
        cycle: pingPong ? 2 * length : length,
        pingPong,
        speed: m.speed,
        rotation,
      },
      phase,
    };
  }
  const len = Math.hypot(m.axis.x, m.axis.y, m.axis.z);
  if (!(len > 0) || !Number.isFinite(m.rate) || m.rate === 0) return { track: still, phase };
  return {
    track: {
      kind: 'spin',
      pivot: { ...m.pivot },
      axis: { x: m.axis.x / len, y: m.axis.y / len, z: m.axis.z / len },
      rate: m.rate,
      arm: sub(def.brush.position, m.pivot),
      base: rotation,
    },
    phase,
  };
}

/** Point at distance `s` along a path track's polyline, 0 ≤ s ≤ length. */
function pointAlong(track: PathTrack, s: number): Vec3 {
  const { points, cumulative } = track;
  let i = 1;
  while (i < points.length - 1 && cumulative[i]! < s) i++;
  const a = points[i - 1]!;
  const b = points[i]!;
  const s0 = cumulative[i - 1]!;
  const seg = cumulative[i]! - s0;
  const f = seg > 0 ? Math.min(1, Math.max(0, (s - s0) / seg)) : 0;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f };
}

function poseOf(track: Track, phase: number, tick: Tick): MoverPose {
  const t = tick * TICK_DT;
  switch (track.kind) {
    case 'static':
      return { position: { ...track.position }, rotation: { ...track.rotation } };
    case 'path': {
      const s = wrap(track.speed * t + phase * track.cycle, track.cycle);
      const along = track.pingPong && s > track.length ? track.cycle - s : s;
      return { position: pointAlong(track, along), rotation: { ...track.rotation } };
    }
    case 'spin': {
      const turn = 2 * Math.PI;
      const angle = wrap(track.rate * t + Math.sign(track.rate) * phase * turn, turn);
      const q = quatFromAxisAngle(track.axis, angle);
      return {
        position: addV(track.pivot, rotateVec(q, track.arm)),
        rotation: quatMultiply(q, track.base),
      };
    }
  }
}

/**
 * Steps every mover of a map from the tick. Stateless apart from the tracks
 * built once from the defs, so any tick can be asked in any order.
 */
export class MoverSystem {
  private readonly tracks: Track[] = [];
  private readonly phases: number[] = [];

  constructor(readonly defs: readonly MoverDef[]) {
    for (const def of defs) {
      const { track, phase } = buildTrack(def);
      this.tracks.push(track);
      this.phases.push(phase);
    }
  }

  get count(): number {
    return this.tracks.length;
  }

  /** Whether a pawn standing on mover `index` moves with it (`carry`, default true). */
  carries(index: number): boolean {
    return this.defs[index]?.carry !== false;
  }

  /** The mover's pose at `tick`. */
  poseAt(index: number, tick: Tick): MoverPose {
    const track = this.tracks[index];
    if (!track) return { position: { ...ZERO }, rotation: { ...IDENTITY } };
    return poseOf(track, this.phases[index] ?? 0, tick);
  }

  /** Pose at `tick` with the velocity that moved the mover there from `tick - 1`. */
  kinematicsAt(index: number, tick: Tick): MoverKinematics {
    const now = this.poseAt(index, tick);
    const before = this.poseAt(index, tick - 1);
    const track = this.tracks[index];
    const angularVelocity =
      track?.kind === 'spin'
        ? {
            x: track.axis.x * track.rate,
            y: track.axis.y * track.rate,
            z: track.axis.z * track.rate,
          }
        : { ...ZERO };
    return {
      ...now,
      velocity: {
        x: (now.position.x - before.position.x) / TICK_DT,
        y: (now.position.y - before.position.y) / TICK_DT,
        z: (now.position.z - before.position.z) / TICK_DT,
      },
      angularVelocity,
    };
  }

  /**
   * Where a point rigidly attached to the mover at `fromTick` is at `toTick`:
   * the carry transform for a rider.
   */
  carryPoint(index: number, fromTick: Tick, toTick: Tick, point: Readonly<Vec3>): Vec3 {
    return carryBetween(this.poseAt(index, fromTick), this.poseAt(index, toTick), point);
  }

  /** Velocity of the mover's surface at world `point` over the tick that ended at `tick`, m/s. */
  pointVelocity(index: number, tick: Tick, point: Readonly<Vec3>): Vec3 {
    // Carry backwards: where the point was a tick ago, then the displacement into it.
    const before = this.poseAt(index, tick - 1);
    const now = this.poseAt(index, tick);
    const back = carryBetween(now, before, point);
    return {
      x: (point.x - back.x) / TICK_DT,
      y: (point.y - back.y) / TICK_DT,
      z: (point.z - back.z) / TICK_DT,
    };
  }

  /** Rotation the mover made over the tick that ended at `tick` (`now · before⁻¹`). */
  deltaRotation(index: number, tick: Tick): Quat {
    const before = this.poseAt(index, tick - 1);
    const now = this.poseAt(index, tick);
    return quatMultiply(now.rotation, quatConjugate(before.rotation));
  }

  /**
   * Axis-aligned boxes that together hold everything the mover's brush
   * sweeps through over a cycle: one per path segment (so a loop round a
   * room does not cover the room), one for a spin. Bots treat them as
   * hazards (`controllers/bot/hazards.ts`).
   */
  sweptBoxes(index: number): { min: Vec3; max: Vec3 }[] {
    const track = this.tracks[index];
    if (track?.kind !== 'path') return [this.sweptBounds(index)];
    const def = this.defs[index]!;
    const corners = brushCorners(def);
    const out: { min: Vec3; max: Vec3 }[] = [];
    for (let i = 1; i < track.points.length; i++) {
      const min = { x: Infinity, y: Infinity, z: Infinity };
      const max = { x: -Infinity, y: -Infinity, z: -Infinity };
      for (const p of [track.points[i - 1]!, track.points[i]!]) {
        for (const local of corners) {
          const c = addV(p, rotateVec(track.rotation, local));
          min.x = Math.min(min.x, c.x);
          min.y = Math.min(min.y, c.y);
          min.z = Math.min(min.z, c.z);
          max.x = Math.max(max.x, c.x);
          max.y = Math.max(max.y, c.y);
          max.z = Math.max(max.z, c.z);
        }
      }
      out.push({ min, max });
    }
    return out;
  }

  /** One axis-aligned box around everything the mover's brush sweeps through over a cycle. */
  sweptBounds(index: number): { min: Vec3; max: Vec3 } {
    const def = this.defs[index];
    const track = this.tracks[index];
    const min = { x: Infinity, y: Infinity, z: Infinity };
    const max = { x: -Infinity, y: -Infinity, z: -Infinity };
    if (!def || !track) return { min: { ...ZERO }, max: { ...ZERO } };
    const grow = (p: Readonly<Vec3>): void => {
      min.x = Math.min(min.x, p.x);
      min.y = Math.min(min.y, p.y);
      min.z = Math.min(min.z, p.z);
      max.x = Math.max(max.x, p.x);
      max.y = Math.max(max.y, p.y);
      max.z = Math.max(max.z, p.z);
    };
    const corners = brushCorners(def);
    if (track.kind === 'spin') {
      const n = track.axis;
      for (const local of corners) {
        // Corner relative to the pivot at θ = 0, then the circle it sweeps.
        const c = addV(track.arm, rotateVec(track.base, local));
        const a = c.x * n.x + c.y * n.y + c.z * n.z;
        const radial = { x: c.x - a * n.x, y: c.y - a * n.y, z: c.z - a * n.z };
        const r = Math.hypot(radial.x, radial.y, radial.z);
        const centre = {
          x: track.pivot.x + a * n.x,
          y: track.pivot.y + a * n.y,
          z: track.pivot.z + a * n.z,
        };
        const ex = r * Math.sqrt(Math.max(0, 1 - n.x * n.x));
        const ey = r * Math.sqrt(Math.max(0, 1 - n.y * n.y));
        const ez = r * Math.sqrt(Math.max(0, 1 - n.z * n.z));
        grow({ x: centre.x - ex, y: centre.y - ey, z: centre.z - ez });
        grow({ x: centre.x + ex, y: centre.y + ey, z: centre.z + ez });
      }
    } else {
      const rotation = track.rotation;
      const stops = track.kind === 'path' ? track.points : [track.position];
      for (const p of stops) for (const local of corners) grow(addV(p, rotateVec(rotation, local)));
    }
    return { min, max };
  }
}

/** The eight corners of a brush's local bounding box (a cylinder's box, a ramp's box). */
function brushCorners(def: Readonly<MoverDef>): Vec3[] {
  const b = def.brush;
  const hx = b.size.x / 2;
  const hy = b.size.y / 2;
  const hz = (b.shape === 'cylinder' ? b.size.x : b.size.z) / 2;
  const out: Vec3[] = [];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        out.push({ x: sx * hx, y: sy * hy, z: sz * hz });
      }
  return out;
}

/** Apply the rigid motion `from → to` to `point`. */
export function carryBetween(
  from: Readonly<MoverPose>,
  to: Readonly<MoverPose>,
  point: Readonly<Vec3>,
): Vec3 {
  const local = rotateVec(quatConjugate(from.rotation), sub(point, from.position));
  return addV(to.position, rotateVec(to.rotation, local));
}

/** Yaw (about +Y, yaw 0 facing −Z) after turning a pawn facing `yaw` by `rotation`. */
export function turnYaw(yaw: number, rotation: Readonly<Quat>): number {
  const f = rotateVec(rotation, { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) });
  if (Math.hypot(f.x, f.z) < 1e-6) return yaw;
  const turned = Math.atan2(-f.x, -f.z);
  // Keep the yaw continuous with the input's so a controller sees a small change.
  let d = turned - yaw;
  d = wrap(d + Math.PI, 2 * Math.PI) - Math.PI;
  return yaw + d;
}
