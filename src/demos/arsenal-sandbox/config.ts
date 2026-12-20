/**
 * Rules, posts and labels for the arsenal sandbox (P49). Browser-free.
 */
import { WeaponIds, type RulesConfig, type WeaponId } from '../../sim/types';
import { DUMMY_POSTS, type DummyPost } from '../combat-sandbox/dummies';

/**
 * Free play with no limits. Spawn protection is off so a dummy can be shot
 * (or telefragged) the moment it is back at its post. Weapon stay keeps the
 * map's pickups out of the way of the give-all button.
 */
export const ARSENAL_RULES: Readonly<RulesConfig> = Object.freeze({
  fragLimit: 0,
  timeLimit: 0,
  weaponStay: true,
  spawnProtection: 0,
  respawnDelay: 1,
  udamageEnabled: true,
});

/** All eight weapons, in bar order (slot 1–8). */
export const ARSENAL_WEAPONS: readonly WeaponId[] = Object.freeze([...WeaponIds]);

/** The M4 weapons the demo is about (the bot check counts these). */
export const M4_WEAPONS: readonly WeaponId[] = Object.freeze([
  'teleporter',
  'mines',
  'sniper',
  'shockScoped',
  'redeemer',
]);

/** Weapon bar slot (1–8, UT order), as `InputCommand.weapon` and the 1–8 keys use it. */
export function weaponSlot(weapon: WeaponId): number {
  return WeaponIds.indexOf(weapon) + 1;
}

/** Short labels for the touch weapon bar. */
export const WEAPON_LABELS: Readonly<Record<WeaponId, string>> = Object.freeze({
  teleporter: 'XLOC',
  assault: 'RIFLE',
  mines: 'MINES',
  rocket: 'ROCKET',
  sniper: 'SNIPER',
  shock: 'SHOCK',
  shockScoped: 'SCOPED',
  redeemer: 'NUKE',
});

/**
 * Long-range post for the sniper rifle and the scopes: on the floor right of
 * the dryer, about 68 m from the player's start, with a clear line across the
 * room that passes just short of the fast strafer's lane (x 40, z 4..26).
 */
export const SNIPER_POST: DummyPost = Object.freeze({
  name: 'Sniper post',
  kind: 'stationary',
  points: [{ x: 56, y: 0, z: -2 }],
  speed: 0,
  pauseTicks: 0,
});

/** The combat sandbox's five posts plus the long-range one. */
export const ARSENAL_POSTS: readonly DummyPost[] = Object.freeze([...DUMMY_POSTS, SNIPER_POST]);

/**
 * The sparring bot's skill: Skilled (3), the first level that throws the
 * translocator, aims sniper headshots and lays mines (P47, P48), while its
 * aim still leaves a phone player a chance.
 */
export const BOT_SKILL = 3;

/**
 * What the sparring bot carries. With everything it mostly reaches for the
 * instagib scoped shock rifle, so the focused loadouts make it show one M4
 * weapon at a time; each keeps the translocator, which the bot throws to
 * escape a stronger enemy (P48). `off` pauses the bot.
 */
export type BotMode =
  'all' | 'sniper' | 'shockScoped' | 'mines' | 'teleporter' | 'redeemer' | 'off';

export const BOT_MODES: readonly BotMode[] = Object.freeze([
  'all',
  'sniper',
  'shockScoped',
  'mines',
  'teleporter',
  'redeemer',
  'off',
]);

export const BOT_LOADOUTS: Readonly<Record<Exclude<BotMode, 'off'>, readonly WeaponId[]>> =
  Object.freeze({
    all: ARSENAL_WEAPONS,
    sniper: ['teleporter', 'sniper'],
    shockScoped: ['teleporter', 'shockScoped'],
    mines: ['teleporter', 'mines'],
    // The rifle is what it holds while it walks; escapes need a stronger enemy, which you are.
    teleporter: ['teleporter', 'assault'],
    redeemer: ['teleporter', 'redeemer'],
  });

/** Button label for each bot mode. */
export const BOT_MODE_LABELS: Readonly<Record<BotMode, string>> = Object.freeze({
  all: 'BOT: ALL',
  sniper: 'BOT: SNIPER',
  shockScoped: 'BOT: SCOPED',
  mines: 'BOT: MINES',
  teleporter: 'BOT: XLOC',
  redeemer: 'BOT: NUKE',
  off: 'BOT: OFF',
});

/** The bot's ammo is topped up this often, s (it has endless ammo, a warhead included). */
export const BOT_REFILL_SECONDS = 4;
