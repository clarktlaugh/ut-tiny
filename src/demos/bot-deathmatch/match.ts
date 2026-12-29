/**
 * The bot deathmatch's game setup (P33), independent of rendering so tests
 * can run a whole match headless:
 *
 * - `buildMatchWorld` makes a world under `DeathmatchRules` with the match
 *   setup's limits (P23);
 * - `addBots` joins skilled combat bots (P21, P22) to it, each wrapped in a
 *   `gate` so they hold still until the countdown ends (the flow only lets
 *   input through while `playing`, docs/DESIGN.md §6);
 * - `runHeadlessMatch` plays a bots-only match to the end, the packet's
 *   acceptance run.
 *
 * Nothing in `src/sim/`, `src/controllers/` or `src/app/` is modified.
 */
import { createCombatBot, type CombatBotController } from '../../controllers/bot/combat/controller';
import { worldSenses } from '../../controllers/bot/senses';
import { PICKUPS } from '../../data/pickups';
import { WEAPONS } from '../../data/weapons';
import { DEFAULT_MAP_KEY, MAPS, mapByKey } from '../../maps';
import { NavMesh, bakeNavMesh } from '../../nav';
import { DeathmatchRules } from '../../sim/rules';
import { buildScoreboard, type Scoreboard } from '../../sim/rules/scoreboard';
import {
  NULL_INPUT,
  TICK_RATE,
  type Controller,
  type InputCommand,
  type MapDef,
  type MatchPhase,
  type PawnId,
  type SimEvent,
  type WorldState,
} from '../../sim/types';
import { createWorld, type SimWorld } from '../../sim/world';
import { rulesFor, sanitizeSetup, type MatchSetup } from '../../app/matchFlow';

/**
 * The demo's match: 1v3 at the §9 default skill, first to 8 frags or 7
 * minutes, short enough to finish on a phone in one sitting. In headless
 * bots-only runs 7 of 8 seeds end on the frag limit (4–5 min typical). The
 * menu's Match setup screen changes it; the choice is remembered on this
 * device.
 */
export const DEMO_SETUP: Readonly<MatchSetup> = Object.freeze({
  map: DEFAULT_MAP_KEY,
  bots: 3,
  botSkill: 3,
  fragLimit: 8,
  timeLimit: 420,
});

/** Bot names in join order (wraps with a number past the end). */
export const BOT_NAMES: readonly string[] = Object.freeze([
  'Lint',
  'Bleach',
  'Sock',
  'Static',
  'Suds',
  'Button',
  'Zipper',
  'Starch',
]);

export function botName(index: number): string {
  const base = BOT_NAMES[index % BOT_NAMES.length] ?? 'Bot';
  const round = Math.floor(index / BOT_NAMES.length);
  return round === 0 ? base : `${base} ${round + 1}`;
}

/** Maps the menu can pick (keys of `MatchSetup.map`). */
export const MATCH_MAPS: Readonly<Record<string, MapDef>> = MAPS;

/** The registered map for a key; unknown keys fall back to the first map. */
export function mapFor(key: string): MapDef {
  return mapByKey(key) ?? MAPS[DEFAULT_MAP_KEY]!;
}

/** A world under deathmatch rules with the setup's limits (3 s countdown unless told otherwise). */
export async function buildMatchWorld(
  setup: Readonly<MatchSetup>,
  options: { seed: number; countdown?: number } = { seed: 1 },
): Promise<SimWorld> {
  const rules = rulesFor(setup);
  return createWorld(
    { map: mapFor(setup.map), seed: options.seed, rules, weapons: WEAPONS, pickups: PICKUPS },
    {
      rules: new DeathmatchRules(
        rules,
        options.countdown === undefined ? {} : { countdown: options.countdown },
      ),
    },
  );
}

/** Stand still, keep looking where the pawn looks: what a gated controller sends. */
export function holdCommand(pawnId: PawnId, state: Readonly<WorldState>): InputCommand {
  const e = state.entities.find((x) => x.id === pawnId);
  const pawn = e?.kind === 'pawn' ? e : undefined;
  return { ...NULL_INPUT, yaw: pawn?.yaw ?? 0, pitch: pawn?.pitch ?? 0 };
}

/** Wrap a controller so it only acts while `enabled()`; otherwise it holds still. */
export function gate(inner: Controller, enabled: () => boolean): Controller {
  return {
    pawnId: inner.pawnId,
    produce: (tick, state) =>
      enabled() ? inner.produce(tick, state) : holdCommand(inner.pawnId, state),
  };
}

/** Input is allowed while the match is being played (not warmup, countdown or ended). */
export function phaseAllowsInput(phase: MatchPhase): boolean {
  return phase === 'playing' || phase === 'overtime';
}

export interface MatchBot {
  readonly playerId: string;
  readonly name: string;
  readonly controller: CombatBotController;
}

export interface MatchBots {
  readonly bots: readonly MatchBot[];
  /** Feed every tick's events (perception, pickup bookkeeping). */
  observe(events: readonly SimEvent[], state: Readonly<WorldState>): void;
}

export interface AddBotsOptions {
  count: number;
  skill: number;
  nav: NavMesh;
  seed: number;
  /** Attach a controller to the session or loop. */
  addController(controller: Controller): unknown;
  /** Whether bots may act; defaults to the world's match phase. */
  enabled?: () => boolean;
}

export function addBots(world: SimWorld, o: AddBotsOptions): MatchBots {
  const senses = worldSenses(world);
  const map = world.options.map;
  const enabled = o.enabled ?? (() => phaseAllowsInput(world.getState().match.phase));
  const bots: MatchBot[] = [];
  for (let i = 0; i < o.count; i++) {
    const playerId = `bot:${i + 1}`;
    const name = botName(i);
    const pawnId = world.addPlayer(playerId, { name, isBot: true, skill: o.skill });
    const controller = createCombatBot({
      pawnId,
      nav: o.nav,
      senses,
      skill: o.skill,
      seed: o.seed * 31 + i * 7 + 1,
      map,
    });
    o.addController(gate(controller, enabled));
    bots.push({ playerId, name, controller });
  }
  return {
    bots,
    observe(events, state) {
      for (const b of bots) b.controller.observe(events, state);
    },
  };
}

export interface HeadlessMatchOptions extends Partial<MatchSetup> {
  seed: number;
  /** Reuse a baked mesh across matches. */
  nav?: NavMesh;
  /** Give up after this many simulated seconds (default: time limit + 60 s, or 20 min). */
  maxSeconds?: number;
}

export interface HeadlessMatchResult {
  phase: MatchPhase;
  winner: string | null;
  scoreboard: Scoreboard;
  /** Highest frag count reached. */
  topFrags: number;
  seconds: number;
}

/**
 * A bots-only match with the demo's rules (no human: `bots` bots, default
 * four, standing in for the 1v3), stepped tick by tick until it ends.
 */
export async function runHeadlessMatch(o: HeadlessMatchOptions): Promise<HeadlessMatchResult> {
  const setup = sanitizeSetup({ ...DEMO_SETUP, bots: 4, ...o });
  const nav = o.nav ?? new NavMesh(bakeNavMesh(mapFor(setup.map)));
  const world = await buildMatchWorld(setup, { seed: o.seed });
  try {
    const controllers: Controller[] = [];
    const match = addBots(world, {
      count: setup.bots,
      skill: setup.botSkill,
      nav,
      seed: o.seed,
      addController: (c) => controllers.push(c),
    });
    const limit =
      o.maxSeconds ?? (setup.timeLimit > 0 ? setup.timeLimit + 60 : 20 * 60) + /* countdown */ 5;
    const cap = Math.ceil(limit * TICK_RATE);
    let state = world.getState();
    let tick = 0;
    while (tick < cap && state.match.phase !== 'ended') {
      tick++;
      const inputs = new Map<PawnId, InputCommand>();
      for (const c of controllers) inputs.set(c.pawnId, c.produce(world.tick, state));
      const events = world.step(inputs);
      state = world.getState();
      match.observe(events, state);
    }
    const scoreboard = buildScoreboard(state.match);
    return {
      phase: state.match.phase,
      winner: state.match.winner,
      scoreboard,
      topFrags: Math.max(0, ...state.match.scores.map((s) => s.frags)),
      seconds: tick / TICK_RATE,
    };
  } finally {
    world.dispose();
  }
}
