/**
 * `SkilledCombat` on a virtual range (no world): skill ordering of accuracy,
 * reaction and fire discipline, the rocket press pattern, range holding,
 * and projectile dodging.
 */
import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../../data/weapons';
import { Rng } from '../../../sim/rng';
import { Buttons, DODGE_BUTTONS, TICK_RATE, type WorldState } from '../../../sim/types';
import { headshotHeight, loadTicks } from '../../../sim/weapons/core';
import { skillProfile } from '../skill';
import { STAND_STILL, SkilledCombat } from './skilledCombat';
import { fakeMemory, fakeMine, fakePawn, fakeProjectile, fireAtRange } from './testing';
import { REDEEMER_FAR, SETTLE_DISTANCE, SETTLE_REST, WEAPON_RANGES, combatTuning } from './tuning';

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

describe('M4 tactics (P47)', () => {
  const target = { x: 0, y: 0.9, z: -30 };

  it('a Godlike sniper aims for the head and lands most shots above the head line', () => {
    const r = fireAtRange({ skill: 7, weapon: 'sniper', target, seconds: 8, seed: 3 });
    expect(r.behavior.lastDebug?.headshot).toBe(true);
    const line = headshotHeight({ position: target, crouching: false });
    expect(r.fire.filter(Boolean).length).toBeGreaterThan(0);
    // Re-run and measure where the fire-tick rays cross the target plane.
    // (`hitTicks` measures body hits around the capsule center, so it does not apply.)
    const behavior = new SkilledCombat();
    const self = fakePawn(
      1,
      { x: 0, y: 0.9, z: 0 },
      { weapon: 'sniper', owned: ['sniper'], ammo: { sniper: 40 } },
    );
    const other = fakePawn(2, target);
    const rng = new Rng(3);
    let high = 0;
    let fired = 0;
    for (let tick = 1; tick <= 8 * TICK_RATE; tick++) {
      const out = behavior.update({
        tick,
        self,
        target: fakeMemory(other, tick, 1),
        weapons: WEAPONS,
        profile: skillProfile(7),
        rng,
        canStep: () => true,
      });
      self.yaw = out.yaw;
      self.pitch = out.pitch;
      if (!(out.buttons & Buttons.Fire)) continue;
      fired++;
      const y = 1.6 + Math.tan(out.pitch) * 30;
      if (y > line) high++;
    }
    expect(fired).toBeGreaterThan(0);
    expect(high / fired).toBeGreaterThan(0.6);
    // A novice never aims for the head.
    const novice = fireAtRange({ skill: 0, weapon: 'sniper', target, seconds: 3 });
    expect(novice.behavior.lastDebug?.headshot).toBe(false);
  });

  it('waits for a clean precision shot up to the skill patience, then takes the body', () => {
    // Head aim at 30 m with a tight tolerance: the first shot comes later than
    // with the shock rifle at the same distance, but not later than patience.
    const sniper = fireAtRange({ skill: 7, weapon: 'sniper', target, seconds: 4, seed: 9 });
    const shock = fireAtRange({ skill: 7, weapon: 'shock', target, seconds: 4, seed: 9 });
    const reaction = Math.round(skillProfile(7).reactionSeconds * TICK_RATE);
    expect(sniper.firstFireTick).toBeGreaterThanOrEqual(shock.firstFireTick);
    expect(sniper.firstFireTick).toBeLessThanOrEqual(
      reaction + Math.round(combatTuning(7).patience * TICK_RATE) + 2,
    );
  });

  it('settles for long precision shots (still, scoped) and strafes between settles', () => {
    const far = { x: 0, y: 0.9, z: -(SETTLE_DISTANCE + 10) };
    const godlike = fireAtRange({ skill: 7, weapon: 'sniper', target: far, seconds: 10 });
    expect(godlike.stillTicks).toBeGreaterThan(2 * TICK_RATE);
    expect(godlike.stillTicks).toBeLessThan(godlike.ticks - SETTLE_REST * TICK_RATE);
    // Zoomed in while settled: an alt press with the scope closed.
    expect(godlike.altTicks).toBeGreaterThan(0);
    const novice = fireAtRange({ skill: 0, weapon: 'sniper', target: far, seconds: 10 });
    expect(novice.stillTicks).toBe(0);
    expect(novice.altTicks).toBe(0);
    // Not with a weapon that is not a precision weapon, nor inside the settle distance.
    const shock = fireAtRange({ skill: 7, weapon: 'shock', target: far, seconds: 10 });
    expect(shock.stillTicks).toBe(0);
    const near = fireAtRange({
      skill: 7,
      weapon: 'sniper',
      target: { x: 0, y: 0.9, z: -(SETTLE_DISTANCE - 5) },
      seconds: 10,
    });
    expect(near.stillTicks).toBe(0);
    // Longest settle stays under the skill's settle time.
    let run = 0;
    let longest = 0;
    const behavior = new SkilledCombat();
    const self = fakePawn(
      1,
      { x: 0, y: 0.9, z: 0 },
      { weapon: 'sniper', owned: ['sniper'], ammo: { sniper: 40 } },
    );
    const other = fakePawn(2, far);
    const rng = new Rng(4);
    for (let tick = 1; tick <= 20 * TICK_RATE; tick++) {
      const out = behavior.update({
        tick,
        self,
        target: fakeMemory(other, tick, 1),
        weapons: WEAPONS,
        profile: skillProfile(7),
        rng,
        canStep: () => true,
      });
      run = out.move === STAND_STILL ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    expect(longest).toBeLessThanOrEqual(Math.round(combatTuning(7).settleSeconds * TICK_RATE) + 1);
    expect(longest).toBeGreaterThan(0);
  });

  it('drops the scope once it moves again', () => {
    const far = { x: 0, y: 0.9, z: -40 };
    const r = fireAtRange({
      skill: 7,
      weapon: 'sniper',
      target: far,
      seconds: 4,
      self: { zoom: 4, velocity: { x: 8.8, y: 0, z: 0 } },
    });
    // Moving at full speed it never settles (motion keeps the zoom off) and unzooms at once.
    expect(r.altTicks).toBeGreaterThan(0);
  });

  it('fires the Redeemer unguided only at far targets or clusters, outside its safe distance', () => {
    const shot = (dist: number, extras = [] as ReturnType<typeof fakePawn>[]) =>
      fireAtRange({
        skill: 7,
        weapon: 'redeemer',
        target: { x: 0, y: 0.9, z: -dist },
        seconds: 3,
        extras,
      });
    const far = shot(REDEEMER_FAR + 10);
    expect(far.fireTicks).toBeGreaterThan(0);
    expect(far.altTicks).toBe(0); // primary only: never guided
    expect(shot(40).fireTicks).toBe(0);
    expect(shot(20).fireTicks).toBe(0);
    // Two enemies at 40 m make a cluster worth a warhead.
    const pair = shot(40, [fakePawn(3, { x: 6, y: 0.9, z: -40 })]);
    expect(pair.behavior.lastDebug?.cluster).toBe(2);
    expect(pair.fireTicks).toBeGreaterThan(0);
    // ...but not inside the shooter's own safe distance.
    const close = shot(25, [fakePawn(3, { x: 6, y: 0.9, z: -25 })]);
    expect(close.fireTicks).toBe(0);
  });

  it('sets off an armed mine the target stands on, from outside the blast', () => {
    const run = (mineAt: { x: number; y: number; z: number }, armed = true, owner = 1) =>
      fireAtRange({
        skill: 7,
        weapon: 'mines',
        target: { x: 0, y: 0.9, z: -15 },
        seconds: 2,
        extras: [fakeMine(50, owner, mineAt, armed)],
      });
    const onTarget = run({ x: 1, y: 0, z: -15 });
    expect(onTarget.altTicks).toBeGreaterThan(0);
    expect(onTarget.behavior.lastDebug?.detonate || onTarget.altTicks > 0).toBe(true);
    expect(run({ x: 1, y: 0, z: -15 }, false).altTicks).toBe(0); // not armed yet
    expect(run({ x: 1, y: 0, z: -15 }, true, 2).altTicks).toBe(0); // not ours
    expect(run({ x: 0, y: 0, z: -4 }).altTicks).toBe(0); // we would be in the blast
    // Holding another weapon there is no detonation.
    const rocket = fireAtRange({
      skill: 7,
      weapon: 'rocket',
      target: { x: 0, y: 0.9, z: -15 },
      seconds: 2,
      extras: [fakeMine(50, 1, { x: 1, y: 0, z: -15 })],
    });
    expect(rocket.altTicks).toBe(0);
  });

  it('reaches for mines while retreating', () => {
    const behavior = new SkilledCombat();
    let goal: 'retreat' | 'attack' = 'attack';
    behavior.attachGoal(() => goal);
    const self = fakePawn(
      1,
      { x: 0, y: 0.9, z: 0 },
      {
        weapon: 'rocket',
        owned: ['teleporter', 'assault', 'mines', 'rocket'],
        ammo: { assault: 100, mines: 8, rocket: 12 },
      },
    );
    const other = fakePawn(2, { x: 0, y: 0.9, z: -9 });
    const update = (tick: number) =>
      behavior.update({
        tick,
        self,
        target: fakeMemory(other, tick),
        weapons: WEAPONS,
        profile: skillProfile(7),
        rng: new Rng(1),
        canStep: () => true,
      });
    expect(update(1).weapon).toBe(0);
    goal = 'retreat';
    expect(update(2 * TICK_RATE).weapon).toBe(WEAPONS.mines.slot);
  });
});
