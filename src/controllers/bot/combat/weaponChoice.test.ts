import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../../data/weapons';
import { PAWN_STATS } from '../../../sim/types';
import {
  RETREAT_MINES_BOOST,
  UNSKILLED_PRECISION_FACTOR,
  chooseWeapon,
  redeemerSafeDistance,
  redeemerShot,
  weaponScore,
} from './weaponChoice';
import { fakePawn } from './testing';
import { idleWeaponSlot } from './controller';
import { REDEEMER_FAR, REDEEMER_RISK, TACTICS_LEVEL, WEAPON_RANGES } from './tuning';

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
  it('prefers rockets close, the shock rifle mid, the Redeemer far, never the translocator', () => {
    expect(chooseWeapon(arsenal, 10, WEAPONS)).toBe('rocket');
    expect(chooseWeapon(arsenal, 25, WEAPONS)).toBe('shock');
    expect(chooseWeapon(arsenal, 45, WEAPONS)).toBe('shock');
    expect(chooseWeapon(arsenal, 80, WEAPONS)).toBe('redeemer');
    expect(weaponScore(arsenal, 'teleporter', 10, WEAPONS)).toBe(0);
  });

  it('follows the range table: sniper long, scoped shock over plain shock at distance', () => {
    const noShock = {
      ...arsenal,
      owned: ['teleporter', 'assault', 'rocket', 'sniper'] as const,
    };
    const pawn = { ...noShock, owned: [...noShock.owned] };
    expect(chooseWeapon(pawn, 10, WEAPONS)).toBe('rocket');
    expect(chooseWeapon(pawn, 30, WEAPONS)).toBe('sniper');
    expect(chooseWeapon(pawn, 100, WEAPONS)).toBe('sniper');
    const bothShocks = fakePawn(
      1,
      { x: 0, y: 0.9, z: 0 },
      { owned: ['shock', 'shockScoped'], ammo: {}, weapon: 'shock' },
    );
    // Inside both rings the held one stays; past the plain ring the scope wins.
    expect(chooseWeapon(bothShocks, 30, WEAPONS)).toBe('shock');
    expect(chooseWeapon(bothShocks, 60, WEAPONS)).toBe('shockScoped');
    expect(chooseWeapon({ ...bothShocks, weapon: 'shockScoped' }, 30, WEAPONS)).toBe('shockScoped');
  });

  it('keeps the Redeemer for far targets or clusters outside its own safe distance', () => {
    // 1v1 at 100 hp: safe distance about 36 m, far from 50 m.
    const safe = redeemerSafeDistance(arsenal, WEAPONS);
    const blast = WEAPONS.redeemer.primary;
    const selfDamage =
      (blast.splashDamage ?? 0) *
      PAWN_STATS.selfDamageScale *
      (1 - safe / (blast.splashRadius ?? 1));
    expect(selfDamage).toBeCloseTo(100 * REDEEMER_RISK, 5);
    expect(safe).toBeGreaterThan(WEAPON_RANGES.redeemer!.safe);
    for (const d of [5, 20, 40]) expect(weaponScore(arsenal, 'redeemer', d, WEAPONS)).toBe(0);
    expect(weaponScore(arsenal, 'redeemer', REDEEMER_FAR, WEAPONS)).toBeGreaterThan(0);
    expect(weaponScore(arsenal, 'redeemer', 70, WEAPONS)).toBeGreaterThan(0);
    // A cluster allows a nearer shot, but never inside the safe distance.
    expect(weaponScore(arsenal, 'redeemer', 40, WEAPONS, { cluster: 2 })).toBeGreaterThan(0);
    expect(weaponScore(arsenal, 'redeemer', 30, WEAPONS, { cluster: 3 })).toBe(0);
    expect(redeemerShot(arsenal, 40, WEAPONS, 2)).toBe(true);
    expect(redeemerShot(arsenal, 40, WEAPONS, 1)).toBe(false);
    // Shield buys a closer shot, down to the table's floor.
    const tank = { ...arsenal, shield: 150 };
    expect(redeemerSafeDistance(tank, WEAPONS)).toBe(WEAPON_RANGES.redeemer!.safe);
    expect(redeemerShot(tank, 30, WEAPONS, 2)).toBe(true);
    // Hurt, it needs more room.
    expect(redeemerSafeDistance({ ...arsenal, health: 30 }, WEAPONS)).toBeGreaterThan(safe);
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

  it('tosses mines at a pursuer while retreating, not otherwise', () => {
    const miner = fakePawn(
      1,
      { x: 0, y: 0.9, z: 0 },
      {
        owned: ['teleporter', 'assault', 'mines', 'rocket'],
        ammo: { assault: 100, mines: 8, rocket: 12 },
        weapon: 'rocket',
      },
    );
    expect(chooseWeapon(miner, 9, WEAPONS)).toBe('rocket');
    expect(chooseWeapon(miner, 9, WEAPONS, undefined, { retreating: true })).toBe('mines');
    expect(weaponScore(miner, 'mines', 9, WEAPONS, { retreating: true })).toBeCloseTo(
      weaponScore(miner, 'mines', 9, WEAPONS) * RETREAT_MINES_BOOST,
    );
    // Dry mines are no trail.
    expect(
      chooseWeapon({ ...miner, ammo: { ...miner.ammo, mines: 0 } }, 9, WEAPONS, undefined, {
        retreating: true,
      }),
    ).toBe('rocket');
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

  it('rates precision weapons lower below TACTICS_LEVEL (P82)', () => {
    const scoped = fakePawn(
      1,
      { x: 0, y: 0.9, z: 0 },
      {
        owned: ['assault', 'rocket', 'shock', 'shockScoped', 'sniper'],
        ammo: { assault: 100, rocket: 12, sniper: 20 },
        weapon: 'shockScoped',
      },
    );
    const novice = { level: 0 };
    const skilled = { level: TACTICS_LEVEL };
    for (const id of ['shockScoped', 'sniper'] as const) {
      expect(weaponScore(scoped, id, 40, WEAPONS, novice)).toBeCloseTo(
        weaponScore(scoped, id, 40, WEAPONS) * UNSKILLED_PRECISION_FACTOR,
      );
      expect(weaponScore(scoped, id, 40, WEAPONS, skilled)).toBe(
        weaponScore(scoped, id, 40, WEAPONS),
      );
    }
    expect(weaponScore(scoped, 'shock', 40, WEAPONS, novice)).toBe(
      weaponScore(scoped, 'shock', 40, WEAPONS),
    );
    // Holding the scoped shock: a Novice swaps to the plain one, a Skilled bot keeps it.
    expect(chooseWeapon(scoped, 30, WEAPONS, undefined, novice)).toBe('shock');
    expect(chooseWeapon(scoped, 30, WEAPONS, undefined, skilled)).toBe('shockScoped');
    // With only the scoped shock and the rifle it still beats the rifle.
    const thin = { ...scoped, owned: ['assault', 'shockScoped'] as typeof scoped.owned };
    expect(chooseWeapon(thin, 30, WEAPONS, undefined, novice)).toBe('shockScoped');
    // Idle: the slot follows the level too.
    expect(idleWeaponSlot(scoped, WEAPONS, 0)).toBe(WEAPONS.shock.slot);
    expect(idleWeaponSlot(scoped, WEAPONS, TACTICS_LEVEL)).toBe(0);
  });
});
