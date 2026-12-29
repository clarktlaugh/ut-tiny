/**
 * Scripted routes for a layout demo (P31, shared by P99): what a map's
 * `routes.ts` lists. Each route says where to stand to try it, what to do,
 * and carries a script (`routeDriver.ts` steps) that does it headlessly, so
 * the map's `routes.test.ts` can prove it with `routeRunner.ts`.
 */
import type { DamageType, PickupType, Pose, Vec3 } from '../../sim/types';
import type { RouteStep } from './routeDriver';

/** Facing constants: poses face −Z at yaw 0, yaw −π/2 faces +X, yaw π faces +Z. */
export const FACE_NEG_Z = 0;
export const FACE_POS_X = -Math.PI / 2;
export const FACE_POS_Z = Math.PI;
export const FACE_NEG_X = Math.PI / 2;

/** What a scripted run must show. */
export interface RouteExpect {
  /** Stand within `radius` (horizontal) of `near` with feet at `feetY` ± 0.6 m. */
  arrive?: { near: Vec3; radius: number; feetY: number };
  alive: boolean;
  /** No `fall` damage along the way (pad landings and short drops). */
  noFallDamage?: boolean;
  /** The run ends with this death. */
  death?: { damageType: DamageType; message?: string };
  /** A `dodge` event with `wall: true`. */
  wallDodge?: boolean;
  /** A `jump` event with `double: true`. */
  doubleJump?: boolean;
  /** A `jumpPad` event. */
  jumpPad?: boolean;
  /** A `pickupTaken` of this type. */
  pickup?: PickupType;
  /** `damage` events of this type were dealt. */
  hurtBy?: DamageType;
  /** `world.inWater(pawn)` at the end. */
  inWater?: boolean;
}

export type RouteGroup = 'route' | 'hazard';

export interface RouteDef {
  /** `R1`, `R4`, `H2`. */
  readonly id: string;
  readonly group: RouteGroup;
  readonly title: string;
  /** Where to stand to try it: feet on the surface, facing the first move. */
  readonly start: Pose;
  /** One line for the teleport panel. */
  readonly howTo: string;
  /** The headless script. */
  readonly steps: readonly RouteStep[];
  readonly expect: RouteExpect;
}

export function findRoute(routes: readonly RouteDef[], id: string): RouteDef | undefined {
  return routes.find((r) => r.id === id);
}
