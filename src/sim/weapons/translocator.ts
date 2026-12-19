/**
 * Translocator, the slot-1 "Teleporter" (docs/DESIGN.md §5, §5.1).
 *
 * - **Throw** (primary, no disc out): the generic `lob` from the
 *   `WEAPONS.teleporter` row, 28 m/s, gravity, bounces off walls and pawns
 *   alike (it never explodes), comes to rest on a floor. One disc per pawn:
 *   `PawnState.disc` points at it.
 * - **Tap primary** (disc out, released within `DISC_HOLD_SECONDS`): recall;
 *   the disc vanishes without a blast and the throw cooldown ends, so tap and
 *   re-throw is immediate.
 * - **Hold primary** (disc out, `DISC_HOLD_SECONDS` or longer) or hold the
 *   `CamView` button: `PawnState.viewingDisc` is true for as long as the hold
 *   lasts, in flight or at rest. The client shows the disc camera from that
 *   flag; the sim only records the intent. A hold that began before the throw
 *   counts for nothing, so a normal click throws and does not recall.
 * - **Alt**: teleport to the disc, in flight or at rest, from first person or
 *   from the cam. The body arrives standing on the disc (`teleportDestination`),
 *   with zero velocity. Anyone whose capsule overlaps the arrival capsule is
 *   telefragged (`telefrag` damage: lethal through shield and spawn
 *   protection). The disc is consumed and the shared cooldown becomes the alt
 *   rate, the 1 s recharge.
 * - **Facing** (`teleportFacing`): from the cam of a disc in flight you arrive
 *   looking along the disc's velocity, which is what the cam showed; from the
 *   cam of a resting disc (free look) and from first person you keep your
 *   current view angles. Controllers send absolute angles, so a client that
 *   wants the new facing to stick re-bases its look on the `teleport` event.
 * - **Disrupted disc** (an enemy hit it; the framework sets `disrupted` and
 *   emits `discDisrupted`): teleporting to it still moves you there, then
 *   kills you (`telefrag`, self-inflicted; the sim does not keep who disrupted
 *   it, so the disrupter is not credited).
 * - **Death** recalls the disc: the world calls `recallDiscOf` from its death
 *   handling. Leaving the match removes it with everything else the pawn owns.
 * - Switching away ends the cam view; the disc stays out and can be used when
 *   the translocator is held again.
 *
 * ## The remote-object weapon pattern
 *
 * This is the first weapon whose working state lives in an entity outside the
 * pawn (the Redeemer's guided warhead is the second). The pattern:
 *
 * 1. **The object is an ordinary projectile.** Motion, impacts, being shot and
 *    removal all come from the framework. The pawn holds only a pointer
 *    (`PawnState.disc`) and the framework clears it, along with
 *    `viewingDisc`, whenever the projectile leaves for any reason
 *    (`WeaponSystem.remove`). Facts about the object (`landed`, `disrupted`,
 *    velocity) live on its snapshot state, never copied onto the pawn, so
 *    clients and bots read one source of truth.
 * 2. **The sim never knows about cameras.** `viewingDisc` is an input-derived
 *    flag; the client's view-target resolver decides what that means on
 *    screen. The one place the camera's direction matters to the rules, the
 *    facing after a teleport, is expressed in sim terms (disc velocity, pawn
 *    view angles) and mirrors what the client shows.
 * 3. **Fire control owns the shot that creates the object; `update` owns the
 *    rest.** The throw goes through `fire.primary`, so it gets its `shotFired`
 *    event, rate and ammo for free. Tap-versus-hold on the same button, and
 *    alt while primary is held (teleporting from the cam), are invisible to
 *    fire control, which fires one level-triggered mode and lets primary win;
 *    they run from the per-tick `update` hook, which sees button edges. While
 *    a disc is out and primary is held, `update` parks the shared
 *    `nextFireTick` one tick ahead so the held button never re-throws, and
 *    after a teleport it sets the alt rate so the recharge is the ordinary
 *    shared cooldown.
 * 4. **Moving the body is a write to `PawnState` plus an event.** The module
 *    sets position, velocity and view angles on the pawn and emits `teleport`;
 *    the world (`simWorld.ts`, firing step) sees the event and moves the
 *    pawn's mover and capsule to match, the same split as `respawnPawn`.
 * 5. **Owner lifecycle hooks are exported functions the world calls**
 *    (`recallDiscOf`), like `removeMinesOf`.
 */
import { clampPitch, feetOffset } from '../movement';
import { HitMask } from '../physics';
import {
  Buttons,
  NO_ENTITY,
  TICK_RATE,
  type PawnId,
  type PawnState,
  type ProjectileState,
  type SimEvent,
  type Tick,
  type Vec3,
} from '../types';
import {
  anglesFromDirection,
  capsuleOf,
  fireLob,
  rateTicks,
  type HoldContext,
  type ProjectileRecord,
  type WeaponModule,
  type WeaponServices,
} from './core';

/** Holding primary this long with a disc out views through it instead of recalling it (§5). */
export const DISC_HOLD_SECONDS = 0.2;
/** `DISC_HOLD_SECONDS` in ticks. */
export const DISC_HOLD_TICKS = Math.round(DISC_HOLD_SECONDS * TICK_RATE);
/**
 * A disc in flight slower than this has no look direction; teleporting from
 * its cam keeps the current facing. Matches the client's velocity-look floor.
 */
export const DISC_LOOK_MIN_SPEED = 0.5;
/** `state.custom` key: 1 while a primary press that began with a disc out is held. */
export const HOLDING_KEY = 'discHold';
/** `state.custom` key: tick that press began. */
export const HOLD_START_KEY = 'discHoldStart';

/** True for a projectile record that is a translocator disc. */
export function isDisc(rec: Readonly<ProjectileRecord>): boolean {
  return rec.weapon === 'teleporter';
}

/** The disc an owner has out, or undefined. */
export function discOf(services: WeaponServices, owner: PawnId): ProjectileRecord | undefined {
  return services.projectilesOf(owner).find(isDisc);
}

/** Capsule center for a pawn standing on the disc. */
export function teleportDestination(
  disc: Readonly<ProjectileRecord>,
  pawn: Readonly<Pick<PawnState, 'crouching'>>,
): Vec3 {
  const p = disc.state.position;
  return { x: p.x, y: p.y - disc.radius + feetOffset(capsuleOf(pawn)), z: p.z };
}

/**
 * View angles after a teleport (§5.1): along the disc's velocity when the
 * pawn is viewing a disc in flight, otherwise the pawn's own.
 */
export function teleportFacing(
  pawn: Readonly<Pick<PawnState, 'yaw' | 'pitch' | 'viewingDisc'>>,
  disc: Readonly<Pick<ProjectileState, 'landed' | 'velocity'>>,
): { yaw: number; pitch: number } {
  const v = disc.velocity;
  if (pawn.viewingDisc && !disc.landed && Math.hypot(v.x, v.y, v.z) >= DISC_LOOK_MIN_SPEED) {
    const a = anglesFromDirection(disc.velocity);
    return { yaw: a.yaw, pitch: clampPitch(a.pitch) };
  }
  return { yaw: pawn.yaw, pitch: pawn.pitch };
}

/** Remove an owner's disc without a blast (owner death, §5.1). */
export function recallDiscOf(services: WeaponServices, owner: PawnId, tick: Tick): SimEvent[] {
  const events: SimEvent[] = [];
  for (const rec of services.projectilesOf(owner)) {
    if (isDisc(rec)) services.destroy(rec.state.id, tick, events);
  }
  return events;
}

/** Teleport the pawn to its disc: telefrag, move, consume the disc, die if it was disrupted. */
function teleport(ctx: HoldContext, disc: ProjectileRecord): void {
  const { host, services, tick, pawn, events } = ctx;
  const from = { ...pawn.position };
  const to = teleportDestination(disc, pawn);
  const facing = teleportFacing(pawn, disc.state);
  const disrupted = disc.state.disrupted;

  const victims: PawnId[] = [];
  if (!disrupted) {
    const capsule = capsuleOf(pawn);
    const hits = host.physics.overlap(
      { type: 'capsule', radius: capsule.radius, halfHeight: capsule.halfHeight },
      to,
      { mask: HitMask.Actors, ignoreActor: pawn.id },
    );
    for (const tag of hits) {
      if (tag.kind !== 'actor') continue;
      const other = host.pawn(tag.entity);
      if (other?.alive && other.id !== pawn.id) victims.push(other.id);
    }
  }

  pawn.position = { ...to };
  pawn.velocity = { x: 0, y: 0, z: 0 };
  pawn.grounded = false;
  pawn.yaw = facing.yaw;
  pawn.pitch = facing.pitch;
  events.push({
    type: 'teleport',
    tick,
    pawn: pawn.id,
    from,
    to: { ...to },
    telefragged: victims[0] ?? NO_ENTITY,
  });
  services.destroy(disc.state.id, tick, events);

  const info = {
    amount: 0,
    damageType: 'telefrag',
    instigator: pawn.id,
    weapon: 'teleporter',
  } as const;
  for (const victim of victims) {
    const hit = host.damage(victim, info, tick);
    if (hit) events.push(...hit.events);
  }
  if (disrupted) {
    const hit = host.damage(pawn.id, info, tick);
    if (hit) events.push(...hit.events);
  }
}

export const TRANSLOCATOR_MODULE: WeaponModule = {
  id: 'teleporter',

  fire: {
    // Throw. Fire control only gets here with no disc out (see `update`), but
    // an earlier disc is recalled first regardless: there is never more than one.
    primary: (ctx) => {
      const { services, shooter, tick, events } = ctx;
      events.push(...recallDiscOf(services, shooter.id, tick));
      fireLob(ctx);
      const thrown = services
        .projectilesOf(shooter.id)
        .filter(isDisc)
        .reduce<ProjectileRecord | undefined>(
          (best, rec) => (best && best.state.id > rec.state.id ? best : rec),
          undefined,
        );
      shooter.disc = thrown?.state.id ?? NO_ENTITY;
    },
  },

  // The disc never explodes: it bounces off pawns as off walls.
  onImpact: () => 'bounce',

  update: (ctx) => {
    const { pawn, state, input, services, host, tick, events } = ctx;
    const disc = pawn.disc === NO_ENTITY ? undefined : services.projectile(pawn.disc);
    if (!disc || pawn.pendingWeapon !== null) {
      pawn.viewingDisc = false;
      state.custom[HOLDING_KEY] = 0;
      return;
    }
    const primaryDown = (input.buttons & Buttons.Fire) !== 0;
    const altDown = (input.buttons & Buttons.AltFire) !== 0;
    const camDown = (input.buttons & Buttons.CamView) !== 0;

    // Alt: teleport, on the shared cooldown. Handled here rather than by fire
    // control so it works while primary is held (viewing the cam).
    if (altDown && tick >= state.nextFireTick) {
      teleport(ctx, disc);
      state.nextFireTick = tick + rateTicks(host.weapons[ctx.weapon].alt);
      state.custom[HOLDING_KEY] = 0;
      return;
    }

    // Primary: a press that starts with the disc out is a tap (recall) or a
    // hold (view), decided by how long it lasts.
    let holdView = false;
    if (ctx.pressed.primary) {
      state.custom[HOLDING_KEY] = 1;
      state.custom[HOLD_START_KEY] = tick;
    }
    if (state.custom[HOLDING_KEY] === 1) {
      const start = state.custom[HOLD_START_KEY] ?? tick;
      if (primaryDown) {
        holdView = tick - start + 1 >= DISC_HOLD_TICKS;
      } else {
        state.custom[HOLDING_KEY] = 0;
        if (tick - start < DISC_HOLD_TICKS) {
          services.destroy(disc.state.id, tick, events);
          pawn.viewingDisc = false;
          state.nextFireTick = tick;
          return;
        }
      }
    }
    // A held primary never re-throws while the disc is out.
    if (primaryDown) state.nextFireTick = Math.max(state.nextFireTick, tick + 1);
    pawn.viewingDisc = holdView || camDown;
  },
};
