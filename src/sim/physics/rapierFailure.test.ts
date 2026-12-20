/**
 * P55: surviving a Rapier panic.
 *
 * The original failure was `RuntimeError: unreachable` (a Rust panic) inside
 * `castRayAndGetNormal`, called from `PhysicsWorld.raycast` by a bot's
 * line-of-sight check during a long duel. It did not reproduce on main, so
 * these tests cause a real Rapier panic inside the same call: touching a
 * collider that was removed from the world's collider set. Like the original,
 * the panic leaves the collider set borrowed, so freeing the world afterwards
 * fails with wasm-bindgen's "attempted to take ownership of Rust value while
 * it was borrowed".
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runDuel, type DuelResult } from '../../controllers/bot/combat/duel';
import type { Brush, MapDef } from '../types';
import { createWorld } from '../world';
import { flatMap, worldOptions } from '../world/testing';
import { HitMask, PhysicsWorld, isRapierFailure, type SensorEvent } from './physicsWorld';

type RawWorld = InstanceType<typeof RAPIER.World>;

const BORROW_ERROR = 'attempted to take ownership of Rust value while it was borrowed';

/** Cause a genuine Rust panic in `world`, leaving its collider set borrowed. */
function panicIn(world: RawWorld): never {
  const stale = world.createCollider(RAPIER.ColliderDesc.ball(0.1));
  world.removeCollider(stale, false);
  stale.translation(); // panics: the handle is no longer in the set
  throw new Error('expected Rapier to panic');
}

/**
 * Make `World.prototype[method]` panic on the calls `when` picks (1-based
 * count), and behave normally otherwise.
 */
function panicOn(
  method: 'castRayAndGetNormal' | 'castShape' | 'intersectionsWithShape' | 'step',
  when: (call: number) => boolean,
): { calls: () => number } {
  const proto = RAPIER.World.prototype as unknown as Record<
    string,
    (this: RawWorld, ...args: unknown[]) => unknown
  >;
  const original = proto[method] as (this: RawWorld, ...args: unknown[]) => unknown;
  let calls = 0;
  vi.spyOn(proto, method).mockImplementation(function (this: RawWorld, ...args: unknown[]) {
    calls++;
    if (when(calls)) panicIn(this);
    return original.apply(this, args);
  });
  return { calls: () => calls };
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

const box = (position: Brush['position'], size: Brush['size']): Brush => ({
  shape: 'box',
  position,
  size,
  material: 'grey',
});

/** Floor (top at y = 0), a wall at x = 10..12, and a trigger volume around x = −5. */
function testMap(): MapDef {
  return flatMap({
    brushes: [
      box({ x: 0, y: -0.5, z: 0 }, { x: 40, y: 1, z: 40 }),
      box({ x: 11, y: 5, z: 0 }, { x: 2, y: 10, z: 40 }),
    ],
    volumes: [
      {
        kind: 'water',
        box: { min: { x: -7, y: 0, z: -2 }, max: { x: -3, y: 3, z: 2 } },
      },
    ],
  });
}

const worlds: PhysicsWorld[] = [];
async function world(): Promise<PhysicsWorld> {
  const pw = await PhysicsWorld.fromMap(testMap());
  worlds.push(pw);
  return pw;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const pw of worlds.splice(0)) {
    try {
      pw.dispose();
    } catch {
      // Tests below check dispose themselves.
    }
  }
});

describe('the panic itself (control)', () => {
  it('poisons a raw Rapier world so freeing it fails with the borrow error', async () => {
    await PhysicsWorld.create();
    const raw = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const panic = caught(() => panicIn(raw));
    expect(panic).toBeInstanceOf(WebAssembly.RuntimeError);
    expect(String(panic)).toContain('unreachable');
    expect(String(caught(() => raw.free()))).toContain(BORROW_ERROR);
  });
});

describe('isRapierFailure', () => {
  it('recognises panics and borrow errors, nothing else', () => {
    expect(isRapierFailure(new WebAssembly.RuntimeError('unreachable'))).toBe(true);
    expect(isRapierFailure(new Error(BORROW_ERROR))).toBe(true);
    expect(isRapierFailure(new Error('recursive use of an object detected'))).toBe(true);
    expect(isRapierFailure(new Error('Unknown actor 3'))).toBe(false);
    expect(isRapierFailure(new TypeError('x is undefined'))).toBe(false);
    expect(isRapierFailure('unreachable')).toBe(false);
  });
});

describe('PhysicsWorld after a Rapier panic', () => {
  it('rebuilds and answers the raycast that panicked', async () => {
    const pw = await world();
    pw.addActor(1, { x: 0, y: 1, z: 0 });
    pw.step();
    const expected = pw.raycast({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 30);
    panicOn('castRayAndGetNormal', (n) => n === 1);
    const hit = pw.raycast({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 30);
    expect(hit).toEqual(expected);
    expect(hit?.collider).toEqual({ kind: 'actor', entity: 1 });
    expect(pw.rebuilds).toBe(1);
    expect(pw.failure).toBeUndefined();
    // The world keeps working and frees cleanly.
    pw.setActorPosition(1, { x: 5, y: 1, z: 0 });
    pw.step();
    expect(pw.raycast({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 30)?.distance).toBeCloseTo(
      9.6,
      5,
    );
    worlds.pop();
    expect(() => pw.dispose()).not.toThrow();
  });

  it('keeps statics, actors, ignoreActor, masks and crouched capsules through a rebuild', async () => {
    const pw = await world();
    pw.addActor(1, { x: 0, y: 0.9, z: 0 });
    pw.addActor(2, { x: 4, y: 0.9, z: 0 });
    pw.step();
    // Crouch actor 2 the way the mover does: swap the collider's shape.
    pw.actorCollider(2)?.setShape(new pw.rapier.Capsule(0.1, 0.4));
    pw.setActorPosition(2, { x: 4, y: 0.5, z: 0 });
    pw.step();
    const probes = () => ({
      ignoring: pw.raycast({ x: -2, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 30, { ignoreActor: 1 }),
      worldOnly: pw.raycast({ x: -2, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 30, {
        mask: HitMask.World,
      }),
      overCrouched: pw.raycast({ x: 4, y: 1.3, z: -3 }, { x: 0, y: 0, z: 1 }, 6),
      sweep: pw.castShape(
        { type: 'sphere', radius: 0.2 },
        { x: 0, y: 3, z: 0 },
        { x: 0, y: -1, z: 0 },
        5,
      ),
      overlap: pw.overlap({ type: 'sphere', radius: 0.5 }, { x: 4, y: 0.5, z: 0 }),
      position: pw.actorPosition(2),
    });
    const before = probes();
    expect(before.ignoring?.collider).toEqual({ kind: 'actor', entity: 2 });
    expect(before.worldOnly?.collider).toEqual({ kind: 'brush', index: 1 });
    expect(before.overCrouched).toBeNull();
    panicOn('castRayAndGetNormal', (n) => n === 1);
    expect(probes()).toEqual(before);
    expect(pw.rebuilds).toBe(1);
  });

  it('reports no spurious sensor transitions across a rebuild', async () => {
    const pw = await world();
    pw.addActor(1, { x: -5, y: 1, z: 0 });
    const entered: SensorEvent[] = pw.step();
    expect(entered.map((e) => e.type)).toEqual(['enter']);
    panicOn('step', (n) => n === 1);
    expect(pw.step()).toEqual([]);
    expect(pw.rebuilds).toBe(1);
    expect(pw.sensorsContaining(1)).toEqual([entered[0]!.sensor]);
    pw.setActorPosition(1, { x: 0, y: 1, z: 0 });
    expect(pw.step().map((e) => e.type)).toEqual(['exit']);
  });

  it('recovers when an earlier panic outside the class poisoned the world', async () => {
    const pw = await world();
    pw.addActor(1, { x: 0, y: 1, z: 0 });
    pw.step();
    expect(caught(() => panicIn(pw.world))).toBeInstanceOf(WebAssembly.RuntimeError);
    // Moving and stepping need the collider set mutably: Rapier refuses until rebuilt.
    pw.setActorPosition(1, { x: 3, y: 1, z: 0 });
    pw.step();
    expect(pw.rebuilds).toBe(1);
    expect(pw.raycast({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 30)?.distance).toBeCloseTo(
      7.6,
      5,
    );
  });

  it('rethrows the original panic, not the borrow error, when a rebuild does not help a step', async () => {
    const pw = await world();
    pw.addActor(1, { x: 0, y: 1, z: 0 });
    pw.step();
    panicOn('step', () => true);
    const thrown = caught(() => pw.step());
    expect(thrown).toBeInstanceOf(WebAssembly.RuntimeError);
    expect(pw.failure).toBe(thrown);
    const later = caught(() =>
      pw.raycast({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 30),
    ) as Error;
    expect(later.message).toContain('unusable after a Rapier failure');
    expect(later.cause).toBe(thrown);
    worlds.pop();
    expect(caught(() => pw.dispose())).toBe(thrown);
  });

  it('answers no hit, not a fatal error, when a query fails on every nudge (P60)', async () => {
    const pw = await world();
    pw.addActor(1, { x: 0, y: 1, z: 0 });
    pw.step();
    const ray = (): unknown => pw.raycast({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 30);
    const spy = panicOn('castRayAndGetNormal', () => true);
    expect(ray()).toBeNull();
    expect(spy.calls()).toBe(6); // plain, plain on a rebuilt world, four nudges
    expect(pw.rebuilds).toBe(6);
    expect(pw.queryFailures).toBe(1);
    expect(pw.droppedQueries).toBe(1);
    expect(pw.failure).toBeUndefined();
    // The same query is answered from the memo, without panicking again.
    expect(ray()).toBeNull();
    expect(spy.calls()).toBe(6);
    expect(pw.queryFailures).toBe(2);
    vi.restoreAllMocks();
    expect(pw.raycast({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 30.5)?.distance).toBeCloseTo(
      4.6,
      5,
    );
    pw.step();
  });

  it('answers castShape and overlap with a nudge when the plain query keeps failing (P60)', async () => {
    const pw = await world();
    pw.addActor(1, { x: 0, y: 1, z: 0 });
    pw.step();
    panicOn('castShape', (n) => n <= 2);
    const hit = pw.castShape(
      { type: 'sphere', radius: 0.5 },
      { x: -5, y: 1, z: 0 },
      { x: 1, y: 0, z: 0 },
      30,
    );
    expect(hit?.collider).toEqual({ kind: 'actor', entity: 1 });
    expect(hit?.distance).toBeCloseTo(4.1 - 1e-4, 4);
    vi.restoreAllMocks();
    panicOn('intersectionsWithShape', (n) => n <= 2);
    expect(pw.overlap({ type: 'sphere', radius: 0.5 }, { x: 0, y: 1, z: 0 })).toEqual([
      { kind: 'actor', entity: 1 },
    ]);
    expect(pw.queryFailures).toBe(2);
    expect(pw.droppedQueries).toBe(0);
    expect(pw.rebuilds).toBe(4);
  });

  it('leaves ordinary errors alone', async () => {
    const pw = await world();
    expect(() => pw.setActorPosition(9, { x: 0, y: 0, z: 0 })).toThrow('Unknown actor 9');
    expect(pw.rebuilds).toBe(0);
    expect(pw.failure).toBeUndefined();
  });
});

describe('the laundry room ray that panics Rapier deterministically (P60)', () => {
  // Found by P56 in a Novice line-of-sight check. Rapier 0.21 panics in its
  // broad-phase ray traversal on this exact ray, on a fresh world as well.
  const origin = { x: -12.790217367808697, y: 13.015324532478047, z: -2.6830551933539444 };
  const direction = { x: 34.340040334517845, y: 17.894646605893737, z: 35.55306094204978 };
  const maxDistance = 52.56878246331412;

  it('panics a raw Rapier query (control)', async () => {
    const sim = await createWorld(worldOptions({ seed: 1 }));
    const pw = sim.physics;
    const length = Math.hypot(direction.x, direction.y, direction.z);
    const dir = { x: direction.x / length, y: direction.y / length, z: direction.z / length };
    const thrown = caught(() =>
      pw.world.castRayAndGetNormal(new pw.rapier.Ray(origin, dir), maxDistance, true),
    );
    expect(thrown).toBeInstanceOf(WebAssembly.RuntimeError);
  });

  it('answers the ray without throwing, and the world keeps working', async () => {
    const sim = await createWorld(worldOptions({ seed: 1 }));
    const pw = sim.physics;
    const hit = pw.raycast(origin, direction, maxDistance, { mask: HitMask.World });
    // The nudged ray hits brush 33's underside at ~44.02 m.
    expect(hit?.collider).toEqual({ kind: 'brush', index: 33 });
    expect(hit?.distance).toBeCloseTo(44.02, 1);
    expect(hit?.normal.y).toBeCloseTo(-1, 5);
    expect(pw.queryFailures).toBe(1);
    expect(pw.droppedQueries).toBe(0);
    expect(pw.failure).toBeUndefined();
    const rebuilds = pw.rebuilds;
    expect(rebuilds).toBeGreaterThanOrEqual(2);

    // Asked again, it goes straight to the nudge: same answer, no new panic.
    expect(pw.raycast(origin, direction, maxDistance, { mask: HitMask.World })).toEqual(hit);
    expect(pw.rebuilds).toBe(rebuilds);
    expect(pw.queryFailures).toBe(2);

    // Other queries and steps still work.
    expect(pw.raycast({ x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }, 50)).not.toBeNull();
    sim.addPlayer('a', { name: 'A', isBot: true, skill: 0 });
    for (let i = 0; i < 60; i++) sim.step(new Map());
    expect(pw.failure).toBeUndefined();
    sim.dispose();
  });
});

describe('SimWorld after a Rapier panic', () => {
  it('dispose rethrows the step error, not the borrow error', async () => {
    const sim = await createWorld(worldOptions({ seed: 7 }));
    sim.addPlayer('a', { name: 'A', isBot: true, skill: 0 });
    for (let i = 0; i < 90; i++) sim.step(new Map());
    // Every physics step panics, so the next one is fatal (queries no longer are, P60).
    panicOn('step', () => true);
    const thrown = caught(() => sim.step(new Map()));
    expect(thrown).toBeInstanceOf(WebAssembly.RuntimeError);
    expect((caught(() => sim.step(new Map())) as Error).cause).toBe(thrown);
    const disposed = caught(() => sim.dispose());
    expect(disposed).toBe(thrown);
    expect(String(disposed)).not.toContain(BORROW_ERROR);
  });

  it('keeps a bot duel deterministic through a panic in a line-of-sight raycast', async () => {
    const duel = (): Promise<DuelResult> =>
      runDuel({ skills: [3, 3], seed: 3, timeLimit: 30, fragLimit: 50 });
    const clean = await duel();
    // The issue's failure: a bot's `canSee` raycast panics mid-match.
    const spy = panicOn('castRayAndGetNormal', (n) => n === 200);
    const recovered = await duel();
    expect(spy.calls()).toBeGreaterThan(200);
    expect(recovered).toEqual(clean);
  }, 120_000);
});
