/**
 * Weapon choice (docs/DESIGN.md §9): a range × weapon table with a bias
 * toward whatever has ammo. Each owned weapon scores `power × rangeFit ×
 * ammo factor`; the bot switches when another weapon beats the one in hand
 * by a margin, so it does not flicker between two near-equal choices as the
 * distance drifts across a boundary.
 */
import type { WeaponTable } from '../../../sim/inventory';
import { ammoOf, hasAmmo } from '../../../sim/inventory';
import type { PawnState, WeaponId } from '../../../sim/types';
import { WEAPON_RANGES, rangeFit } from './tuning';

/** A challenger must score this much more than the held weapon to be worth a switch. */
export const SWITCH_MARGIN = 1.15;
/** Ammo for fewer shots than this discounts a weapon. */
export const LOW_AMMO_SHOTS = 3;
export const LOW_AMMO_FACTOR = 0.6;

/** Value of `weapon` for `pawn` at `dist`, 0 when unusable there. */
export function weaponScore(
  pawn: Readonly<PawnState>,
  weapon: WeaponId,
  dist: number,
  weapons: WeaponTable,
): number {
  const range = WEAPON_RANGES[weapon];
  if (!range) return 0;
  if (!hasAmmo(pawn, weapon, weapons)) return 0;
  const def = weapons[weapon];
  let ammoFactor = 1;
  if (def.ammo) {
    const shots = ammoOf(pawn, weapon, weapons) / Math.max(1, def.primary.ammoPerShot);
    if (shots < LOW_AMMO_SHOTS) ammoFactor = LOW_AMMO_FACTOR;
  }
  return range.power * rangeFit(range, dist) * ammoFactor;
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
): WeaponId | null {
  const held = pawn.pendingWeapon ?? pawn.weapon;
  const heldScore = held ? weaponScore(pawn, held, dist, weapons) : 0;
  let best: WeaponId | null = held && heldScore > 0 ? held : null;
  let bestScore = heldScore > 0 ? heldScore * margin : 0;
  for (const id of pawn.owned) {
    if (id === held) continue;
    const s = weaponScore(pawn, id, dist, weapons);
    if (s > bestScore) {
      bestScore = s;
      best = id;
    }
  }
  return best;
}
