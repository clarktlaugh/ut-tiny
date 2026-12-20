/**
 * P21 acceptance: three bots roam LAUNDRY_ROOM for 60 s, visit at least six
 * distinct pickups between them, and none is stuck for more than 5 s.
 *
 * P35 encounter rate: in 1v1 Novice duels the bots find each other at least
 * once per 20 s of searching (time both are alive and neither sees the other).
 *
 * P53: the rate is pooled over 40 seeds, not 10. Single duels swing between
 * ~10 contacts and one endless stare-down on any geometry change, and ten
 * duels averaged 15.0-21.0 s on the same code; seeds 1-40 give 16.3 s on main
 * with block-of-ten spread 15.0-18.1 s, so the 20 s limit has ~4 s headroom.
 */
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../nav';
import {
  TICK_RATE,
  type EntityId,
  type InputCommand,
  type PawnId,
  type PawnState,
  type Vec3,
} from '../../sim/types';
import { DEATHMATCH_RULES, DeathmatchRules } from '../../sim/rules';
import { createWorld } from '../../sim/world';
import { worldOptions } from '../../sim/world/testing';
import { BotController } from './botController';
import { CombatBotController } from './combat/controller';
import { worldSenses } from './senses';

/** A bot that moves less than this within any 5 s stretch alive counts as stuck, m. */
const STUCK_EXTENT = 1;
const STUCK_WINDOW = 5 * TICK_RATE;

function extent(points: readonly Vec3[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  return Math.max(maxX - minX, maxY - minY, maxZ - minZ);
}

describe('bot smoke run (laundry room)', () => {
  it('3 bots visit ≥ 6 distinct pickups in 60 s and none is stuck > 5 s', async () => {
    const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
    const world = await createWorld(worldOptions({ seed: 4242 }));
    const senses = worldSenses(world);
    const skills = [1, 3, 5];
    const bots: BotController[] = skills.map((skill, n) => {
      const pawnId = world.addPlayer(`bot:${n}`, { name: `Bot ${n}`, isBot: true, skill });
      return new BotController({ pawnId, nav, senses, skill, seed: 100 + n, map: LAUNDRY_ROOM });
    });
    const byPawn = new Map<PawnId, BotController>(bots.map((b) => [b.pawnId, b]));

    const taken = new Map<PawnId, Set<EntityId>>();
    const trail = new Map<PawnId, { alive: boolean; position: Vec3; note: string }[]>();
    const stuck: string[] = [];
    let deaths = 0;
    let shots = 0;
    let state = world.getState();
    const t0 = performance.now();
    for (let tick = 1; tick <= 60 * TICK_RATE; tick++) {
      const inputs = new Map<PawnId, InputCommand>();
      for (const bot of bots) inputs.set(bot.pawnId, bot.produce(tick, state));
      const events = world.step(inputs);
      state = world.getState();
      for (const bot of bots) bot.observe(events, state);
      for (const e of events) {
        if (e.type === 'pickupTaken' && byPawn.has(e.pawn)) {
          const set = taken.get(e.pawn) ?? new Set<EntityId>();
          set.add(e.pickup);
          taken.set(e.pawn, set);
        }
        if (e.type === 'death') deaths++;
        if (e.type === 'shotFired') shots++;
      }
      for (const e of state.entities) {
        if (e.kind !== 'pawn' || !byPawn.has(e.id)) continue;
        const list = trail.get(e.id) ?? [];
        const bot = byPawn.get(e.id);
        const g = bot?.currentGoal;
        const note = `${g?.kind}#${g?.pickup ?? g?.enemy ?? '-'} ${bot?.follower.currentStatus} wps=${bot?.follower.waypoints.length} tgt=${JSON.stringify(bot?.follower.target)} pos=${JSON.stringify(e.position)}`;
        list.push({ alive: e.alive, position: { ...e.position }, note });
        trail.set(e.id, list);
      }
    }
    const ms = performance.now() - t0;

    for (const [pawn, list] of trail) {
      for (let start = 0; start + STUCK_WINDOW <= list.length; start += TICK_RATE) {
        const window = list.slice(start, start + STUCK_WINDOW);
        if (!window.every((s) => s.alive)) continue;
        const ext = extent(window.map((s) => s.position));
        if (ext < STUCK_EXTENT) {
          stuck.push(
            `pawn ${pawn} moved ${ext.toFixed(2)} m in ticks ${start + 1}–${start + STUCK_WINDOW}: ${window[0]?.note} … ${window[window.length - 1]?.note}`,
          );
          break;
        }
      }
    }

    const distinct = new Set<EntityId>();
    for (const set of taken.values()) for (const id of set) distinct.add(id);
    const perBot = bots.map((b) => taken.get(b.pawnId)?.size ?? 0);
    console.log(
      `bots: ${distinct.size} distinct pickups (${perBot.join('/')} per bot), ${deaths} deaths, ${shots} shots, ${ms.toFixed(0)} ms for 60 s`,
    );
    for (const pawn of byPawn.keys()) {
      const p = state.entities.find((e) => e.id === pawn) as PawnState | undefined;
      console.log(`pawn ${pawn}: goal ${byPawn.get(pawn)?.currentGoal?.kind}, alive ${p?.alive}`);
    }
    expect(stuck).toEqual([]);
    expect(distinct.size).toBeGreaterThanOrEqual(6);
    world.dispose();
  }, 180_000);
});

/** A new contact needs this long with neither bot seeing the other first, s. */
const CONTACT_GAP = 3;

interface EncounterStats {
  /** Seconds both bots were alive and neither saw the other. */
  searching: number;
  contacts: number;
  frags: number;
}

/** One 4-minute Novice-vs-Novice duel on the laundry room, counting contacts. */
async function encounterDuel(nav: NavMesh, seed: number): Promise<EncounterStats> {
  const rules = { ...DEATHMATCH_RULES, fragLimit: 10, timeLimit: 240 };
  const world = await createWorld(worldOptions({ seed, rules }), {
    rules: new DeathmatchRules(rules, { countdown: 0 }),
  });
  try {
    const senses = worldSenses(world);
    const bots = [0, 1].map((n) => {
      const pawnId = world.addPlayer(`bot:${n}`, { name: `Bot ${n}`, isBot: true, skill: 0 });
      return new CombatBotController({
        pawnId,
        nav,
        senses,
        skill: 0,
        seed: seed * 31 + n * 7 + 1,
        map: LAUNDRY_ROOM,
      });
    });
    let state = world.getState();
    let searching = 0;
    let contacts = 0;
    let lastSeen = -Infinity;
    for (let tick = 1; tick <= rules.timeLimit * TICK_RATE; tick++) {
      // Let the worker answer the runner now and then; a duel is seconds of CPU.
      if (tick % (10 * TICK_RATE) === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      const inputs = new Map<PawnId, InputCommand>();
      for (const bot of bots) inputs.set(bot.pawnId, bot.produce(tick, state));
      const events = world.step(inputs);
      state = world.getState();
      for (const bot of bots) bot.observe(events, state);
      if (state.match.phase === 'ended') break;
      const seen = bots.some((b) => b.perception.all().some((m) => m.visible));
      const alive = state.entities.filter((e) => e.kind === 'pawn' && e.alive).length;
      if (seen) {
        if (tick - lastSeen > CONTACT_GAP * TICK_RATE) contacts++;
        lastSeen = tick;
      } else if (alive === 2) {
        searching++;
      }
    }
    const frags = state.match.scores.reduce((sum, s) => sum + s.frags, 0);
    return { searching: searching / TICK_RATE, contacts, frags };
  } finally {
    world.dispose();
  }
}

/** Seeds pooled for the encounter rate, run in blocks so each test stays ~45 s (P53). */
const ENCOUNTER_BLOCKS = 4;
const SEEDS_PER_BLOCK = 10;

describe('bot encounter rate (laundry room, P35)', () => {
  let nav: NavMesh;
  let searching = 0;
  let contacts = 0;

  for (let block = 0; block < ENCOUNTER_BLOCKS; block++) {
    // Separate tests keep the vitest worker answering its runner between blocks.
    it(`Novice duels, seeds ${block * SEEDS_PER_BLOCK + 1}-${(block + 1) * SEEDS_PER_BLOCK}`, async () => {
      nav ??= new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
      for (let n = 1; n <= SEEDS_PER_BLOCK; n++) {
        const seed = block * SEEDS_PER_BLOCK + n;
        const r = await encounterDuel(nav, seed);
        console.log(
          `duel ${seed}: ${r.contacts} contacts, ${r.searching.toFixed(0)} s searching, ${r.frags} frags`,
        );
        searching += r.searching;
        contacts += r.contacts;
      }
    }, 300_000);
  }

  it('Novice duels find each other at least once per 20 s of searching', () => {
    const perContact = searching / Math.max(1, contacts);
    console.log(`${perContact.toFixed(1)} s searching per contact over ${contacts} contacts`);
    expect(contacts).toBeGreaterThan(0);
    expect(perContact).toBeLessThanOrEqual(20);
  });
});
