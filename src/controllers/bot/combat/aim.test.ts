import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../../data/weapons';
import { Rng } from '../../../sim/rng';
import { TICK_RATE } from '../../../sim/types';
import { HEAD_HEIGHT, headshotHeight } from '../../../sim/weapons/core';
import {
  AimTracker,
  CENTER_TO_FEET,
  FEET_AIM_HEIGHT,
  HEAD_AIM_OFFSET,
  HEAD_RADIUS,
  aimPoint,
  travelTime,
} from './aim';
import { MOVE_NOISE, combatTuning } from './tuning';

const eye = { x: 0, y: 1.6, z: 0 };
const godlike = combatTuning(7);
const novice = combatTuning(0);

describe('aimPoint', () => {
  it('does not lead hitscan', () => {
    const p = aimPoint({
      eye,
      position: { x: 0, y: 0.9, z: -20 },
      velocity: { x: 8.8, y: 0, z: 0 },
      grounded: true,
      mode: WEAPONS.shock.primary,
      tuning: godlike,
    });
    expect(p).toEqual({ x: 0, y: 0.9, z: -20 });
  });

  it('leads a rocket by its travel time to the led point', () => {
    const position = { x: 0, y: 0.9, z: -27 };
    const velocity = { x: 8.8, y: 0, z: 0 };
    const p = aimPoint({
      eye,
      position,
      velocity,
      grounded: false,
      mode: WEAPONS.rocket.primary,
      tuning: { ...godlike, aimAtFeet: false },
    });
    const t = travelTime(eye, p, 27);
    expect(p.x).toBeCloseTo(velocity.x * t, 2);
    expect(p.z).toBe(-27);
    expect(t).toBeGreaterThan(1);
  });

  it('scales the lead by the skill fraction', () => {
    const args = {
      eye,
      position: { x: 0, y: 0.9, z: -27 },
      velocity: { x: 8.8, y: 0, z: 0 },
      grounded: false,
      mode: WEAPONS.rocket.primary,
    };
    const full = aimPoint({ ...args, tuning: { ...godlike, aimAtFeet: false } });
    const half = aimPoint({ ...args, tuning: { ...novice, aimAtFeet: false, leadFraction: 0.5 } });
    expect(half.x).toBeGreaterThan(full.x * 0.35);
    expect(half.x).toBeLessThan(full.x * 0.65);
  });

  it('puts splash weapons at the feet of a grounded target when the skill does, not otherwise', () => {
    const args = {
      eye,
      position: { x: 0, y: 0.9, z: -10 },
      velocity: { x: 0, y: 0, z: 0 },
      mode: WEAPONS.rocket.primary,
    };
    const feet = aimPoint({ ...args, grounded: true, tuning: godlike });
    expect(feet.y).toBeCloseTo(0.9 - CENTER_TO_FEET + FEET_AIM_HEIGHT, 6);
    expect(aimPoint({ ...args, grounded: false, tuning: godlike }).y).toBeCloseTo(0.9, 6);
    expect(aimPoint({ ...args, grounded: true, tuning: novice }).y).toBeCloseTo(0.9, 6);
    const hitscan = aimPoint({
      ...args,
      grounded: true,
      tuning: godlike,
      mode: WEAPONS.assault.primary,
    });
    expect(hitscan.y).toBeCloseTo(0.9, 6);
  });

  it('lifts a lobbed grenade for its drop', () => {
    const args = {
      eye,
      position: { x: 0, y: 0.9, z: -15 },
      velocity: { x: 0, y: 0, z: 0 },
      grounded: false,
      mode: WEAPONS.assault.alt,
      tuning: godlike,
    };
    expect(aimPoint(args).y).toBeGreaterThan(0.9 + 2);
  });
});

describe('AimTracker', () => {
  function converge(level: number, seed = 3) {
    const tracker = new AimTracker();
    const tuning = combatTuning(level);
    const rng = new Rng(seed);
    const point = { x: 10, y: 1.6, z: -10 }; // 45° to the left of the start view
    const errors: number[] = [];
    let yaw = 0;
    let pitch = 0;
    for (let tick = 1; tick <= 3 * TICK_RATE; tick++) {
      const out = tracker.update(yaw, pitch, { eye, point, tuning, rng });
      yaw = out.yaw;
      pitch = out.pitch;
      errors.push(out.error);
    }
    return errors;
  }

  it('turns toward the target over time rather than snapping', () => {
    const errors = converge(7);
    expect(errors[0]!).toBeGreaterThan(0.3);
    expect(errors[0]!).toBeLessThan(Math.PI / 4);
    expect(errors[10]!).toBeLessThan(errors[0]!);
    const settled = errors.slice(TICK_RATE);
    expect(Math.max(...settled)).toBeLessThan(0.05);
  });

  it('settles tighter and sooner with skill', () => {
    const tail = (level: number) => {
      const e = converge(level).slice(2 * TICK_RATE);
      return e.reduce((a, b) => a + b, 0) / e.length;
    };
    const first = (level: number, under: number) => converge(level).findIndex((e) => e < under);
    expect(tail(7)).toBeLessThan(tail(4));
    expect(tail(4)).toBeLessThan(tail(0));
    expect(first(7, 0.1)).toBeLessThan(first(4, 0.1));
    expect(first(4, 0.1)).toBeLessThan(first(0, 0.1));
  });

  /**
   * A target strafing across the view at `omega` rad/s on a 15 m circle.
   * Returns the mean signed yaw lag (positive = behind the target) and the
   * target's angular size, both over the last two seconds, averaged over seeds.
   */
  function crossing(level: number, omega = 0.7) {
    const tuning = combatTuning(level);
    const radius = 15;
    let lag = 0;
    let n = 0;
    let targetAngle = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const tracker = new AimTracker();
      const rng = new Rng(seed);
      let yaw = 0;
      let pitch = 0;
      for (let tick = 1; tick <= 4 * TICK_RATE; tick++) {
        const a = (omega * tick) / TICK_RATE;
        // Yaw a is the direction (-sin a, 0, -cos a): view yaw grows with a.
        const point = { x: -Math.sin(a) * radius, y: eye.y, z: -Math.cos(a) * radius };
        const out = tracker.update(yaw, pitch, { eye, point, tuning, rng });
        yaw = out.yaw;
        pitch = out.pitch;
        if (tick > 2 * TICK_RATE) {
          lag += Math.atan2(Math.sin(a - yaw), Math.cos(a - yaw));
          n++;
          targetAngle = out.targetAngle;
        }
      }
    }
    return { lag: lag / n, targetAngle };
  }

  it('keeps even a Novice within about a body width of a strafing target (P50)', () => {
    // The P22 model fed only the projectile lead fraction forward, so a Novice
    // trailed a 0.7 rad/s strafe by ~0.35 rad, ten body widths at 15 m.
    const novice = crossing(0);
    expect(Math.abs(novice.lag)).toBeLessThan(1.5 * novice.targetAngle);
    for (let level = 1; level <= 7; level++) {
      expect(Math.abs(crossing(level).lag)).toBeLessThan(Math.abs(crossing(level - 1).lag) + 1e-3);
    }
    expect(Math.abs(crossing(7).lag)).toBeLessThan(0.25 * novice.targetAngle);
  });

  it('reports the angular size of the target', () => {
    const tracker = new AimTracker();
    const out = tracker.update(0, 0, {
      eye,
      point: { x: 0, y: 1.6, z: -45 },
      tuning: godlike,
      rng: new Rng(1),
    });
    expect(out.targetAngle).toBeCloseTo(Math.atan2(0.45, 45), 6);
  });

  it('is deterministic for a seed', () => {
    expect(converge(3, 11)).toEqual(converge(3, 11));
    expect(converge(3, 11)).not.toEqual(converge(3, 12));
  });
});

describe('head aim and motion (P47)', () => {
  it('aims headshot weapons at the middle of the head zone when asked, nothing else', () => {
    const position = { x: 0, y: 0.9, z: -30 };
    const still = { x: 0, y: 0, z: 0 };
    const head = aimPoint({
      eye,
      position,
      velocity: still,
      grounded: true,
      mode: WEAPONS.sniper.primary,
      tuning: godlike,
      headshot: true,
    });
    expect(head.y).toBeCloseTo(0.9 + HEAD_AIM_OFFSET);
    const line = headshotHeight({ position, crouching: false });
    expect(head.y).toBeGreaterThan(line);
    expect(head.y).toBeLessThan(line + HEAD_HEIGHT);
    expect(HEAD_RADIUS).toBeCloseTo(HEAD_HEIGHT / 2);
    // Not asked, or no headshot bonus, or a splash weapon: the usual point.
    const body = aimPoint({
      eye,
      position,
      velocity: still,
      grounded: true,
      mode: WEAPONS.sniper.primary,
      tuning: godlike,
    });
    expect(body.y).toBe(0.9);
    const shock = aimPoint({
      eye,
      position,
      velocity: still,
      grounded: true,
      mode: WEAPONS.shock.primary,
      tuning: godlike,
      headshot: true,
    });
    expect(shock.y).toBe(0.9);
    const rocket = aimPoint({
      eye,
      position,
      velocity: still,
      grounded: true,
      mode: WEAPONS.rocket.primary,
      tuning: godlike,
      headshot: true,
    });
    expect(rocket.y).toBeLessThan(0.9);
  });

  it('reports the head as the target size when tracking for a headshot', () => {
    const tracker = new AimTracker();
    const point = { x: 0, y: 1.65, z: -30 };
    const body = tracker.update(0, 0, { eye, point, tuning: godlike, rng: new Rng(1) });
    const head = new AimTracker().update(0, 0, {
      eye,
      point,
      tuning: godlike,
      rng: new Rng(1),
      targetRadius: HEAD_RADIUS,
    });
    expect(head.targetAngle).toBeLessThan(body.targetAngle);
    expect(head.targetAngle).toBeCloseTo(Math.atan2(HEAD_RADIUS, Math.hypot(0.05, 30)), 6);
  });

  it('wanders more while the shooter moves', () => {
    const spread = (motion: number) => {
      const tracker = new AimTracker();
      const rng = new Rng(5);
      const point = { x: 0, y: 0.9, z: -30 };
      let sum = 0;
      let n = 0;
      for (let tick = 1; tick <= 20 * TICK_RATE; tick++) {
        const out = tracker.update(0, 0, { eye, point, tuning: godlike, rng, motion });
        if (tick > 2 * TICK_RATE) {
          sum += out.error * out.error;
          n++;
        }
      }
      return Math.sqrt(sum / n);
    };
    const still = spread(0);
    const running = spread(1);
    expect(running).toBeGreaterThan(still * 1.5);
    expect(running).toBeLessThan(still * (1 + MOVE_NOISE) * 1.5);
    expect(spread(2)).toBeCloseTo(running, 6); // clamped to full speed
  });
});
