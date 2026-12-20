/**
 * Combat tuning per skill level and per weapon (docs/DESIGN.md §9 "Combat",
 * "Skill levels").
 *
 * Three anchor levels are tuned by hand (Novice, Adept, Godlike); the other
 * five levels interpolate between them, so the whole 0–7 slider works while
 * only three points need judgment. Everything here is data: the behavior in
 * `skilledCombat.ts` reads it and never hard-codes a number of its own.
 */
import type { WeaponId } from '../../../sim/types';
import { clampSkill, type SkillLevel } from '../skill';

export interface CombatTuning {
  level: SkillLevel;
  /**
   * Standard deviation of the aim wander at rest, rad. The wander is a
   * smooth random walk pulled back toward the true aim, so shots scatter the
   * way a hand does, not like per-shot noise.
   */
  aimNoise: number;
  /** How fast the wander decays and the aim converges on the target, 1/s. */
  aimRecovery: number;
  /** Fastest the view turns while tracking, rad/s. */
  turnRate: number;
  /** Fraction of the exact projectile lead applied, 0..1. */
  leadFraction: number;
  /**
   * Fraction of the target's angular motion the hand follows each tick, 0..1
   * (P50). What is left over is chased at `aimRecovery`, so a target crossing
   * the view at ω rad/s trails by about ω × (1 − trackFraction) / aimRecovery.
   * Separate from `leadFraction`: following what you see is easier than
   * leading a projectile.
   */
  trackFraction: number;
  /** Fire once the aim is within this many target radii of the aim point. */
  fireTolerance: number;
  /** ...or within this absolute angle, rad: how freely a poor shot sprays. */
  fireSlack: number;
  /** Assault rifle fire comes in bursts so the spread heat stays down. */
  bursts: boolean;
  /** Rockets at grounded targets go at the feet (splash is forgiving). */
  aimAtFeet: boolean;
  /** Loads several rockets for a salvo when the target is far and steady. */
  loadsRockets: boolean;
  /** Probability a strafe flip comes with a dodge. */
  dodgeChance: number;
  /** Hops per second while strafing. */
  jumpRate: number;
  /** Probability an incoming projectile is dodged. */
  evadeChance: number;
  /** Seconds to notice an incoming projectile. */
  evadeReaction: number;
  /** Strafe direction flips after a random time in this window, s (§9: 0.5–1.5). */
  strafeMin: number;
  strafeMax: number;
  /** How firmly the bot keeps the weapon's preferred range ring, 0..1. */
  rangeDiscipline: number;
  /** Aims headshot weapons at the head when the scatter at that distance allows it (P47). */
  headshots: boolean;
  /**
   * Seconds a precision weapon waits for a clean shot (aim inside the head,
   * or the body for weapons without headshots) before settling for the body.
   */
  patience: number;
  /** Stands still (and zooms a scoped weapon) for long shots with precision weapons. */
  settles: boolean;
  /** Longest a settle lasts before the bot strafes again, s. */
  settleSeconds: number;
  /** Lays mines at chokepoints and tosses them at pursuers. */
  laysMines: boolean;
  /** Mines laid per chokepoint visit. */
  minesPerSpot: number;
}

/** The three hand-tuned levels; everything else is interpolated. */
export const COMBAT_ANCHORS: Readonly<Record<'novice' | 'adept' | 'godlike', CombatTuning>> =
  Object.freeze({
    novice: {
      level: 0,
      aimNoise: 0.04,
      aimRecovery: 3.5,
      turnRate: 3,
      leadFraction: 0.5,
      trackFraction: 0.85,
      fireTolerance: 2.5,
      fireSlack: 0.04,
      bursts: false,
      aimAtFeet: false,
      loadsRockets: false,
      dodgeChance: 0,
      jumpRate: 0.05,
      evadeChance: 0,
      evadeReaction: 0.6,
      strafeMin: 0.8,
      strafeMax: 1.5,
      rangeDiscipline: 0.2,
      headshots: false,
      patience: 0,
      settles: false,
      settleSeconds: 0,
      laysMines: false,
      minesPerSpot: 0,
    },
    adept: {
      level: 4,
      aimNoise: 0.035,
      aimRecovery: 4,
      turnRate: 9,
      leadFraction: 0.8,
      trackFraction: 0.92,
      fireTolerance: 2,
      fireSlack: 0.03,
      bursts: true,
      aimAtFeet: true,
      loadsRockets: true,
      dodgeChance: 0.35,
      jumpRate: 0.2,
      evadeChance: 0.5,
      evadeReaction: 0.3,
      strafeMin: 0.5,
      strafeMax: 1.2,
      rangeDiscipline: 0.7,
      headshots: true,
      patience: 0.6,
      settles: true,
      settleSeconds: 1.5,
      laysMines: true,
      minesPerSpot: 1,
    },
    godlike: {
      level: 7,
      aimNoise: 0.008,
      aimRecovery: 12,
      turnRate: 24,
      leadFraction: 1,
      trackFraction: 1,
      fireTolerance: 1.2,
      fireSlack: 0.005,
      bursts: true,
      aimAtFeet: true,
      loadsRockets: true,
      dodgeChance: 0.7,
      jumpRate: 0.35,
      evadeChance: 0.85,
      evadeReaction: 0.15,
      strafeMin: 0.4,
      strafeMax: 1,
      rangeDiscipline: 1,
      headshots: true,
      patience: 1.2,
      settles: true,
      settleSeconds: 2.5,
      laysMines: true,
      minesPerSpot: 2,
    },
  });

const NUMERIC_KEYS = [
  'aimNoise',
  'aimRecovery',
  'turnRate',
  'leadFraction',
  'trackFraction',
  'fireTolerance',
  'fireSlack',
  'dodgeChance',
  'jumpRate',
  'evadeChance',
  'evadeReaction',
  'strafeMin',
  'strafeMax',
  'rangeDiscipline',
  'patience',
  'settleSeconds',
] as const;

/** Skill level from which the M4 tactics apply: head aim, settling, mine laying (P47). */
export const TACTICS_LEVEL = 3;

const cache = new Map<SkillLevel, CombatTuning>();

/** Tuning for a skill level: anchors as tuned, the rest linearly interpolated. */
export function combatTuning(skill: number | undefined): CombatTuning {
  const level = clampSkill(skill);
  const cached = cache.get(level);
  if (cached) return cached;
  const { novice, adept, godlike } = COMBAT_ANCHORS;
  const [lo, hi] = level <= adept.level ? [novice, adept] : [adept, godlike];
  const t = (level - lo.level) / (hi.level - lo.level);
  const out: CombatTuning = {
    ...lo,
    level,
    bursts: level >= 3,
    aimAtFeet: level >= 2,
    loadsRockets: level >= 3,
    headshots: level >= TACTICS_LEVEL,
    settles: level >= TACTICS_LEVEL,
    laysMines: level >= TACTICS_LEVEL,
    minesPerSpot: level >= 6 ? 2 : level >= TACTICS_LEVEL ? 1 : 0,
  };
  for (const key of NUMERIC_KEYS) out[key] = t === 1 ? hi[key] : lo[key] + (hi[key] - lo[key]) * t;
  cache.set(level, out);
  return out;
}

/** Preferred distances for a weapon, m (§9: rockets close/mid, snipers long, instagib any). */
export interface WeaponRange {
  /** The ring the bot tries to hold. */
  min: number;
  max: number;
  /** No fire beyond this. */
  engage: number;
  /** No fire inside this: own splash. */
  safe: number;
  /** Relative value at its best distance, 0..1; weapon choice multiplies by range fit and ammo. */
  power: number;
  /**
   * A precision weapon (P47): slow, exact shots. The bot waits for a clean
   * aim, settles for long shots, and its own movement widens the aim wander.
   */
  precision?: boolean;
}

/** Per-weapon ranges; null marks a weapon with no combat use (the translocator). */
export const WEAPON_RANGES: Readonly<Record<WeaponId, Readonly<WeaponRange> | null>> =
  Object.freeze({
    teleporter: null,
    assault: { min: 8, max: 18, engage: 60, safe: 0, power: 0.35 },
    mines: { min: 6, max: 12, engage: 20, safe: 5, power: 0.3 },
    rocket: { min: 7, max: 16, engage: 38, safe: 4.4, power: 0.9 },
    /** Long range, patient (P47): the ring starts where rockets stop fitting. */
    sniper: { min: 20, max: 55, engage: 150, safe: 0, power: 0.6, precision: true },
    shock: { min: 14, max: 40, engage: 120, safe: 0, power: 1 },
    /** Same beam, longer ring: at distance it beats the plain shock rifle. */
    shockScoped: { min: 18, max: 60, engage: 150, safe: 0, power: 1, precision: true },
    /**
     * Far targets or clusters only (§9, P47). `safe` is the floor; the real
     * safe distance comes from the shooter's health (`redeemerSafeDistance`).
     */
    redeemer: { min: 45, max: 90, engage: 130, safe: 28, power: 0.95 },
  });

/** Bots settle (stand still, scope in) for precision shots beyond this, m. */
export const SETTLE_DISTANCE = 25;
/** Settles are followed by at least this much strafing, s. */
export const SETTLE_REST = 1;
/** The aim wander of a moving bot widens by this factor at full ground speed (precision weapons). */
export const MOVE_NOISE = 1.5;
/** Head aim is tried while the aim scatter at the distance is under this many head heights. */
export const HEADSHOT_SLACK = 1.5;

/** Redeemer rules (§9 "fired at clusters or at targets far away"). */
/** A target at least this far counts as far away, m. */
export const REDEEMER_FAR = 50;
/** This many enemies within `CLUSTER_RADIUS` of the target make a cluster. */
export const REDEEMER_CLUSTER = 2;
export const CLUSTER_RADIUS = 15;
/** Own splash the shooter accepts, as a fraction of health + shield. */
export const REDEEMER_RISK = 0.35;

/**
 * How well a distance suits a weapon, 0..1: 1 inside the ring, fading to
 * `FAR_FIT` at the engage limit and to 0 at the safe distance.
 */
export const FAR_FIT = 0.3;
export const NEAR_FIT = 0.1;

export function rangeFit(range: Readonly<WeaponRange>, dist: number): number {
  if (dist <= range.safe) return 0;
  if (dist < range.min) {
    const span = range.min - range.safe;
    return span <= 0 ? 1 : NEAR_FIT + (1 - NEAR_FIT) * ((dist - range.safe) / span);
  }
  if (dist <= range.max) return 1;
  if (dist >= range.engage) return 0;
  const span = range.engage - range.max;
  return span <= 0 ? 0 : 1 - (1 - FAR_FIT) * ((dist - range.max) / span);
}
