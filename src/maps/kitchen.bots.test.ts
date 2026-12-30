/**
 * P108 acceptance, bots: the Kitchen bakes and builds its route graph inside
 * the P93 budget with every link attached; the graph reaches every pickup from
 * every spawn (the Redeemer only with the skill links §7 asks for); the two
 * translocator links are within the disc's reach; a headless match of Average
 * bots reaches the 8-frag limit inside the 7-minute time limit with no bot
 * stuck for 10 s; and the P21 smoke run (three bots, 60 s) visits at least six
 * distinct pickups.
 *
 * The match helper also prints the numbers the PR verdict compares with the
 * laundry room's: frags per minute, pickups visited and the longest stuck
 * stretch.
 */
import { describe, expect, it } from 'vitest';
import { BotController } from '../controllers/bot/botController';
import { mapHazards } from '../controllers/bot/hazards';
import { PathFollower } from '../controllers/bot/pathFollower';
import { RouteGraph } from '../controllers/bot/routeGraph';
import { worldSenses } from '../controllers/bot/senses';
import { skillProfile } from '../controllers/bot/skill';
import {
  LANDING_LIFT,
  arcClear,
  discCanReach,
  flightSeconds,
  launchPitches,
} from '../controllers/bot/translocate';
import { DEMO_SETUP, addBots, buildMatchWorld } from '../demos/bot-deathmatch/match';
import { NavMesh, bakeNavMesh } from '../nav';
import { buildScoreboard } from '../sim/rules/scoreboard';
import {
  TICK_RATE,
  type Controller,
  type EntityId,
  type InputCommand,
  type MapDef,
  type PawnId,
  type Vec3,
} from '../sim/types';
import { EYE_HEIGHT } from '../sim/weapons/core';
import { createWorld } from '../sim/world';
import { worldOptions } from '../sim/world/testing';
import { KITCHEN, KITCHEN_LANDMARKS as L } from './kitchen';
import { LAUNDRY_ROOM } from './laundry-room';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** §9 Average: the demo's bots in this packet's match. */
const AVERAGE = 1;
/** A bot that moves less than this within a window alive counts as stuck, m. */
const STUCK_EXTENT = 1;

function extent(points: readonly Vec3[]): number {
  let min = v(Infinity, Infinity, Infinity);
  let max = v(-Infinity, -Infinity, -Infinity);
  for (const p of points) {
    min = v(Math.min(min.x, p.x), Math.min(min.y, p.y), Math.min(min.z, p.z));
    max = v(Math.max(max.x, p.x), Math.max(max.y, p.y), Math.max(max.z, p.z));
  }
  return Math.max(max.x - min.x, max.y - min.y, max.z - min.z);
}

/** Longest stretch that any pawn spent alive within a 1 m box, and where. */
function longestStuck(trails: Map<PawnId, { alive: boolean; position: Vec3 }[]>): {
  seconds: number;
  at: Vec3;
  pawn: PawnId | null;
} {
  let longest = { seconds: 0, at: v(0, 0, 0), pawn: null as PawnId | null };
  for (const [pawn, list] of trails) {
    let start = 0;
    while (start < list.length) {
      if (!list[start]!.alive) {
        start++;
        continue;
      }
      // Grow the window while the pawn stays alive inside STUCK_EXTENT.
      let end = start + 1;
      const box = [list[start]!.position];
      while (end < list.length && list[end]!.alive) {
        box.push(list[end]!.position);
        if (extent(box) >= STUCK_EXTENT) break;
        end++;
      }
      const seconds = (end - start) / TICK_RATE;
      if (seconds > longest.seconds) longest = { seconds, at: list[start]!.position, pawn };
      start = Math.max(start + TICK_RATE, end - TICK_RATE);
    }
  }
  return longest;
}

export interface MatchStats {
  map: string;
  seed: number;
  phase: string;
  seconds: number;
  topFrags: number;
  totalFrags: number;
  fragsPerMinute: number;
  pickupsTaken: number;
  distinctPickups: number;
  longestStuckSeconds: number;
  stuckAt: Vec3;
  /** Deaths by fall, kill volume and damage volume: the map's own toll. */
  hazardDeaths: number;
}

/** The demo's 8-frag, 7-minute match with `bots` bots of one skill, bots only, with statistics. */
export async function playMatch(
  mapKey: string,
  seed: number,
  skill: number,
  bots = 4,
): Promise<MatchStats> {
  const setup = { ...DEMO_SETUP, map: mapKey, bots, botSkill: skill };
  const world = await buildMatchWorld(setup, { seed, countdown: 0 });
  try {
    const nav = new NavMesh(bakeNavMesh(world.options.map));
    const controllers: Controller[] = [];
    const match = addBots(world, {
      count: bots,
      skill,
      nav,
      seed,
      addController: (c) => controllers.push(c),
    });
    const trails = new Map<PawnId, { alive: boolean; position: Vec3 }[]>();
    const taken = new Set<EntityId>();
    let pickupsTaken = 0;
    let hazardDeaths = 0;
    const cap = Math.ceil((setup.timeLimit + 60) * TICK_RATE);
    let state = world.getState();
    let tick = 0;
    while (tick < cap && state.match.phase !== 'ended') {
      tick++;
      const inputs = new Map<PawnId, InputCommand>();
      for (const c of controllers) inputs.set(c.pawnId, c.produce(world.tick, state));
      const events = world.step(inputs);
      state = world.getState();
      match.observe(events, state);
      for (const e of events) {
        if (e.type === 'pickupTaken') {
          pickupsTaken++;
          taken.add(e.pickup);
        }
        if (e.type === 'death' && ['fall', 'killVolume', 'damageVolume'].includes(e.damageType)) {
          hazardDeaths++;
        }
      }
      for (const e of state.entities) {
        if (e.kind !== 'pawn') continue;
        const list = trails.get(e.id) ?? [];
        list.push({ alive: e.alive, position: { ...e.position } });
        trails.set(e.id, list);
      }
    }
    const stuck = longestStuck(trails);
    const board = buildScoreboard(state.match);
    const totalFrags = board.rows.reduce((sum, r) => sum + r.frags, 0);
    const seconds = tick / TICK_RATE;
    return {
      map: mapKey,
      seed,
      phase: state.match.phase,
      seconds,
      topFrags: Math.max(0, ...state.match.scores.map((s) => s.frags)),
      totalFrags,
      fragsPerMinute: (totalFrags / seconds) * 60,
      pickupsTaken,
      distinctPickups: taken.size,
      longestStuckSeconds: stuck.seconds,
      stuckAt: stuck.at,
      hazardDeaths,
    };
  } finally {
    world.dispose();
  }
}

export function fmt(s: MatchStats): string {
  return (
    `${s.map} seed ${s.seed}: ${s.phase} after ${s.seconds.toFixed(0)} s, top ${s.topFrags} frags, ` +
    `${s.totalFrags} total (${s.fragsPerMinute.toFixed(1)}/min), ${s.pickupsTaken} pickups ` +
    `(${s.distinctPickups} distinct), ${s.hazardDeaths} hazard deaths, longest still stretch ${s.longestStuckSeconds.toFixed(1)} s at (${s.stuckAt.x.toFixed(0)}, ${s.stuckAt.y.toFixed(0)}, ${s.stuckAt.z.toFixed(0)})`
  );
}

describe('kitchen route graph (P93 budget)', () => {
  it('bakes and builds with every link attached, in bounded time', () => {
    let ref = Infinity;
    for (let i = 0; i < 3; i++) {
      const r0 = performance.now();
      new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
      ref = Math.min(ref, performance.now() - r0);
    }
    const b0 = performance.now();
    const nav = new NavMesh(bakeNavMesh(KITCHEN));
    const baked = performance.now() - b0;
    const t0 = performance.now();
    const graph = new RouteGraph(nav, { hazards: mapHazards(KITCHEN) });
    const built = performance.now() - t0;
    console.log(
      `kitchen: bake ${baked.toFixed(0)} ms, route graph ${built.toFixed(0)} ms (${graph.pointCount} points); laundry bake ${ref.toFixed(0)} ms`,
    );
    expect(built).toBeLessThan(Math.max(8000, ref * 60));
    expect(graph.unattachedLinks).toEqual([]);
    expect(graph.pointCount).toBeGreaterThan(10_000);
  }, 60_000);

  it('reaches every pickup from every spawn; the Redeemer needs the skill links', () => {
    const nav = new NavMesh(bakeNavMesh(KITCHEN));
    const graph = new RouteGraph(nav, { hazards: mapHazards(KITCHEN) });
    const novice = skillProfile(0).allowedLinks;
    const average = skillProfile(AVERAGE).allowedLinks;
    const missing: string[] = [];
    for (const [si, spawn] of KITCHEN.spawns.entries()) {
      for (const [pi, pickup] of KITCHEN.pickups.entries()) {
        const feet = v(pickup.position.x, pickup.position.y - 1, pickup.position.z);
        const label = `spawn ${si} → pickup ${pi} ${pickup.weapon ?? pickup.type}`;
        if (!graph.findPath(spawn.position, feet)) missing.push(label);
        const redeemer = pickup.weapon === 'redeemer';
        const walked = graph.findPath(spawn.position, feet, { allowedLinks: novice }) !== null;
        if (walked === redeemer) missing.push(`${label}: Novice ${walked ? 'reaches' : 'misses'}`);
        if (redeemer && !graph.findPath(spawn.position, feet, { allowedLinks: average })) {
          missing.push(`${label}: Average misses`);
        }
      }
    }
    expect(missing).toEqual([]);
  }, 120_000);

  // P172: from the hood top to the floor by the door the portal route used to
  // step along a one-way lattice edge backwards and throw on `e.detour`
  // (P115 saw 68 of these in one 120 s `?bots=3&skill=3` run).
  it('plans the P172 portal route without a missing hop', () => {
    const nav = new NavMesh(bakeNavMesh(KITCHEN));
    const graph = new RouteGraph(nav, { hazards: mapHazards(KITCHEN) });
    const from = v(60, 72, -56);
    const to = v(-66, 36, -60);
    for (const allowedLinks of [undefined, skillProfile(3).allowedLinks]) {
      const path = graph.findPath(from, to, { allowedLinks });
      expect(path).not.toBeNull();
      expect(path!.waypoints.length).toBeGreaterThan(1);
    }
  }, 60_000);

  it('has translocator routes the disc can make: hood → fridge top, counter → door top', async () => {
    const links = KITCHEN.navLinks.filter((l) => l.kind === 'translocate');
    expect(links).toHaveLength(2);
    expect(links[0]!.to.y).toBe(L.fridgeTop!.y);
    expect(links[1]!.to.y).toBe(L.doorTop!.y);
    const world = await createWorld(worldOptions({ map: KITCHEN, seed: 7 }));
    try {
      const senses = worldSenses(world);
      for (const link of links) {
        const eye = v(link.from.x, link.from.y + EYE_HEIGHT, link.from.z);
        const aim = v(link.to.x, link.to.y + LANDING_LIFT, link.to.z);
        expect(discCanReach(eye, aim)).toBe(true);
        const pitches = launchPitches(eye, aim);
        expect(pitches).toHaveLength(2);
        const d = Math.hypot(aim.x - eye.x, aim.z - eye.z);
        const yaw = Math.atan2(-(aim.x - eye.x), -(aim.z - eye.z));
        const clear = pitches.map((p) => arcClear(senses.canSee, eye, yaw, p, flightSeconds(d, p)));
        expect(clear, JSON.stringify(link)).toContain(true);
      }
      const nav = new NavMesh(bakeNavMesh(KITCHEN));
      const follower = new PathFollower(nav, { allowedLinks: skillProfile(3).allowedLinks });
      expect(follower.unreachableLinks).toEqual([]);
    } finally {
      world.dispose();
    }
  }, 60_000);
});

describe('kitchen bot match', () => {
  it('Average bots reach the 8-frag limit inside 7 minutes with no bot stuck 10 s', async () => {
    const stats = await playMatch('kitchen', 108, AVERAGE);
    console.log(fmt(stats));
    expect(stats.phase).toBe('ended');
    expect(stats.topFrags).toBeGreaterThanOrEqual(DEMO_SETUP.fragLimit);
    expect(stats.seconds).toBeLessThanOrEqual(DEMO_SETUP.timeLimit);
    expect(stats.longestStuckSeconds).toBeLessThan(10);
  }, 600_000);

  it('P21 smoke: three bots visit ≥ 6 distinct pickups in 60 s and none is stuck 5 s', async () => {
    const map: MapDef = KITCHEN;
    const nav = new NavMesh(bakeNavMesh(map));
    const world = await createWorld(worldOptions({ map, seed: 4242 }));
    try {
      const senses = worldSenses(world);
      const bots = [1, 3, 5].map((skill, n) => {
        const pawnId = world.addPlayer(`bot:${n}`, { name: `Bot ${n}`, isBot: true, skill });
        return new BotController({ pawnId, nav, senses, skill, seed: 100 + n, map });
      });
      const trails = new Map<PawnId, { alive: boolean; position: Vec3 }[]>();
      const taken = new Set<EntityId>();
      let state = world.getState();
      for (let tick = 1; tick <= 60 * TICK_RATE; tick++) {
        const inputs = new Map<PawnId, InputCommand>();
        for (const bot of bots) inputs.set(bot.pawnId, bot.produce(tick, state));
        const events = world.step(inputs);
        state = world.getState();
        for (const bot of bots) bot.observe(events, state);
        for (const e of events) if (e.type === 'pickupTaken') taken.add(e.pickup);
        for (const e of state.entities) {
          if (e.kind !== 'pawn') continue;
          const list = trails.get(e.id) ?? [];
          list.push({ alive: e.alive, position: { ...e.position } });
          trails.set(e.id, list);
        }
      }
      const stuck = longestStuck(trails);
      console.log(
        `smoke: ${taken.size} distinct pickups, longest still stretch ${stuck.seconds.toFixed(1)} s at (${stuck.at.x.toFixed(0)}, ${stuck.at.y.toFixed(0)}, ${stuck.at.z.toFixed(0)})`,
      );
      expect(taken.size).toBeGreaterThanOrEqual(6);
      expect(stuck.seconds, `stuck at ${JSON.stringify(stuck.at)}`).toBeLessThan(5);
    } finally {
      world.dispose();
    }
  }, 180_000);
});
