/**
 * Incoming-projectile detection (docs/DESIGN.md §9: "dodge away from its
 * path"). Pure geometry over the snapshot's projectiles: for each enemy
 * projectile, the time and distance of its closest approach to the pawn,
 * assuming straight flight. Lobbed projectiles arc, so the estimate is rough
 * for them, which suits a reflex anyway.
 */
import type { EntityId, ProjectileState, Vec3 } from '../../../sim/types';

export interface Threat {
  projectile: EntityId;
  /** Seconds until the closest approach. */
  eta: number;
  /** Distance from the pawn center at the closest approach, m. */
  miss: number;
  /** Unit horizontal direction away from the projectile's path. */
  away: Vec3;
}

/** Seconds ahead that count; a rocket covers ~40 m in this time. */
export const THREAT_HORIZON = 1.5;
/** Closest approach that counts as incoming, m (rocket splash is 4.4 m). */
export const THREAT_RADIUS = 3.5;

/** The soonest projectile that will pass within `radius` of `position`. */
export function incomingThreat(
  position: Readonly<Vec3>,
  self: EntityId,
  projectiles: Iterable<Readonly<ProjectileState>>,
  horizon = THREAT_HORIZON,
  radius = THREAT_RADIUS,
): Threat | null {
  let best: Threat | null = null;
  for (const p of projectiles) {
    if (p.owner === self || p.landed) continue;
    const v = p.velocity;
    const speed2 = v.x * v.x + v.y * v.y + v.z * v.z;
    if (speed2 < 1) continue;
    const rx = position.x - p.position.x;
    const ry = position.y - p.position.y;
    const rz = position.z - p.position.z;
    const t = (rx * v.x + ry * v.y + rz * v.z) / speed2;
    if (t < 0 || t > horizon) continue;
    const cx = p.position.x + v.x * t;
    const cy = p.position.y + v.y * t;
    const cz = p.position.z + v.z * t;
    const miss = Math.hypot(position.x - cx, position.y - cy, position.z - cz);
    if (miss > radius) continue;
    if (best && best.eta <= t) continue;
    best = { projectile: p.id, eta: t, miss, away: awayFrom(position, { x: cx, y: cy, z: cz }, v) };
  }
  return best;
}

/** Horizontal unit vector from the closest-approach point to the pawn, or across the path. */
function awayFrom(position: Readonly<Vec3>, closest: Readonly<Vec3>, v: Readonly<Vec3>): Vec3 {
  let ax = position.x - closest.x;
  let az = position.z - closest.z;
  let len = Math.hypot(ax, az);
  if (len < 0.3) {
    // Dead on: step across the path, to the projectile's right.
    ax = -v.z;
    az = v.x;
    len = Math.hypot(ax, az);
    if (len < 1e-6) return { x: 1, y: 0, z: 0 };
  }
  return { x: ax / len, y: 0, z: az / len };
}
