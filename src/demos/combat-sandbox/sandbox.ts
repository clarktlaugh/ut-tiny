/**
 * The combat sandbox's game setup (P32), independent of rendering so tests
 * can run it headless:
 *
 * - the player always holds the three M2 weapons (assault rifle, rocket
 *   launcher, Super Shock Rifle) with full ammo, topped up after every tick;
 * - target dummies join as bot participants and are fed by `DummyController`;
 * - every death sends the pawn home: dummies to their post, the player to
 *   `PLAYER_START`, on the tick they respawn (the teleporter applies the
 *   request right before the pawn's first move).
 *
 * Giving weapons uses the weapon system's host, which hands out the live
 * `PawnState` the world itself mutates; changes made between ticks are in the
 * next snapshot. Nothing in `src/sim/` is modified.
 */
import { createInventoryState, giveWeapon, owns } from '../../sim/inventory';
import type {
  Controller,
  PawnId,
  PawnState,
  Pose,
  SimEvent,
  WeaponId,
  WorldState,
} from '../../sim/types';
import type { SimWorld } from '../../sim/world';
import { installTeleporter, type Teleporter } from '../laundry-walkabout/teleport';
import { DUMMY_POSTS, DummyController, PLAYER_START, yawToward, type DummyPost } from './dummies';

/** The weapons the sandbox is about, in bar order. */
export const SANDBOX_WEAPONS: readonly WeaponId[] = Object.freeze(['assault', 'rocket', 'shock']);

export interface SandboxDummy {
  readonly playerId: string;
  readonly pawn: PawnId;
  readonly post: DummyPost;
  readonly controller: DummyController;
  /** Deaths since the start, from the world's `death` events. */
  deaths: number;
}

export interface Sandbox {
  readonly dummies: readonly SandboxDummy[];
  readonly teleporter: Teleporter;
  /** Kills by the player, counted from `death` events. */
  readonly kills: number;
  /** Feed every tick's events (the client's `tick` hook, or a test loop). */
  tick(events: readonly SimEvent[], state: Readonly<WorldState>): void;
  /** Send the player back to the start. */
  resetPlayer(): void;
  dispose(): void;
}

export interface SandboxOptions {
  localPawn: PawnId;
  /** Attach a controller to the session (`client.session.addController`). */
  addController(controller: Controller): unknown;
  posts?: readonly DummyPost[];
  start?: Readonly<Pose>;
}

/** Make sure `pawn` owns every sandbox weapon with full ammo. Returns whether anything changed. */
export function keepStocked(pawn: PawnState, world: Pick<SimWorld, 'options' | 'tick'>): boolean {
  if (!pawn.alive) return false;
  const table = world.options.weapons;
  let changed = false;
  for (const id of SANDBOX_WEAPONS) {
    if (!owns(pawn, id)) {
      giveWeapon(pawn, createInventoryState(), id, world.tick, table, false);
      changed = true;
    }
    const ammo = table[id].ammo;
    if (ammo && (pawn.ammo[id] ?? 0) < ammo.max) {
      pawn.ammo[id] = ammo.max;
      changed = true;
    }
  }
  return changed;
}

/** The pose a dummy is sent to: its first point, facing the player's start. */
export function postPose(post: DummyPost, start: Readonly<Pose> = PLAYER_START): Pose {
  const at = post.points[0] ?? { x: 0, y: 0, z: 0 };
  return { position: { ...at }, yaw: yawToward(at, start.position), pitch: 0 };
}

export function setupSandbox(world: SimWorld, options: SandboxOptions): Sandbox {
  const start = options.start ?? PLAYER_START;
  const teleporter = installTeleporter(world.mover);
  const dummies: SandboxDummy[] = (options.posts ?? DUMMY_POSTS).map((post, i) => {
    const playerId = `dummy:${i + 1}`;
    const pawn = world.addPlayer(playerId, { name: post.name, isBot: true });
    const controller = new DummyController({ pawnId: pawn, post, watch: options.localPawn });
    options.addController(controller);
    teleporter.request(pawn, postPose(post, start));
    return { playerId, pawn, post, controller, deaths: 0 };
  });
  const byPawn = new Map(dummies.map((d) => [d.pawn, d]));
  teleporter.request(options.localPawn, start);
  let kills = 0;

  const stock = (): void => {
    const pawn = world.weapons.host.pawn(options.localPawn);
    if (pawn) keepStocked(pawn, world);
  };
  stock();

  return {
    dummies,
    teleporter,
    get kills() {
      return kills;
    },
    tick(events) {
      for (const e of events) {
        if (e.type !== 'death') continue;
        const dummy = byPawn.get(e.victim);
        if (dummy) {
          dummy.deaths += 1;
          if (e.killer === options.localPawn) kills += 1;
          teleporter.request(dummy.pawn, postPose(dummy.post, start));
        } else if (e.victim === options.localPawn) {
          teleporter.request(options.localPawn, start);
        }
      }
      stock();
    },
    resetPlayer() {
      teleporter.request(options.localPawn, start);
    },
    dispose() {
      teleporter.dispose();
    },
  };
}
