/**
 * Scheduled, push and slippery volume contract (docs/DESIGN.md §7.2, §7.4,
 * §7.7, §7.8; `ScheduleDef`, `VolumeDef`, `JumpPadDef`, `VolumeState` in
 * `src/sim/types.ts`). Defined by P95 (M6 contracts) as todos; P98
 * (`VolumeSystem`, `CharacterMover`) turned every one into a passing test.
 *
 * A schedule is active exactly when `((t + phase) mod period) < active` with
 * `t = tick × TICK_DT`, evaluated once per tick. An inactive volume or pad does
 * nothing; a volume reports it in `VolumeState.active`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../src/maps/laundry-room';
import type { SensorEvent } from '../../src/sim/physics/physicsWorld';
import {
  Buttons,
  NULL_INPUT,
  TICK_DT,
  TICK_RATE,
  type Box3,
  type InputCommand,
  type JumpPadState,
  type MapDef,
  type PawnId,
  type PawnState,
  type ScheduleDef,
  type SimEvent,
  type VolumeDef,
  type VolumeKind,
  type VolumeState,
} from '../../src/sim/types';
import { VolumeSystem, scheduleActive } from '../../src/sim/volumes';
import { createWorld, type SimWorld } from '../../src/sim/world';
import {
  TEST_WORLD_RULES,
  flatMap,
  scriptedInput,
  worldOptions,
} from '../../src/sim/world/testing';

const worlds: SimWorld[] = [];
afterEach(() => {
  for (const w of worlds.splice(0)) w.dispose();
});

async function world(map: MapDef): Promise<SimWorld> {
  const w = await createWorld(worldOptions({ map, rules: { ...TEST_WORLD_RULES } }));
  worlds.push(w);
  return w;
}

/** A world on `map` with one player standing at the spawn (the origin) after one tick. */
async function standing(map: MapDef): Promise<{ w: SimWorld; id: PawnId }> {
  const w = await world(map);
  const id = w.addPlayer('p', { name: 'P', isBot: false });
  return { w, id };
}

function pawn(w: SimWorld, id: PawnId): PawnState {
  return w.getEntity(id) as PawnState;
}

function step(w: SimWorld, id: PawnId, input: Partial<InputCommand> = {}): readonly SimEvent[] {
  return w.step(new Map([[id, { ...NULL_INPUT, ...input }]]));
}

function run(w: SimWorld, id: PawnId, ticks: number, input: Partial<InputCommand> = {}) {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...step(w, id, input));
  return out;
}

const box = (min: [number, number, number], max: [number, number, number]): Box3 => ({
  min: { x: min[0], y: min[1], z: min[2] },
  max: { x: max[0], y: max[1], z: max[2] },
});

/** Around the spawn, floor to 3 m. */
const AT_SPAWN = box([-4, -1, -4], [4, 3, 4]);
/** The whole flat map. */
const EVERYWHERE = box([-99, -1, -99], [99, 3, 99]);
/** On for t in [3, 4) s of every 4 s cycle: inactive for the first 3 s. */
const LATE: ScheduleDef = { period: 4, active: 1, phase: 1 };
/** Never active during the first 60 s. */
const DORMANT: ScheduleDef = { period: 1000, active: 1, phase: 500 };

function volumeStates(w: SimWorld): VolumeState[] {
  return w.getState().entities.filter((e): e is VolumeState => e.kind === 'volume');
}

const enter = (actor: number, index: number): SensorEvent => ({
  type: 'enter',
  actor,
  sensor: 1,
  tag: { kind: 'volume', placementIndex: index },
});
const padEnter = (actor: number, index: number): SensorEvent => ({
  type: 'enter',
  actor,
  sensor: 2,
  tag: { kind: 'jumpPad', placementIndex: index },
});
const padExit = (actor: number, index: number): SensorEvent => ({
  ...padEnter(actor, index),
  type: 'exit',
});

describe('scheduled volumes and pads (P95 → P98)', () => {
  describe('schedule', () => {
    it('a volume without a schedule is always active and reports active: true', async () => {
      const { w } = await standing(flatMap({ volumes: [{ kind: 'water', box: AT_SPAWN }] }));
      expect(volumeStates(w)[0]?.active).toBe(true);
      for (let i = 0; i < 200; i++) {
        w.step(new Map());
        expect(volumeStates(w)[0]?.active).toBe(true);
      }
    });

    it('a scheduled volume is active at tick 0 with phase 0 and goes inactive at t = active', () => {
      const s: ScheduleDef = { period: 2, active: 1 };
      expect(scheduleActive(s, 0)).toBe(true);
      expect(scheduleActive(s, TICK_RATE - 1)).toBe(true);
      expect(scheduleActive(s, TICK_RATE)).toBe(false);
      const v = new VolumeSystem({
        jumpPads: [],
        volumes: [{ kind: 'water', box: AT_SPAWN, schedule: s }],
      });
      expect(v.volumeActive(0)).toBe(true);
      v.beginTick(TICK_RATE);
      expect(v.volumeActive(0)).toBe(false);
    });

    it('`phase` shifts the window earlier: with phase = active the volume starts inactive', () => {
      const s: ScheduleDef = { period: 2, active: 0.5, phase: 0.5 };
      expect(scheduleActive(s, 0)).toBe(false);
      // Active again at t = 1.5 s (1.5 + 0.5 = 2 ≡ 0), 30 ticks earlier than without phase.
      expect(scheduleActive(s, 89)).toBe(false);
      expect(scheduleActive(s, 90)).toBe(true);
      expect(scheduleActive(s, 119)).toBe(true);
      expect(scheduleActive(s, 120)).toBe(false);
      expect(scheduleActive({ period: 2, active: 0.5 }, 120)).toBe(true);
    });

    it('the window repeats every `period` seconds and the boundary is the tick whose time crosses it', () => {
      // 0.5 s period, 0.21 s on: the off boundary falls between ticks 12 (0.2 s) and 13 (0.2167 s).
      const s: ScheduleDef = { period: 0.5, active: 0.21 };
      for (let cycle = 0; cycle < 20; cycle++) {
        const base = cycle * 30;
        expect(scheduleActive(s, base), `cycle ${cycle}`).toBe(true);
        expect(scheduleActive(s, base + 12), `cycle ${cycle}`).toBe(true);
        expect(scheduleActive(s, base + 13), `cycle ${cycle}`).toBe(false);
        expect(scheduleActive(s, base + 29), `cycle ${cycle}`).toBe(false);
      }
      // A boundary exactly on a tick (0.2 s = tick 12) belongs to the next window.
      const exact: ScheduleDef = { period: 0.5, active: 0.2 };
      for (let cycle = 0; cycle < 200; cycle++) {
        expect(scheduleActive(exact, cycle * 30 + 11)).toBe(true);
        expect(scheduleActive(exact, cycle * 30 + 12)).toBe(false);
        expect(scheduleActive(exact, cycle * 30 + 30)).toBe(true);
      }
    });

    it('VolumeState.active mirrors the schedule every tick for every kind', async () => {
      const kinds: VolumeKind[] = ['kill', 'damage', 'water', 'push', 'slippery'];
      const schedule: ScheduleDef = { period: 0.75, active: 0.3, phase: 0.1 };
      const volumes: VolumeDef[] = kinds.map((kind, i) => ({
        kind,
        box: box([40 + 10 * i, -1, 40], [44 + 10 * i, 3, 44]),
        damagePerSecond: 10,
        push: { x: 0, y: 30, z: 0 },
        frictionScale: 0.3,
        schedule,
      }));
      const w = await world(flatMap({ volumes }));
      for (let i = 0; i < 180; i++) {
        w.step(new Map());
        const want = scheduleActive(schedule, w.tick);
        for (const s of volumeStates(w))
          expect(s.active, `tick ${w.tick} ${s.volumeKind}`).toBe(want);
      }
    });

    it('a scheduled jump pad reports JumpPadState.active', async () => {
      const schedule: ScheduleDef = { period: 1, active: 0.5 };
      const w = await world(
        flatMap({
          jumpPads: [
            {
              position: { x: 30, y: 0.5, z: 30 },
              size: { x: 2, y: 1, z: 2 },
              launch: { x: 0, y: 12, z: 0 },
              schedule,
            },
            {
              position: { x: 40, y: 0.5, z: 30 },
              size: { x: 2, y: 1, z: 2 },
              launch: { x: 0, y: 12, z: 0 },
            },
          ],
        }),
      );
      for (let i = 0; i < 120; i++) {
        w.step(new Map());
        const pads = w.getState().entities.filter((e): e is JumpPadState => e.kind === 'jumpPad');
        expect(pads[0]?.active).toBe(scheduleActive(schedule, w.tick));
        expect(pads[1]?.active).toBe(true);
      }
    });
  });

  describe('kill, damage and water', () => {
    it('a scheduled kill volume kills only while active', async () => {
      const { w, id } = await standing(
        flatMap({
          volumes: [{ kind: 'kill', box: AT_SPAWN, deathMessage: 'disposed', schedule: LATE }],
        }),
      );
      const early = run(w, id, 3 * TICK_RATE - 2);
      expect(early.filter((e) => e.type === 'death')).toEqual([]);
      expect(pawn(w, id).alive).toBe(true);
    });

    it('a pawn already inside when a kill volume turns on dies on that tick', async () => {
      const { w, id } = await standing(
        flatMap({
          volumes: [{ kind: 'kill', box: AT_SPAWN, deathMessage: 'disposed', schedule: LATE }],
        }),
      );
      const events = run(w, id, 3 * TICK_RATE + 5);
      const deaths = events.filter((e) => e.type === 'death');
      expect(deaths).toHaveLength(1);
      // Active from t = 3 s: tick 180 is the first tick whose time reaches it.
      expect(deaths[0]).toMatchObject({ tick: 3 * TICK_RATE, victim: id, message: 'disposed' });
    });

    it('a scheduled damage volume hurts only while active and the carry resets when it turns off', () => {
      // 3 dps over 0.5 s windows: 1.5 points per window, so 1 point and a 0.5 carry.
      const v = new VolumeSystem({
        jumpPads: [],
        volumes: [
          {
            kind: 'damage',
            box: AT_SPAWN,
            damagePerSecond: 3,
            schedule: { period: 1, active: 0.5 },
          },
        ],
      });
      const ctx = { isAlive: () => true };
      const byTick: number[] = [];
      for (let tick = 0; tick < 3 * TICK_RATE; tick++) {
        const out = v.update(tick, tick === 0 ? [enter(4, 0)] : [], ctx);
        byTick.push(out.damage.reduce((sum, d) => sum + d.amount, 0));
      }
      // Nothing while inactive.
      for (let tick = 0; tick < byTick.length; tick++) {
        if (!scheduleActive({ period: 1, active: 0.5 }, tick))
          expect(byTick[tick], `tick ${tick}`).toBe(0);
      }
      // One point per window: a carried 0.5 would have made the second window pay 2.
      const total = byTick.reduce((a, b) => a + b, 0);
      expect(total).toBe(3);
    });

    it('a scheduled water volume swims a pawn only while active (the bathtub drains)', async () => {
      const schedule: ScheduleDef = { period: 2, active: 1 };
      const { w, id } = await standing(
        flatMap({ volumes: [{ kind: 'water', box: AT_SPAWN, schedule }] }),
      );
      let wet = 0;
      let dry = 0;
      for (let i = 0; i < 4 * TICK_RATE; i++) {
        step(w, id);
        if (w.tick < 3) continue; // the spawn tick's sensors land a tick later
        const want = scheduleActive(schedule, w.tick);
        expect(w.inWater(id), `tick ${w.tick}`).toBe(want);
        if (want) wet++;
        else dry++;
      }
      expect(wet).toBeGreaterThan(100);
      expect(dry).toBeGreaterThan(100);
    });
  });

  describe('push', () => {
    it('a push volume accelerates a pawn each tick by `push` × TICK_DT on top of gravity and movement', async () => {
      const push = { x: 12, y: 6, z: -3 };
      const { w, id } = await standing(
        flatMap({ volumes: [{ kind: 'push', box: EVERYWHERE, push }] }),
      );
      run(w, id, 5);
      step(w, id, { buttons: Buttons.Jump });
      expect(pawn(w, id).grounded).toBe(false);
      for (let i = 0; i < 10; i++) {
        const before = { ...pawn(w, id).velocity };
        step(w, id);
        const after = pawn(w, id).velocity;
        expect(after.x - before.x).toBeCloseTo(push.x * TICK_DT, 9);
        expect(after.y - before.y).toBeCloseTo((push.y - 19) * TICK_DT, 9);
        expect(after.z - before.z).toBeCloseTo(push.z * TICK_DT, 9);
      }
    });

    it('a push volume lifts a pawn off the ground when its upward push exceeds gravity (the steam vent)', async () => {
      const { w, id } = await standing(
        flatMap({
          volumes: [
            { kind: 'push', box: box([-4, -1, -4], [4, 3, 4]), push: { x: 0, y: 40, z: 0 } },
            { kind: 'push', box: box([10, -1, 10], [14, 3, 14]), push: { x: 0, y: 15, z: 0 } },
          ],
        }),
      );
      run(w, id, 3);
      let top = 0;
      for (let i = 0; i < TICK_RATE; i++) {
        step(w, id);
        top = Math.max(top, pawn(w, id).position.y);
      }
      // Capsule centre starts 0.9 m up; the column is 3 m tall.
      expect(top).toBeGreaterThan(2.5);

      // A push weaker than gravity leaves a standing pawn on the floor.
      const weak = await standing(
        flatMap({ volumes: [{ kind: 'push', box: AT_SPAWN, push: { x: 0, y: 15, z: 0 } }] }),
      );
      run(weak.w, weak.id, 3);
      const y0 = pawn(weak.w, weak.id).position.y;
      for (let i = 0; i < TICK_RATE; i++) {
        step(weak.w, weak.id);
        expect(pawn(weak.w, weak.id).grounded).toBe(true);
      }
      expect(pawn(weak.w, weak.id).position.y).toBeCloseTo(y0, 6);
    });

    it('a push volume shoves a grounded pawn sideways against its own input (the running tap)', async () => {
      const left = { moveX: -1 };
      const control = await standing(flatMap());
      run(control.w, control.id, 3);
      run(control.w, control.id, 30, left);
      expect(pawn(control.w, control.id).position.x).toBeLessThan(-2);

      const { w, id } = await standing(
        flatMap({ volumes: [{ kind: 'push', box: AT_SPAWN, push: { x: 120, y: 0, z: 0 } }] }),
      );
      run(w, id, 3);
      run(w, id, 30, left);
      expect(pawn(w, id).grounded).toBe(true);
      expect(pawn(w, id).position.x).toBeGreaterThan(0.5);
    });

    it('an inactive push volume pushes nobody', async () => {
      const control = await standing(flatMap());
      const { w, id } = await standing(
        flatMap({
          volumes: [
            { kind: 'push', box: AT_SPAWN, push: { x: 120, y: 40, z: 0 }, schedule: DORMANT },
          ],
        }),
      );
      for (let i = 0; i < TICK_RATE; i++) {
        step(control.w, control.id, { moveX: -1 });
        step(w, id, { moveX: -1 });
        expect(pawn(w, id).position).toEqual(pawn(control.w, control.id).position);
      }
    });
  });

  describe('slippery', () => {
    const slick = (schedule?: ScheduleDef): MapDef =>
      flatMap({
        volumes: [
          {
            kind: 'slippery',
            box: box([-99, -1, -99], [99, 0.2, 99]),
            frictionScale: 0.25,
            ...(schedule ? { schedule } : {}),
          },
        ],
      });
    const speed = (p: PawnState): number => Math.hypot(p.velocity.x, p.velocity.z);

    it('a slippery volume scales ground acceleration by `frictionScale` so full speed takes longer', async () => {
      const control = await standing(flatMap());
      const ice = await standing(slick());
      for (const r of [control, ice]) run(r.w, r.id, 3);
      for (const r of [control, ice]) run(r.w, r.id, 9, { moveY: 1 });
      expect(speed(pawn(control.w, control.id))).toBeCloseTo(8.8, 6);
      // A quarter of the acceleration: 9 ticks give 9 / 60 × 58.7 × 0.25 ≈ 2.2 m/s.
      expect(speed(pawn(ice.w, ice.id))).toBeCloseTo(8.8 * 0.25, 1);
      run(ice.w, ice.id, 30, { moveY: 1 });
      expect(speed(pawn(ice.w, ice.id))).toBeCloseTo(8.8, 6);
    });

    it('a slippery volume scales ground friction by `frictionScale` so a pawn slides further after letting go', async () => {
      const slide = async (map: MapDef): Promise<number> => {
        const { w, id } = await standing(map);
        run(w, id, 3);
        run(w, id, 60, { moveY: 1 });
        const from = { ...pawn(w, id).position };
        run(w, id, 60);
        const to = pawn(w, id).position;
        expect(speed(pawn(w, id))).toBe(0);
        return Math.hypot(to.x - from.x, to.z - from.z);
      };
      const dry = await slide(flatMap());
      const wet = await slide(slick());
      // Braking distance v² / 2a grows as 1 / frictionScale.
      expect(wet / dry).toBeGreaterThan(3);
      expect(wet / dry).toBeLessThan(5);
    });

    it('a slippery volume leaves air movement, jumps and dodges unchanged', async () => {
      const control = await standing(flatMap());
      const ice = await standing(slick());
      for (const r of [control, ice]) run(r.w, r.id, 3);
      // Dodge from rest, steer in the air, jump on landing: identical while airborne.
      const script: Partial<InputCommand>[] = [
        { buttons: Buttons.DodgeLeft },
        ...Array.from({ length: 20 }, () => ({ moveY: 1 })),
      ];
      for (const input of script) {
        step(control.w, control.id, input);
        step(ice.w, ice.id, input);
        const a = pawn(control.w, control.id);
        const b = pawn(ice.w, ice.id);
        if (a.grounded || b.grounded) break;
        expect(b.velocity).toEqual(a.velocity);
        expect(b.position).toEqual(a.position);
      }
      // Back on the floor, a jump sets the same vertical speed.
      run(control.w, control.id, 40);
      run(ice.w, ice.id, 40);
      step(control.w, control.id, { buttons: Buttons.Jump });
      step(ice.w, ice.id, { buttons: Buttons.Jump });
      expect(pawn(ice.w, ice.id).velocity.y).toBe(pawn(control.w, control.id).velocity.y);
    });

    it('an inactive slippery volume leaves the floor as it was', async () => {
      const control = await standing(flatMap());
      const ice = await standing(slick(DORMANT));
      for (let i = 0; i < 90; i++) {
        const input = { moveY: i < 45 ? 1 : 0 };
        step(control.w, control.id, input);
        step(ice.w, ice.id, input);
        expect(pawn(ice.w, ice.id).position).toEqual(pawn(control.w, control.id).position);
      }
    });
  });

  describe('pads', () => {
    it('a scheduled pad launches only while active', () => {
      const schedule: ScheduleDef = { period: 1, active: 0.5 };
      const v = new VolumeSystem({
        jumpPads: [
          {
            position: { x: 0, y: 0, z: 0 },
            size: { x: 1, y: 1, z: 1 },
            launch: { x: 0, y: 10, z: 0 },
            schedule,
          },
        ],
        volumes: [],
      });
      const ctx = { isAlive: () => true };
      const launched: number[] = [];
      for (let tick = 0; tick < 120; tick++) {
        // Enter and leave every 7 ticks, across both halves of the cycle.
        const ev = tick % 7 === 0 ? [padEnter(3, 0)] : tick % 7 === 3 ? [padExit(3, 0)] : [];
        if (v.update(tick, ev, ctx).launches.length) launched.push(tick);
      }
      expect(launched.length).toBeGreaterThan(3);
      for (const tick of launched)
        expect(scheduleActive(schedule, tick), `tick ${tick}`).toBe(true);
      // Every entry while active launched.
      const entries = Array.from({ length: 120 }, (_, t) => t).filter(
        (t) => t % 7 === 0 && scheduleActive(schedule, t),
      );
      expect(launched).toEqual(entries);
    });

    it('a pawn standing on a pad when it turns on is not launched until it re-enters (a pad fires on entry)', async () => {
      const schedule: ScheduleDef = { period: 4, active: 2, phase: 3.5 }; // on for t in [0.5, 2.5) s
      const { w, id } = await standing(
        flatMap({
          jumpPads: [
            {
              position: { x: 0, y: 0.1, z: 0 },
              size: { x: 3, y: 0.2, z: 3 },
              launch: { x: 0, y: 12, z: 0 },
              schedule,
            },
          ],
        }),
      );
      const events = run(w, id, TICK_RATE);
      expect(events.filter((e) => e.type === 'jumpPad')).toEqual([]);
      expect(pawn(w, id).grounded).toBe(true);
      // Step off, come back while it is on: launched.
      run(w, id, 20, { moveX: 1 });
      const back = run(w, id, 25, { moveX: -1 });
      expect(back.filter((e) => e.type === 'jumpPad')).toHaveLength(1);
    });
  });

  describe('world', () => {
    it('the laundry room, with no schedules, behaves exactly as before P98', async () => {
      expect(
        LAUNDRY_ROOM.volumes.every(
          (v) => !v.schedule && v.kind !== 'push' && v.kind !== 'slippery',
        ),
      ).toBe(true);
      expect(LAUNDRY_ROOM.jumpPads.every((p) => !p.schedule)).toBe(true);
      const digest = await laundryDigest(600);
      // Recorded on `main` before P98 (the same script and digest): pawn
      // positions, velocities, health and every event over 600 ticks.
      expect(digest).toBe(LAUNDRY_DIGEST_600);
    }, 60_000);

    it('two worlds with the same inputs agree on every volume state and every pushed or slowed pawn after 600 ticks', async () => {
      const map = flatMap({
        spawns: [
          { position: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 },
          { position: { x: 6, y: 0, z: 0 }, yaw: 0, pitch: 0 },
        ],
        volumes: [
          {
            kind: 'push',
            box: box([-6, -1, -6], [2, 3, 6]),
            push: { x: 30, y: 25, z: -10 },
            schedule: { period: 1.3, active: 0.6 },
          },
          {
            kind: 'slippery',
            box: box([-20, -1, -20], [20, 0.2, 20]),
            frictionScale: 0.2,
            schedule: { period: 2.1, active: 1.4, phase: 0.3 },
          },
          {
            kind: 'damage',
            box: box([3, -1, -3], [9, 3, 3]),
            damagePerSecond: 7,
            schedule: { period: 0.9, active: 0.4 },
          },
          { kind: 'water', box: box([-3, -1, 4], [3, 3, 9]), schedule: { period: 3, active: 1 } },
        ],
        jumpPads: [
          {
            position: { x: 0, y: 0.2, z: -8 },
            size: { x: 3, y: 0.4, z: 3 },
            launch: { x: 0, y: 10, z: 4 },
            schedule: { period: 1.7, active: 0.5 },
          },
        ],
      });
      const play = async (): Promise<string> => {
        const w = await world(map);
        const ids = [0, 1].map((n) => w.addPlayer(`p${n}`, { name: `P${n}`, isBot: true }));
        for (let tick = 1; tick <= 600; tick++) {
          const inputs = new Map<PawnId, InputCommand>();
          ids.forEach((id, n) =>
            inputs.set(id, {
              ...scriptedInput(n, tick),
              buttons: scriptedInput(n, tick).buttons & ~(Buttons.Fire | Buttons.AltFire),
            }),
          );
          w.step(inputs);
        }
        return JSON.stringify(w.getState().entities);
      };
      const a = await play();
      const b = await play();
      expect(a).toBe(b);
    }, 60_000);
  });
});

/**
 * Hash of a 600-tick laundry run with four scripted pawns: every pawn's
 * position, velocity, health and alive flag each tick, and every event.
 */
const LAUNDRY_DIGEST_600 = '4e2f549a';

async function laundryDigest(ticks: number): Promise<string> {
  const w = await createWorld(worldOptions());
  worlds.push(w);
  const ids = [0, 1, 2, 3].map((n) =>
    w.addPlayer(`bot:${n}`, { name: `Bot ${n}`, isBot: true, skill: n }),
  );
  let h = 0x811c9dc5;
  const mix = (s: string): void => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  };
  for (let tick = 1; tick <= ticks; tick++) {
    const inputs = new Map<PawnId, InputCommand>();
    ids.forEach((id, n) => inputs.set(id, scriptedInput(n, tick)));
    mix(JSON.stringify(w.step(inputs)));
    for (const id of ids) {
      const p = w.getEntity(id) as PawnState;
      mix(JSON.stringify([p.position, p.velocity, p.health, p.alive]));
    }
  }
  return h.toString(16).padStart(8, '0');
}
