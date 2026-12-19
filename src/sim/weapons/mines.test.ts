/**
 * P38: Proximity Mines (docs/DESIGN.md §5): lob, rest, arm after 1 s, blow up
 * when an enemy comes within 4 m (80 at the center, 5 m splash), four per
 * owner, alt detonates them all, removed on owner death.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { WEAPONS } from '../../data/weapons';
import {
  Buttons,
  NULL_INPUT,
  TICK_RATE,
  type InputCommand,
  type MineState,
  type PawnId,
  type SimEvent,
  type Vec3,
} from '../types';
import { createWorld } from '../world';
import { flatMap, worldOptions } from '../world/testing';
import { WeaponSystem, rateTicks, type ProjectileRecord } from './core';
import { STANDING_CENTER_Y, TestHost, input } from './core/testing';
import {
  MINES_MODULE,
  MINE_ARM_SECONDS,
  MINE_TRIGGER_RADIUS,
  isMine,
  mineStateOf,
  minesOf,
  removeMinesOf,
  stepMines,
} from './mines';

const hosts: TestHost[] = [];

async function setup() {
  const host = await TestHost.create();
  hosts.push(host);
  const system = new WeaponSystem(host, [MINES_MODULE]);
  const shooter = host.addPawn({ weapon: 'mines' });
  // Far away until a test brings it in.
  const enemy = host.addPawn({ feet: { x: 80, y: 0, z: 80 } });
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
const ARM_TICKS = Math.round(MINE_ARM_SECONDS * TICK_RATE);
const RATE = rateTicks(WEAPONS.mines.primary);

type Setup = Awaited<ReturnType<typeof setup>>;

/** One world-order tick: the shooter's weapon, projectiles, then mines. */
function tick(s: Setup, t: number, cmd: InputCommand = NONE): SimEvent[] {
  const events = s.system.tickPawn(s.shooter, cmd, t);
  events.push(...s.system.step(t, new Map()));
  events.push(...stepMines(s.system, s.host, t));
  return events;
}

function run(s: Setup, from: number, until: number, cmd: InputCommand = NONE): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = from; t < until; t++) events.push(...tick(s, t, cmd));
  return events;
}

/** Throw one mine at tick `from` and run until it rests. Returns it and the next tick. */
function throwAndLand(
  s: Setup,
  from: number,
): { mine: ProjectileRecord; next: number; events: SimEvent[] } {
  const events = tick(s, from, FIRE);
  const mine = minesOf(s.system, s.shooter.state.id).at(-1);
  if (!mine) throw new Error('no mine thrown');
  let t = from + 1;
  while (!mine.state.landed) {
    if (t - from > 10 * TICK_RATE) throw new Error('mine never landed');
    events.push(...tick(s, t++));
  }
  return { mine, next: t, events };
}

/** Feet position `d` m (capsule surface) from `at` along +x, on the floor. */
function feetAtSurfaceDistance(at: Vec3, d: number): Vec3 {
  return { x: at.x + 0.4 + d, y: 0, z: at.z };
}

function placeEnemy(s: Setup, feet: Vec3) {
  s.host.movePawn(s.enemy.state.id, { x: feet.x, y: feet.y + STANDING_CENTER_Y, z: feet.z });
}

describe('throwing', () => {
  it('lobs a mine that bounces, rests on the floor, and costs one of 8 ammo', async () => {
    const s = await setup();
    expect(s.shooter.state.ammo.mines).toBe(8);
    const { mine, events } = throwAndLand(s, 0);
    expect(s.shooter.state.ammo.mines).toBe(7);
    expect(isMine(mine)).toBe(true);
    expect(mine.state.position.y).toBeLessThan(0.3);
    expect(mine.state.position.z).toBeLessThan(-2);
    const spawned = ofType(events, 'entitySpawned');
    expect(spawned).toEqual([expect.objectContaining({ id: mine.state.id, kind: 'mine' })]);
    expect(mineStateOf(mine)).toMatchObject({
      kind: 'mine',
      owner: s.shooter.state.id,
      armed: false,
    });
  });

  it('bounces off a pawn in flight instead of exploding', async () => {
    const s = await setup();
    placeEnemy(s, { x: 0, y: 0, z: -3 });
    tick(s, 0, FIRE);
    const [mine] = minesOf(s.system, s.shooter.state.id);
    // Short of arming: it cannot have rested before tick 1.
    const flight = run(s, 1, ARM_TICKS);
    expect(ofType(flight, 'explosion')).toHaveLength(0);
    expect(ofType(flight, 'damage')).toHaveLength(0);
    expect(mine!.bounces).toBeGreaterThan(0);
    expect(minesOf(s.system, s.shooter.state.id)).toHaveLength(1);
  });

  it('starts at 8 and caps at 16 ammo', () => {
    expect(WEAPONS.mines.ammo).toMatchObject({ start: 8, max: 16 });
  });

  it('stops throwing when out of ammo', async () => {
    const s = await setup();
    s.shooter.state.ammo.mines = 1;
    s.shooter.state.owned = ['mines'];
    run(s, 0, 4 * RATE, FIRE);
    expect(s.shooter.state.ammo.mines).toBe(0);
    expect(minesOf(s.system, s.shooter.state.id)).toHaveLength(1);
  });
});

describe('arming and triggering', () => {
  it('arms one second after coming to rest, not before', async () => {
    const s = await setup();
    const { mine, next } = throwAndLand(s, 0);
    placeEnemy(s, feetAtSurfaceDistance(mine.state.position, 2));
    // The tick it rests starts the clock.
    const armTick = next - 1 + ARM_TICKS;
    const before = run(s, next, armTick);
    expect(ofType(before, 'explosion')).toHaveLength(0);
    expect(mineStateOf(mine).armed).toBe(false);
    const at = tick(s, armTick);
    expect(ofType(at, 'explosion')).toHaveLength(1);
    expect(minesOf(s.system, s.shooter.state.id)).toHaveLength(0);
  });

  it('an enemy inside 4 m sets it off; just outside does not', async () => {
    const s = await setup();
    const { mine, next } = throwAndLand(s, 0);
    placeEnemy(s, feetAtSurfaceDistance(mine.state.position, MINE_TRIGGER_RADIUS + 0.2));
    run(s, next, next + ARM_TICKS + 5);
    expect(mineStateOf(mine).armed).toBe(true);
    expect(minesOf(s.system, s.shooter.state.id)).toHaveLength(1);

    placeEnemy(s, feetAtSurfaceDistance(mine.state.position, MINE_TRIGGER_RADIUS - 0.2));
    const events = tick(s, next + ARM_TICKS + 5);
    const [boom] = ofType(events, 'explosion');
    expect(boom).toMatchObject({ radius: 5, damageType: 'mine', instigator: s.shooter.state.id });
    const relabeled = ofType(events, 'entityDestroyed');
    expect(relabeled).toEqual([expect.objectContaining({ id: mine.state.id, kind: 'mine' })]);
  });

  it('the owner never sets off their own mine', async () => {
    const s = await setup();
    const { mine, next } = throwAndLand(s, 0);
    s.host.movePawn(s.shooter.state.id, {
      x: mine.state.position.x + 1,
      y: STANDING_CENTER_Y,
      z: mine.state.position.z,
    });
    const events = run(s, next, next + 3 * TICK_RATE);
    expect(mineStateOf(mine).armed).toBe(true);
    expect(ofType(events, 'explosion')).toHaveLength(0);
  });

  it('dead pawns and pawns behind a wall do not set it off', async () => {
    const s = await setup();
    const { mine, next } = throwAndLand(s, 0);
    // Put the resting mine 1.5 m in front of the 2 m wall (front face z = −40).
    mine.state.position = { x: 0, y: mine.state.position.y, z: -38.5 };
    // Behind the wall: 3.7 m from the mine's capsule surface, inside the trigger radius.
    placeEnemy(s, { x: 0, y: 0, z: -42.6 });
    expect(Math.abs(-38.5 - -42.6) - 0.4).toBeLessThan(MINE_TRIGGER_RADIUS);
    run(s, next, next + ARM_TICKS + 5);
    expect(mineStateOf(mine).armed).toBe(true);
    expect(minesOf(s.system, s.shooter.state.id)).toHaveLength(1);
    s.enemy.state.alive = false;
    placeEnemy(s, feetAtSurfaceDistance(mine.state.position, 1));
    const events = run(s, next + ARM_TICKS + 5, next + ARM_TICKS + 20);
    expect(ofType(events, 'explosion')).toHaveLength(0);
  });
});

describe('splash', () => {
  it('80 at the center falling off linearly to 5 m, with knockback away from the mine', async () => {
    const s = await setup();
    const { mine, next } = throwAndLand(s, 0);
    const d = 2;
    placeEnemy(s, feetAtSurfaceDistance(mine.state.position, d));
    const events = run(s, next, next + ARM_TICKS + 1);
    const [hit] = ofType(events, 'damage').filter((e) => e.target === s.enemy.state.id);
    expect(hit).toMatchObject({ damageType: 'mine' });
    // Mine center sits a little above the floor, so the surface distance is just over d.
    expect(hit!.amount).toBeGreaterThan(80 * (1 - (d + 0.1) / 5) - 0.5);
    expect(hit!.amount).toBeLessThan(80 * (1 - d / 5) + 0.5);
    expect(s.enemy.state.velocity.x).toBeGreaterThan(0);
  });

  it('the owner takes half damage from their own blast', async () => {
    const s = await setup();
    const { mine, next } = throwAndLand(s, 0);
    s.host.movePawn(s.shooter.state.id, {
      x: mine.state.position.x - 0.4 - 1,
      y: STANDING_CENTER_Y,
      z: mine.state.position.z,
    });
    placeEnemy(s, feetAtSurfaceDistance(mine.state.position, 1));
    const events = run(s, next, next + ARM_TICKS + 1);
    const dmg = ofType(events, 'damage');
    const self = dmg.find((e) => e.target === s.shooter.state.id);
    const other = dmg.find((e) => e.target === s.enemy.state.id);
    expect(self && other).toBeTruthy();
    expect(self!.amount).toBeCloseTo(other!.amount / 2, 0);
  });
});

describe('deployment', () => {
  it('keeps at most 4 per owner: a fifth removes the oldest without a blast', async () => {
    const s = await setup();
    const thrown: number[] = [];
    let t = 0;
    const events: SimEvent[] = [];
    for (let i = 0; i < 5; i++) {
      events.push(...tick(s, t, FIRE));
      thrown.push(minesOf(s.system, s.shooter.state.id).at(-1)!.state.id);
      events.push(...run(s, t + 1, t + RATE));
      t += RATE;
    }
    const live = minesOf(s.system, s.shooter.state.id).map((m) => m.state.id);
    expect(live).toEqual(thrown.slice(1));
    expect(ofType(events, 'explosion')).toHaveLength(0);
    expect(ofType(events, 'entityDestroyed')).toEqual([
      expect.objectContaining({ id: thrown[0], kind: 'mine' }),
    ]);
    expect(s.shooter.state.ammo.mines).toBe(3);
  });

  it('alt detonates all of the owner’s mines now, armed or not, and costs no ammo', async () => {
    const s = await setup();
    const first = throwAndLand(s, 0);
    let t = Math.max(first.next, RATE);
    t = throwAndLand(s, t).next;
    t = Math.max(t, 2 * RATE);
    tick(s, t, FIRE); // third still flying
    expect(minesOf(s.system, s.shooter.state.id)).toHaveLength(3);
    const ammo = s.shooter.state.ammo.mines;
    const events = tick(s, t + RATE, ALT);
    expect(ofType(events, 'explosion')).toHaveLength(3);
    expect(minesOf(s.system, s.shooter.state.id)).toHaveLength(0);
    expect(s.shooter.state.ammo.mines).toBe(ammo);
  });

  it('alt leaves other owners’ mines alone', async () => {
    const s = await setup();
    s.enemy.state.owned.push('mines');
    s.enemy.state.ammo.mines = 8;
    s.enemy.state.weapon = 'mines';
    s.system.tickPawn(s.enemy, FIRE, 0);
    throwAndLand(s, 0);
    const events = tick(s, RATE, ALT);
    expect(ofType(events, 'explosion')).toHaveLength(1);
    expect(minesOf(s.system, s.enemy.state.id)).toHaveLength(1);
  });

  it('removeMinesOf clears an owner’s mines without a blast', async () => {
    const s = await setup();
    throwAndLand(s, 0);
    const events = removeMinesOf(s.system, s.shooter.state.id, 100);
    expect(ofType(events, 'explosion')).toHaveLength(0);
    expect(ofType(events, 'entityDestroyed')).toHaveLength(1);
    expect(minesOf(s.system, s.shooter.state.id)).toHaveLength(0);
  });
});

describe('in the world', () => {
  it('mines appear as kind "mine" in the snapshot and vanish when the owner dies', async () => {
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
    const inputs = new Map<PawnId, InputCommand>([[a, NULL_INPUT]]);
    // Spawn, wait out the switch.
    world.step(new Map([[a, { ...NULL_INPUT, buttons: Buttons.Jump }]]));
    const pawn = world.weapons.host.pawn(a)!;
    pawn.owned.push('mines');
    pawn.ammo.mines = 8;
    pawn.weapon = 'mines';
    pawn.pendingWeapon = null;
    for (let i = 0; i < 3 * TICK_RATE; i++) world.step(inputs);

    const fire = new Map([[a, { ...NULL_INPUT, yaw: pawn.yaw, buttons: Buttons.Fire }]]);
    const spawnEvents = world.step(fire);
    expect(ofType([...spawnEvents], 'entitySpawned')).toEqual([
      expect.objectContaining({ kind: 'mine' }),
    ]);
    for (let i = 0; i < 3 * TICK_RATE; i++) world.step(inputs);

    const mines = world.getState().entities.filter((e): e is MineState => e.kind === 'mine');
    expect(mines).toHaveLength(1);
    expect(mines[0]).toMatchObject({ owner: a, armed: true });
    expect(world.getState().entities.some((e) => e.kind === 'projectile')).toBe(false);
    expect(world.getEntity(mines[0]!.id)?.kind).toBe('mine');

    // Owner dies (suicide by damage pipeline): the mine goes without a blast.
    world.weapons.host.damage(
      a,
      { amount: 1000, damageType: 'suicide', instigator: a, weapon: null },
      world.tick + 1,
    );
    const events = world.step(inputs);
    expect(ofType([...events], 'explosion')).toHaveLength(0);
    expect(ofType([...events], 'entityDestroyed')).toEqual([
      expect.objectContaining({ id: mines[0]!.id, kind: 'mine' }),
    ]);
    expect(world.getState().entities.some((e) => e.kind === 'mine')).toBe(false);
    world.dispose();
  });
});
