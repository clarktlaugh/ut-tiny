/**
 * Headless bot-versus-bot matches for acceptance runs and tuning (P22:
 * Godlike beats Novice in ≥ 90 % of 20 duels). Deterministic per seed. A
 * `combat` factory can swap in another behavior (the P21 `BasicCombat`, say)
 * for comparisons.
 */
import { LAUNDRY_ROOM } from '../../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../../nav';
import { DEATHMATCH_RULES, DeathmatchRules } from '../../../sim/rules';
import {
  TICK_RATE,
  type InputCommand,
  type MapDef,
  type PawnId,
  type RulesConfig,
} from '../../../sim/types';
import { createWorld } from '../../../sim/world';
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
}

export interface DuelResult {
  frags: [number, number];
  deaths: [number, number];
  shots: [number, number];
  /** Damage events dealt to the other bot. */
  hits: [number, number];
  seconds: number;
  winner: 0 | 1 | null;
}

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
    let state = world.getState();
    const cap = (timeLimit + OVERTIME_CAP) * TICK_RATE;
    let tick = 1;
    for (; tick <= cap; tick++) {
      const inputs = new Map<PawnId, InputCommand>();
      for (const bot of bots) inputs.set(bot.pawnId, bot.produce(tick, state));
      const events = world.step(inputs);
      state = world.getState();
      for (const bot of bots) bot.observe(events, state);
      for (const e of events) {
        if (e.type === 'shotFired') {
          const n = pawnIndex.get(e.pawn);
          if (n !== undefined) shots[n]++;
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
    return { frags, deaths, shots, hits, seconds: Math.min(tick, cap) / TICK_RATE, winner };
  } finally {
    world.dispose();
  }
}

type PlayerIds = readonly [string, string];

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
      `shots ${r.shots[0]}/${r.shots[1]}, hits ${r.hits[0]}/${r.hits[1]}`,
  );
  lines.push(`wins ${s.wins[0]} vs ${s.wins[1]}, draws ${s.draws}`);
  return lines.join('\n');
}
