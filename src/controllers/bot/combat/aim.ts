/**
 * Aiming (docs/DESIGN.md §9 "Combat"): where to point and how the view gets
 * there.
 *
 * - `aimPoint` picks the spot on or near the target: the capsule center for
 *   hitscan, the feet for splash weapons against a grounded target, led by
 *   the projectile's travel time (solved by fixed-point iteration) and lifted
 *   for the drop of lobbed projectiles.
 * - `AimTracker` moves the view toward that point instead of snapping: a
 *   rate-limited first-order chase with the target's angular motion fed
 *   forward by the skill's track fraction (so a poor shot trails a crossing
 *   target and a good one stays on it), plus a smooth random wander whose
 *   stationary standard deviation is the skill's `aimNoise`, widened while the
 *   target crosses the view quickly. It reports the angular error so the
 *   fire decision can wait for a good moment.
 */
import type { Rng } from '../../../sim/rng';
import { TICK_DT, type FireModeDef, type Vec3 } from '../../../sim/types';
import {
  HEAD_HEIGHT,
  LOB_GRAVITY,
  anglesFromDirection,
  directionFromAngles,
  wrapAngle,
} from '../../../sim/weapons/core';
import { MOVE_NOISE, type CombatTuning } from './tuning';

/** Effective target radius for hit tolerances, m (capsule radius plus a little body). */
export const TARGET_RADIUS = 0.45;
/** Height of the splash aim point above the target's feet, m. */
export const FEET_AIM_HEIGHT = 0.25;
/** Capsule half-height plus radius: center to feet, m (§3: 1.8 m tall). */
export const CENTER_TO_FEET = 0.9;
/** Aim-noise multiplier per rad/s of target angular speed across the view. */
export const CROSSING_NOISE = 0.6;
/** Head aim point above the capsule center, m: the middle of the head zone (P47). */
export const HEAD_AIM_OFFSET = CENTER_TO_FEET - HEAD_HEIGHT / 2;
/** Effective head radius for headshot tolerances, m. */
export const HEAD_RADIUS = HEAD_HEIGHT / 2;

export interface AimPointOptions {
  eye: Readonly<Vec3>;
  /** Target capsule center. */
  position: Readonly<Vec3>;
  velocity: Readonly<Vec3>;
  grounded: boolean;
  mode: Readonly<FireModeDef>;
  tuning: Readonly<CombatTuning>;
  /** Aim at the head zone instead of the capsule center (hitscan with a headshot bonus). */
  headshot?: boolean;
}

/** Travel time of a projectile from `eye` to `point`, or 0 for hitscan. */
export function travelTime(eye: Readonly<Vec3>, point: Readonly<Vec3>, speed: number): number {
  if (!(speed > 0)) return 0;
  return Math.hypot(point.x - eye.x, point.y - eye.y, point.z - eye.z) / speed;
}

/** The point to put the crosshair on for one shot. */
export function aimPoint(o: AimPointOptions): Vec3 {
  const { mode, tuning } = o;
  const splash = (mode.splashRadius ?? 0) > 0;
  const feet = splash && tuning.aimAtFeet && o.grounded;
  const head = !splash && o.headshot === true && (mode.headshotMultiplier ?? 1) > 1;
  const base: Vec3 = {
    x: o.position.x,
    y: o.position.y - (feet ? CENTER_TO_FEET - FEET_AIM_HEIGHT : 0) + (head ? HEAD_AIM_OFFSET : 0),
    z: o.position.z,
  };
  const speed = mode.behavior === 'hitscan' ? 0 : (mode.projectileSpeed ?? 0);
  if (!(speed > 0)) return base;
  const vx = o.velocity.x * tuning.leadFraction;
  const vy = (o.grounded ? 0 : o.velocity.y) * tuning.leadFraction;
  const vz = o.velocity.z * tuning.leadFraction;
  let t = travelTime(o.eye, base, speed);
  let p = base;
  for (let i = 0; i < 3; i++) {
    p = { x: base.x + vx * t, y: base.y + vy * t, z: base.z + vz * t };
    t = travelTime(o.eye, p, speed);
  }
  if (mode.behavior === 'lob') p.y += 0.5 * LOB_GRAVITY * t * t * tuning.leadFraction;
  return p;
}

export interface TrackInput {
  eye: Readonly<Vec3>;
  point: Readonly<Vec3>;
  tuning: Readonly<CombatTuning>;
  rng: Rng;
  /** Own movement, 0 (still) .. 1 (full ground speed): widens the wander by `MOVE_NOISE` (P47). */
  motion?: number;
  /** Radius the `targetAngle` is computed for; the body by default, the head for headshots. */
  targetRadius?: number;
}

export interface TrackOutput {
  yaw: number;
  pitch: number;
  /** Angle between the view and the exact direction to `point`, rad. */
  error: number;
  /** Angular size of the target at this distance, rad. */
  targetAngle: number;
}

export class AimTracker {
  private yaw = 0;
  private pitch = 0;
  private wanderYaw = 0;
  private wanderPitch = 0;
  private lastExactYaw = 0;
  private lastExactPitch = 0;
  private started = false;

  /** Forget the target; the next `update` starts from the given view. */
  reset(): void {
    this.started = false;
    this.wanderYaw = 0;
    this.wanderPitch = 0;
  }

  get active(): boolean {
    return this.started;
  }

  /** One tick of tracking from the view `yaw` / `pitch` the pawn currently has. */
  update(viewYaw: number, viewPitch: number, input: TrackInput): TrackOutput {
    const { tuning, rng } = input;
    const dt = TICK_DT;
    const d = {
      x: input.point.x - input.eye.x,
      y: input.point.y - input.eye.y,
      z: input.point.z - input.eye.z,
    };
    const dist = Math.hypot(d.x, d.y, d.z);
    const exact = anglesFromDirection(d);

    if (!this.started) {
      this.started = true;
      this.yaw = viewYaw;
      this.pitch = viewPitch;
      this.lastExactYaw = exact.yaw;
      this.lastExactPitch = exact.pitch;
    }

    // How the exact aim moved this tick: widens the wander, and the skill's
    // track fraction feeds it forward so a good shot tracks without lag.
    const movedYaw = wrapAngle(exact.yaw - this.lastExactYaw);
    const movedPitch = exact.pitch - this.lastExactPitch;
    const crossing = Math.hypot(movedYaw, movedPitch);
    this.lastExactYaw = exact.yaw;
    this.lastExactPitch = exact.pitch;

    // Wander: Ornstein–Uhlenbeck with stationary std = aimNoise × crossing × motion factors.
    const motion = Math.max(0, Math.min(1, input.motion ?? 0));
    const sigma =
      tuning.aimNoise * (1 + CROSSING_NOISE * (crossing / dt)) * (1 + MOVE_NOISE * motion);
    const k = tuning.aimRecovery;
    const kick = sigma * Math.sqrt(2 * k * dt);
    this.wanderYaw += -this.wanderYaw * k * dt + rng.nextGaussian() * kick;
    this.wanderPitch += -this.wanderPitch * k * dt + rng.nextGaussian() * kick;

    // Follow the target's motion by the track fraction, then chase what is
    // left of the gap to the wandered goal: first-order convergence under a
    // turn-rate cap. Chasing from the followed view (not the old one) keeps a
    // full follow from overshooting by a tick of motion, and leaves a crossing
    // target at ω rad/s trailing by about ω × (1 − trackFraction) / aimRecovery.
    const goalYaw = exact.yaw + this.wanderYaw;
    const goalPitch = exact.pitch + this.wanderPitch;
    const smooth = 1 - Math.exp(-k * dt);
    const maxStep = tuning.turnRate * dt;
    const ff = tuning.trackFraction;
    const followYaw = movedYaw * ff;
    const followPitch = movedPitch * ff;
    const dy = wrapAngle(goalYaw - (this.yaw + followYaw));
    const dp = goalPitch - (this.pitch + followPitch);
    this.yaw = wrapAngle(this.yaw + clamp(followYaw + dy * smooth, maxStep));
    this.pitch += clamp(followPitch + dp * smooth, maxStep);
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch));

    const view = directionFromAngles(this.yaw, this.pitch);
    const cos = dist > 1e-6 ? (view.x * d.x + view.y * d.y + view.z * d.z) / dist : 1;
    const error = Math.acos(Math.max(-1, Math.min(1, cos)));
    const targetAngle = Math.atan2(input.targetRadius ?? TARGET_RADIUS, Math.max(dist, 0.1));
    return { yaw: this.yaw, pitch: this.pitch, error, targetAngle };
  }
}

function clamp(v: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, v));
}
