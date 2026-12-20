/**
 * P48 acceptance, translocator half: the disc ballistics, a Skilled bot that
 * reaches a Redeemer shelf only a translocate link connects (throw, teleport,
 * pick up), the laundry room's link being within reach since P54 (the
 * headless run is in src/maps/laundryTranslocator.test.ts), and a low-health
 * bot escaping a stronger enemy by disc.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { PICKUPS } from '../../data/pickups';
import { WEAPONS } from '../../data/weapons';
import { LAUNDRY_LANDMARKS, LAUNDRY_ROOM } from '../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../nav';
import type { MoverState } from '../../sim/movement';
import {
  Buttons,
  NULL_INPUT,
  TICK_RATE,
  type Brush,
  type InputCommand,
  type MapDef,
  type NavLinkDef,
  type PawnId,
  type PawnState,
  type SimEvent,
  type Vec3,
  type WorldOptions,
} from '../../sim/types';
import { createWorld, type SimWorld } from '../../sim/world';
import { TEST_WORLD_RULES } from '../../sim/world/testing';
import { EYE_HEIGHT } from '../../sim/weapons/core';
import { CombatBotController } from './combat/controller';
import { PathFollower } from './pathFollower';
import { worldSenses } from './senses';
import { skillProfile } from './skill';
import {
  DISC_BALLISTICS,
  ESCAPE_PITCH,
  LANDING_LIFT,
  arcClear,
  arcPoint,
  discCanReach,
  escapeDirection,
  flightSeconds,
  launchPitches,
  solveThrow,
} from './translocate';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

function box(min: Vec3, max: Vec3): Brush {
  return {
    shape: 'box',
    position: v((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2),
    size: v(max.x - min.x, max.y - min.y, max.z - min.z),
    material: 'test',
  };
}

/** Shelf top height and footprint on the arena. */
const SHELF_Y = 8;
const SHELF_MIN = v(5, 0, -14);
const SHELF_MAX = v(25, SHELF_Y, -2);
const LINK_START = v(-2, 0, -8);
const LINK_END = v(12, SHELF_Y, -8);

/**
 * 40 × 40 m floor under a high ceiling, a shelf 8 m up that only a
 * translocate link reaches, with a Redeemer on it.
 */
function arena(linkStart: Vec3 = LINK_START): MapDef {
  const navLinks: NavLinkDef[] = [{ kind: 'translocate', from: linkStart, to: LINK_END }];
  return {
    name: 'shelf-arena',
    scale: 40,
    brushes: [
      box(v(-20, -1, -20), v(20, 0, 20)),
      box(v(-20, 40, -20), v(20, 41, 20)),
      box(SHELF_MIN, SHELF_MAX),
    ],
    props: [],
    spawns: [{ position: v(-10, 0, 0), yaw: 0, pitch: 0 }],
    pickups: [
      { type: 'weapon', position: v(LINK_END.x, SHELF_Y + 1, LINK_END.z), weapon: 'redeemer' },
    ],
    jumpPads: [],
    volumes: [],
    lights: [],
    navLinks,
    cameras: [],
    ambience: { loops: [], reverb: 'none' },
  };
}

function options(map: MapDef, seed = 7): WorldOptions {
  return { map, seed, rules: TEST_WORLD_RULES, weapons: WEAPONS, pickups: PICKUPS };
}

/** Press Fire on alternate ticks until the pawn is alive. */
function respawnAll(world: SimWorld, pawns: PawnId[]): number {
  let tick = 0;
  const alive = (): boolean =>
    pawns.every((id) => (world.getEntity(id) as PawnState | undefined)?.alive === true);
  while (!alive() && tick < 400) {
    tick++;
    const inputs = new Map<PawnId, InputCommand>();
    for (const id of pawns)
      inputs.set(id, { ...NULL_INPUT, seq: tick, buttons: tick % 2 ? Buttons.Fire : 0 });
    world.step(inputs);
  }
  expect(alive()).toBe(true);
  return tick;
}

function moverOf(world: SimWorld, pawn: PawnId): MoverState {
  const slots = (world as unknown as { slots: Map<PawnId, { mover: MoverState | null }> }).slots;
  const mover = slots.get(pawn)?.mover;
  if (!mover) throw new Error(`pawn ${pawn} has no mover`);
  return mover;
}

describe('disc ballistics', () => {
  it('finds two arcs to a reachable target and none past the envelope', () => {
    const origin = v(0, EYE_HEIGHT, 0);
    const pitches = launchPitches(origin, v(0, 5, -15));
    expect(pitches).toHaveLength(2);
    expect(pitches[0]!).toBeLessThan(pitches[1]!);
    for (const pitch of pitches) {
      const t = flightSeconds(15, pitch);
      const p = arcPoint(origin, 0, pitch, t);
      expect(p.x).toBeCloseTo(0, 5);
      expect(p.z).toBeCloseTo(-15, 5);
      expect(p.y).toBeCloseTo(5, 5);
    }
    // 28 m/s under 19 m/s²: at most v²/(2g) ≈ 20.6 m straight up, 41 m on the flat.
    expect(discCanReach(origin, v(0, EYE_HEIGHT + 20, 0))).toBe(true);
    expect(discCanReach(origin, v(0, EYE_HEIGHT + 21, 0))).toBe(false);
    expect(discCanReach(origin, v(40, EYE_HEIGHT, 0))).toBe(true);
    expect(discCanReach(origin, v(42, EYE_HEIGHT, 0))).toBe(false);
  });

  it('solveThrow prefers the low arc and takes the high one when geometry blocks it', () => {
    const self = { position: v(0, 0.9, 0), crouching: false };
    const target = v(0, 5, -15);
    const clear = solveThrow(self, target, () => true)!;
    const low = launchPitches(v(0, EYE_HEIGHT, 0), v(0, 5 + LANDING_LIFT, -15))[0]!;
    expect(clear.pitch).toBeCloseTo(low, 6);
    expect(clear.yaw).toBeCloseTo(0, 6);
    // A wall across the low arc's path (anything below 6 m between z −5 and −10 is blocked).
    const wall = (a: Vec3, b: Vec3): boolean => {
      const lo = Math.min(a.z, b.z);
      const hi = Math.max(a.z, b.z);
      const crosses = lo <= -5 && hi >= -10;
      return !(crosses && Math.min(a.y, b.y) < 6);
    };
    const high = solveThrow(self, target, wall)!;
    expect(high.pitch).toBeGreaterThan(clear.pitch);
    expect(arcClear(wall, v(0, EYE_HEIGHT, 0), high.yaw, high.pitch, high.seconds)).toBe(true);
    expect(solveThrow(self, v(0, 30, -15), () => true)).toBeNull();
  });

  it('escapes toward the retreat unless that heads back at the enemy', () => {
    const self = v(0, 0, 0);
    const threat = v(10, 0, 0);
    const away = escapeDirection(self, v(-5, 0, -5), threat)!;
    expect(away.x).toBeLessThan(0);
    const back = escapeDirection(self, v(8, 0, 1), threat)!;
    expect(back.x).toBeCloseTo(-1, 6);
    expect(back.z).toBeCloseTo(0, 6);
    expect(ESCAPE_PITCH).toBeGreaterThan(0);
  });
});

describe('a Skilled bot on the shelf arena', () => {
  let world: SimWorld;
  afterEach(() => world.dispose());

  it('reaches the Redeemer shelf via the translocator and takes it', async () => {
    const map = arena();
    const nav = new NavMesh(bakeNavMesh(map));
    world = await createWorld(options(map));
    const pawnId = world.addPlayer('bot:0', { name: 'Bot', isBot: true, skill: 3 });
    const bot = new CombatBotController({
      pawnId,
      nav,
      senses: worldSenses(world),
      skill: 3,
      seed: 3,
      map,
    });
    expect(bot.follower.unreachableLinks).toEqual([]);
    expect(bot.follower.blocked(0)).toEqual([]);

    let tick = respawnAll(world, [pawnId]);
    let state = world.getState();
    const log: string[] = [];
    let teleportTick = -1;
    let takenTick = -1;
    let translocateTicks = 0;
    const redeemer = state.entities.find((e) => e.kind === 'pickup')!.id;
    const end = tick + 25 * TICK_RATE;
    for (; tick <= end && takenTick < 0; tick++) {
      const cmd = bot.produce(tick, state);
      const events = world.step(new Map([[pawnId, cmd]]));
      state = world.getState();
      bot.observe(events, state);
      if (bot.translocator.active) translocateTicks++;
      for (const e of events) {
        if (e.type === 'teleport' && e.pawn === pawnId && teleportTick < 0) teleportTick = tick;
        if (e.type === 'pickupTaken' && e.pawn === pawnId && e.pickup === redeemer)
          takenTick = tick;
      }
      if (tick % TICK_RATE === 0) {
        const p = state.entities.find((e) => e.id === pawnId) as PawnState;
        log.push(
          `${(tick / TICK_RATE).toFixed(0)}s goal=${bot.currentGoal?.kind} link=${bot.follower.currentLink?.kind ?? '-'} ` +
            `tl=${bot.translocator.status} weapon=${p.weapon} pos=(${p.position.x.toFixed(1)},${p.position.y.toFixed(1)},${p.position.z.toFixed(1)})`,
        );
      }
    }
    console.log(log.join('\n'));
    expect(teleportTick, 'the bot teleported').toBeGreaterThan(0);
    expect(takenTick, 'the Redeemer was taken').toBeGreaterThan(teleportTick);
    expect((takenTick - teleportTick) / TICK_RATE).toBeLessThan(6);
    expect(translocateTicks).toBeGreaterThan(0);
    const pawn = state.entities.find((e) => e.id === pawnId) as PawnState;
    expect(pawn.alive).toBe(true);
    expect(pawn.position.y).toBeGreaterThan(SHELF_Y);
  }, 120_000);
});

describe('an out-of-reach translocate link', () => {
  it('is blocked by the follower for good, so the shelf behind it is unreachable', () => {
    // The arena link moved to the far corner: 40.5 m across at +6.7 m, past
    // the 33.9 m the disc reaches at that rise.
    const map = arena(v(-19, 0, 18));
    const nav = new NavMesh(bakeNavMesh(map));
    const link = map.navLinks[0]!;
    const eye = v(link.from.x, link.from.y + EYE_HEIGHT, link.from.z);
    const target = v(link.to.x, link.to.y + LANDING_LIFT, link.to.z);
    expect(launchPitches(eye, target)).toEqual([]);
    expect(discCanReach(eye, target)).toBe(false);
    const follower = new PathFollower(nav, { allowedLinks: skillProfile(3).allowedLinks });
    expect(follower.unreachableLinks).toEqual([0]);
    expect(follower.blocked(0)).toEqual([0]);
    expect(follower.canReach(link.from, link.to, 0)).toBe(false);
    // The same link within reach is kept (the shelf-arena test above uses it).
    const near = new PathFollower(new NavMesh(bakeNavMesh(arena())), {
      allowedLinks: skillProfile(3).allowedLinks,
    });
    expect(near.unreachableLinks).toEqual([]);
  });
});

describe('the laundry room translocate link', () => {
  it('is blocked by the follower exactly when the disc cannot reach it', () => {
    const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
    const links = LAUNDRY_ROOM.navLinks
      .map((link, index) => ({ link, index }))
      .filter(({ link }) => link.kind === 'translocate');
    expect(links.length).toBeGreaterThan(0);
    const allowedLinks = skillProfile(3).allowedLinks;
    const follower = new PathFollower(nav, { allowedLinks });
    const onFoot = { allowedLinks: new Set([...allowedLinks].filter((k) => k !== 'translocate')) };
    const shelf = LAUNDRY_LANDMARKS.shelf!;
    const outOfReach: number[] = [];
    for (const { link, index } of links) {
      const eye = v(link.from.x, link.from.y + EYE_HEIGHT, link.from.z);
      const target = v(link.to.x, link.to.y + LANDING_LIFT, link.to.z);
      const pitches = launchPitches(eye, target);
      // How far the disc goes at that rise, for the map packets.
      const rise = target.y - eye.y;
      const g = DISC_BALLISTICS.gravity;
      const v2 = DISC_BALLISTICS.speed ** 2;
      const reach = Math.sqrt(Math.max(0, (v2 * v2 - 2 * g * rise * v2) / (g * g)));
      const span = Math.hypot(link.to.x - link.from.x, link.to.z - link.from.z);
      console.log(
        `translocate link ${index} spans ${span.toFixed(1)} m horizontally at +${rise.toFixed(1)} m; ` +
          `the disc reaches ${reach.toFixed(1)} m at that rise: ${pitches.length ? 'in reach' : 'out of reach'}`,
      );
      if (pitches.length) {
        expect(pitches).toHaveLength(2);
        expect(discCanReach(eye, target)).toBe(true);
        // A link within reach carries a bot from its start onto the shelf.
        expect(follower.canReach(link.from, shelf, 0)).toBe(true);
      } else {
        outOfReach.push(index);
        expect(discCanReach(eye, target)).toBe(false);
        // Blocked, the link must not connect its start to the shelf: when
        // nothing else does either, the follower reports the shelf unreachable.
        if (nav.findPath(link.from, shelf, onFoot) === null)
          expect(follower.canReach(link.from, shelf, 0)).toBe(false);
      }
    }
    // The follower blocks the unreachable links for good, and only those.
    expect(follower.unreachableLinks).toEqual(outOfReach);
    // The shelf is still reachable on foot and pads from the floor (R4).
    expect(follower.canReach(v(-50, 0, -40), shelf, 0)).toBe(true);
  });
});

describe('a low-health Skilled bot facing a stronger enemy', () => {
  let world: SimWorld;
  afterEach(() => world.dispose());

  it('throws the disc away from the enemy and teleports out', async () => {
    const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
    world = await createWorld(options(LAUNDRY_ROOM, 11));
    const pawnId = world.addPlayer('bot:0', { name: 'Bot', isBot: true, skill: 3 });
    const enemy = world.addPlayer('bot:1', { name: 'Enemy', isBot: true, skill: 0 });
    const bot = new CombatBotController({
      pawnId,
      nav,
      senses: worldSenses(world),
      skill: 3,
      seed: 21,
      map: LAUNDRY_ROOM,
    });
    let tick = respawnAll(world, [pawnId, enemy]);
    // Both on the back-left floor, 12 m apart, the bot facing +x at the enemy.
    world.mover.teleport(pawnId, moverOf(world, pawnId), v(-50, 0.9, -40), -Math.PI / 2);
    world.mover.teleport(enemy, moverOf(world, enemy), v(-38, 0.9, -40), Math.PI / 2);
    const live = world.weapons.host.pawn(pawnId)!;
    live.health = 20;
    bot.follower.reset();

    let state = world.getState();
    const start = v(-50, 0.9, -40);
    let teleport: Extract<SimEvent, { type: 'teleport' }> | null = null;
    let sawRetreat = false;
    const log: string[] = [];
    const end = tick + 8 * TICK_RATE;
    for (; tick <= end && !teleport; tick++) {
      const inputs = new Map<PawnId, InputCommand>();
      inputs.set(pawnId, bot.produce(tick, state));
      inputs.set(enemy, { ...NULL_INPUT, seq: tick, yaw: Math.PI / 2 });
      const events = world.step(inputs);
      state = world.getState();
      bot.observe(events, state);
      if (bot.currentGoal?.kind === 'retreat') sawRetreat = true;
      for (const e of events) {
        if (e.type === 'teleport' && e.pawn === pawnId) teleport = e;
      }
      if (tick % 10 === 0) {
        const p = state.entities.find((e) => e.id === pawnId) as PawnState;
        log.push(
          `${(tick / TICK_RATE).toFixed(2)}s goal=${bot.currentGoal?.kind} escaping=${bot.isEscaping} tl=${bot.translocator.status} ` +
            `weapon=${p.weapon} disc=${p.disc} hp=${p.health}`,
        );
      }
    }
    console.log(log.join('\n'));
    expect(sawRetreat).toBe(true);
    expect(teleport, 'the bot teleported within 8 s').not.toBeNull();
    const to = teleport!.to;
    const enemyPos = (state.entities.find((e) => e.id === enemy) as PawnState).position;
    console.log(
      `teleported after ${((teleport!.tick - (end - 8 * TICK_RATE)) / TICK_RATE).toFixed(2)} s to ` +
        `(${to.x.toFixed(1)}, ${to.y.toFixed(1)}, ${to.z.toFixed(1)}), ${Math.hypot(to.x - enemyPos.x, to.z - enemyPos.z).toFixed(1)} m from the enemy`,
    );
    expect(Math.hypot(to.x - start.x, to.z - start.z)).toBeGreaterThan(8);
    expect(Math.hypot(to.x - enemyPos.x, to.z - enemyPos.z)).toBeGreaterThan(10);
    const pawn = state.entities.find((e) => e.id === pawnId) as PawnState;
    expect(pawn.alive).toBe(true);
  }, 120_000);
});
