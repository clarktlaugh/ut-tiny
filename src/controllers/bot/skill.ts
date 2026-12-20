/**
 * Bot skill levels (docs/DESIGN.md §9): Novice → Godlike, 0–7. The level maps
 * to perception, memory, reaction and which navmesh links the bot may use.
 * Aim error and combat movement come with P22; this packet only reads the
 * fields it needs for navigation and perception.
 */
import type { NavLinkKind } from '../../sim/types';

export const SKILL_NAMES = [
  'Novice',
  'Average',
  'Experienced',
  'Skilled',
  'Adept',
  'Masterful',
  'Inhuman',
  'Godlike',
] as const;

export type SkillLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface SkillProfile {
  level: SkillLevel;
  name: (typeof SKILL_NAMES)[number];
  /** How far the bot can spot an enemy, m. */
  visionRange: number;
  /** Full vision cone, radians (§9: 120°). */
  visionCone: number;
  /** Radius within which weapon fire and footsteps are heard, m. */
  hearingRange: number;
  /** Seconds a last-known position is kept after losing sight (§9: 4). */
  memorySeconds: number;
  /** Seconds between first seeing an enemy and acting on it. */
  reactionSeconds: number;
  /** Whether the bot plans trips around pickup respawn timers. */
  pickupTiming: boolean;
  /** Off-mesh link kinds the bot may path through. */
  allowedLinks: ReadonlySet<NavLinkKind>;
}

/** Clamp any skill number into a level; `undefined` is Average. */
export function clampSkill(skill: number | undefined): SkillLevel {
  if (skill === undefined || !Number.isFinite(skill)) return 2;
  return Math.min(7, Math.max(0, Math.round(skill))) as SkillLevel;
}

/** Vision range at Novice and at Godlike, m (P56). */
export const VISION_RANGE: readonly [number, number] = [90, 110];
/** Hearing radius at Novice and at Godlike, m (P56). */
export const HEARING_RANGE: readonly [number, number] = [65, 85];

/** Linear from `range[0]` at Novice to `range[1]` at Godlike. */
function byLevel(range: readonly [number, number], level: SkillLevel): number {
  return range[0] + ((range[1] - range[0]) * level) / 7;
}

/**
 * Profile for a skill level. Translocate links come in at Skilled (P48,
 * §9); the path follower also requires the bot to carry the translocator.
 *
 * P56: perception starts high and rises gently. With the old 40 m vision and
 * 25 m hearing a Novice in the laundry room (120 × 100 m) noticed an
 * enemy only once it was close, and spent most of a duel roaming: Novice vs
 * Novice averaged 8–9 frags per 4-minute match. At 90 m vision and 65 m
 * hearing (with the P56 goal fixes) it is about 13. Skill still shows in aim, reaction, links,
 * pickup timing and combat tuning; Godlike keeps its 110 m vision.
 */
export function skillProfile(skill: number | undefined): SkillProfile {
  const level = clampSkill(skill);
  const links = new Set<NavLinkKind>(['pad', 'jump', 'drop']);
  if (level >= 1) links.add('doubleJump');
  if (level >= 3) links.add('translocate');
  return {
    level,
    name: SKILL_NAMES[level],
    visionRange: byLevel(VISION_RANGE, level),
    visionCone: (120 * Math.PI) / 180,
    hearingRange: byLevel(HEARING_RANGE, level),
    memorySeconds: 4,
    reactionSeconds: 0.5 - 0.06 * level,
    pickupTiming: level >= 3,
    allowedLinks: links,
  };
}
