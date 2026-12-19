/**
 * Proximity Mines (docs/DESIGN.md §5, slot 3; §16 decision 1: static mines,
 * no spider-mine stretch goal).
 *
 * - **Primary** lobs a mine (the generic `lob` motion from the `WEAPONS.mines`
 *   row: 15 m/s, gravity, bounces, comes to rest on a floor). A mine never
 *   detonates on contact while flying; it bounces off pawns too.
 * - **Arming**: `MINE_ARM_SECONDS` after it comes to rest it is armed.
 * - **Trigger**: an armed mine detonates when a living pawn other than its
 *   owner is within `MINE_TRIGGER_RADIUS` of it (capsule surface) and in line
 *   of sight. The blast is the row's splash: 80 at the center, 5 m radius,
 *   linear falloff, knockback, half damage to the owner (damage pipeline).
 * - **Cap**: at most `maxDeployed` (4) per owner. Throwing another removes the
 *   owner's oldest mine without a blast.
 * - **Alt** (`action`): detonate all of the owner's mines now, armed or not.
 * - **Owner death** removes the owner's mines without a blast
 *   (`removeMinesOf`, called by the world).
 *
 * Inside the sim a mine is a `ProjectileRecord` with `weapon === 'mines'`, so
 * motion, splash and removal reuse the framework. Outside it is a `MineState`
 * entity of kind `'mine'` from the throw to its removal: the world puts
 * `mineStateOf(rec)` in the snapshot instead of the projectile state, and the
 * module rewrites the `entitySpawned` / `entityDestroyed` events to
 * `kind: 'mine'`.
 *
 * The world calls `stepMines` every tick after `WeaponSystem.step`.
 */
import { TICK_RATE, type MineState, type PawnId, type SimEvent, type Tick } from '../types';
import {
  distanceToPawn,
  fireLob,
  hasLineOfSight,
  type ProjectileRecord,
  type WeaponHost,
  type WeaponModule,
  type WeaponServices,
} from './core';

/** Seconds from coming to rest to armed (§5). */
export const MINE_ARM_SECONDS = 1;
/** An enemy this close to an armed mine (capsule surface) sets it off, m (§5). */
export const MINE_TRIGGER_RADIUS = 4;
/** Live mines per owner when the row does not say (§5). */
export const DEFAULT_MAX_MINES = 4;
/** `custom` key: tick at which a resting mine arms (0 while flying). */
export const ARM_AT_KEY = 'armAt';
/** `custom` key: 1 once armed. */
export const ARMED_KEY = 'armed';

/** True for a projectile record that is a mine. */
export function isMine(rec: Readonly<ProjectileRecord>): boolean {
  return rec.weapon === 'mines';
}

/** An owner's live mines, oldest first. */
export function minesOf(services: WeaponServices, owner: PawnId): ProjectileRecord[] {
  return services
    .projectilesOf(owner)
    .filter(isMine)
    .sort((a, b) => a.state.id - b.state.id);
}

/** The snapshot entity for a mine record. */
export function mineStateOf(rec: Readonly<ProjectileRecord>): MineState {
  return {
    id: rec.state.id,
    kind: 'mine',
    position: { ...rec.state.position },
    owner: rec.state.owner,
    armed: rec.custom[ARMED_KEY] === 1,
  };
}

/** Relabel the projectile's spawn/destroy events as a mine's. */
function relabel(events: SimEvent[], id: number, from = 0): void {
  for (let i = events.length - 1; i >= from; i--) {
    const e = events[i];
    if (!e) continue;
    if ((e.type === 'entitySpawned' || e.type === 'entityDestroyed') && e.id === id) {
      events[i] = { ...e, kind: 'mine' };
      return;
    }
  }
}

export const MINES_MODULE: WeaponModule = {
  id: 'mines',

  fire: {
    primary: (ctx) => {
      const { services, shooter, tick, events } = ctx;
      const max = ctx.def.maxDeployed ?? DEFAULT_MAX_MINES;
      const live = minesOf(services, shooter.id);
      for (let i = 0; i <= live.length - max; i++) {
        const oldest = live[i];
        if (oldest) services.destroy(oldest.state.id, tick, events);
      }
      const start = events.length;
      fireLob(ctx);
      const thrown = minesOf(services, shooter.id).at(-1);
      if (thrown) relabel(events, thrown.state.id, start);
    },
    alt: (ctx) => {
      for (const mine of minesOf(ctx.services, ctx.shooter.id)) {
        ctx.services.detonate(mine.state.id, ctx.tick, ctx.events);
      }
    },
  },

  // Unarmed mines are harmless: they bounce off pawns as off walls.
  onImpact: () => 'bounce',

  onProjectileRemoved: (rec, _reason, ctx) => {
    relabel(ctx.events, rec.state.id);
  },
};

/**
 * Arm resting mines and set off armed ones with an enemy in range. Runs after
 * `WeaponSystem.step`, in ascending mine id.
 */
export function stepMines(services: WeaponServices, host: WeaponHost, tick: Tick): SimEvent[] {
  const events: SimEvent[] = [];
  const mines = [...services.projectiles()].filter(isMine).sort((a, b) => a.state.id - b.state.id);
  const pawns = [...host.pawns()].sort((a, b) => a.id - b.id);
  for (const mine of mines) {
    if (!services.projectile(mine.state.id)) continue;
    if (!mine.state.landed) continue;
    if (mine.custom[ARMED_KEY] !== 1) {
      const armAt = mine.custom[ARM_AT_KEY] ?? 0;
      if (armAt === 0) {
        mine.custom[ARM_AT_KEY] = tick + Math.round(MINE_ARM_SECONDS * TICK_RATE);
        continue;
      }
      if (tick < armAt) continue;
      mine.custom[ARMED_KEY] = 1;
    }
    const at = mine.state.position;
    const triggered = pawns.some(
      (p) =>
        p.alive &&
        p.id !== mine.state.owner &&
        distanceToPawn(at, p) < MINE_TRIGGER_RADIUS &&
        hasLineOfSight(host, at, p.position),
    );
    if (triggered) services.detonate(mine.state.id, tick, events);
  }
  return events;
}

/** Remove an owner's mines without a blast (owner death, §5). */
export function removeMinesOf(services: WeaponServices, owner: PawnId, tick: Tick): SimEvent[] {
  const events: SimEvent[] = [];
  for (const mine of minesOf(services, owner)) services.destroy(mine.state.id, tick, events);
  return events;
}
