/**
 * The arsenal sandbox's game setup (P49), independent of rendering so tests
 * can run it headless:
 *
 * - the player gets all eight weapons with full ammo at the start and on every
 *   respawn; `giveAll()` and `refill()` back the GIVE ALL and REFILL buttons
 *   (the Redeemer holds one warhead, so REFILL is how you get the next one);
 * - six target dummies (the combat sandbox's five plus a long-range post for
 *   the scopes) join as bot participants fed by `DummyController`; every death
 *   sends one back to its post on the tick it respawns;
 * - one sparring bot (`createCombatBot`, Skilled) with endless ammo. In the
 *   `all` mode it carries the full arsenal; the focused modes give it the
 *   translocator plus one M4 weapon (`BOT_LOADOUTS`), so each weapon's bot
 *   tactics can be watched on their own. Mode `off` pauses it: it stands
 *   still and holds fire;
 * - `stats` counts what the demo is about: shots per weapon and pawn,
 *   headshots, telefrags, teleports, mine blasts, guided flights, guided
 *   blasts and shoot-downs, from the world's events.
 *
 * Giving weapons uses the weapon system's host, which hands out the live
 * `PawnState` the world itself mutates; changes made between ticks are in the
 * next snapshot. Nothing in `src/sim/` is modified.
 */
import { createCombatBot, type CombatBotController } from '../../controllers/bot/combat/controller';
import { worldSenses } from '../../controllers/bot/senses';
import type { NavMesh } from '../../nav';
import { createInventoryState, giveWeapon, owns, resetInventory } from '../../sim/inventory';
import {
  NO_ENTITY,
  TICK_RATE,
  type Controller,
  type EntityId,
  type InputCommand,
  type PawnId,
  type PawnState,
  type Pose,
  type SimEvent,
  type WeaponId,
  type WorldState,
} from '../../sim/types';
import type { SimWorld } from '../../sim/world';
import { installTeleporter, type Teleporter } from '../laundry-walkabout/teleport';
import { DummyController, PLAYER_START, type DummyPost } from '../combat-sandbox/dummies';
import { postPose } from '../combat-sandbox/sandbox';
import {
  ARSENAL_POSTS,
  ARSENAL_WEAPONS,
  BOT_LOADOUTS,
  BOT_REFILL_SECONDS,
  BOT_SKILL,
  type BotMode,
} from './config';

export interface ArsenalDummy {
  readonly playerId: string;
  readonly pawn: PawnId;
  readonly post: DummyPost;
  readonly controller: DummyController;
  /** Deaths since the start, from the world's `death` events. */
  deaths: number;
}

export interface ArsenalBot {
  readonly playerId: string;
  readonly pawn: PawnId;
  readonly controller: CombatBotController;
}

/** Event tallies for the What-to-check items and Copy feedback. */
export interface ArsenalStats {
  /** `shotFired` per pawn and weapon. */
  readonly shots: Map<PawnId, Map<WeaponId, number>>;
  /** Sniper or scoped hits above the head line, by the player. */
  headshots: number;
  /** Teleports by the player. */
  teleports: number;
  /** Pawns killed by the player's telefrags. */
  telefrags: number;
  /** Explosions of the player's mines. */
  mineBlasts: number;
  /** Guided warheads launched by the player. */
  guidedFlights: number;
  /** The player's guided flights that ended in a blast (impact or Fire in flight), not a shoot-down. */
  guidedBlasts: number;
  /** Warheads shot down, by anyone. */
  shootDowns: number;
  /** Kills by the player, any victim. */
  kills: number;
  /** Deaths of the player. */
  deaths: number;
}

export interface Arsenal {
  readonly dummies: readonly ArsenalDummy[];
  readonly bot: ArsenalBot | null;
  readonly teleporter: Teleporter;
  readonly stats: ArsenalStats;
  /** The sparring bot's loadout, or `off`. */
  readonly botMode: BotMode;
  /** Feed every tick's events (the client's `tick` hook, or a test loop). */
  tick(events: readonly SimEvent[], state: Readonly<WorldState>): void;
  /** Give the player every weapon it lacks, with full ammo. */
  giveAll(): void;
  /** Top up every owned weapon's ammo, the Redeemer's included. */
  refill(): void;
  /** Change the sparring bot's loadout (applied on its next tick in its body), or pause it. */
  setBotMode(mode: BotMode): void;
  /** Send the player back to the start. */
  resetPlayer(): void;
  dispose(): void;
}

export interface ArsenalOptions {
  localPawn: PawnId;
  /** Attach a controller to the session (`client.session.addController`). */
  addController(controller: Controller): unknown;
  /** Navigation for the sparring bot; no bot without it. */
  nav?: NavMesh;
  posts?: readonly DummyPost[];
  start?: Readonly<Pose>;
  botSkill?: number;
  botMode?: BotMode;
  seed?: number;
}

type Stockable = Pick<SimWorld, 'options' | 'tick'>;

/** Give `pawn` every arsenal weapon it lacks. Returns whether anything changed. */
export function giveAllWeapons(pawn: PawnState, world: Stockable): boolean {
  if (!pawn.alive) return false;
  let changed = false;
  for (const id of ARSENAL_WEAPONS) {
    if (owns(pawn, id)) continue;
    giveWeapon(pawn, createInventoryState(), id, world.tick, world.options.weapons, false);
    changed = true;
  }
  return changed;
}

/** Fill every owned weapon's ammo to its maximum. Returns whether anything changed. */
export function refillAmmo(pawn: PawnState, world: Stockable): boolean {
  if (!pawn.alive) return false;
  let changed = false;
  for (const id of pawn.owned) {
    const ammo = world.options.weapons[id].ammo;
    if (ammo && (pawn.ammo[id] ?? 0) < ammo.max) {
      pawn.ammo[id] = ammo.max;
      changed = true;
    }
  }
  return changed;
}

/** Every weapon, full ammo. */
export function stockFully(pawn: PawnState, world: Stockable): boolean {
  const gave = giveAllWeapons(pawn, world);
  return refillAmmo(pawn, world) || gave;
}

/** Own exactly `loadout`, with full ammo, holding its best weapon. */
export function equipLoadout(
  pawn: PawnState,
  world: Stockable,
  loadout: readonly WeaponId[],
): void {
  if (!pawn.alive) return;
  resetInventory(pawn, createInventoryState(), loadout, world.options.weapons);
  refillAmmo(pawn, world);
}

/** A command that stands still, looking where the pawn already looks. */
function holdStill(pawnId: PawnId, state: Readonly<WorldState>, seq: number): InputCommand {
  const me = state.entities.find((e) => e.id === pawnId);
  const yaw = me?.kind === 'pawn' ? me.yaw : 0;
  const pitch = me?.kind === 'pawn' ? me.pitch : 0;
  return { seq, moveX: 0, moveY: 0, yaw, pitch, buttons: 0, weapon: 0 };
}

export function createStats(): ArsenalStats {
  return {
    shots: new Map(),
    headshots: 0,
    teleports: 0,
    telefrags: 0,
    mineBlasts: 0,
    guidedFlights: 0,
    guidedBlasts: 0,
    shootDowns: 0,
    kills: 0,
    deaths: 0,
  };
}

/** Shots `pawn` fired with `weapon`. */
export function shotsBy(stats: ArsenalStats, pawn: PawnId, weapon: WeaponId): number {
  return stats.shots.get(pawn)?.get(weapon) ?? 0;
}

export function setupArsenal(world: SimWorld, options: ArsenalOptions): Arsenal {
  const start = options.start ?? PLAYER_START;
  const local = options.localPawn;
  const teleporter = installTeleporter(world.mover);
  const stats = createStats();

  const dummies: ArsenalDummy[] = (options.posts ?? ARSENAL_POSTS).map((post, i) => {
    const playerId = `dummy:${i + 1}`;
    const pawn = world.addPlayer(playerId, { name: post.name, isBot: true });
    const controller = new DummyController({ pawnId: pawn, post, watch: local });
    options.addController(controller);
    teleporter.request(pawn, postPose(post, start));
    return { playerId, pawn, post, controller, deaths: 0 };
  });
  const byPawn = new Map(dummies.map((d) => [d.pawn, d]));

  let botMode: BotMode = options.botMode ?? 'all';
  /** Set when the loadout must be (re)applied: a mode change or a fresh life. */
  let loadoutDirty = true;
  let nextBotRefill = 0;
  let bot: ArsenalBot | null = null;
  if (options.nav) {
    const skill = options.botSkill ?? BOT_SKILL;
    const pawn = world.addPlayer('bot:1', { name: 'Sparring bot', isBot: true, skill });
    const controller = createCombatBot({
      pawnId: pawn,
      nav: options.nav,
      senses: worldSenses(world),
      skill,
      seed: (options.seed ?? 49) * 31 + 1,
      map: world.options.map,
    });
    let seq = 0;
    options.addController({
      pawnId: pawn,
      produce: (tick, state) => {
        // The bot thinks every tick either way, so it resumes with a fresh view of the room.
        const cmd = controller.produce(tick, state);
        return botMode !== 'off' ? cmd : holdStill(pawn, state, ++seq);
      },
    });
    bot = { playerId: 'bot:1', pawn, controller };
  }

  teleporter.request(local, start);
  const live = (id: PawnId): PawnState | undefined => world.weapons.host.pawn(id);
  const stockPawn = (id: PawnId): void => {
    const p = live(id);
    if (p) stockFully(p, world);
  };
  stockPawn(local);

  /** Apply a pending loadout and keep the bot's ammo up; never while it guides a warhead. */
  const tendBot = (): void => {
    if (!bot) return;
    const p = live(bot.pawn);
    if (!p?.alive || p.guiding !== 0) return;
    const loadout = BOT_LOADOUTS[botMode === 'off' ? 'all' : botMode];
    // A focused loadout stays focused: weapons picked up on the floor are taken away again.
    if (p.owned.some((w) => !loadout.includes(w))) loadoutDirty = true;
    if (loadoutDirty) {
      loadoutDirty = false;
      equipLoadout(p, world, loadout);
      nextBotRefill = world.tick + BOT_REFILL_SECONDS * TICK_RATE;
    } else if (world.tick >= nextBotRefill) {
      refillAmmo(p, world);
      nextBotRefill = world.tick + BOT_REFILL_SECONDS * TICK_RATE;
    }
  };
  tendBot();

  /** The player's guided warheads still in the air, and whether one was shot down. */
  const guided = new Set<EntityId>();
  const shotDown = new Set<EntityId>();

  const count = (pawn: PawnId, weapon: WeaponId): void => {
    let m = stats.shots.get(pawn);
    if (!m) stats.shots.set(pawn, (m = new Map()));
    m.set(weapon, (m.get(weapon) ?? 0) + 1);
  };

  return {
    dummies,
    get bot() {
      return bot;
    },
    teleporter,
    stats,
    get botMode() {
      return botMode;
    },
    tick(events, state) {
      bot?.controller.observe(events, state);
      for (const e of events) {
        switch (e.type) {
          case 'shotFired':
            count(e.pawn, e.weapon);
            break;
          case 'hitscan':
            if (e.pawn === local && e.headshot) stats.headshots += 1;
            break;
          case 'teleport':
            if (e.pawn === local) {
              stats.teleports += 1;
              if (e.telefragged !== NO_ENTITY) stats.telefrags += 1;
            }
            break;
          case 'explosion':
            if (e.instigator === local && e.damageType === 'mine') stats.mineBlasts += 1;
            break;
          case 'guidanceStarted':
            if (e.pawn === local) {
              stats.guidedFlights += 1;
              guided.add(e.projectile);
            }
            break;
          case 'projectileDestroyed':
            stats.shootDowns += 1;
            shotDown.add(e.id);
            break;
          case 'guidanceEnded':
            if (guided.delete(e.projectile) && !shotDown.has(e.projectile)) {
              stats.guidedBlasts += 1;
            }
            break;
          case 'death': {
            if (e.killer === local && e.victim !== local) stats.kills += 1;
            if (e.victim === local) stats.deaths += 1;
            const dummy = byPawn.get(e.victim);
            if (dummy) {
              dummy.deaths += 1;
              teleporter.request(dummy.pawn, postPose(dummy.post, start));
            } else if (e.victim === local) {
              teleporter.request(local, start);
            }
            break;
          }
          case 'respawn':
            if (e.pawn === local) stockPawn(local);
            else if (e.pawn === bot?.pawn) loadoutDirty = true;
            break;
          default:
            break;
        }
      }
      if (shotDown.size > 64) shotDown.clear();
      tendBot();
    },
    giveAll() {
      stockPawn(local);
    },
    refill() {
      const p = live(local);
      if (p) refillAmmo(p, world);
    },
    setBotMode(mode) {
      // Pausing keeps whatever it carries; any other mode swaps the loadout.
      if (mode !== 'off' && mode !== botMode) loadoutDirty = true;
      botMode = mode;
    },
    resetPlayer() {
      teleporter.request(local, start);
    },
    dispose() {
      teleporter.dispose();
    },
  };
}
