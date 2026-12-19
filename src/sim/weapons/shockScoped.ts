/**
 * Scoped Super Shock Rifle (docs/DESIGN.md §5, slot 7).
 *
 * The primary is the same instagib `hitscan` beam as the Super Shock Rifle
 * (`WEAPONS.shockScoped.primary` is the shared beam row: 1000 damage, 0.75 s
 * between shots, no ammo), so the generic path fires it. The alt fire is the
 * scope, `zoom: { min: 2, max: 6 }`, with exactly the sniper's behavior:
 * hold alt to zoom in, wheel to step, a switch, death or respawn resets it,
 * and moving while zoomed sways the shot. This module reuses the sniper's
 * scope hooks, which read the range from the weapon row, so only the id and
 * the range differ.
 */
import type { WeaponModule } from './core';
import { SNIPER_MODULE } from './sniper';

export const SHOCK_SCOPED_MODULE: WeaponModule = {
  id: 'shockScoped',
  update: SNIPER_MODULE.update,
  fire: SNIPER_MODULE.fire,
};
