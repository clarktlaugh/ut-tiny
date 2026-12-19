/**
 * P39: Translocator (docs/DESIGN.md §5, §5.1): throw, bounce, rest, tap to
 * recall, hold to view, teleport in flight and at rest, telefrag, 1 s
 * recharge, disrupted discs kill, death recalls, and the facing rule.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { WEAPONS } from '../../data/weapons';
import {
  Buttons,
  NO_ENTITY,
  NULL_INPUT,
  TICK_RATE,
  type InputCommand,
  type PawnId,
  type PawnState,
  type ProjectileState,
  type SimEvent,
  type Vec3,
} from '../types';
import { createWorld } from '../world';
import { flatMap, worldOptions } from '../world/testing';
import {
  WeaponSystem,
  anglesFromDirection,
  eyePosition,
  rateTicks,
  type ProjectileRecord,
} from './core';
import { STANDING_CENTER_Y, TestHost, input } from './core/testing';
import {
  DISC_HOLD_TICKS,
  TRANSLOCATOR_MODULE,
  discOf,
  recallDiscOf,
  teleportDestination,
  teleportFacing,
} from './translocator';

const hosts: TestHost[] = [];

async function setup() {
  const host = await TestHost.create();
  hosts.push(host);
  const system = new WeaponSystem(host, [TRANSLOCATOR_MODULE]);
  const shooter = host.addPawn({ weapon: 'teleporter' });
  // Far away with an instagib rifle until a test brings it in.
  const enemy = host.addPawn({ feet: { x: 80, y: 0, z: 80 }, weapon: 'shock' });
  return { host, system, shooter, enemy };
}

afterEach(() => {
  while (hosts.length) hosts.pop()?.physics.dispose();
});

function ofType<T extends SimEvent['type']>(events: SimEvent[], type: T) {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}

const NONE = input();
const FIRE = input({ buttons: Buttons.Fire });
const ALT = input({ buttons: Buttons.AltFire });
const FIRE_ALT = input({ buttons: Buttons.Fire | Buttons.AltFire });
const CAM = input({ buttons: Buttons.CamView });
const THROW_RATE = rateTicks(WEAPONS.teleporter.primary);
const RECHARGE = rateTicks(WEAPONS.teleporter.alt);

type Setup = Awaited<ReturnType<typeof setup>>;

/** One world-order tick: both pawns' weapons (ascending id), then projectiles. */
function tick(s: Setup, t: number, cmd: InputCommand = NONE, enemyCmd: InputCommand = NONE) {
  const events = s.system.tickPawn(s.shooter, cmd, t);
  events.push(...s.system.tickPawn(s.enemy, enemyCmd, t));
  events.push(...s.system.step(t, new Map()));
  return events;
}

function run(s: Setup, from: number, until: number, cmd: InputCommand = NONE): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = from; t < until; t++) events.push(...tick(s, t, cmd));
  return events;
}

function disc(s: Setup): ProjectileRecord {
  const d = discOf(s.system, s.shooter.state.id);
  if (!d) throw new Error('no disc out');
  return d;
}

/** Throw at `from` (one tick of primary) and run until the disc rests. */
function throwAndLand(s: Setup, from: number): { disc: ProjectileRecord; next: number } {
  tick(s, from, FIRE);
  const d = disc(s);
  let t = from + 1;
  while (!d.state.landed) {
    if (t - from > 10 * TICK_RATE) throw new Error('disc never landed');
    tick(s, t++);
  }
  return { disc: d, next: t };
}

function placeEnemy(s: Setup, feet: Vec3): void {
  s.host.movePawn(s.enemy.state.id, { x: feet.x, y: feet.y + STANDING_CENTER_Y, z: feet.z });
}

/** Point the enemy's view at `target`. */
function aimEnemyAt(s: Setup, target: Vec3): void {
  const eye = eyePosition(s.enemy.state);
  const a = anglesFromDirection({ x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z });
  s.enemy.state.yaw = a.yaw;
  s.enemy.state.pitch = a.pitch;
}

function speedOf(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function expectVec(actual: Vec3, expected: Vec3, digits = 5): void {
  expect(actual.x).toBeCloseTo(expected.x, digits);
  expect(actual.y).toBeCloseTo(expected.y, digits);
  expect(actual.z).toBeCloseTo(expected.z, digits);
}

describe('throwing', () => {
  it('primary throws one disc at 28 m/s and records it on the pawn', async () => {
    const s = await setup();
    const events = tick(s, 0, FIRE);
    expect(ofType(events, 'shotFired')).toEqual([
      expect.objectContaining({ weapon: 'teleporter', mode: 'primary' }),
    ]);
    const d = disc(s);
    expect(ofType(events, 'entitySpawned')).toEqual([
      expect.objectContaining({ id: d.state.id, kind: 'projectile' }),
    ]);
    expect(d.state.projectileType).toBe('disc');
    expect(speedOf(d.state.velocity)).toBeCloseTo(28, 5);
    expect(d.state.velocity.z).toBeLessThan(0);
    expect(d.state.landed).toBe(false);
    expect(s.shooter.state.disc).toBe(d.state.id);
    expect(s.shooter.state.viewingDisc).toBe(false);
  });

  it('bounces off the floor and comes to rest without exploding', async () => {
    const s = await setup();
    const { disc: d, next } = throwAndLand(s, 0);
    expect(d.bounces).toBeGreaterThan(0);
    expect(d.state.landed).toBe(true);
    expect(d.state.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(d.state.position.y).toBeLessThan(0.3);
    expect(d.state.position.z).toBeLessThan(-5);
    // It stays put.
    const at = { ...d.state.position };
    const events = run(s, next, next + TICK_RATE);
    expect(d.state.position).toEqual(at);
    expect(ofType(events, 'explosion')).toHaveLength(0);
    expect(ofType(events, 'damage')).toHaveLength(0);
    expect(s.shooter.state.disc).toBe(d.state.id);
  });

  it('bounces off a pawn in its path instead of hurting it', async () => {
    const s = await setup();
    placeEnemy(s, { x: 0, y: 0, z: -3 });
    const events = tick(s, 0, FIRE);
    events.push(...run(s, 1, 30));
    const d = disc(s);
    expect(d.bounces).toBeGreaterThan(0);
    expect(ofType(events, 'damage')).toHaveLength(0);
    expect(s.enemy.state.health).toBe(100);
    // Reflected back toward the thrower.
    expect(d.state.position.z).toBeGreaterThan(-3);
  });

  it('holding primary through the throw neither re-throws nor recalls', async () => {
    const s = await setup();
    const events = run(s, 0, 2 * TICK_RATE, FIRE);
    expect(ofType(events, 'shotFired')).toHaveLength(1);
    expect(ofType(events, 'entityDestroyed')).toHaveLength(0);
    expect(s.system.projectilesOf(s.shooter.state.id)).toHaveLength(1);
    expect(s.shooter.state.viewingDisc).toBe(false);
  });
});

describe('recall', () => {
  it('a tap with the disc out recalls it and allows an immediate re-throw', async () => {
    const s = await setup();
    tick(s, 0, FIRE);
    const first = disc(s).state.id;
    run(s, 1, 30);
    // A five-tick tap, released on tick 35.
    const held = run(s, 30, 35, FIRE);
    expect(ofType(held, 'shotFired')).toHaveLength(0);
    expect(s.shooter.state.disc).toBe(first);
    const release = tick(s, 35);
    expect(ofType(release, 'entityDestroyed')).toEqual([
      expect.objectContaining({ id: first, kind: 'projectile' }),
    ]);
    expect(ofType(release, 'explosion')).toHaveLength(0);
    expect(s.shooter.state.disc).toBe(NO_ENTITY);
    expect(s.system.projectilesOf(s.shooter.state.id)).toHaveLength(0);
    // The next press throws again at once.
    const again = tick(s, 36, FIRE);
    expect(ofType(again, 'shotFired')).toHaveLength(1);
    expect(disc(s).state.id).not.toBe(first);
  });

  it('a hold of 0.2 s or longer is not a tap: releasing keeps the disc out', async () => {
    const s = await setup();
    tick(s, 0, FIRE);
    const id = disc(s).state.id;
    run(s, 1, 20);
    run(s, 20, 20 + DISC_HOLD_TICKS, FIRE);
    const release = tick(s, 20 + DISC_HOLD_TICKS);
    expect(ofType(release, 'entityDestroyed')).toHaveLength(0);
    expect(s.shooter.state.disc).toBe(id);
    expect(s.shooter.state.viewingDisc).toBe(false);
  });

  it('recallDiscOf removes the owner’s disc without a blast', async () => {
    const s = await setup();
    tick(s, 0, FIRE);
    const id = disc(s).state.id;
    const events = recallDiscOf(s.system, s.shooter.state.id, 1);
    expect(events).toEqual([expect.objectContaining({ type: 'entityDestroyed', id })]);
    expect(s.shooter.state.disc).toBe(NO_ENTITY);
    expect(recallDiscOf(s.system, s.shooter.state.id, 2)).toEqual([]);
  });
});

describe('disc camera', () => {
  it('holding primary for 0.2 s views the disc until release', async () => {
    const s = await setup();
    tick(s, 0, FIRE);
    run(s, 1, 20);
    for (let t = 20; t < 20 + DISC_HOLD_TICKS - 1; t++) {
      tick(s, t, FIRE);
      expect(s.shooter.state.viewingDisc, `tick ${t}`).toBe(false);
    }
    tick(s, 20 + DISC_HOLD_TICKS - 1, FIRE);
    expect(s.shooter.state.viewingDisc).toBe(true);
    run(s, 20 + DISC_HOLD_TICKS, 60, FIRE);
    expect(s.shooter.state.viewingDisc).toBe(true);
    tick(s, 60);
    expect(s.shooter.state.viewingDisc).toBe(false);
    expect(s.shooter.state.disc).not.toBe(NO_ENTITY);
  });

  it('the CamView button views at once, only with a disc out and the translocator held', async () => {
    const s = await setup();
    tick(s, 0, CAM);
    expect(s.shooter.state.viewingDisc).toBe(false);
    tick(s, 1, FIRE);
    tick(s, 2, CAM);
    expect(s.shooter.state.viewingDisc).toBe(true);
    tick(s, 3);
    expect(s.shooter.state.viewingDisc).toBe(false);
    // Starting a switch ends the view.
    tick(s, 4, CAM);
    expect(s.shooter.state.viewingDisc).toBe(true);
    s.shooter.state.pendingWeapon = 'assault';
    tick(s, 5, CAM);
    expect(s.shooter.state.viewingDisc).toBe(false);
  });
});

describe('teleport', () => {
  it('alt teleports to a resting disc, keeps the facing and consumes the disc', async () => {
    const s = await setup();
    s.shooter.state.yaw = 0.4;
    s.shooter.state.pitch = -0.1;
    const { disc: d, next } = throwAndLand(s, 0);
    const from = { ...s.shooter.state.position };
    const discAt = { ...d.state.position };
    const expected = teleportDestination(d, s.shooter.state);
    expect(expected.y).toBeCloseTo(discAt.y - d.radius + STANDING_CENTER_Y, 6);

    const events = tick(s, next, ALT);
    const teleports = ofType(events, 'teleport');
    expect(teleports).toHaveLength(1);
    expect(teleports[0]).toMatchObject({ pawn: s.shooter.state.id, telefragged: NO_ENTITY });
    expectVec(teleports[0]!.from, from);
    expectVec(teleports[0]!.to, expected);
    expectVec(s.shooter.state.position, expected);
    expect(s.shooter.state.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(s.shooter.state.yaw).toBe(0.4);
    expect(s.shooter.state.pitch).toBe(-0.1);
    // The disc is gone, after the teleport event.
    const types = events.map((e) => e.type);
    expect(types.indexOf('teleport')).toBeLessThan(types.indexOf('entityDestroyed'));
    expect(s.shooter.state.disc).toBe(NO_ENTITY);
    expect(s.system.projectilesOf(s.shooter.state.id)).toHaveLength(0);
    expect(ofType(events, 'death')).toHaveLength(0);
  });

  it('alt teleports to a disc in flight', async () => {
    const s = await setup();
    s.shooter.state.pitch = 0.3;
    tick(s, 0, FIRE);
    run(s, 1, THROW_RATE);
    const d = disc(s);
    expect(d.state.landed).toBe(false);
    expect(d.state.position.y).toBeGreaterThan(2);
    const expected = teleportDestination(d, s.shooter.state);
    const events = tick(s, THROW_RATE, ALT);
    expect(ofType(events, 'teleport')).toHaveLength(1);
    expectVec(s.shooter.state.position, expected);
    expect(s.shooter.state.disc).toBe(NO_ENTITY);
  });

  it('from the cam of a disc in flight you arrive facing along its velocity', async () => {
    const s = await setup();
    s.shooter.state.yaw = 0.5;
    s.shooter.state.pitch = 0.4;
    tick(s, 0, FIRE);
    // The player turns away while the disc flies, then holds the cam; the
    // hold ends exactly when the throw cooldown does.
    run(s, 1, THROW_RATE - DISC_HOLD_TICKS + 1);
    s.shooter.state.yaw = 1.5;
    s.shooter.state.pitch = 0;
    run(s, THROW_RATE - DISC_HOLD_TICKS + 1, THROW_RATE + 1, FIRE);
    expect(s.shooter.state.viewingDisc).toBe(true);
    const d = disc(s);
    expect(d.state.landed).toBe(false);
    const look = anglesFromDirection(d.state.velocity);
    expect(look.yaw).toBeCloseTo(0.5, 6);
    expect(look.pitch).not.toBeCloseTo(0, 2);
    expect(teleportFacing(s.shooter.state, d.state)).toEqual(look);

    const events = tick(s, THROW_RATE + 1, FIRE_ALT);
    expect(ofType(events, 'teleport')).toHaveLength(1);
    expect(s.shooter.state.yaw).toBeCloseTo(look.yaw, 6);
    expect(s.shooter.state.pitch).toBeCloseTo(look.pitch, 6);
    expect(s.shooter.state.viewingDisc).toBe(false);
  });

  it('from the cam of a resting disc you keep the free-look angles', async () => {
    const s = await setup();
    tick(s, 0, FIRE);
    tick(s, 1);
    const d = disc(s);
    let t = 2;
    while (!d.state.landed) tick(s, t++, FIRE);
    expect(s.shooter.state.viewingDisc).toBe(true);
    s.shooter.state.yaw = 2;
    s.shooter.state.pitch = -0.4;
    expect(teleportFacing(s.shooter.state, d.state)).toEqual({ yaw: 2, pitch: -0.4 });
    const events = tick(s, t, FIRE_ALT);
    expect(ofType(events, 'teleport')).toHaveLength(1);
    expect(s.shooter.state.yaw).toBe(2);
    expect(s.shooter.state.pitch).toBe(-0.4);
  });

  it('alt with no disc out does nothing', async () => {
    const s = await setup();
    const events = run(s, 0, 30, ALT);
    expect(ofType(events, 'teleport')).toHaveLength(0);
    expect(ofType(events, 'shotFired')).toHaveLength(0);
    expectVec(s.shooter.state.position, { x: 0, y: STANDING_CENTER_Y, z: 0 });
  });
});

describe('telefrag', () => {
  it('arriving on top of a pawn kills it, spawn protection or not', async () => {
    const s = await setup();
    const { disc: d, next } = throwAndLand(s, 0);
    placeEnemy(s, { x: d.state.position.x, y: 0, z: d.state.position.z });
    s.enemy.state.spawnProtectedUntil = next + 1000;
    const events = tick(s, next, ALT);
    expect(ofType(events, 'teleport')).toEqual([
      expect.objectContaining({ pawn: s.shooter.state.id, telefragged: s.enemy.state.id }),
    ]);
    expect(ofType(events, 'death')).toEqual([
      expect.objectContaining({
        victim: s.enemy.state.id,
        killer: s.shooter.state.id,
        damageType: 'telefrag',
        weapon: 'teleporter',
      }),
    ]);
    expect(s.enemy.state.alive).toBe(false);
    expect(s.shooter.state.alive).toBe(true);
    expect(s.shooter.state.health).toBe(100);
  });

  it('a pawn standing two meters away is left alone', async () => {
    const s = await setup();
    const { disc: d, next } = throwAndLand(s, 0);
    placeEnemy(s, { x: d.state.position.x + 2, y: 0, z: d.state.position.z });
    const events = tick(s, next, ALT);
    expect(ofType(events, 'teleport')).toEqual([
      expect.objectContaining({ telefragged: NO_ENTITY }),
    ]);
    expect(ofType(events, 'death')).toHaveLength(0);
    expect(s.enemy.state.alive).toBe(true);
  });
});

describe('recharge', () => {
  it('after a teleport nothing fires for 1 s, then a held primary throws', async () => {
    const s = await setup();
    const { next } = throwAndLand(s, 0);
    tick(s, next, ALT);
    expect(s.shooter.state.disc).toBe(NO_ENTITY);
    const dead = run(s, next + 1, next + RECHARGE, FIRE);
    expect(ofType(dead, 'shotFired')).toHaveLength(0);
    expect(s.shooter.state.disc).toBe(NO_ENTITY);
    const live = tick(s, next + RECHARGE, FIRE);
    expect(ofType(live, 'shotFired')).toHaveLength(1);
    expect(s.shooter.state.disc).not.toBe(NO_ENTITY);
  });

  it('the throw cooldown is shared: holding alt teleports once it has passed', async () => {
    const s = await setup();
    tick(s, 0, FIRE);
    const waiting = run(s, 1, THROW_RATE, ALT);
    expect(ofType(waiting, 'teleport')).toHaveLength(0);
    const events = tick(s, THROW_RATE, ALT);
    expect(ofType(events, 'teleport')).toHaveLength(1);
  });
});

describe('disrupted disc', () => {
  it('an enemy hit disrupts the disc; teleporting to it moves you there and kills you', async () => {
    const s = await setup();
    const { disc: d, next } = throwAndLand(s, 0);
    aimEnemyAt(s, d.state.position);
    const shot = tick(s, next, NONE, FIRE);
    expect(ofType(shot, 'discDisrupted')).toEqual([
      expect.objectContaining({ disc: d.state.id, byPawn: s.enemy.state.id }),
    ]);
    expect(d.state.disrupted).toBe(true);
    expect(s.system.projectile(d.state.id)).toBe(d);

    const expected = teleportDestination(d, s.shooter.state);
    const events = tick(s, next + 1, ALT);
    expect(ofType(events, 'teleport')).toEqual([
      expect.objectContaining({ pawn: s.shooter.state.id, telefragged: NO_ENTITY }),
    ]);
    expect(ofType(events, 'death')).toEqual([
      expect.objectContaining({
        victim: s.shooter.state.id,
        killer: s.shooter.state.id,
        damageType: 'telefrag',
        weapon: 'teleporter',
      }),
    ]);
    expect(s.shooter.state.alive).toBe(false);
    expectVec(s.shooter.state.position, expected);
    expect(s.shooter.state.disc).toBe(NO_ENTITY);
    expect(s.system.projectilesOf(s.shooter.state.id)).toHaveLength(0);
  });

  it('a disrupted disc does not telefrag anyone at the destination', async () => {
    const s = await setup();
    const { disc: d, next } = throwAndLand(s, 0);
    aimEnemyAt(s, d.state.position);
    tick(s, next, NONE, FIRE);
    placeEnemy(s, { x: d.state.position.x, y: 0, z: d.state.position.z });
    const events = tick(s, next + 1, ALT);
    expect(ofType(events, 'death').map((e) => e.victim)).toEqual([s.shooter.state.id]);
    expect(s.enemy.state.alive).toBe(true);
  });

  it('the owner’s own shots do not disrupt it', async () => {
    const s = await setup();
    const { disc: d, next } = throwAndLand(s, 0);
    s.shooter.state.owned.push('shock');
    s.shooter.state.weapon = 'shock';
    const eye = eyePosition(s.shooter.state);
    const a = anglesFromDirection({
      x: d.state.position.x - eye.x,
      y: d.state.position.y - eye.y,
      z: d.state.position.z - eye.z,
    });
    s.shooter.state.yaw = a.yaw;
    s.shooter.state.pitch = a.pitch;
    const shot = tick(s, next, FIRE);
    expect(ofType(shot, 'hitscan')).toHaveLength(1);
    expect(ofType(shot, 'discDisrupted')).toHaveLength(0);
    expect(d.state.disrupted).toBe(false);
    // Back to the translocator; the rifle's cooldown is shared, so wait it out.
    s.shooter.state.weapon = 'teleporter';
    const after = next + rateTicks(WEAPONS.shock.primary);
    run(s, next + 1, after);
    const events = tick(s, after, ALT);
    expect(ofType(events, 'teleport')).toHaveLength(1);
    expect(s.shooter.state.alive).toBe(true);
  });
});

describe('in the world', () => {
  async function arena() {
    const world = await createWorld(
      worldOptions({
        map: flatMap({
          spawns: [
            { position: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 },
            { position: { x: 60, y: 0, z: 60 }, yaw: 0, pitch: 0 },
          ],
        }),
      }),
    );
    const a = world.addPlayer('a', { name: 'A', isBot: false });
    const idle = new Map<PawnId, InputCommand>([[a, NULL_INPUT]]);
    world.step(new Map([[a, { ...NULL_INPUT, buttons: Buttons.Jump }]]));
    const pawn = world.weapons.host.pawn(a)!;
    pawn.weapon = 'teleporter';
    pawn.pendingWeapon = null;
    for (let i = 0; i < 3 * TICK_RATE; i++) world.step(idle);
    return { world, a, idle, pawn };
  }

  function discEntity(world: Awaited<ReturnType<typeof arena>>['world']) {
    return world
      .getState()
      .entities.find(
        (e): e is ProjectileState => e.kind === 'projectile' && e.projectileType === 'disc',
      );
  }

  it('the disc is recalled when its owner dies', async () => {
    const { world, a, idle, pawn } = await arena();
    const thrown = world.step(new Map([[a, { ...NULL_INPUT, pitch: 0.3, buttons: Buttons.Fire }]]));
    expect(ofType([...thrown], 'shotFired')).toHaveLength(1);
    for (let i = 0; i < TICK_RATE; i++) world.step(idle);
    const d = discEntity(world);
    expect(d).toBeDefined();
    expect((world.getEntity(a) as PawnState).disc).toBe(d!.id);

    world.weapons.host.damage(
      a,
      { amount: 1000, damageType: 'suicide', instigator: a, weapon: null },
      world.tick + 1,
    );
    const events = world.step(idle);
    expect(pawn.alive).toBe(false);
    expect(ofType([...events], 'entityDestroyed')).toEqual([
      expect.objectContaining({ id: d!.id, kind: 'projectile' }),
    ]);
    expect(ofType([...events], 'explosion')).toHaveLength(0);
    expect(discEntity(world)).toBeUndefined();
    expect(pawn.disc).toBe(NO_ENTITY);
    expect(pawn.viewingDisc).toBe(false);
    world.dispose();
  });

  it('a teleport moves the body: the mover and capsule follow the pawn state', async () => {
    const { world, a, idle } = await arena();
    world.step(new Map([[a, { ...NULL_INPUT, pitch: 0.3, buttons: Buttons.Fire }]]));
    for (let i = 0; i < 3 * TICK_RATE; i++) world.step(idle);
    const d = discEntity(world)!;
    expect(d.landed).toBe(true);
    const before = { ...(world.getEntity(a) as PawnState).position };
    expect(Math.hypot(d.position.x - before.x, d.position.z - before.z)).toBeGreaterThan(5);

    const events = world.step(new Map([[a, { ...NULL_INPUT, buttons: Buttons.AltFire }]]));
    expect(ofType([...events], 'teleport')).toEqual([
      expect.objectContaining({ pawn: a, telefragged: NO_ENTITY }),
    ]);
    const arrived = world.getEntity(a) as PawnState;
    expect(arrived.position.x).toBeCloseTo(d.position.x, 3);
    expect(arrived.position.z).toBeCloseTo(d.position.z, 3);
    expect(arrived.disc).toBe(NO_ENTITY);
    expect(discEntity(world)).toBeUndefined();

    // The body stays there and settles on the floor.
    for (let i = 0; i < TICK_RATE; i++) world.step(idle);
    const settled = world.getEntity(a) as PawnState;
    expect(settled.alive).toBe(true);
    expect(settled.position.x).toBeCloseTo(d.position.x, 2);
    expect(settled.position.z).toBeCloseTo(d.position.z, 2);
    expect(settled.position.y).toBeCloseTo(STANDING_CENTER_Y, 1);
    expect(settled.grounded).toBe(true);
    world.dispose();
  });
});
