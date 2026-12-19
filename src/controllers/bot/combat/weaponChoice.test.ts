import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../../data/weapons';
import { chooseWeapon, weaponScore } from './weaponChoice';
import { fakePawn } from './testing';
import { idleWeaponSlot } from './controller';

const arsenal = fakePawn(
  1,
  { x: 0, y: 0.9, z: 0 },
  {
    owned: ['teleporter', 'assault', 'rocket', 'sniper', 'shock', 'redeemer'],
    ammo: { assault: 100, rocket: 12, sniper: 20, redeemer: 1 },
    weapon: 'assault',
  },
);

describe('weapon choice', () => {
  it('prefers rockets close, the shock rifle mid, and never the translocator', () => {
    expect(chooseWeapon(arsenal, 10, WEAPONS)).toBe('rocket');
    expect(chooseWeapon(arsenal, 25, WEAPONS)).toBe('shock');
    expect(chooseWeapon(arsenal, 80, WEAPONS)).toBe('shock');
    expect(weaponScore(arsenal, 'teleporter', 10, WEAPONS)).toBe(0);
  });

  it('never picks the Redeemer inside its own blast', () => {
    for (const d of [5, 20, 40, 50]) expect(weaponScore(arsenal, 'redeemer', d, WEAPONS)).toBe(0);
    expect(weaponScore(arsenal, 'redeemer', 70, WEAPONS)).toBeGreaterThan(0);
  });

  it('keeps the held weapon unless another clearly beats it', () => {
    const holding = { ...arsenal, weapon: 'shock' as const };
    // 15 m: both fit; rockets do not beat the held shock rifle by the margin.
    expect(chooseWeapon(holding, 15, WEAPONS)).toBe('shock');
    expect(chooseWeapon(holding, 6, WEAPONS)).toBe('rocket');
  });

  it('is biased toward whatever has ammo', () => {
    const dry = {
      ...arsenal,
      owned: ['teleporter', 'assault', 'rocket'] as const,
      ammo: { assault: 100, rocket: 0 },
      weapon: 'rocket' as const,
    };
    expect(chooseWeapon({ ...dry, owned: [...dry.owned] }, 10, WEAPONS)).toBe('assault');
    const low = { ...dry, owned: [...dry.owned], ammo: { assault: 100, rocket: 2 } };
    expect(weaponScore(low, 'rocket', 10, WEAPONS)).toBeLessThan(
      weaponScore({ ...low, ammo: { assault: 100, rocket: 12 } }, 'rocket', 10, WEAPONS),
    );
  });

  it('returns null with nothing usable and the idle slot drops the Redeemer', () => {
    const empty = fakePawn(
      1,
      { x: 0, y: 0.9, z: 0 },
      {
        owned: ['teleporter'],
        ammo: {},
        weapon: 'teleporter',
      },
    );
    expect(chooseWeapon(empty, 10, WEAPONS)).toBeNull();
    expect(idleWeaponSlot(empty, WEAPONS)).toBe(0);
    expect(idleWeaponSlot({ ...arsenal, weapon: 'redeemer' }, WEAPONS)).toBe(WEAPONS.shock.slot);
    expect(idleWeaponSlot({ ...arsenal, weapon: 'shock' }, WEAPONS)).toBe(0);
  });
});
