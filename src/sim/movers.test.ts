/**
 * P97: `MoverSystem` motion (pure) and movers in a running world: carry,
 * fling, contact push, contact damage once per contact, determinism and the
 * §12 tick budget.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { carryBetween, CORNER_EASE, MoverSystem, quatFromAxisAngle, turnYaw } from './movers';
import { rotateVec } from './physics/shapes';
import {
  Buttons,
  NULL_INPUT,
  TICK_RATE,
  type InputCommand,
  type MapDef,
  type MoverDef,
  type MoverState,
  type PawnId,
  type PawnState,
  type SimEvent,
  type Vec3,
} from './types';
import { TEST_WORLD_RULES, flatMap, scriptedInput, worldOptions } from './world/testing';
import { createWorld, type SimWorld } from './world';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

function expectNear(a: Vec3, b: Vec3, eps = 1e-6): void {
  expect(Math.abs(a.x - b.x), `x ${a.x} vs ${b.x}`).toBeLessThan(eps);
  expect(Math.abs(a.y - b.y), `y ${a.y} vs ${b.y}`).toBeLessThan(eps);
  expect(Math.abs(a.z - b.z), `z ${a.z} vs ${b.z}`).toBeLessThan(eps);
}

function box(position: Vec3, size: Vec3, yaw = 0): MoverDef['brush'] {
  return { shape: 'box', position, size, yaw, material: 'test' };
}

/** A square path, 10 m a side, at 5 m/s: 2 s per side, 8 s per loop. */
const SQUARE: MoverDef = {
  brush: box(v(0, 1, 0), v(2, 0.5, 2)),
  motion: {
    kind: 'path',
    waypoints: [v(0, 1, 0), v(10, 1, 0), v(10, 1, 10), v(0, 1, 10)],
    speed: 5,
    mode: 'loop',
  },
};

describe('MoverSystem motion', () => {
  it('loop: visits the waypoints in order at speed and returns to the first', () => {
    const sys = new MoverSystem([SQUARE]);
    const at = (s: number) => sys.poseAt(0, Math.round(s * TICK_RATE)).position;
    expectNear(at(0), v(0, 1, 0));
    expectNear(at(1), v(5, 1, 0));
    expectNear(at(2), v(10, 1, 0));
    expectNear(at(4), v(10, 1, 10));
    expectNear(at(6), v(0, 1, 10));
    expectNear(at(7), v(0, 1, 5));
    expectNear(at(8), v(0, 1, 0));
    expectNear(at(80), v(0, 1, 0), 1e-5);
    const k = sys.kinematicsAt(0, TICK_RATE);
    expectNear(k.velocity, v(5, 0, 0), 1e-6);
    expectNear(k.angularVelocity, v(0, 0, 0));
  });

  it('pingPong: reverses at the last waypoint and again at the first', () => {
    const sys = new MoverSystem([
      { ...SQUARE, motion: { ...SQUARE.motion, mode: 'pingPong' } as MoverDef['motion'] },
    ]);
    const at = (s: number) => sys.poseAt(0, Math.round(s * TICK_RATE)).position;
    expectNear(at(6), v(0, 1, 10));
    expectNear(at(8), v(10, 1, 10));
    expectNear(at(10), v(10, 1, 0));
    expectNear(at(12), v(0, 1, 0));
    expectNear(at(13), v(5, 1, 0));
    expect(sys.kinematicsAt(0, Math.round(7 * TICK_RATE)).velocity.x).toBeCloseTo(5, 6);
    expect(sys.kinematicsAt(0, Math.round(9 * TICK_RATE)).velocity.z).toBeCloseTo(-5, 6);
  });

  it('spin: turns about the axis through the pivot at rate', () => {
    const def: MoverDef = {
      brush: box(v(3, 2, 0), v(2, 0.2, 0.5)),
      motion: { kind: 'spin', pivot: v(0, 2, 0), axis: v(0, 1, 0), rate: Math.PI / 2 },
    };
    const sys = new MoverSystem([def]);
    // A quarter turn per second, right-handed about +Y: +X goes to −Z.
    const p = sys.poseAt(0, TICK_RATE);
    expectNear(p.position, v(0, 2, -3));
    expectNear(rotateVec(p.rotation, v(1, 0, 0)), v(0, 0, -1));
    const k = sys.kinematicsAt(0, TICK_RATE);
    expectNear(k.angularVelocity, v(0, Math.PI / 2, 0));
    // Chord velocity of a point at radius 3: close to ω r.
    expect(Math.hypot(k.velocity.x, k.velocity.z)).toBeCloseTo((Math.PI / 2) * 3, 3);
    // A horizontal axis (the foosball rods).
    const rod = new MoverSystem([
      { ...def, motion: { kind: 'spin', pivot: v(0, 2, 0), axis: v(0, 0, 1), rate: -Math.PI } },
    ]);
    expectNear(rod.poseAt(0, TICK_RATE / 2).position, v(0, -1, 0));
  });

  it('phase 0.5 starts half way round; phase 0 at tick 0 is the brush pose', () => {
    const sys = new MoverSystem([SQUARE, { ...SQUARE, phase: 0.5 }]);
    expectNear(sys.poseAt(0, 0).position, SQUARE.brush.position);
    expectNear(sys.poseAt(1, 0).position, v(10, 1, 10));
    const spin: MoverDef = {
      brush: box(v(2, 0, 0), v(1, 1, 1), 0.3),
      motion: { kind: 'spin', pivot: v(0, 0, 0), axis: v(0, 1, 0), rate: -2 },
      phase: 0.25,
    };
    const s2 = new MoverSystem([{ ...spin, phase: 0 }, spin]);
    expectNear(s2.poseAt(0, 0).position, spin.brush.position);
    // A quarter turn clockwise (negative rate) from +X is +Z.
    expectNear(s2.poseAt(1, 0).position, v(0, 0, 2));
  });

  it('a degenerate def stands still at its brush pose', () => {
    const sys = new MoverSystem([
      {
        brush: box(v(1, 2, 3), v(1, 1, 1)),
        motion: { kind: 'path', waypoints: [v(1, 2, 3)], speed: 2, mode: 'loop' },
      },
      {
        brush: box(v(1, 2, 3), v(1, 1, 1)),
        motion: { kind: 'spin', pivot: v(0, 0, 0), axis: v(0, 0, 0), rate: 1 },
      },
    ]);
    for (const i of [0, 1]) {
      expectNear(sys.poseAt(i, 123).position, v(1, 2, 3));
      expectNear(sys.kinematicsAt(i, 123).velocity, v(0, 0, 0));
    }
  });

  it('carry and turn helpers follow the rigid motion', () => {
    const from = { position: v(0, 0, 0), rotation: quatFromAxisAngle(v(0, 1, 0), 0) };
    const to = { position: v(1, 0, 0), rotation: quatFromAxisAngle(v(0, 1, 0), Math.PI / 2) };
    expectNear(carryBetween(from, to, v(2, 1, 0)), v(1, 1, -2));
    expect(turnYaw(0, to.rotation)).toBeCloseTo(Math.PI / 2, 9);
    // Continuous with the input yaw across ±π.
    expect(turnYaw(3, quatFromAxisAngle(v(0, 1, 0), 0.5))).toBeCloseTo(3.5, 9);
  });

  it('swept bounds cover the path and the spin circle', () => {
    const sys = new MoverSystem([
      SQUARE,
      {
        brush: box(v(3, 5, 0), v(2, 0.2, 0.5)),
        motion: { kind: 'spin', pivot: v(0, 5, 0), axis: v(0, 1, 0), rate: 1 },
      },
    ]);
    const a = sys.sweptBounds(0);
    expectNear(a.min, v(-1, 0.75, -1));
    expectNear(a.max, v(11, 1.25, 11));
    const b = sys.sweptBounds(1);
    const r = Math.hypot(4, 0.25);
    expectNear(b.min, v(-r, 4.9, -r), 1e-9);
    expectNear(b.max, v(r, 5.1, r), 1e-9);
  });
});

// ---------------------------------------------------------------------------
// In a world
// ---------------------------------------------------------------------------

const worlds: SimWorld[] = [];
afterEach(() => {
  for (const w of worlds.splice(0)) w.dispose();
});

async function world(map: MapDef, spawnProtection = 0): Promise<SimWorld> {
  const w = await createWorld(
    worldOptions({ map, rules: { ...TEST_WORLD_RULES, spawnProtection } }),
  );
  worlds.push(w);
  return w;
}

function pawn(w: SimWorld, id: PawnId): PawnState {
  return w.getEntity(id) as PawnState;
}

function moverEntity(w: SimWorld, index = 0): MoverState {
  return w
    .getState()
    .entities.find(
      (e): e is MoverState => e.kind === 'mover' && e.placementIndex === index,
    ) as MoverState;
}

function run(
  w: SimWorld,
  ticks: number,
  input?: (tick: number) => InputCommand,
  id?: PawnId,
): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const inputs = new Map<PawnId, InputCommand>();
    if (input && id !== undefined) inputs.set(id, input(w.tick + 1));
    all.push(...w.step(inputs));
  }
  return all;
}

/** A map with one pawn spawn at `spawn` (feet) and the given movers. */
function moverMap(movers: MoverDef[], spawn: Vec3, extra: Partial<MapDef> = {}): MapDef {
  return flatMap({ movers, spawns: [{ position: spawn, yaw: 0, pitch: 0 }], ...extra });
}

/** A 6 × 0.5 × 6 platform on the floor, moving along +X at 2 m/s for 20 m, ping-pong. */
const SLIDER: MoverDef = {
  brush: box(v(0, 0.25, 0), v(6, 0.5, 6)),
  motion: { kind: 'path', waypoints: [v(0, 0.25, 0), v(20, 0.25, 0)], speed: 2, mode: 'pingPong' },
};

/** A disc, radius 5, 0.5 thick on the floor, turning at 1 rad/s about +Y through its centre. */
const DISC: MoverDef = {
  brush: { shape: 'cylinder', position: v(0, 0.25, 0), size: v(10, 0.5, 0), material: 'test' },
  motion: { kind: 'spin', pivot: v(0, 0.25, 0), axis: v(0, 1, 0), rate: 1 },
};

describe('movers in a world', () => {
  it('spawns one mover entity per def that mirrors the pose every tick', async () => {
    const w = await world(moverMap([SLIDER, DISC], v(-50, 0, -50)));
    const spawned = w
      .step(new Map())
      .filter((e) => e.type === 'entitySpawned' && e.kind === 'mover');
    expect(spawned).toHaveLength(2);
    run(w, 59);
    const m = moverEntity(w, 0);
    expectNear(m.position, w.movers.poseAt(0, 60).position);
    expect(m.velocity.x).toBeCloseTo(2, 6);
    expectNear(m.angularVelocity, v(0, 0, 0));
    expectNear(moverEntity(w, 1).angularVelocity, v(0, 1, 0));
    expect(w.physics.moverPose(0)?.position).toEqual(m.position);
    // Never destroyed.
    const later = run(w, 600);
    expect(later.some((e) => e.type === 'entityDestroyed' && e.kind === 'mover')).toBe(false);
  });

  it('carries a pawn standing on a path mover', async () => {
    const w = await world(moverMap([SLIDER], v(0, 0.5, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    run(w, 30);
    const start = pawn(w, id).position;
    expect(pawn(w, id).grounded).toBe(true);
    run(w, 120);
    const end = pawn(w, id).position;
    // 2 s at 2 m/s.
    expect(end.x - start.x).toBeCloseTo(4, 2);
    expect(end.y).toBeCloseTo(start.y, 3);
    expect(pawn(w, id).velocity.x).toBeCloseTo(2, 3);
  });

  it('carries a pawn round a spinning mover and turns it with it', async () => {
    const w = await world(moverMap([DISC], v(3, 0.5, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    run(w, 10);
    const a0 = Math.atan2(-pawn(w, id).position.z, pawn(w, id).position.x);
    const yaw0 = pawn(w, id).yaw;
    // A controller that keeps the view it is given.
    const follow = (): InputCommand => ({ ...NULL_INPUT, yaw: pawn(w, id).yaw });
    run(w, 60, follow, id);
    const p = pawn(w, id).position;
    expect(Math.hypot(p.x, p.z)).toBeCloseTo(3, 2);
    expect(Math.atan2(-p.z, p.x) - a0).toBeCloseTo(1, 2);
    expect(pawn(w, id).yaw - yaw0).toBeCloseTo(1, 2);
  });

  it('throws a pawn walking off the rim of a spinning mover at the tangent velocity', async () => {
    // A 2 m high turntable, so stepping off its rim is a fall, not a step down.
    const table: MoverDef = {
      brush: { shape: 'cylinder', position: v(0, 1, 0), size: v(10, 2, 0), material: 'test' },
      motion: { kind: 'spin', pivot: v(0, 1, 0), axis: v(0, 1, 0), rate: 2 },
    };
    const w = await world(moverMap([table], v(0, 2, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    run(w, 5);
    // Standing still at the centre, the snapshot velocity is the surface's there: none.
    const still = pawn(w, id);
    expect(Math.hypot(still.velocity.x, still.velocity.z)).toBeLessThan(0.1);
    // Walk straight ahead, keeping the view the table turns: a radial walk in the table's frame.
    const ahead = (): InputCommand => ({ ...NULL_INPUT, yaw: pawn(w, id).yaw, moveY: 1 });
    let left: PawnState | null = null;
    for (let i = 0; i < 300 && !left; i++) {
      run(w, 1, ahead, id);
      const s = pawn(w, id);
      if (!s.grounded && Math.hypot(s.position.x, s.position.z) > 4.5) left = s;
    }
    expect(left).not.toBeNull();
    const s = left as PawnState;
    const r = Math.hypot(s.position.x, s.position.z);
    // Tangent of a +2 rad/s turn about +Y at (x, z) is along (z, −x): the rim speed 2r is kept.
    const along = (s.velocity.x * s.position.z - s.velocity.z * s.position.x) / r;
    expect(along).toBeGreaterThan(2 * r * 0.8);
    expect(along).toBeLessThan(2 * r * 1.2);
  });

  it('a mover with carry false slides out from under a standing pawn', async () => {
    const w = await world(moverMap([{ ...SLIDER, carry: false }], v(0, 0.5, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    run(w, 30);
    expect(pawn(w, id).grounded).toBe(true);
    const x0 = pawn(w, id).position.x;
    const y0 = pawn(w, id).position.y;
    run(w, 150);
    const s = pawn(w, id);
    expect(s.position.x).toBeCloseTo(x0, 3);
    // The platform moved 5 m: its far edge passed and the pawn dropped to the floor.
    expect(s.position.y).toBeLessThan(y0 - 0.4);
  });

  it('a pawn that jumps off a moving mover keeps the mover velocity it had', async () => {
    const w = await world(moverMap([SLIDER], v(0, 0.5, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    run(w, 30);
    run(w, 1, () => ({ ...NULL_INPUT, buttons: Buttons.Jump }), id);
    const s = pawn(w, id);
    expect(s.grounded).toBe(false);
    expect(s.velocity.x).toBeCloseTo(2, 3);
    run(w, 10);
    expect(pawn(w, id).velocity.x).toBeCloseTo(2, 3);
  });

  it('pushes a pawn out of a mover moving into it; contact damage once per contact', async () => {
    // A wall 4 m high sliding along +X through the spawn and back, every 10 s.
    const ram: MoverDef = {
      brush: box(v(-6, 2, 0), v(1, 4, 6)),
      motion: { kind: 'path', waypoints: [v(-6, 2, 0), v(6, 2, 0)], speed: 6, mode: 'pingPong' },
      contactDamage: 10,
      knockback: 8,
    };
    const w = await world(moverMap([ram], v(0, 0, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    let hits: SimEvent[] = [];
    for (let i = 0; i < 120 && hits.length === 0; i++) {
      hits = run(w, 1).filter((e) => e.type === 'damage' && e.damageType === 'mover');
      // Never inside the brush: its face is 0.5 m ahead of its centre, the capsule 0.4 m wide.
      expect(pawn(w, id).position.x).toBeGreaterThan(moverEntity(w).position.x + 0.9 - 0.02);
    }
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ target: id, instigator: 0, amount: 10 });
    expect(pawn(w, id).health).toBe(90);
    // Knocked ahead of the ram (8 m/s against its 6) and off the floor, so it flies clear.
    const s = pawn(w, id);
    expect(s.velocity.x).toBeGreaterThan(6.5);
    expect(s.velocity.y).toBeGreaterThan(0);
    const after = run(w, 20);
    expect(after.some((e) => e.type === 'damage')).toBe(false);
  });

  /** A ram whose face sweeps x −2.5 → −0.5 and back every 2 s, 5 damage per hit. */
  const SHORT_RAM: MoverDef = {
    brush: box(v(-3, 2, 0), v(1, 4, 6)),
    motion: { kind: 'path', waypoints: [v(-3, 2, 0), v(-1, 2, 0)], speed: 2, mode: 'pingPong' },
    contactDamage: 5,
  };
  const moverHits = (events: SimEvent[]): SimEvent[] =>
    events.filter((e) => e.type === 'damage' && e.damageType === 'mover');

  it('a pawn held against a mover is hit once for the whole contact', async () => {
    const w = await world(moverMap([SHORT_RAM], v(0, 0, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    // Walk into the ram (toward −X) for 3 s: it strikes, pushes, retreats, the pawn follows it.
    const lean = (): InputCommand => ({ ...NULL_INPUT, yaw: Math.PI / 2, moveY: 1 });
    expect(moverHits(run(w, 180, lean, id))).toHaveLength(1);
  });

  it('the pawn must leave the brush before the same mover can hit it again', async () => {
    // The pawn keeps going back to x −0.8, inside the ram's reach: each stroke pushes it out,
    // the ram backs off 2 m (the contact ends), comes back and strikes again.
    const w = await world(moverMap([SHORT_RAM], v(-0.8, 0, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    const home = (): InputCommand => ({
      ...NULL_INPUT,
      yaw: Math.PI / 2,
      moveY: Math.max(-1, Math.min(1, (pawn(w, id).position.x + 0.8) * 2)),
    });
    const hits = moverHits(run(w, 4 * TICK_RATE, home, id));
    expect(hits.length).toBe(2);
    expect((hits[1]?.tick ?? 0) - (hits[0]?.tick ?? 0)).toBeGreaterThan(TICK_RATE);
  });

  it('without contactDamage or knockback a mover only displaces the pawn', async () => {
    const ram: MoverDef = {
      brush: box(v(-6, 2, 0), v(1, 4, 6)),
      motion: { kind: 'path', waypoints: [v(-6, 2, 0), v(6, 2, 0)], speed: 6, mode: 'pingPong' },
    };
    const w = await world(moverMap([ram], v(0, 0, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    const events = run(w, 90);
    expect(events.some((e) => e.type === 'damage')).toBe(false);
    expect(pawn(w, id).health).toBe(100);
    expect(pawn(w, id).position.x).toBeGreaterThan(3);
  });

  it('a pawn riding a mover is not a contact', async () => {
    const w = await world(moverMap([{ ...DISC, contactDamage: 50, knockback: 20 }], v(3, 0.5, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    const events = run(w, 240);
    expect(events.some((e) => e.type === 'damage')).toBe(false);
    expect(pawn(w, id).grounded).toBe(true);
  });

  it('crushes a pawn the push cannot free', async () => {
    // A ram that drives into a fixed wall.
    const ram: MoverDef = {
      brush: box(v(-6, 2, 0), v(1, 4, 6)),
      motion: { kind: 'path', waypoints: [v(-6, 2, 0), v(1, 2, 0)], speed: 4, mode: 'pingPong' },
    };
    const wall = box(v(2.5, 2, 0), v(1, 4, 10));
    const map = moverMap([ram], v(0, 0, 0));
    map.brushes.push(wall);
    const w = await world(map);
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    const events = run(w, 120);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'death', victim: id, damageType: 'mover' }),
    );
  });
});

/** Yaw about +Y of a yaw-only quaternion, in [−π, π). */
function yawOf(q: { y: number; w: number }): number {
  const a = 2 * Math.atan2(q.y, q.w);
  return ((((a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
}

/** `a` wrapped into [−π, π). */
function wrapDiff(a: number): number {
  return ((((a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
}

/** The horizontal direction of a brush's local +X under its rotation. */
function longAxis(q: { x: number; y: number; z: number; w: number }): { x: number; z: number } {
  const d = rotateVec(q, v(1, 0, 0));
  return { x: d.x, z: d.z };
}

describe('faceTravel path movers (P162)', () => {
  /** The square loop (10 m legs, 5 m/s), a 4 × 0.5 × 2 brush lying along the first leg, facing its travel. */
  const FACING: MoverDef = {
    brush: box(v(0, 1, 0), v(4, 0.5, 2)),
    motion: { ...SQUARE.motion, faceTravel: true } as MoverDef['motion'],
  };
  const SPEED = 5;
  const LEG = 10;
  /** Half the easing span at each corner of the square, m. */
  const SPAN = CORNER_EASE * LEG;
  /** Pose at `s` metres along the loop from the first waypoint. */
  const at = (sys: MoverSystem, s: number) => sys.poseAt(0, Math.round((s / SPEED) * TICK_RATE));
  /** The loop runs +X, +Z, −X, −Z: clockwise seen from above, a quarter turn to the right each corner. */
  const LEG_YAW = [0, -Math.PI / 2, -Math.PI, Math.PI / 2];

  it('lies along each leg of a rectangular loop, turned the short way at each corner', () => {
    const sys = new MoverSystem([FACING]);
    for (const [leg, yaw] of LEG_YAW.entries()) {
      const mid = at(sys, leg * LEG + LEG / 2);
      expect(yawOf(mid.rotation), `leg ${leg}`).toBeCloseTo(
        yawOf({ y: Math.sin(yaw / 2), w: Math.cos(yaw / 2) }),
        6,
      );
    }
    const dir = (s: number) => longAxis(at(sys, s).rotation);
    expect(dir(5).x).toBeCloseTo(1, 6);
    expect(dir(15).z).toBeCloseTo(1, 6);
    expect(dir(25).x).toBeCloseTo(-1, 6);
    expect(dir(35).z).toBeCloseTo(-1, 6);
    // Without the flag the brush keeps its yaw all the way round.
    const plain = new MoverSystem([{ ...FACING, motion: SQUARE.motion }]);
    for (const s of [5, 15, 25, 35])
      expect(yawOf(plain.poseAt(0, Math.round((s / SPEED) * TICK_RATE)).rotation)).toBe(0);
  });

  it('turns through each corner within the easing span, half way at the corner, monotonically', () => {
    const sys = new MoverSystem([FACING]);
    for (let corner = 1; corner <= 4; corner++) {
      const c = corner * LEG;
      const before = LEG_YAW[corner - 1]!;
      const after = LEG_YAW[corner % 4]!;
      const rel = (s: number) => wrapDiff(yawOf(at(sys, s % (4 * LEG)).rotation) - before);
      // Untouched up to the span, done at the span: a quarter turn to the right.
      expect(rel(c - SPAN - 0.05), `corner ${corner} before`).toBeCloseTo(0, 6);
      expect(
        yawOf(at(sys, (c + SPAN + 0.05) % (4 * LEG)).rotation),
        `corner ${corner} after`,
      ).toBeCloseTo(yawOf({ y: Math.sin(after / 2), w: Math.cos(after / 2) }), 6);
      expect(rel(c), `corner ${corner} middle`).toBeCloseTo(-Math.PI / 4, 6);
      // Monotonic and continuous through the arc (a few degrees a tick at most).
      let last = 0;
      for (let s = c - SPAN; s <= c + SPAN + 1e-9; s += SPEED / TICK_RATE) {
        const r = rel(s);
        expect(r).toBeLessThanOrEqual(last + 1e-9);
        expect(last - r).toBeLessThan(0.2);
        last = r;
      }
      expect(last).toBeCloseTo(-Math.PI / 2, 2);
    }
    // At the first waypoint (phase 0) a loop mover is half way through its closing turn.
    expect(yawOf(sys.poseAt(0, 0).rotation)).toBeCloseTo(Math.PI / 4, 6);
  });

  it('reports the yaw rate as angular velocity about +Y through a corner and none on a straight', () => {
    const sys = new MoverSystem([FACING]);
    const tickAt = (s: number) => Math.round((s / SPEED) * TICK_RATE);
    expectNear(sys.kinematicsAt(0, tickAt(5)).angularVelocity, v(0, 0, 0));
    const k = sys.kinematicsAt(0, tickAt(LEG));
    // A quarter turn over 2 × SPAN metres at SPEED, steepest (×1.5) in the middle of the smoothstep.
    const peak = (-(Math.PI / 2) * 1.5) / ((2 * SPAN) / SPEED);
    expect(k.angularVelocity.y).toBeCloseTo(peak, 1);
    expect(k.angularVelocity.x).toBe(0);
    expect(k.angularVelocity.z).toBe(0);
    expect(k.velocity.x + k.velocity.z).toBeCloseTo(SPEED, 3);
  });

  it('keeps the forward heading on the way back of a pingPong path, and through a vertical leg', () => {
    const bend: MoverDef = {
      brush: box(v(0, 1, 0), v(4, 0.5, 2)),
      motion: {
        kind: 'path',
        waypoints: [v(0, 1, 0), v(10, 1, 0), v(10, 6, 0), v(10, 6, 10)],
        speed: 5,
        mode: 'pingPong',
        faceTravel: true,
      },
    };
    const sys = new MoverSystem([bend]);
    const total = 25;
    const yawAt = (s: number) => yawOf(sys.poseAt(0, Math.round((s / SPEED) * TICK_RATE)).rotation);
    // Up the vertical leg the heading does not change; the only corner is at its top (span 0.5 m).
    expect(yawAt(12.5)).toBeCloseTo(0, 6);
    expect(yawAt(14.4)).toBeCloseTo(0, 6);
    expect(yawAt(15.6)).toBeCloseTo(-Math.PI / 2, 6);
    expect(yawAt(20)).toBeCloseTo(-Math.PI / 2, 6);
    // Coming back (cycle − s) it reverses: same heading at the same place.
    expect(yawAt(2 * total - 20)).toBeCloseTo(-Math.PI / 2, 6);
    expect(yawAt(2 * total - 5)).toBeCloseTo(0, 6);
    // Reversing at an end is no turn.
    expect(yawAt(total)).toBeCloseTo(-Math.PI / 2, 6);
    expect(yawAt(0)).toBeCloseTo(0, 6);
  });

  it('boxes each leg along its heading plus the swing at each corner for the bot hazards', () => {
    const sys = new MoverSystem([FACING]);
    const boxes = sys.sweptBoxes(0);
    expect(boxes).toHaveLength(8);
    // Leg 0 runs +X with the 4 m side along it: 2 m across. Leg 1 runs +Z: 2 m across in x.
    expect(boxes[0]!.max.z - boxes[0]!.min.z).toBeCloseTo(2, 6);
    expect(boxes[1]!.max.x - boxes[1]!.min.x).toBeCloseTo(2, 6);
    expect(boxes[1]!.max.z - boxes[1]!.min.z).toBeCloseTo(LEG + 4, 6);
    // The swing at the first corner: the brush's circumscribed circle from a span before to a span after.
    const r = Math.hypot(2, 1);
    const swing = boxes[4]!;
    expect(swing.min.x).toBeCloseTo(10 - SPAN - r, 6);
    expect(swing.max.x).toBeCloseTo(10 + r, 6);
    expect(swing.min.z).toBeCloseTo(-r, 6);
    expect(swing.max.z).toBeCloseTo(SPAN + r, 6);
    const all = sys.sweptBounds(0);
    expect(all.min.x).toBeCloseTo(-r, 6);
    expect(all.max.z).toBeCloseTo(10 + r, 6);
    // A plain square is still four bands.
    expect(new MoverSystem([SQUARE]).sweptBoxes(0)).toHaveLength(4);
  });

  it('carries a rider round a corner and turns it with the brush', async () => {
    // A wide, slow loop so a pawn can stand on it: 20 m legs at 2 m/s, the brush 6 × 0.5 × 6.
    const slow: MoverDef = {
      brush: box(v(0, 0.25, 0), v(6, 0.5, 6)),
      motion: {
        kind: 'path',
        waypoints: [v(0, 0.25, 0), v(20, 0.25, 0), v(20, 0.25, 20), v(0, 0.25, 20)],
        speed: 2,
        mode: 'loop',
        faceTravel: true,
      },
    };
    // Spawn 2 m ahead of the brush centre on the first leg, standing on the brush. The first
    // waypoint is the loop's closing corner, so the brush finishes that turn over the first 2 m
    // (1 s); the pawn slides a little before the carry takes hold, then rides where it stands.
    const w = await world(moverMap([slow], v(2, 0.5, 0)));
    const id = w.addPlayer('p', { name: 'P', isBot: false });
    run(w, 60);
    const m0 = moverEntity(w);
    expect(yawOf(m0.rotation)).toBeCloseTo(0, 6);
    const yaw0 = pawn(w, id).yaw;
    const dx = pawn(w, id).position.x - m0.position.x;
    const dz = pawn(w, id).position.z - m0.position.z;
    expect(pawn(w, id).grounded).toBe(true);
    expect(Math.hypot(dx, dz)).toBeLessThan(3);
    const follow = (): InputCommand => ({ ...NULL_INPUT, yaw: pawn(w, id).yaw });
    // 2 m along; the corner at 20 m is 9 s away and its turn is done 1 s after.
    run(w, 10 * TICK_RATE, follow, id);
    const m = moverEntity(w);
    const p = pawn(w, id);
    expect(p.grounded).toBe(true);
    expect(yawOf(m.rotation)).toBeCloseTo(-Math.PI / 2, 3);
    // The pawn turned a quarter to the right with the brush and its spot on the roof turned with it.
    expect(p.yaw - yaw0).toBeCloseTo(-Math.PI / 2, 2);
    expect(p.position.x - m.position.x).toBeCloseTo(-dz, 1);
    expect(p.position.z - m.position.z).toBeCloseTo(dx, 1);
  });

  it('two worlds with a facing mover and riders agree after 600 ticks', async () => {
    const map = flatMap({
      movers: [FACING],
      spawns: [
        { position: v(0, 1.5, 0), yaw: 0, pitch: 0 },
        { position: v(5, 0, 5), yaw: Math.PI, pitch: 0 },
      ],
    });
    const play = async () => {
      const w = await world(map, 2);
      const ids = [0, 1].map((n) =>
        w.addPlayer(`bot:${n}`, { name: `Bot ${n}`, isBot: true, skill: n }),
      );
      for (let t = 1; t <= 600; t++) {
        const inputs = new Map<PawnId, InputCommand>();
        ids.forEach((pid, n) => inputs.set(pid, scriptedInput(n, t)));
        w.step(inputs);
      }
      return w.getState();
    };
    const a = await play();
    const b = await play();
    expect(a).toEqual(b);
    const mover = a.entities.find((e) => e.kind === 'mover') as MoverState;
    expect(Math.abs(yawOf(mover.rotation))).toBeGreaterThan(0);
  }, 60_000);
});

describe('movers: determinism and budget', () => {
  const MOVERS: MoverDef[] = [
    {
      ...SLIDER,
      brush: box(v(-20, 0.25, -20), v(6, 0.5, 6)),
      motion: {
        ...SLIDER.motion,
        waypoints: [v(-20, 0.25, -20), v(20, 0.25, -20)],
      } as MoverDef['motion'],
    },
    {
      ...DISC,
      brush: { ...DISC.brush, position: v(15, 0.25, 15) },
      motion: { kind: 'spin', pivot: v(15, 0.25, 15), axis: v(0, 1, 0), rate: 1.5 },
    },
    {
      brush: box(v(-10, 2, 10), v(1, 4, 6)),
      motion: {
        kind: 'path',
        waypoints: [v(-16, 2, 10), v(-4, 2, 10)],
        speed: 6,
        mode: 'pingPong',
      },
      contactDamage: 10,
      knockback: 8,
    },
    {
      brush: box(v(4, 1.2, 0), v(8, 0.3, 0.6)),
      motion: { kind: 'spin', pivot: v(0, 1.2, 0), axis: v(0, 1, 0), rate: -2 },
      contactDamage: 5,
      knockback: 12,
    },
  ];
  const spawns = [-30, -15, 0, 15, 30].flatMap((x) => [
    { position: v(x, 0, -30), yaw: 0, pitch: 0 },
    { position: v(x, 0, 30), yaw: Math.PI, pitch: 0 },
  ]);
  const map = flatMap({ movers: MOVERS, spawns });

  async function play(ticks: number, pawns: number): Promise<{ w: SimWorld; ms: number }> {
    const w = await world(map, 2);
    const ids = Array.from({ length: pawns }, (_, n) =>
      w.addPlayer(`bot:${n}`, { name: `Bot ${n}`, isBot: true, skill: n % 4 }),
    );
    let ms = 0;
    for (let t = 1; t <= ticks; t++) {
      const inputs = new Map<PawnId, InputCommand>();
      ids.forEach((id, n) => inputs.set(id, scriptedInput(n, t)));
      const t0 = performance.now();
      w.step(inputs);
      ms += performance.now() - t0;
    }
    return { w, ms: ms / ticks };
  }

  it('two worlds with movers agree on every state after 600 ticks', async () => {
    const a = await play(600, 4);
    const b = await play(600, 4);
    expect(a.w.getState()).toEqual(b.w.getState());
    expect(a.w.getState().entities.filter((e) => e.kind === 'mover')).toHaveLength(4);
  }, 60_000);

  it('a tick with 8 pawns and 4 movers stays under the §12 2 ms budget', async () => {
    await play(120, 8); // warm up the JIT
    const { ms } = await play(600, 8);
    expect(ms).toBeLessThan(2);
  }, 60_000);
});
