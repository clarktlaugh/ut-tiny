/** Rules and small helpers for the combat sandbox (P32). Browser-free. */
import { WeaponIds, type RulesConfig, type WeaponId } from '../../sim/types';

/**
 * Free play with no limits. Spawn protection is off so a dummy can be shot
 * the moment it is back at its post.
 */
export const SANDBOX_RULES: Readonly<RulesConfig> = Object.freeze({
  fragLimit: 0,
  timeLimit: 0,
  weaponStay: true,
  spawnProtection: 0,
  respawnDelay: 1,
  udamageEnabled: true,
});

/** Weapon bar slot (1–8, UT order), as `InputCommand.weapon` and the 1–8 keys use it. */
export function weaponSlot(weapon: WeaponId): number {
  return WeaponIds.indexOf(weapon) + 1;
}
