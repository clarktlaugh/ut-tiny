/**
 * Headless bot-versus-bot matches for acceptance runs and tuning (P22:
 * Godlike beats Novice in ≥ 90 % of 20 duels). Deterministic per seed. A
 * `combat` factory can swap in another behavior (the P21 `BasicCombat`, say)
 * for comparisons.
 */
import { LAUNDRY_ROOM } from '../../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../../nav';
import { createInventoryState, giveWeapon, owns } from '../../../sim/inventory';
import { DEATHMATCH_RULES, DeathmatchRules } from '../../../sim/rules';
import {
  TICK_RATE,
  type InputCommand,
  type MapDef,
  type PawnId,
  type RulesConfig,
  type Vec3,
  type WeaponId,
} from '../../../sim/types';
import { createWorld, type SimWorld } from '../../../sim/world';
import { worldOptions } from '../../../sim/world/testing';
import { BotController } from '../botController';
import type { CombatBehavior } from '../combat';
import { worldSenses } from '../senses';
import { CombatBotController } from './controller';

export interface DuelOptions {
  /** Skill of bot 0 and bot 1. */
  skills: readonly [number, number];
  seed: number;
  /** First to this many frags wins (default 10). */
  fragLimit?: number;
  /** Seconds before the leader wins on time (default 240). */
  timeLimit?: number;
  map?: MapDef;
  /** Reuse a baked mesh across matches. */
  nav?: NavMesh;
  /** Alternative combat behavior per bot; undefined means `SkilledCombat`. */
  combat?: (index: 0 | 1, skill: number) => CombatBehavior | undefined;
  /**
   * Weapons both bots carry from every spawn (P47: duels with the M4
   * weapons). A weapon that runs dry is refilled to its starting ammo, so
   * the duel keeps exercising it.
   */
  loadout?: readonly WeaponId[];
}

export interface DuelResult {
  frags: [number, number];
  deaths: [number, number];
  shots: [number, number];
  /** Damage events dealt to the other bot. */
  hits: [number, number];
  seconds: number;
  winner: 0 | 1 | null;
  /** Shots per weapon per bot. */
  weaponShots: [Partial<Record<WeaponId, number>>, Partial<Record<WeaponId, number>>];
  /**
   * Longest stretch alive within one meter of a spot, s. A bot wedged on a
   * ledge (the laundry room's dead ends, P51) shows here.
   */
  longestStill: [number, number];
  /**
   * The same, counting only ticks spent fighting (a combat output) or laying
   * mines: what the combat tactics themselves can get stuck in.
   */
  longestStillFighting: [number, number];
}

/** A bot that moves less than this while alive is standing still, m. */
export const STILL_EXTENT = 1;

export interface SeriesResult {
  wins: [number, number];
  draws: number;
  results: DuelResult[];
}

export const DEFAULT_FRAG_LIMIT = 10;
export const DEFAULT_TIME_LIMIT = 240;
/** Extra seconds allowed past the time limit for overtime before a draw is called. */
export const OVERTIME_CAP = 60;

export async function runDuel(o: DuelOptions): Promise<DuelResult> {
  const map = o.map ?? LAUNDRY_ROOM;
  const nav = o.nav ?? new NavMesh(bakeNavMesh(map));
  const fragLimit = o.fragLimit ?? DEFAULT_FRAG_LIMIT;
  const timeLimit = o.timeLimit ?? DEFAULT_TIME_LIMIT;
  const rules: RulesConfig = { ...DEATHMATCH_RULES, fragLimit, timeLimit };
  const world = await createWorld(worldOptions({ map, seed: o.seed, rules }), {
    rules: new DeathmatchRules(rules, { countdown: 0 }),
  });
  try {
    const senses = worldSenses(world);
    const ids: PlayerIds = ['bot:0', 'bot:1'];
    const bots = ([0, 1] as const).map((n) => {
      const skill = o.skills[n];
      const pawnId = world.addPlayer(ids[n], { name: `Bot ${n}`, isBot: true, skill });
      const base = { pawnId, nav, senses, skill, seed: o.seed * 31 + n * 7 + 1, map };
      const combat = o.combat?.(n, skill);
      return combat ? new BotController({ ...base, combat }) : new CombatBotController(base);
    });
    const pawnIndex = new Map<PawnId, 0 | 1>([
      [bots[0]!.pawnId, 0],
      [bots[1]!.pawnId, 1],
    ]);
    const shots: [number, number] = [0, 0];
    const hits: [number, number] = [0, 0];
    const weaponShots: DuelResult['weaponShots'] = [{}, {}];
    const longestStill: [number, number] = [0, 0];
    const longestStillFighting: [number, number] = [0, 0];
    const stillSince: [Vec3 | null, Vec3 | null] = [null, null];
    const stillTicks: [number, number] = [0, 0];
    const fightingTicks: [number, number] = [0, 0];
    let state = world.getState();
    const cap = (timeLimit + OVERTIME_CAP) * TICK_RATE;
    let tick = 1;
    for (; tick <= cap; tick++) {
      if (o.loadout) for (const bot of bots) equip(world, bot.pawnId, o.loadout);
      const inputs = new Map<PawnId, InputCommand>();
      for (const bot of bots) inputs.set(bot.pawnId, bot.produce(tick, state));
      const events = world.step(inputs);
      state = world.getState();
      for (const bot of bots) bot.observe(events, state);
      for (const n of [0, 1] as const) {
        const bot = bots[n]!;
        const pawn = world.weapons.host.pawn(bot.pawnId);
        const anchor = stillSince[n];
        const acting =
          bot.lastCombatOutput !== null || (bot instanceof CombatBotController && bot.layer.active);
        if (!pawn?.alive) {
          stillSince[n] = null;
          stillTicks[n] = 0;
          fightingTicks[n] = 0;
        } else if (
          anchor &&
          Math.hypot(pawn.position.x - anchor.x, pawn.position.z - anchor.z) < STILL_EXTENT
        ) {
          stillTicks[n]++;
          longestStill[n] = Math.max(longestStill[n], stillTicks[n] / TICK_RATE);
          fightingTicks[n] = acting ? fightingTicks[n] + 1 : 0;
          longestStillFighting[n] = Math.max(longestStillFighting[n], fightingTicks[n] / TICK_RATE);
        } else {
          stillSince[n] = { ...pawn.position };
          stillTicks[n] = 0;
          fightingTicks[n] = 0;
        }
      }
      for (const e of events) {
        if (e.type === 'shotFired') {
          const n = pawnIndex.get(e.pawn);
          if (n !== undefined) {
            shots[n]++;
            weaponShots[n][e.weapon] = (weaponShots[n][e.weapon] ?? 0) + 1;
          }
        } else if (e.type === 'damage') {
          const n = pawnIndex.get(e.instigator);
          if (n !== undefined && e.target !== e.instigator && pawnIndex.has(e.target)) hits[n]++;
        }
      }
      if (state.match.phase === 'ended') break;
    }
    const score = (id: string) => state.match.scores.find((s) => s.playerId === id);
    const frags: [number, number] = [score(ids[0])?.frags ?? 0, score(ids[1])?.frags ?? 0];
    const deaths: [number, number] = [score(ids[0])?.deaths ?? 0, score(ids[1])?.deaths ?? 0];
    const winner = frags[0] > frags[1] ? 0 : frags[1] > frags[0] ? 1 : null;
    return {
      frags,
      deaths,
      shots,
      hits,
      seconds: Math.min(tick, cap) / TICK_RATE,
      winner,
      weaponShots,
      longestStill,
      longestStillFighting,
    };
  } finally {
    world.dispose();
  }
}

type PlayerIds = readonly [string, string];

/** Make sure a live pawn owns every loadout weapon, refilling any that ran dry. */
function equip(world: SimWorld, pawnId: PawnId, loadout: readonly WeaponId[]): void {
  const pawn = world.weapons.host.pawn(pawnId);
  if (!pawn?.alive) return;
  const table = world.options.weapons;
  for (const id of loadout) {
    const ammo = table[id].ammo;
    if (!owns(pawn, id)) {
      giveWeapon(pawn, createInventoryState(), id, world.tick, table, false);
    } else if (ammo && (pawn.ammo[id] ?? 0) === 0) {
      pawn.ammo[id] = ammo.start;
    }
  }
}

/** `count` duels with consecutive seeds, the mesh baked once. */
export async function runSeries(
  count: number,
  o: Omit<DuelOptions, 'seed'> & { seed?: number },
): Promise<SeriesResult> {
  const nav = o.nav ?? new NavMesh(bakeNavMesh(o.map ?? LAUNDRY_ROOM));
  const wins: [number, number] = [0, 0];
  let draws = 0;
  const results: DuelResult[] = [];
  const first = o.seed ?? 1;
  for (let i = 0; i < count; i++) {
    const r = await runDuel({ ...o, nav, seed: first + i });
    results.push(r);
    if (r.winner === null) draws++;
    else wins[r.winner]++;
  }
  return { wins, draws, results };
}

/** One line per duel plus the tally, for test logs. */
export function describeSeries(s: SeriesResult): string {
  const lines = s.results.map(
    (r, i) =>
      `#${i + 1}: ${r.frags[0]} vs ${r.frags[1]} in ${r.seconds.toFixed(0)} s, ` +
      `shots ${r.shots[0]}/${r.shots[1]}, hits ${r.hits[0]}/${r.hits[1]}, ` +
      `still ${r.longestStill[0].toFixed(1)}/${r.longestStill[1].toFixed(1)} s`,
  );
  lines.push(`wins ${s.wins[0]} vs ${s.wins[1]}, draws ${s.draws}`);
  return lines.join('\n');
}
