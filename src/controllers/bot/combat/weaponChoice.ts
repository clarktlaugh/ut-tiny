/**
 * Weapon choice (docs/DESIGN.md §9): a range × weapon table with a bias
 * toward whatever has ammo. Each owned weapon scores `power × rangeFit ×
 * ammo factor`; the bot switches when another weapon beats the one in hand
 * by a margin, so it does not flicker between two near-equal choices as the
 * distance drifts across a boundary.
 *
 * P47 adds the situation (`ChoiceContext`): the Redeemer only counts at far
 * targets or clusters and never inside the blast the shooter's own health
 * cannot take (`redeemerSafeDistance`); mines count for much more while the
 * bot retreats, so it tosses them at whoever follows.
 *
 * P82: below `TACTICS_LEVEL` precision weapons (sniper, scoped shock) score
 * at `UNSKILLED_PRECISION_FACTOR` of their power, matching the pickup rating
 * (P78): those bots never settle or scope, so a Novice holding the scoped
 * shock fights worse than with the plain one or rockets.
 */
import type { WeaponTable } from '../../../sim/inventory';
import { ammoOf, hasAmmo } from '../../../sim/inventory';
import { PAWN_STATS, type PawnState, type WeaponId } from '../../../sim/types';
import {
  REDEEMER_CLUSTER,
  REDEEMER_FAR,
  REDEEMER_RISK,
  TACTICS_LEVEL,
  WEAPON_RANGES,
  rangeFit,
  type WeaponRange,
} from './tuning';

/** A challenger must score this much more than the held weapon to be worth a switch. */
export const SWITCH_MARGIN = 1.15;
/** Ammo for fewer shots than this discounts a weapon. */
export const LOW_AMMO_SHOTS = 3;
export const LOW_AMMO_FACTOR = 0.6;
/** Mines score this much more while retreating: a trail for the pursuer. */
export const RETREAT_MINES_BOOST = 4;

/** Below `TACTICS_LEVEL` a precision weapon's score is scaled by this (P82). */
export const UNSKILLED_PRECISION_FACTOR = 0.5;

/** What the bot knows beyond the distance when it picks a weapon. */
export interface ChoiceContext {
  /** The bot's skill level; precision weapons count less below `TACTICS_LEVEL` (P82). */
  level?: number;
  /** Enemies within `CLUSTER_RADIUS` of the target, the target included (1 when unknown). */
  cluster?: number;
  /** The bot is falling back to a pickup (goal `retreat`). */
  retreating?: boolean;
}

/**
 * Closest the shooter may stand to the warhead's blast center, m: where its
 * own splash (halved, §5) costs at most `REDEEMER_RISK` of health + shield,
 * never under the table's floor nor over the blast radius.
 */
export function redeemerSafeDistance(
  pawn: Readonly<Pick<PawnState, 'health' | 'shield'>>,
  weapons: WeaponTable,
): number {
  const mode = weapons.redeemer.primary;
  const radius = mode.splashRadius ?? 0;
  const damage = (mode.splashDamage ?? mode.damage) * PAWN_STATS.selfDamageScale;
  const floor = WEAPON_RANGES.redeemer?.safe ?? 0;
  if (!(radius > 0) || !(damage > 0)) return floor;
  const budget = (pawn.health + pawn.shield) * REDEEMER_RISK;
  const safe = radius * (1 - budget / damage);
  return Math.min(radius, Math.max(floor, safe));
}

/**
 * Whether a Redeemer shot at a target `dist` away is on (§9): far enough that
 * the shooter survives, and either far away or at a cluster.
 */
export function redeemerShot(
  pawn: Readonly<Pick<PawnState, 'health' | 'shield'>>,
  dist: number,
  weapons: WeaponTable,
  cluster = 1,
): boolean {
  if (dist <= redeemerSafeDistance(pawn, weapons)) return false;
  return dist >= REDEEMER_FAR || cluster >= REDEEMER_CLUSTER;
}

/** The table's range for `weapon`, with the Redeemer's safe distance set for `pawn`. */
export function effectiveRange(
  pawn: Readonly<PawnState>,
  weapon: WeaponId,
  weapons: WeaponTable,
): Readonly<WeaponRange> | null {
  const range = WEAPON_RANGES[weapon];
  if (!range) return null;
  if (weapon !== 'redeemer') return range;
  return { ...range, safe: Math.max(range.safe, redeemerSafeDistance(pawn, weapons)) };
}

/** Value of `weapon` for `pawn` at `dist`, 0 when unusable there. */
export function weaponScore(
  pawn: Readonly<PawnState>,
  weapon: WeaponId,
  dist: number,
  weapons: WeaponTable,
  ctx: ChoiceContext = {},
): number {
  const range = effectiveRange(pawn, weapon, weapons);
  if (!range) return 0;
  if (!hasAmmo(pawn, weapon, weapons)) return 0;
  if (weapon === 'redeemer' && !redeemerShot(pawn, dist, weapons, ctx.cluster)) return 0;
  const def = weapons[weapon];
  let ammoFactor = 1;
  if (def.ammo && weapon !== 'redeemer') {
    const shots = ammoOf(pawn, weapon, weapons) / Math.max(1, def.primary.ammoPerShot);
    if (shots < LOW_AMMO_SHOTS) ammoFactor = LOW_AMMO_FACTOR;
  }
  const boost = weapon === 'mines' && ctx.retreating ? RETREAT_MINES_BOOST : 1;
  const skill =
    range.precision && ctx.level !== undefined && ctx.level < TACTICS_LEVEL
      ? UNSKILLED_PRECISION_FACTOR
      : 1;
  return range.power * rangeFit(range, dist) * ammoFactor * boost * skill;
}

/**
 * The weapon to hold at `dist`: the current one unless another clearly beats
 * it. Returns null when nothing owned is usable.
 */
export function chooseWeapon(
  pawn: Readonly<PawnState>,
  dist: number,
  weapons: WeaponTable,
  margin = SWITCH_MARGIN,
  ctx: ChoiceContext = {},
): WeaponId | null {
  const held = pawn.pendingWeapon ?? pawn.weapon;
  const heldScore = held ? weaponScore(pawn, held, dist, weapons, ctx) : 0;
  let best: WeaponId | null = held && heldScore > 0 ? held : null;
  let bestScore = heldScore > 0 ? heldScore * margin : 0;
  for (const id of pawn.owned) {
    if (id === held) continue;
    const s = weaponScore(pawn, id, dist, weapons, ctx);
    if (s > bestScore) {
      bestScore = s;
      best = id;
    }
  }
  return best;
}
