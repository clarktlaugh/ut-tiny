/**
 * Mover contract (docs/DESIGN.md §7.3, §7.5, §7.6, §8.1; `MoverDef`,
 * `MoverState` in `src/sim/types.ts`). Defined by P95 (M6 contracts) as todos;
 * P97 (`MoverSystem`, `src/sim/movers.ts`) turned every one into a passing
 * test.
 *
 * The sim owns the motion: a mover's pose is a function of the tick and its
 * def, its collider moves with it, it carries what stands on it and hurts what
 * it hits. The renderer mirrors `MoverState` and never animates a mover.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../src/maps/laundry-room';
import { bakeNavMesh } from '../../src/nav/bake';
import { MoverSystem } from '../../src/sim/movers';
import { HitMask } from '../../src/sim/physics';
import { rotateVec } from '../../src/sim/physics/shapes';
import {
  Buttons,
  NO_ENTITY,
  NULL_INPUT,
  TICK_DT,
  TICK_RATE,
  type InputCommand,
  type MapDef,
  type MoverDef,
  type MoverState,
  type PawnId,
  type PawnState,
  type SimEvent,
  type Vec3,
} from '../../src/sim/types';
import { createWorld, type SimWorld } from '../../src/sim/world';
import {
  TEST_WORLD_RULES,
  flatMap,
  scriptedInput,
  worldOptions,
} from '../../src/sim/world/testing';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const near = (a: Vec3, b: Vec3, eps = 1e-6): boolean =>
  Math.abs(a.x - b.x) < eps && Math.abs(a.y - b.y) < eps && Math.abs(a.z - b.z) < eps;

const box = (position: Vec3, size: Vec3): MoverDef['brush'] => ({
  shape: 'box',
  position,
  size,
  material: 'test',
});

/** 4 × 0.5 × 4 platform on the floor, 2 m/s along +X, 10 m there and back. */
const PLATFORM: MoverDef = {
  brush: box(v(0, 0.25, 0), v(4, 0.5, 4)),
  motion: { kind: 'path', waypoints: [v(0, 0.25, 0), v(10, 0.25, 0)], speed: 2, mode: 'pingPong' },
};

/** A 2 m high turntable, radius 5, turning at 1 rad/s about +Y. */
const TABLE: MoverDef = {
  brush: { shape: 'cylinder', position: v(0, 1, 0), size: v(10, 2, 0), material: 'test' },
  motion: { kind: 'spin', pivot: v(0, 1, 0), axis: v(0, 1, 0), rate: 1 },
};

/** A wall sliding along +X through the origin at 6 m/s, hitting for 10 with knockback 8. */
const RAM: MoverDef = {
  brush: box(v(-6, 2, 0), v(1, 4, 6)),
  motion: { kind: 'path', waypoints: [v(-6, 2, 0), v(6, 2, 0)], speed: 6, mode: 'pingPong' },
  contactDamage: 10,
  knockback: 8,
};

const worlds: SimWorld[] = [];
afterEach(() => {
  for (const w of worlds.splice(0)) w.dispose();
});

async function world(movers: MoverDef[], spawn: Vec3): Promise<SimWorld> {
  const map: MapDef = flatMap({ movers, spawns: [{ position: spawn, yaw: 0, pitch: 0 }] });
  const w = await createWorld(
    worldOptions({ map, rules: { ...TEST_WORLD_RULES, spawnProtection: 0 } }),
  );
  worlds.push(w);
  return w;
}

const pawn = (w: SimWorld, id: PawnId): PawnState => w.getEntity(id) as PawnState;
const moverOf = (w: SimWorld, index = 0): MoverState =>
  w
    .getState()
    .entities.find(
      (e): e is MoverState => e.kind === 'mover' && e.placementIndex === index,
    ) as MoverState;

function run(w: SimWorld, ticks: number, input?: () => InputCommand, id?: PawnId): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const inputs = new Map<PawnId, InputCommand>();
    if (input && id !== undefined) inputs.set(id, input());
    out.push(...w.step(inputs));
  }
  return out;
}

describe('movers (P95 → P97)', () => {
  describe('motion', () => {
    const square: MoverDef = {
      brush: box(v(0, 1, 0), v(1, 1, 1)),
      motion: {
        kind: 'path',
        waypoints: [v(0, 1, 0), v(6, 1, 0), v(6, 1, 6)],
        speed: 3,
        mode: 'loop',
      },
    };

    it('a path mover in loop mode visits its waypoints in order at `speed` and returns to the first', () => {
      const sys = new MoverSystem([square]);
      // Perimeter 6 + 6 + √72 at 3 m/s.
      const at = (seconds: number): Vec3 => sys.poseAt(0, Math.round(seconds * TICK_RATE)).position;
      expect(near(at(2), v(6, 1, 0))).toBe(true);
      expect(near(at(4), v(6, 1, 6))).toBe(true);
      expect(near(at((12 + Math.sqrt(72)) / 3), v(0, 1, 0), 0.05)).toBe(true);
      expect(sys.kinematicsAt(0, TICK_RATE).velocity.x).toBeCloseTo(3, 6);
    });

    it('a path mover in pingPong mode reverses at the last waypoint and again at the first', () => {
      const sys = new MoverSystem([
        { ...square, motion: { ...square.motion, mode: 'pingPong' } as MoverDef['motion'] },
      ]);
      const at = (seconds: number): Vec3 => sys.poseAt(0, Math.round(seconds * TICK_RATE)).position;
      expect(near(at(4), v(6, 1, 6))).toBe(true);
      expect(near(at(6), v(6, 1, 0))).toBe(true);
      expect(near(at(8), v(0, 1, 0))).toBe(true);
      expect(sys.kinematicsAt(0, 5 * TICK_RATE).velocity.z).toBeCloseTo(-3, 6);
    });

    it('a spin mover turns about `axis` through `pivot` at `rate` radians per second', () => {
      const sys = new MoverSystem([
        {
          brush: box(v(2, 3, 0), v(2, 0.2, 0.4)),
          motion: { kind: 'spin', pivot: v(0, 3, 0), axis: v(0, 1, 0), rate: Math.PI },
        },
      ]);
      const half = sys.poseAt(0, TICK_RATE / 2);
      expect(near(half.position, v(0, 3, -2))).toBe(true);
      expect(near(rotateVec(half.rotation, v(1, 0, 0)), v(0, 0, -1))).toBe(true);
      expect(near(sys.poseAt(0, TICK_RATE).position, v(-2, 3, 0))).toBe(true);
    });

    it('`phase` 0.5 starts a mover half way round its cycle; the pose at tick 0 matches brush.position at phase 0', () => {
      const sys = new MoverSystem([
        PLATFORM,
        { ...PLATFORM, phase: 0.5 },
        TABLE,
        { ...TABLE, phase: 0.5 },
      ]);
      expect(sys.poseAt(0, 0).position).toEqual(PLATFORM.brush.position);
      expect(near(sys.poseAt(1, 0).position, v(10, 0.25, 0))).toBe(true);
      expect(sys.poseAt(2, 0).position).toEqual(TABLE.brush.position);
      expect(near(rotateVec(sys.poseAt(3, 0).rotation, v(1, 0, 0)), v(-1, 0, 0))).toBe(true);
    });

    it('MoverState mirrors the brush centre, rotation, velocity and angular velocity every tick', async () => {
      const w = await world([PLATFORM, TABLE], v(-50, 0, -50));
      const sys = new MoverSystem([PLATFORM, TABLE]);
      for (let t = 1; t <= 90; t++) {
        w.step(new Map());
        for (const i of [0, 1]) {
          const s = moverOf(w, i);
          const k = sys.kinematicsAt(i, t);
          expect(s).toMatchObject({
            position: k.position,
            rotation: k.rotation,
            velocity: k.velocity,
            angularVelocity: k.angularVelocity,
          });
        }
      }
      expect(moverOf(w, 1).angularVelocity).toEqual(v(0, 1, 0));
    });

    it('a mover is a `mover` entity spawned at match start and never destroyed', async () => {
      const w = await world([PLATFORM], v(-50, 0, -50));
      const first = w.step(new Map());
      const id = moverOf(w).id;
      expect(first).toContainEqual(
        expect.objectContaining({ type: 'entitySpawned', id, kind: 'mover' }),
      );
      const rest = run(w, 900);
      expect(rest.some((e) => e.type === 'entityDestroyed' && e.id === id)).toBe(false);
      expect(moverOf(w).id).toBe(id);
    });
  });

  describe('carry', () => {
    it('a pawn standing on a path mover moves with it', async () => {
      const w = await world([PLATFORM], v(0, 0.5, 0));
      const id = w.addPlayer('p', { name: 'P', isBot: false });
      run(w, 20);
      const x0 = pawn(w, id).position.x;
      run(w, 60);
      expect(pawn(w, id).position.x - x0).toBeCloseTo(2, 2);
      expect(pawn(w, id).grounded).toBe(true);
    });

    it('a pawn standing on a spinning mover is carried round and turned with it', async () => {
      const w = await world([TABLE], v(3, 2, 0));
      const id = w.addPlayer('p', { name: 'P', isBot: false });
      run(w, 10);
      const p0 = pawn(w, id);
      const keepView = (): InputCommand => ({ ...NULL_INPUT, yaw: pawn(w, id).yaw });
      run(w, TICK_RATE, keepView, id);
      const p1 = pawn(w, id);
      const angle = (p: Vec3): number => Math.atan2(-p.z, p.x);
      expect(angle(p1.position) - angle(p0.position)).toBeCloseTo(1, 2);
      expect(p1.yaw - p0.yaw).toBeCloseTo(1, 2);
    });

    it('a spinning mover throws a pawn off at the edge once its own motion carries it past the rim', async () => {
      const w = await world(
        [{ ...TABLE, motion: { ...TABLE.motion, rate: 2 } as MoverDef['motion'] }],
        v(0, 2, 0),
      );
      const id = w.addPlayer('p', { name: 'P', isBot: false });
      run(w, 5);
      const ahead = (): InputCommand => ({ ...NULL_INPUT, yaw: pawn(w, id).yaw, moveY: 1 });
      let off: PawnState | null = null;
      for (let i = 0; i < 300 && !off; i++) {
        run(w, 1, ahead, id);
        const s = pawn(w, id);
        if (!s.grounded && Math.hypot(s.position.x, s.position.z) > 4.5) off = s;
      }
      expect(off).not.toBeNull();
      const s = off as PawnState;
      const r = Math.hypot(s.position.x, s.position.z);
      const tangential = (s.velocity.x * s.position.z - s.velocity.z * s.position.x) / r;
      expect(tangential).toBeGreaterThan(0.8 * 2 * r);
    });

    it('a mover with carry false slides out from under a standing pawn', async () => {
      const w = await world([{ ...PLATFORM, carry: false }], v(0, 0.5, 0));
      const id = w.addPlayer('p', { name: 'P', isBot: false });
      run(w, 20);
      const p0 = pawn(w, id).position;
      run(w, 120);
      const p1 = pawn(w, id).position;
      expect(p1.x).toBeCloseTo(p0.x, 3);
      expect(p1.y).toBeLessThan(p0.y - 0.4);
    });

    it('a pawn that jumps off a moving mover keeps the mover velocity it had', async () => {
      const w = await world([PLATFORM], v(0, 0.5, 0));
      const id = w.addPlayer('p', { name: 'P', isBot: false });
      run(w, 20);
      run(w, 1, () => ({ ...NULL_INPUT, buttons: Buttons.Jump }), id);
      run(w, 15);
      expect(pawn(w, id).grounded).toBe(false);
      expect(pawn(w, id).velocity.x).toBeCloseTo(2, 3);
    });
  });

  describe('contact', () => {
    it('a mover hitting a pawn applies its contact damage and knockback once per contact', async () => {
      const w = await world([RAM], v(0, 0, 0));
      const id = w.addPlayer('p', { name: 'P', isBot: false });
      let hits: SimEvent[] = [];
      for (let i = 0; i < 120 && hits.length === 0; i++) {
        hits = run(w, 1).filter((e) => e.type === 'damage');
      }
      expect(hits).toHaveLength(1);
      expect(pawn(w, id).health).toBe(90);
      // Knockback 8 m/s along the ram's +X motion (and a lift off the floor).
      expect(pawn(w, id).velocity.x).toBeCloseTo(8, 3);
      expect(run(w, 15).some((e) => e.type === 'damage')).toBe(false);
    });

    it('the pawn must leave the brush before the same mover can hit it again', async () => {
      const ram: MoverDef = {
        brush: box(v(-3, 2, 0), v(1, 4, 6)),
        motion: { kind: 'path', waypoints: [v(-3, 2, 0), v(-1, 2, 0)], speed: 2, mode: 'pingPong' },
        contactDamage: 5,
      };
      const w = await world([ram], v(-0.8, 0, 0));
      const id = w.addPlayer('p', { name: 'P', isBot: false });
      // Leaning into the ram for 2 s: one contact, one hit.
      const lean = (): InputCommand => ({ ...NULL_INPUT, yaw: Math.PI / 2, moveY: 1 });
      expect(run(w, 2 * TICK_RATE, lean, id).filter((e) => e.type === 'damage')).toHaveLength(1);
      // Going back to x −0.8 between strokes: the ram backs off (the contact ends) and hits again.
      const home = (): InputCommand => ({
        ...NULL_INPUT,
        yaw: Math.PI / 2,
        moveY: Math.max(-1, Math.min(1, (pawn(w, id).position.x + 0.8) * 2)),
      });
      expect(run(w, 4 * TICK_RATE, home, id).filter((e) => e.type === 'damage').length).toBe(2);
    });

    it('contact damage is reported as `damage` events of type `mover` with no instigator', async () => {
      const w = await world([RAM], v(0, 0, 0));
      const id = w.addPlayer('p', { name: 'P', isBot: false });
      const hit = run(w, 120).find((e) => e.type === 'damage');
      expect(hit).toMatchObject({
        type: 'damage',
        target: id,
        instigator: NO_ENTITY,
        damageType: 'mover',
        amount: 10,
      });
    });

    it('a mover without contactDamage or knockback only displaces the pawn out of its way', async () => {
      const w = await world(
        [{ ...RAM, contactDamage: undefined, knockback: undefined }],
        v(0, 0, 0),
      );
      const id = w.addPlayer('p', { name: 'P', isBot: false });
      for (let i = 0; i < 90; i++) {
        expect(run(w, 1).some((e) => e.type === 'damage')).toBe(false);
        // Never inside: the face is 0.5 m ahead of the centre, the capsule 0.4 m wide.
        if (pawn(w, id).position.x < 5) {
          expect(pawn(w, id).position.x).toBeGreaterThan(moverOf(w).position.x + 0.88);
        }
      }
      expect(pawn(w, id).health).toBe(100);
      expect(pawn(w, id).velocity.y).toBe(0);
    });

    it('a pawn riding a mover is not a contact: it takes no damage and no knockback', async () => {
      const w = await world([{ ...TABLE, contactDamage: 40, knockback: 20 }], v(3, 2, 0));
      const id = w.addPlayer('p', { name: 'P', isBot: false });
      const events = run(w, 3 * TICK_RATE);
      expect(events.some((e) => e.type === 'damage')).toBe(false);
      expect(pawn(w, id).grounded).toBe(true);
      expect(Math.hypot(pawn(w, id).position.x, pawn(w, id).position.z)).toBeCloseTo(3, 2);
    });
  });

  describe('world', () => {
    it('mover brushes are excluded from the nav bake and from the static collision world', async () => {
      const map = flatMap({ movers: [PLATFORM] });
      expect(bakeNavMesh(map)).toEqual(bakeNavMesh(flatMap()));
      const w = await createWorld(worldOptions({ map }));
      worlds.push(w);
      // Traces hit the mover (as a mover, not a brush), where it is now.
      const hit = w.physics.raycast(v(0, 5, 0), v(0, -1, 0), 10, { mask: HitMask.World });
      expect(hit?.collider).toEqual({ kind: 'mover', index: 0 });
      run(w, 3 * TICK_RATE);
      const later = w.physics.raycast(v(0, 5, 0), v(0, -1, 0), 10, { mask: HitMask.World });
      expect(later?.collider).toEqual({ kind: 'brush', index: 0 });
      expect(w.physics.raycast(v(6, 5, 0), v(0, -1, 0), 10)?.collider).toEqual({
        kind: 'mover',
        index: 0,
      });
    });

    it('a map without `movers` builds the same world and nav as before P97 (the laundry room)', async () => {
      expect(LAUNDRY_ROOM.movers ?? []).toHaveLength(0);
      const w = await createWorld(worldOptions());
      worlds.push(w);
      expect(w.movers.count).toBe(0);
      expect(w.physics.moverCount).toBe(0);
      const ids = [0, 1].map((n) => w.addPlayer(`bot:${n}`, { name: `B${n}`, isBot: true }));
      for (let t = 1; t <= 120; t++) {
        const inputs = new Map<PawnId, InputCommand>();
        ids.forEach((id, n) => inputs.set(id, scriptedInput(n, t)));
        w.step(inputs);
      }
      expect(w.getState().entities.some((e) => e.kind === 'mover')).toBe(false);
      // Entity ids are allocated as before: no mover takes one.
      const ids0 = w
        .getState()
        .entities.filter((e) => e.kind === 'pickup' || e.kind === 'jumpPad' || e.kind === 'volume')
        .map((e) => e.id);
      expect(Math.max(...ids0)).toBeLessThan(Math.min(...ids));
      // The nav bake reads `brushes` only (see the test above), and the bot and
      // nav suites pin the laundry room's mesh and routes.
    }, 60_000);

    it('two worlds with the same inputs agree on every mover state and every carried pawn after 600 ticks', async () => {
      const make = async (): Promise<SimWorld> => {
        const w = await world(
          [
            PLATFORM,
            TABLE,
            {
              ...RAM,
              brush: box(v(-6, 2, 20), v(1, 4, 6)),
              motion: {
                ...RAM.motion,
                waypoints: [v(-6, 2, 20), v(6, 2, 20)],
              } as MoverDef['motion'],
            },
          ],
          v(0, 0.5, 0),
        );
        const ids = [0, 1, 2].map((n) => w.addPlayer(`bot:${n}`, { name: `B${n}`, isBot: true }));
        for (let t = 1; t <= 600; t++) {
          const inputs = new Map<PawnId, InputCommand>();
          ids.forEach((id, n) => inputs.set(id, scriptedInput(n, t)));
          w.step(inputs);
        }
        return w;
      };
      const a = await make();
      const b = await make();
      expect(a.getState()).toEqual(b.getState());
      expect(a.tick * TICK_DT).toBe(10);
    }, 60_000);
  });
});
