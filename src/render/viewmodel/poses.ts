/**
 * State poses for the view model (docs/DESIGN.md §5.1, §8.3): offsets from
 * `WEAPON_REST` that the held weapon blends into for a weapon state, on top of
 * the bob/sway from `ViewModelMotion`. Pure and DOM-free.
 *
 * - **Hold pose** (per weapon, always on): how the weapon sits at rest. The
 *   translocator's hold pose is the disc-in-hand pose: tilted to present the
 *   disc riding in its cradle.
 * - **Scope-in** (sniper, scoped shock): the sim snaps `PawnState.zoom` from 1
 *   to the zoom minimum, so the view model animates the raise itself: the
 *   weapon comes up and in until the scope axis sits on the screen center,
 *   then hides while the scope overlay takes over. Unzooming plays it back.
 * - **Disc out** (translocator): with the disc thrown, the empty launcher
 *   drops a little and tips down, and the link light shows.
 *
 * Offsets use view-model camera space like `MotionOffset`: meters (+x right,
 * +y up, +z toward the viewer) and radians (pitch tips the muzzle up, yaw turns
 * it left, roll tilts the top left).
 */
import type { WeaponId } from '../../sim/types';
import type { MotionOffset } from './motion';

export type WeaponPose = Readonly<MotionOffset>;

export const ZERO_POSE: WeaponPose = Object.freeze({ x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 });

/** Resting hold per weapon; unlisted weapons hold at `WEAPON_REST` exactly. */
export const HOLD_POSES: Readonly<Partial<Record<WeaponId, WeaponPose>>> = {
  // Disc in hand: launcher tipped up and rolled in so the disc face reads.
  teleporter: { x: -0.012, y: 0.012, z: 0, pitch: 0.12, yaw: 0.05, roll: 0.16 },
  // Heavy weapons ride a little lower.
  redeemer: { x: 0, y: -0.012, z: 0, pitch: 0, yaw: 0.03, roll: 0 },
};

/**
 * Scope-in pose per scoped weapon, relative to `WEAPON_REST` (0.16, −0.15,
 * −0.36). Each one centers the scope axis horizontally (x = −0.16) and puts it
 * on the camera axis (rest y + offset y + scope height = 0).
 */
export const SCOPE_POSES: Readonly<Partial<Record<WeaponId, WeaponPose>>> = {
  // Scope axis at y = 0.07 in weapon space.
  sniper: { x: -0.16, y: 0.08, z: 0.11, pitch: 0, yaw: 0, roll: 0 },
  // Scope axis at y = 0.08.
  shockScoped: { x: -0.16, y: 0.07, z: 0.11, pitch: 0, yaw: 0, roll: 0 },
};

/** Translocator with its disc out: empty launcher, lowered and tipped down. */
export const DISC_OUT_POSE: WeaponPose = Object.freeze({
  x: 0.004,
  y: -0.012,
  z: 0.01,
  pitch: -0.05,
  yaw: 0.02,
  roll: 0.04,
});

/** Seconds for the scope raise (and the drop back out). */
export const SCOPE_IN_TIME = 0.12;
/** Seconds to blend between disc in hand and disc out. */
export const DISC_POSE_TIME = 0.18;
/** Fraction of bob and sway left when fully scoped in. */
export const SCOPED_MOTION_SCALE = 0.15;

/** Whether `weapon` has a scope-in pose. */
export function hasScopePose(weapon: WeaponId | null): boolean {
  return weapon !== null && SCOPE_POSES[weapon] !== undefined;
}

/** Smoothstep easing for pose blends. */
export function ease(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * The pose for `weapon` with blend weights `scope` and `discOut` (each 0..1,
 * already eased). Writes into `out` and returns it.
 */
export function composePose(
  weapon: WeaponId | null,
  scope: number,
  discOut: number,
  out: MotionOffset = { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 },
): MotionOffset {
  const hold = (weapon && HOLD_POSES[weapon]) || ZERO_POSE;
  const scoped = (weapon && SCOPE_POSES[weapon]) || hold;
  const s = weapon && SCOPE_POSES[weapon] ? scope : 0;
  const d = weapon === 'teleporter' ? discOut : 0;
  for (const k of ['x', 'y', 'z', 'pitch', 'yaw', 'roll'] as const) {
    // Scope replaces the hold; disc-out replaces the disc-in-hand hold.
    const base = hold[k] + (scoped[k] - hold[k]) * s;
    out[k] = base + (DISC_OUT_POSE[k] - hold[k]) * d;
  }
  return out;
}

/** Moves `value` toward `target` at 1 / `time` per second. */
export function stepBlend(value: number, target: number, time: number, dt: number): number {
  if (!(time > 0)) return target;
  const step = Math.max(0, dt) / time;
  return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
}
