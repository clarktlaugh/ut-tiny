/**
 * `SkilledCombat` on a virtual range (no world): skill ordering of accuracy,
 * reaction and fire discipline, the rocket press pattern, range holding,
 * and projectile dodging.
 */
import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../../data/weapons';
import { Rng } from '../../../sim/rng';
import { Buttons, DODGE_BUTTONS, TICK_RATE, type WorldState } from '../../../sim/types';
import { loadTicks } from '../../../sim/weapons/core';
import { skillProfile } from '../skill';
import { SkilledCombat } from './skilledCombat';
import { fakeMemory, fakePawn, fakeProjectile, fireAtRange } from './testing';
import { WEAPON_RANGES } from './tuning';

const crossing = { x: 8.8, y: 0, z: 0 };

describe('SkilledCombat on the range', () => {
  it('hits a crossing target far more often with skill (assault, 15 m)', () => {
    const acc = (skill: number) => {
      let hits = 0;
      let fires = 0;
      for (const seed of [1, 2, 3]) {
        const r = fireAtRange({
          skill,
          weapon: 'assault',
          target: { x: 0, y: 0.9, z: -15 },
          velocity: crossing,
          seed,
        });
        hits += r.hitTicks;
        fires += r.fireTicks;
      }
      return { ratio: hits / Math.max(1, fires), fires };
    };
    const novice = acc(0);
    const adept = acc(4);
    const godlike = acc(7);
    console.log(
      `assault 15 m crossing: novice ${(novice.ratio * 100).toFixed(0)} % of ${novice.fires}, adept ${(adept.ratio * 100).toFixed(0)} % of ${adept.fires}, godlike ${(godlike.ratio * 100).toFixed(0)} % of ${godlike.fires}`,
    );
    expect(godlike.ratio).toBeGreaterThan(0.85);
    expect(adept.ratio).toBeGreaterThan(novice.ratio);
    expect(godlike.ratio).toBeGreaterThan(adept.ratio);
    expect(novice.ratio).toBeLessThan(0.4);
    // Everyone shoots: a novice sprays and misses rather than holding fire.
    expect(novice.fires).toBeGreaterThan(60);
  });

  it('opens fire after the skill reaction delay, sooner with skill', () => {
    const first = (skill: number) =>
      fireAtRange({ skill, weapon: 'shock', target: { x: 0, y: 0.9, z: -20 }, seconds: 3 })
        .firstFireTick;
    expect(first(7)).toBeGreaterThanOrEqual(
      Math.round(skillProfile(7).reactionSeconds * TICK_RATE),
    );
    expect(first(0)).toBeGreaterThanOrEqual(
      Math.round(skillProfile(0).reactionSeconds * TICK_RATE),
    );
    expect(first(7)).toBeLessThan(first(0));
    expect(first(7)).toBeLessThan(TICK_RATE / 2);
  });

  it('taps the rocket launcher (press one tick, release) and respects its rate', () => {
    const r = fireAtRange({
      skill: 7,
      weapon: 'rocket',
      target: { x: 0, y: 0.9, z: -12 },
      seconds: 6,
    });
    const presses: number[] = [];
    for (let i = 0; i < r.fire.length; i++) {
      if (r.fire[i] && !r.fire[i - 1]) presses.push(i);
    }
    expect(presses.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < presses.length; i++) {
      expect(presses[i]! - presses[i - 1]!).toBeGreaterThanOrEqual(Math.round(0.92 * TICK_RATE));
    }
    // Every press is a tap: never two consecutive fire ticks at this range.
    for (let i = 1; i < r.fire.length; i++) expect(r.fire[i] && r.fire[i - 1]).toBe(false);
  });

  it('holds to load a salvo at long range when the skill does, never as a novice', () => {
    const longest = (skill: number) => {
      let best = 0;
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const r = fireAtRange({
          skill,
          weapon: 'rocket',
          target: { x: 0, y: 0.9, z: -25 },
          seconds: 8,
          seed,
        });
        let run = 0;
        for (const f of r.fire) {
          run = f ? run + 1 : 0;
          best = Math.max(best, run);
        }
      }
      return best;
    };
    expect(longest(7)).toBeGreaterThanOrEqual(loadTicks(WEAPONS.rocket.primary) + 2);
    expect(longest(0)).toBe(1);
  });

  it('does not fire a splash weapon inside its own blast or beyond its engage range', () => {
    const close = fireAtRange({
      skill: 7,
      weapon: 'rocket',
      target: { x: 0, y: 0.9, z: -3 },
      seconds: 2,
    });
    expect(close.fireTicks).toBe(0);
    const far = fireAtRange({
      skill: 7,
      weapon: 'rocket',
      target: { x: 0, y: 0.9, z: -60 },
      seconds: 2,
    });
    expect(far.fireTicks).toBe(0);
    const ok = fireAtRange({
      skill: 7,
      weapon: 'rocket',
      target: { x: 0, y: 0.9, z: -10 },
      seconds: 2,
    });
    expect(ok.fireTicks).toBeGreaterThan(0);
  });

  it('fires the assault rifle in bursts at range and continuously up close', () => {
    const far = fireAtRange({
      skill: 7,
      weapon: 'assault',
      target: { x: 0, y: 0.9, z: -25 },
      seconds: 4,
    });
    const near = fireAtRange({
      skill: 7,
      weapon: 'assault',
      target: { x: 0, y: 0.9, z: -8 },
      seconds: 4,
    });
    const after = (r: { fire: boolean[]; firstFireTick: number }) =>
      r.fire.slice(r.firstFireTick + 5);
    expect(after(near).every(Boolean)).toBe(true);
    const farTicks = after(far);
    expect(farTicks.some(Boolean)).toBe(true);
    expect(farTicks.some((f) => !f)).toBe(true);
  });

  it('strafes in the ring and leaves the approach to the path follower beyond it', () => {
    const inRing = fireAtRange({
      skill: 7,
      weapon: 'shock',
      target: { x: 0, y: 0.9, z: -20 },
      seconds: 2,
    });
    expect(inRing.moveTicks).toBe(inRing.ticks);
    const far = fireAtRange({
      skill: 7,
      weapon: 'shock',
      target: { x: 0, y: 0.9, z: -80 },
      seconds: 2,
    });
    expect(far.moveTicks).toBe(0);
  });

  it('dodges and hops more with skill', () => {
    const run = (skill: number) =>
      fireAtRange({
        skill,
        weapon: 'assault',
        target: { x: 0, y: 0.9, z: -12 },
        velocity: crossing,
        seconds: 20,
      });
    expect(run(0).dodges).toBe(0);
    expect(run(7).dodges).toBeGreaterThan(3);
    expect(run(7).jumps).toBeGreaterThan(run(0).jumps);
  });

  it('backs off below the weapon minimum and closes above the maximum', () => {
    const range = WEAPON_RANGES.rocket!;
    const dir = (dist: number) => {
      const behavior = new SkilledCombat();
      const self = fakePawn(
        1,
        { x: 0, y: 0.9, z: 0 },
        { weapon: 'rocket', owned: ['rocket'], ammo: { rocket: 12 } },
      );
      const other = fakePawn(2, { x: 0, y: 0.9, z: -dist });
      const out = behavior.update({
        tick: 1,
        self,
        target: fakeMemory(other, 1),
        weapons: WEAPONS,
        profile: skillProfile(7),
        rng: new Rng(1),
        canStep: () => true,
      });
      return out.move;
    };
    expect(dir(range.min - 1)!.z).toBeGreaterThan(0.3); // away from a target at −z
    expect(dir(range.max + 3)!.z).toBeLessThan(-0.3); // toward it
    expect(Math.abs(dir((range.min + range.max) / 2)!.z)).toBeLessThan(0.2); // pure strafe
  });

  it('flips the strafe when the mesh runs out', () => {
    const behavior = new SkilledCombat();
    const self = fakePawn(1, { x: 0, y: 0.9, z: 0 }, { weapon: 'shock', owned: ['shock'] });
    const other = fakePawn(2, { x: 0, y: 0.9, z: -20 });
    const ctx = (tick: number, canStep: (d: { x: number; z: number }) => boolean) => ({
      tick,
      self,
      target: fakeMemory(other, tick),
      weapons: WEAPONS,
      profile: skillProfile(7),
      rng: new Rng(2),
      canStep,
    });
    const free = behavior.update(ctx(1, () => true)).move!;
    const blocked = behavior.update(ctx(2, (d) => Math.sign(d.x) !== Math.sign(free.x))).move!;
    expect(Math.sign(blocked.x)).toBe(-Math.sign(free.x));
    expect(behavior.update(ctx(3, () => false)).move).toBeNull();
  });

  it('dodges away from an incoming rocket once noticed, with skill', () => {
    // Tick of the first dodge made because of the rocket, or -1.
    const dodgedBy = (skill: number, seed: number) => {
      const behavior = new SkilledCombat();
      const self = fakePawn(1, { x: 0, y: 0.9, z: 0 }, { weapon: 'shock', owned: ['shock'] });
      const other = fakePawn(2, { x: 0, y: 0.9, z: -30 });
      const rng = new Rng(seed);
      const rocket = fakeProjectile(50, 2, { x: 0.5, y: 0.9, z: -30 }, { x: 0, y: 0, z: 27 });
      for (let tick = 1; tick <= 60; tick++) {
        rocket.position.z += 27 / 60;
        const state = { entities: [self, other, rocket] } as unknown as WorldState;
        behavior.observe(state);
        const out = behavior.update({
          tick,
          self,
          target: fakeMemory(other, tick, -100),
          weapons: WEAPONS,
          profile: skillProfile(skill),
          rng,
          canStep: () => true,
        });
        if (out.buttons & DODGE_BUTTONS && behavior.lastDebug?.threat) {
          expect(out.move!.x).toBeLessThan(-0.5); // away from a rocket passing at +x
          return tick;
        }
      }
      return -1;
    };
    const seeds = [1, 2, 3, 4, 5, 6];
    const godlike = seeds.map((s) => dodgedBy(7, s)).filter((t) => t > 0);
    expect(godlike.length).toBeGreaterThanOrEqual(4);
    for (const t of godlike) expect(t).toBeGreaterThanOrEqual(Math.floor(0.15 * TICK_RATE));
    expect(seeds.every((s) => dodgedBy(0, s) === -1)).toBe(true);
  });

  it('aims at the last known position without firing while hunting', () => {
    const behavior = new SkilledCombat();
    const self = fakePawn(1, { x: 0, y: 0.9, z: 0 }, { weapon: 'shock', owned: ['shock'] });
    const other = fakePawn(2, { x: 20, y: 0.9, z: 0 });
    const memory = { ...fakeMemory(other, 1), visible: false };
    let out = behavior.update({
      tick: 1,
      self,
      target: memory,
      weapons: WEAPONS,
      profile: skillProfile(7),
      rng: new Rng(1),
      canStep: () => true,
    });
    for (let tick = 2; tick <= 60; tick++) {
      self.yaw = out.yaw;
      self.pitch = out.pitch;
      out = behavior.update({
        tick,
        self,
        target: memory,
        weapons: WEAPONS,
        profile: skillProfile(7),
        rng: new Rng(tick),
        canStep: () => true,
      });
      expect(out.buttons & Buttons.Fire).toBe(0);
      expect(out.move).toBeNull();
    }
    expect(out.yaw).toBeCloseTo(-Math.PI / 2, 1); // +x is yaw −π/2
  });

  it('requests a better weapon for the distance, at most once a second', () => {
    const behavior = new SkilledCombat();
    const self = fakePawn(
      1,
      { x: 0, y: 0.9, z: 0 },
      {
        weapon: 'assault',
        owned: ['teleporter', 'assault', 'rocket', 'shock'],
        ammo: { assault: 100, rocket: 12 },
      },
    );
    const other = fakePawn(2, { x: 0, y: 0.9, z: -25 });
    const requests: number[] = [];
    for (let tick = 1; tick <= 90; tick++) {
      const out = behavior.update({
        tick,
        self,
        target: fakeMemory(other, tick),
        weapons: WEAPONS,
        profile: skillProfile(7),
        rng: new Rng(1),
        canStep: () => true,
      });
      if (out.weapon) requests.push(out.weapon);
    }
    expect(requests).toEqual([WEAPONS.shock.slot, WEAPONS.shock.slot]);
  });
});
