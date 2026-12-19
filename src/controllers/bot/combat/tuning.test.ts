import { describe, expect, it } from 'vitest';
import { WeaponIds } from '../../../sim/types';
import { COMBAT_ANCHORS, WEAPON_RANGES, combatTuning, rangeFit } from './tuning';

describe('combat tuning', () => {
  it('returns the anchors exactly and interpolates monotonically between them', () => {
    expect(combatTuning(0)).toMatchObject(COMBAT_ANCHORS.novice);
    expect(combatTuning(4)).toMatchObject(COMBAT_ANCHORS.adept);
    expect(combatTuning(7)).toMatchObject(COMBAT_ANCHORS.godlike);
    for (let level = 1; level <= 7; level++) {
      const lo = combatTuning(level - 1);
      const hi = combatTuning(level);
      expect(hi.aimNoise).toBeLessThan(lo.aimNoise);
      expect(hi.turnRate).toBeGreaterThan(lo.turnRate);
      expect(hi.fireTolerance).toBeLessThan(lo.fireTolerance);
      expect(hi.leadFraction).toBeGreaterThanOrEqual(lo.leadFraction);
      expect(hi.dodgeChance).toBeGreaterThanOrEqual(lo.dodgeChance);
      expect(hi.evadeChance).toBeGreaterThanOrEqual(lo.evadeChance);
    }
  });

  it('clamps and defaults the skill like the navigation profile', () => {
    expect(combatTuning(undefined).level).toBe(2);
    expect(combatTuning(-3).level).toBe(0);
    expect(combatTuning(42).level).toBe(7);
    expect(combatTuning(2.4).level).toBe(2);
  });

  it('has a range row for every weapon; only the translocator has none', () => {
    for (const id of WeaponIds) {
      const r = WEAPON_RANGES[id];
      if (id === 'teleporter') {
        expect(r).toBeNull();
        continue;
      }
      expect(r).not.toBeNull();
      expect(r!.safe).toBeLessThanOrEqual(r!.min);
      expect(r!.min).toBeLessThanOrEqual(r!.max);
      expect(r!.max).toBeLessThanOrEqual(r!.engage);
    }
    // §9: rockets close/mid, snipers long, instagib any.
    expect(WEAPON_RANGES.rocket!.max).toBeLessThan(WEAPON_RANGES.sniper!.min + 1);
    expect(WEAPON_RANGES.shock!.engage).toBeGreaterThanOrEqual(100);
    // The Redeemer is never fired inside its own blast.
    expect(WEAPON_RANGES.redeemer!.safe).toBeGreaterThan(50);
  });

  it('rangeFit is 1 in the ring, fades outside it and is 0 inside the safe radius', () => {
    const r = WEAPON_RANGES.rocket!;
    expect(rangeFit(r, 10)).toBe(1);
    expect(rangeFit(r, r.min)).toBe(1);
    expect(rangeFit(r, r.max)).toBe(1);
    expect(rangeFit(r, 2)).toBe(0);
    expect(rangeFit(r, 6)).toBeGreaterThan(0);
    expect(rangeFit(r, 6)).toBeLessThan(1);
    expect(rangeFit(r, 30)).toBeGreaterThan(rangeFit(r, 36));
    expect(rangeFit(r, r.engage)).toBe(0);
    expect(rangeFit(r, 100)).toBe(0);
  });
});
