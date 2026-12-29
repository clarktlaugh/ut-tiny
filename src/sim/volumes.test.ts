import { afterEach, describe, expect, it } from 'vitest';
import { createMovementConfig } from './movement/config';
import { CharacterMover, createMoverState, feetPosition, pawnCapsule } from './movement/mover';
import { PhysicsWorld, type SensorEvent } from './physics/physicsWorld';
import {
  NULL_INPUT,
  NO_ENTITY,
  TICK_RATE,
  type MapDef,
  type ScheduleDef,
  type SimEvent,
  type VolumeDef,
  type VolumeKind,
} from './types';
import { DEFAULT_KILL_MESSAGE, VolumeSystem, launchVelocityTo, scheduleActive } from './volumes';

const PAWN = 5;

/**
 * Floor top at y = 0 (80 × 80). Pad 0 at x = 0..2 launches straight up and
 * forward; volume 0 kills over x = 10..14; volume 1 hurts 30/s over x = −14..−10;
 * volume 2 is water over x = −24..−20.
 */
function map(): MapDef {
  return {
    name: 'volumes',
    scale: 40,
    brushes: [
      {
        shape: 'box',
        position: { x: 0, y: -0.5, z: 0 },
        size: { x: 80, y: 1, z: 80 },
        material: 'g',
      },
    ],
    props: [],
    spawns: [],
    pickups: [],
    jumpPads: [
      {
        position: { x: 1, y: 0.25, z: 0 },
        size: { x: 2, y: 0.5, z: 2 },
        launch: { x: 0, y: 14, z: -6 },
      },
    ],
    volumes: [
      {
        kind: 'kill',
        box: { min: { x: 10, y: -1, z: -2 }, max: { x: 14, y: 3, z: 2 } },
        deathMessage: 'flushed',
      },
      {
        kind: 'damage',
        box: { min: { x: -14, y: -1, z: -2 }, max: { x: -10, y: 3, z: 2 } },
        damagePerSecond: 30,
      },
      { kind: 'water', box: { min: { x: -24, y: -1, z: -2 }, max: { x: -20, y: 3, z: 2 } } },
    ],
    lights: [],
    navLinks: [],
    cameras: [],
    ambience: { loops: [], reverb: 'none' },
  };
}

const worlds: PhysicsWorld[] = [];
afterEach(() => {
  while (worlds.length) worlds.pop()?.dispose();
});

/** A pawn standing at feet `x` on the floor, with a volume system wired like the world will. */
async function rig(x: number) {
  const physics = await PhysicsWorld.fromMap(map());
  worlds.push(physics);
  const cfg = createMovementConfig();
  const mover = new CharacterMover(physics, cfg);
  const cap = pawnCapsule(false, cfg);
  const state = createMoverState({ x, y: cap.radius + cap.halfHeight + 0.02, z: 0 });
  mover.addPawn(PAWN, state);
  const volumes = new VolumeSystem(map());
  let alive = true;
  let tick = 0;
  const events: SimEvent[] = [];
  const r = {
    physics,
    mover,
    cfg,
    state,
    volumes,
    events,
    kill: () => (alive = false),
    /** One world tick: move, step physics, run volumes, apply launches and kills. */
    step() {
      const res = mover.step(PAWN, state, NULL_INPUT, tick);
      const sensors: SensorEvent[] = physics.step();
      const out = volumes.update(tick, sensors, {
        isAlive: () => alive,
        entityFor: (kind, i) => (kind === 'jumpPad' ? 100 + i : 200 + i),
      });
      for (const l of out.launches) mover.launch(state, l.velocity);
      if (out.kills.length) alive = false;
      events.push(...res.events, ...out.events);
      tick++;
      return out;
    },
  };
  return r;
}

describe('jump pads', () => {
  it('launches a pawn entering the pad with the pad velocity and emits jumpPad', async () => {
    const r = await rig(1);
    const out = r.step();
    expect(out.launches).toEqual([
      { pawn: PAWN, placementIndex: 0, velocity: { x: 0, y: 14, z: -6 } },
    ]);
    expect(r.state.velocity).toEqual({ x: 0, y: 14, z: -6 });
    expect(r.state.airborne).toBe('launch');
    expect(r.state.grounded).toBe(false);
    expect(out.events).toEqual([{ type: 'jumpPad', tick: 0, pawn: PAWN, pad: 100 }]);

    // The pawn flies: apex ≈ v²/2g above the pad, and it does not re-trigger.
    let peak = 0;
    for (let i = 0; i < 120; i++) {
      r.step();
      peak = Math.max(peak, feetPosition(r.state, r.cfg).y);
    }
    const expected = (14 * 14) / (2 * r.cfg.gravity);
    expect(peak).toBeGreaterThan(expected * 0.9);
    expect(peak).toBeLessThan(expected * 1.1);
    expect(r.events.filter((e) => e.type === 'jumpPad')).toHaveLength(1);
  });

  it('does not launch dead pawns', async () => {
    const r = await rig(1);
    r.kill();
    const out = r.step();
    expect(out.launches).toEqual([]);
    expect(out.events).toEqual([]);
  });

  it('launchVelocityTo lands on the target', () => {
    const g = 19;
    const from = { x: 0, y: 0, z: 0 };
    const to = { x: 12, y: 4, z: -6 };
    const v = launchVelocityTo(from, to, 3, g);
    // Ballistic flight until y comes back down to the target height.
    const tUp = v.y / g;
    const tDown = Math.sqrt((2 * (4 + 3 - 4)) / g);
    const t = tUp + tDown;
    expect(from.x + v.x * t).toBeCloseTo(to.x, 6);
    expect(from.z + v.z * t).toBeCloseTo(to.z, 6);
    expect(from.y + v.y * t - 0.5 * g * t * t).toBeCloseTo(to.y, 6);
    expect((v.y * v.y) / (2 * g)).toBeCloseTo(7, 6);
  });
});

describe('kill volumes', () => {
  it('kills a live pawn inside with a death event carrying the message', async () => {
    const r = await rig(12);
    const out = r.step();
    expect(out.kills).toEqual([{ pawn: PAWN, placementIndex: 0, message: 'flushed' }]);
    expect(out.events).toEqual([
      {
        type: 'death',
        tick: 0,
        victim: PAWN,
        killer: NO_ENTITY,
        damageType: 'killVolume',
        weapon: null,
        message: 'flushed',
      },
    ]);
    // Dead pawns are not killed again.
    expect(r.step().events).toEqual([]);
    expect(r.events.filter((e) => e.type === 'death')).toHaveLength(1);
  });

  it('kills a pawn walking in, and uses the default message when none is set', () => {
    const v = new VolumeSystem({
      jumpPads: [],
      volumes: [{ kind: 'kill', box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } }],
    });
    const ctx = { isAlive: () => true };
    expect(v.update(0, [], ctx).events).toEqual([]);
    const enter: SensorEvent = {
      type: 'enter',
      actor: 3,
      sensor: 1,
      tag: { kind: 'volume', placementIndex: 0 },
    };
    const out = v.update(1, [enter], ctx);
    expect(out.events).toMatchObject([{ type: 'death', victim: 3, message: DEFAULT_KILL_MESSAGE }]);
  });

  it('a kill volume overrides a pad entered on the same tick', () => {
    const v = new VolumeSystem({
      jumpPads: [
        {
          position: { x: 0, y: 0, z: 0 },
          size: { x: 1, y: 1, z: 1 },
          launch: { x: 0, y: 10, z: 0 },
        },
      ],
      volumes: [{ kind: 'kill', box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } }],
    });
    const out = v.update(
      0,
      [
        { type: 'enter', actor: 3, sensor: 1, tag: { kind: 'volume', placementIndex: 0 } },
        { type: 'enter', actor: 3, sensor: 2, tag: { kind: 'jumpPad', placementIndex: 0 } },
      ],
      { isAlive: () => true },
    );
    expect(out.kills).toHaveLength(1);
    expect(out.launches).toEqual([]);
  });
});

describe('damage and water volumes', () => {
  it('deals damagePerSecond in whole points while inside, and stops on exit', async () => {
    const r = await rig(-12);
    let total = 0;
    for (let i = 0; i < 60; i++) {
      for (const d of r.step().damage) {
        expect(d).toMatchObject({ pawn: PAWN, placementIndex: 1 });
        expect(Number.isInteger(d.amount)).toBe(true);
        total += d.amount;
      }
    }
    expect(total).toBe(30);

    r.mover.teleport(PAWN, r.state, { x: 0, y: 2, z: 10 });
    r.step();
    expect(r.volumes.volumesContaining(PAWN)).toEqual([]);
    for (let i = 0; i < 30; i++) expect(r.step().damage).toEqual([]);
  });

  it('tracks water occupancy', async () => {
    const r = await rig(-22);
    r.step();
    expect(r.volumes.inWater(PAWN)).toBe(true);
    expect(r.volumes.isInside(PAWN, 'kill')).toBe(false);
    r.mover.teleport(PAWN, r.state, { x: 0, y: 2, z: 10 });
    r.step();
    expect(r.volumes.inWater(PAWN)).toBe(false);
  });
});

// -- M6 (P98): schedules, push and slippery ----------------------------------

const UNIT = { min: { x: 0, y: 0, z: 0 }, max: { x: 2, y: 2, z: 2 } };
const enterVol = (actor: number, index: number): SensorEvent => ({
  type: 'enter',
  actor,
  sensor: 10 + index,
  tag: { kind: 'volume', placementIndex: index },
});
const exitVol = (actor: number, index: number): SensorEvent => ({
  ...enterVol(actor, index),
  type: 'exit',
});
const enterPad = (actor: number, index: number): SensorEvent => ({
  type: 'enter',
  actor,
  sensor: 50 + index,
  tag: { kind: 'jumpPad', placementIndex: index },
});
const alive = { isAlive: () => true };
const FEET_IN = { x: 1, y: 0.01, z: 1 };

describe('scheduleActive', () => {
  it('is always true without a schedule or with active ≥ period', () => {
    for (const tick of [0, 1, 59, 60, 1e6]) {
      expect(scheduleActive(undefined, tick)).toBe(true);
      expect(scheduleActive({ period: 1, active: 1 }, tick)).toBe(true);
      expect(scheduleActive({ period: 1, active: 3 }, tick)).toBe(true);
    }
  });

  it('treats a non-positive period as always active', () => {
    expect(scheduleActive({ period: 0, active: 1 }, 5)).toBe(true);
    expect(scheduleActive({ period: -1, active: 1 }, 5)).toBe(true);
  });

  it('switches on the first tick whose time reaches each boundary', () => {
    // 1 s on, 1 s off: ticks 0..59 on, 60..119 off, 120.. on.
    const s: ScheduleDef = { period: 2, active: 1 };
    const on = (t: number): boolean => scheduleActive(s, t);
    expect([0, 59, 60, 119, 120, 179, 180].map(on)).toEqual([
      true,
      true,
      false,
      false,
      true,
      true,
      false,
    ]);
    // The same 100 cycles later, where floating-point time has drifted.
    const base = 100 * 2 * TICK_RATE;
    expect([base, base + 59, base + 60, base + 119].map(on)).toEqual([true, true, false, false]);
  });

  it('shifts the window earlier by phase', () => {
    const s: ScheduleDef = { period: 1, active: 0.25, phase: 0.75 };
    // Active when (t + 0.75) mod 1 < 0.25: t in [0.25, 0.5).
    expect(scheduleActive(s, 14)).toBe(false);
    expect(scheduleActive(s, 15)).toBe(true);
    expect(scheduleActive(s, 29)).toBe(true);
    expect(scheduleActive(s, 30)).toBe(false);
  });

  it('agrees with a tick-counting reference on awkward periods', () => {
    // 0.7 s = 42 ticks, 0.3 s = 18 ticks, 0.1 s = 6 ticks: exact in ticks.
    const s: ScheduleDef = { period: 0.7, active: 0.3, phase: 0.1 };
    for (let tick = 0; tick < 5000; tick++) {
      expect(scheduleActive(s, tick), `tick ${tick}`).toBe((tick + 6) % 42 < 18);
    }
  });
});

describe('scheduled volumes', () => {
  const sched: ScheduleDef = { period: 1, active: 0.5 };
  const kinds: VolumeKind[] = ['kill', 'damage', 'water', 'push', 'slippery'];
  const def = (kind: VolumeKind, schedule?: ScheduleDef): VolumeDef => ({
    kind,
    box: UNIT,
    damagePerSecond: 60,
    push: { x: 5, y: 0, z: 0 },
    frictionScale: 0.5,
    ...(schedule ? { schedule } : {}),
  });

  it('reports every kind active without a schedule and per tick with one', () => {
    const v = new VolumeSystem({
      jumpPads: [],
      volumes: [...kinds.map((k) => def(k)), ...kinds.map((k) => def(k, sched))],
    });
    for (let tick = 0; tick < 120; tick++) {
      v.beginTick(tick);
      for (let i = 0; i < kinds.length; i++) {
        expect(v.volumeActive(i)).toBe(true);
        expect(v.volumeActive(i + kinds.length), `${kinds[i]} tick ${tick}`).toBe(tick % 60 < 30);
      }
    }
  });

  it('kills only on an active tick, the pawn having entered while it was off', () => {
    const v = new VolumeSystem({
      jumpPads: [],
      volumes: [def('kill', { period: 1, active: 0.5, phase: 0.5 })],
    });
    let killedAt = -1;
    for (let tick = 0; tick < 60 && killedAt < 0; tick++) {
      const out = v.update(tick, tick === 0 ? [enterVol(1, 0)] : [], alive);
      if (out.kills.length) killedAt = tick;
    }
    expect(killedAt).toBe(30);
  });

  it('damages only while active, 1 point a tick at 60 dps, and with no schedule every tick', () => {
    const v = new VolumeSystem({ jumpPads: [], volumes: [def('damage', sched), def('damage')] });
    const per = [0, 0];
    for (let tick = 0; tick < 120; tick++) {
      const out = v.update(tick, tick === 0 ? [enterVol(1, 0), enterVol(1, 1)] : [], alive);
      for (const d of out.damage) per[d.placementIndex]! += d.amount;
    }
    expect(per).toEqual([60, 120]);
  });

  it('reports water only while active', () => {
    const v = new VolumeSystem({ jumpPads: [], volumes: [def('water', sched)] });
    v.update(0, [enterVol(1, 0)], alive);
    expect(v.inWater(1)).toBe(true);
    v.update(30, [], alive);
    expect(v.inWater(1)).toBe(false);
    expect(v.volumesContaining(1)).toEqual([0]);
    v.update(60, [], alive);
    expect(v.inWater(1)).toBe(true);
  });
});

describe('moveEnvironment', () => {
  it('is empty outside every volume and in kill, damage and water volumes', () => {
    const v = new VolumeSystem({
      jumpPads: [],
      volumes: [
        { kind: 'kill', box: UNIT },
        { kind: 'damage', box: UNIT, damagePerSecond: 1 },
        { kind: 'water', box: UNIT },
      ],
    });
    expect(v.moveEnvironment(1, FEET_IN)).toEqual({});
    v.update(0, [enterVol(2, 1), enterVol(2, 2)], alive);
    expect(v.moveEnvironment(2, FEET_IN)).toEqual({});
  });

  it('sums the pushes of every active push volume the pawn is inside', () => {
    const v = new VolumeSystem({
      jumpPads: [],
      volumes: [
        { kind: 'push', box: UNIT, push: { x: 1, y: 20, z: 0 } },
        { kind: 'push', box: UNIT, push: { x: 2, y: 0, z: -3 } },
        {
          kind: 'push',
          box: UNIT,
          push: { x: 100, y: 0, z: 0 },
          schedule: { period: 1, active: 0.5 },
        },
      ],
    });
    v.update(0, [enterVol(1, 0), enterVol(1, 1), enterVol(1, 2)], alive);
    expect(v.moveEnvironment(1, FEET_IN)).toEqual({ push: { x: 103, y: 20, z: -3 } });
    v.beginTick(30);
    expect(v.moveEnvironment(1, FEET_IN)).toEqual({ push: { x: 3, y: 20, z: -3 } });
    v.update(31, [exitVol(1, 0), exitVol(1, 1)], alive);
    expect(v.moveEnvironment(1, FEET_IN)).toEqual({});
  });

  it('takes the slipperiest active slippery volume the feet are inside', () => {
    const v = new VolumeSystem({
      jumpPads: [],
      volumes: [
        { kind: 'slippery', box: UNIT, frictionScale: 0.4 },
        { kind: 'slippery', box: UNIT, frictionScale: 0.1, schedule: { period: 1, active: 0.5 } },
        { kind: 'slippery', box: UNIT },
      ],
    });
    v.update(0, [enterVol(1, 0), enterVol(1, 1), enterVol(1, 2)], alive);
    expect(v.moveEnvironment(1, FEET_IN)).toEqual({ frictionScale: 0.1 });
    v.beginTick(45);
    // A slippery volume without a scale changes nothing (scale 1).
    expect(v.moveEnvironment(1, FEET_IN)).toEqual({ frictionScale: 0.4 });
  });

  it('counts slippery only while the feet are inside the box, not just the capsule', () => {
    const v = new VolumeSystem({
      jumpPads: [],
      volumes: [
        {
          kind: 'slippery',
          box: { min: { x: 0, y: -1, z: 0 }, max: { x: 2, y: 0.1, z: 2 } },
          frictionScale: 0.3,
        },
      ],
    });
    v.update(0, [enterVol(1, 0)], alive);
    expect(v.moveEnvironment(1, { x: 1, y: 0.01, z: 1 })).toEqual({ frictionScale: 0.3 });
    // Mid-jump above the spill, or the capsule's edge over it with the feet beside it.
    expect(v.moveEnvironment(1, { x: 1, y: 0.8, z: 1 })).toEqual({});
    expect(v.moveEnvironment(1, { x: 2.3, y: 0.01, z: 1 })).toEqual({});
  });
});

describe('scheduled jump pads', () => {
  const pad = (schedule?: ScheduleDef): MapDef['jumpPads'][number] => ({
    position: { x: 0, y: 0, z: 0 },
    size: { x: 1, y: 1, z: 1 },
    launch: { x: 0, y: 10, z: 0 },
    ...(schedule ? { schedule } : {}),
  });

  it('launches on entry only while active, and reports its state', () => {
    const v = new VolumeSystem({ jumpPads: [pad({ period: 1, active: 0.5 }), pad()], volumes: [] });
    expect(v.padActive(0)).toBe(true);
    expect(
      v.update(5, [enterPad(1, 0), enterPad(2, 1)], alive).launches.map((l) => l.pawn),
    ).toEqual([1, 2]);
    const off = v.update(40, [enterPad(3, 0), enterPad(4, 1)], alive);
    expect(v.padActive(0)).toBe(false);
    expect(v.padActive(1)).toBe(true);
    expect(off.launches.map((l) => l.pawn)).toEqual([4]);
    expect(off.events.filter((e) => e.type === 'jumpPad')).toHaveLength(1);
  });

  it('queues nothing for a pawn that entered while it was off', () => {
    const v = new VolumeSystem({
      jumpPads: [pad({ period: 1, active: 0.5, phase: 0.5 })],
      volumes: [],
    });
    let launches = 0;
    for (let tick = 0; tick < 120; tick++) {
      launches += v.update(tick, tick === 2 ? [enterPad(1, 0)] : [], alive).launches.length;
    }
    expect(launches).toBe(0);
  });
});

describe('push and slippery through the mover', () => {
  it('a rig pawn in a push volume is lifted; on a slippery floor it accelerates slower', async () => {
    const physics = await PhysicsWorld.fromMap(map());
    worlds.push(physics);
    const cfg = createMovementConfig();
    const mover = new CharacterMover(physics, cfg);
    const cap = pawnCapsule(false, cfg);
    const lifted = createMoverState({ x: 30, y: cap.radius + cap.halfHeight + 0.02, z: 30 });
    const slid = createMoverState({ x: 30, y: cap.radius + cap.halfHeight + 0.02, z: -30 });
    mover.addPawn(1, lifted);
    mover.addPawn(2, slid);
    for (let t = 0; t < 3; t++) {
      mover.step(1, lifted, NULL_INPUT, t);
      mover.step(2, slid, NULL_INPUT, t);
      physics.step();
    }
    for (let t = 3; t < 13; t++) {
      mover.step(1, lifted, NULL_INPUT, t, { push: { x: 0, y: 40, z: 0 } });
      mover.step(2, slid, { ...NULL_INPUT, moveY: 1 }, t, { frictionScale: 0.5 });
      physics.step();
    }
    expect(lifted.grounded).toBe(false);
    expect(feetPosition(lifted, cfg).y).toBeGreaterThan(0.01);
    expect(slid.grounded).toBe(true);
    // 10 ticks at half of 58.7 m/s² ≈ 4.9 m/s, short of the 8.8 a dry floor gives.
    expect(Math.hypot(slid.velocity.x, slid.velocity.z)).toBeCloseTo(8.8 * 0.5 * (10 / 9), 1);
  });
});
