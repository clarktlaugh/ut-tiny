import { describe, expect, it } from 'vitest';
import { HEARING_RANGE, VISION_RANGE, clampSkill, skillProfile } from './skill';

describe('skill profiles', () => {
  it('clamps and rounds into 0–7, defaulting to Average', () => {
    expect(clampSkill(undefined)).toBe(2);
    expect(clampSkill(-3)).toBe(0);
    expect(clampSkill(12)).toBe(7);
    expect(clampSkill(3.4)).toBe(3);
    expect(clampSkill(Number.NaN)).toBe(2);
  });

  it('scales perception with level and allows translocate links from Skilled (P48)', () => {
    const novice = skillProfile(0);
    const godlike = skillProfile(7);
    expect(godlike.visionRange).toBeGreaterThan(novice.visionRange);
    expect(godlike.reactionSeconds).toBeLessThan(novice.reactionSeconds);
    expect(novice.allowedLinks.has('doubleJump')).toBe(false);
    expect(godlike.allowedLinks.has('doubleJump')).toBe(true);
    expect(novice.allowedLinks.has('translocate')).toBe(false);
    expect(skillProfile(2).allowedLinks.has('translocate')).toBe(false);
    expect(skillProfile(3).allowedLinks.has('translocate')).toBe(true);
    expect(godlike.allowedLinks.has('translocate')).toBe(true);
    expect(novice.pickupTiming).toBe(false);
    expect(godlike.pickupTiming).toBe(true);
  });

  it('starts perception high at Novice and raises it with every level (P56)', () => {
    expect(skillProfile(0).visionRange).toBe(VISION_RANGE[0]);
    expect(skillProfile(7).visionRange).toBe(VISION_RANGE[1]);
    expect(skillProfile(0).hearingRange).toBe(HEARING_RANGE[0]);
    expect(skillProfile(7).hearingRange).toBe(HEARING_RANGE[1]);
    // A Novice notices a fight from most of the laundry room (120 × 100 m).
    expect(skillProfile(0).visionRange).toBeGreaterThanOrEqual(80);
    expect(skillProfile(0).hearingRange).toBeGreaterThanOrEqual(60);
    for (let level = 1; level <= 7; level++) {
      const lower = skillProfile(level - 1);
      const p = skillProfile(level);
      expect(p.visionRange).toBeGreaterThan(lower.visionRange);
      expect(p.hearingRange).toBeGreaterThan(lower.hearingRange);
      expect(p.reactionSeconds).toBeLessThan(lower.reactionSeconds);
    }
  });
});
