import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../../data/weapons';
import { Rng } from '../../../sim/rng';
import { TICK_RATE } from '../../../sim/types';
import { AimTracker, CENTER_TO_FEET, FEET_AIM_HEIGHT, aimPoint, travelTime } from './aim';
import { combatTuning } from './tuning';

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
    const quarter = aimPoint({ ...args, tuning: { ...novice, aimAtFeet: false } });
    expect(quarter.x).toBeGreaterThan(0);
    expect(quarter.x).toBeLessThan(full.x * 0.4);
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
