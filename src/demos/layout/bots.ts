/**
 * The layout demo's Bots toggle (P99): drop one to three skilled combat
 * bots (P21, P22) of a chosen skill into the running world, so a new layout
 * is bot-tested in its own demo: they path over the navmesh, take the jump
 * pads and links, pick things up and fight the player. Changing the count
 * or skill replaces the squad; zero removes it. DOM-free; `bots.test.ts`
 * runs three for 20 s and checks each one travels.
 *
 * The navmesh is loaded on the first use (from the IndexedDB cache in the
 * browser, baked otherwise), so a demo that never turns bots on never pays
 * for it.
 */
import { createCombatBot, type CombatBotController } from '../../controllers/bot/combat/controller';
import { worldSenses } from '../../controllers/bot/senses';
import { SKILL_NAMES, clampSkill } from '../../controllers/bot/skill';
import type { NavMesh } from '../../nav';
import type { Controller, SimEvent, WorldState } from '../../sim/types';
import type { SimWorld } from '../../sim/world';
import { botName } from '../bot-deathmatch/match';

/** The toggle offers 0 (off) to this many bots. */
export const MAX_LAYOUT_BOTS = 3;
/** Skill the toggle starts on: Skilled, the bot deathmatch's default. */
export const DEFAULT_LAYOUT_SKILL = 3;

export interface BotSquadOptions {
  world: SimWorld;
  /** The map's navmesh, asked for once, on the first non-zero count. */
  nav: () => Promise<NavMesh>;
  /** Attach a controller to the session; returns its detach. */
  addController(controller: Controller): () => void;
  seed: number;
}

export interface SquadBot {
  readonly playerId: string;
  readonly name: string;
  readonly controller: CombatBotController;
}

export interface BotSquad {
  readonly bots: readonly SquadBot[];
  readonly count: number;
  readonly skill: number;
  /** Replace the squad with `count` (0–3) bots of `skill` (0–7). */
  set(count: number, skill: number): Promise<void>;
  /** Feed every tick's events (perception, pickup bookkeeping). */
  observe(events: readonly SimEvent[], state: Readonly<WorldState>): void;
  /** For Copy feedback: `off` or `2 × Skilled`. */
  describe(): string;
  dispose(): void;
}

interface Live extends SquadBot {
  readonly detach: () => void;
}

export function clampBotCount(count: number): number {
  if (!Number.isFinite(count)) return 0;
  return Math.min(MAX_LAYOUT_BOTS, Math.max(0, Math.round(count)));
}

export function createBotSquad(o: BotSquadOptions): BotSquad {
  const senses = worldSenses(o.world);
  let live: Live[] = [];
  let skill = DEFAULT_LAYOUT_SKILL;
  let nav: Promise<NavMesh> | null = null;
  /** Bumped by every `set`, so a slow navmesh load cannot apply a stale request. */
  let generation = 0;
  /** Player ids are never reused, so a removed bot's events cannot reach a new one. */
  let joined = 0;

  const clear = (): void => {
    for (const b of live) {
      b.detach();
      o.world.removePlayer(b.playerId);
    }
    live = [];
  };

  return {
    get bots() {
      return live;
    },
    get count() {
      return live.length;
    },
    get skill() {
      return skill;
    },
    async set(countIn, skillIn) {
      const count = clampBotCount(countIn);
      skill = clampSkill(skillIn);
      const mine = ++generation;
      if (count === 0) {
        clear();
        return;
      }
      nav ??= o.nav();
      const mesh = await nav;
      if (mine !== generation) return;
      clear();
      for (let i = 0; i < count; i++) {
        const playerId = `layout-bot:${++joined}`;
        const name = botName(i);
        const pawnId = o.world.addPlayer(playerId, { name, isBot: true, skill });
        const controller = createCombatBot({
          pawnId,
          nav: mesh,
          senses,
          skill,
          seed: o.seed * 31 + joined * 7 + 1,
          map: o.world.options.map,
        });
        live.push({ playerId, name, controller, detach: o.addController(controller) });
      }
    },
    observe(events, state) {
      for (const b of live) b.controller.observe(events, state);
    },
    describe() {
      return live.length === 0 ? 'off' : `${live.length} × ${SKILL_NAMES[clampSkill(skill)]}`;
    },
    dispose() {
      generation++;
      clear();
    },
  };
}
