/**
 * Redeemer (docs/DESIGN.md §5, §5.1, slot 8): the slow nuke.
 *
 * The `WEAPONS.redeemer` row and the framework already give most of it:
 *
 * - **Primary** fires the warhead unguided: straight at 20 m/s, 50 hp
 *   (`projectileHealth`, so hitscan shots stop on it), detonating on anything.
 * - **Blast**: 250 at the center of a 50 m splash with linear falloff, line of
 *   sight and knockback (`detonateProjectile` + `applySplash`). The shooter is
 *   not spared: the damage pipeline only halves their own splash (§5 common
 *   rules), so a shooter standing anywhere near the center dies too.
 * - **Shoot-down**: at 0 hp the core fizzles it (`FIZZLE_RADIUS` = 4 m, a
 *   small blast credited to whoever shot it down) and emits
 *   `projectileDestroyed`; removal ends guidance (`guidanceEnded`).
 * - **Guidance plumbing**: a projectile spawned `guided` sets `pawn.guiding`
 *   and emits `guidanceStarted`; while guiding the world freezes the body
 *   (no movement, no firing, `requestSwitch` refuses), a Fire press detonates
 *   (`WeaponSystem.tickPawn`), alt does nothing, the owner's death detonates
 *   it in place (`onPawnDied`), and removal clears `guiding`.
 * - **Pickup**: 1 / 1 ammo, no weapon stay, 60 s respawn (`PickupSystem`).
 *
 * This module adds what the row cannot say:
 *
 * - **Alt fire** launches the same warhead `guided`.
 * - **Steering with inertia** (`steerWarheads`, run by the world right before
 *   `WeaponSystem.step`). The guiding pawn's `yaw` / `pitch` input is the
 *   heading the warhead is asked for. The error to it becomes a turn-rate
 *   command (`GUIDE_GAIN` per second of error, clamped to `GUIDE_YAW_RATE` /
 *   `GUIDE_PITCH_RATE`: 70°/s and 50°/s), and the actual turn rate follows
 *   the command with a `GUIDE_INERTIA_SECONDS` lag, so the missile banks into
 *   and out of turns instead of snapping. The core's own steering, which has
 *   no inertia, then sees a command equal to the new heading and leaves it
 *   alone; its Fire-held detonation keeps working on the same input.
 * - **Auto-switch after guidance.** Emptying the weapon normally switches away
 *   at once, but `requestSwitch` refuses while guiding, so the `update` hook
 *   repeats the switch once the pawn is back in its body.
 * - **"Redeemer available"** (`redeemerAnnouncements`): when the Redeemer
 *   pickup returns, everyone hears the announcer line (§5).
 */
import { switchIfEmpty } from '../inventory';
import { clampPitch } from '../movement';
import {
  NO_ENTITY,
  TICK_DT,
  type EntityId,
  type InputCommand,
  type PawnId,
  type PickupState,
  type SimEvent,
  type Tick,
} from '../types';
import {
  GUIDE_PITCH_RATE,
  GUIDE_YAW_RATE,
  MUZZLE_OFFSET,
  type FireContext,
  type ProjectileRecord,
  type WeaponHost,
  type WeaponModule,
  type WeaponServices,
} from './core';
import {
  add,
  anglesFromDirection,
  directionFromAngles,
  length,
  scale,
  wrapAngle,
} from './core/math';

/**
 * Turn-rate command per radian of heading error, 1/s. With the inertia below
 * the heading settles with a damping ratio of about 0.7: one small bank past
 * the target, then on it.
 */
export const GUIDE_GAIN = 5;
/** Time constant of the turn rate following its command, s (§5.1 "a little inertia"). */
export const GUIDE_INERTIA_SECONDS = 0.1;
/** `custom` keys: the warhead's current turn rates, rad/s. */
export const YAW_RATE_KEY = 'yawRate';
export const PITCH_RATE_KEY = 'pitchRate';

/** True for a projectile record that is a Redeemer warhead. */
export function isWarhead(rec: Readonly<ProjectileRecord>): boolean {
  return rec.weapon === 'redeemer';
}

/** The warhead a pawn is guiding, if it is a live Redeemer warhead. */
export function guidedWarhead(
  services: WeaponServices,
  host: WeaponHost,
  pawn: PawnId,
): ProjectileRecord | undefined {
  const owner = host.pawn(pawn);
  if (!owner || owner.guiding === NO_ENTITY) return undefined;
  const rec = services.projectile(owner.guiding);
  return rec && isWarhead(rec) && rec.state.guided ? rec : undefined;
}

function launch(ctx: FireContext, guided: boolean): void {
  ctx.services.spawnProjectile(
    {
      owner: ctx.shooter.id,
      weapon: ctx.weapon,
      mode: ctx.mode,
      def: ctx.def,
      projectileType: 'redeemer',
      motion: 'straight',
      position: add(ctx.origin, scale(ctx.aim, MUZZLE_OFFSET)),
      velocity: scale(ctx.direction, ctx.def.projectileSpeed ?? 0),
      guided,
    },
    ctx.tick,
    ctx.events,
  );
}

export const REDEEMER_MODULE: WeaponModule = {
  id: 'redeemer',

  fire: {
    primary: (ctx) => launch(ctx, false),
    alt: (ctx) => launch(ctx, true),
  },

  // Back in the body with an empty launcher: switch to the best weapon.
  update: (ctx) => {
    ctx.events.push(...switchIfEmpty(ctx.pawn, ctx.inventory, ctx.tick, ctx.host.weapons));
  },
};

const clamp = (v: number, limit: number): number => Math.max(-limit, Math.min(limit, v));

/**
 * Turn one warhead toward the heading its owner asks for, with the §5.1 rate
 * clamps and inertia. Returns the heading it now flies.
 */
export function steerWarhead(
  rec: ProjectileRecord,
  command: Readonly<Pick<InputCommand, 'yaw' | 'pitch'>>,
): { yaw: number; pitch: number } {
  const s = rec.state;
  const speed = length(s.velocity);
  const current = anglesFromDirection(s.velocity);
  if (speed === 0) return current;

  const wantYaw = clamp(wrapAngle(command.yaw - current.yaw) * GUIDE_GAIN, GUIDE_YAW_RATE);
  const wantPitch = clamp(
    (clampPitch(command.pitch) - current.pitch) * GUIDE_GAIN,
    GUIDE_PITCH_RATE,
  );
  const blend = 1 - Math.exp(-TICK_DT / GUIDE_INERTIA_SECONDS);
  const lastYawRate = rec.custom[YAW_RATE_KEY] ?? 0;
  const lastPitchRate = rec.custom[PITCH_RATE_KEY] ?? 0;
  const yawRate = lastYawRate + (wantYaw - lastYawRate) * blend;
  let pitchRate = lastPitchRate + (wantPitch - lastPitchRate) * blend;

  const yaw = wrapAngle(current.yaw + yawRate * TICK_DT);
  const unclamped = current.pitch + pitchRate * TICK_DT;
  const pitch = clampPitch(unclamped);
  if (pitch !== unclamped) pitchRate = 0;
  rec.custom[YAW_RATE_KEY] = yawRate;
  rec.custom[PITCH_RATE_KEY] = pitchRate;

  s.velocity = scale(directionFromAngles(yaw, pitch), speed);
  return { yaw, pitch };
}

/**
 * Steer every guided warhead whose owner is alive, guiding it and gave a
 * command this tick, in ascending warhead id. Returns the inputs to hand
 * `WeaponSystem.step`: the same map, except that each steered owner's
 * `yaw` / `pitch` now equal the warhead's new heading, so the core's
 * inertia-free steering has nothing left to do. Warheads spawned this tick
 * wait, as the core does.
 */
export function steerWarheads(
  services: WeaponServices,
  host: WeaponHost,
  inputs: ReadonlyMap<PawnId, InputCommand>,
  tick: Tick,
): ReadonlyMap<PawnId, InputCommand> {
  let out: Map<PawnId, InputCommand> | null = null;
  const warheads = [...services.projectiles()]
    .filter((rec) => isWarhead(rec) && rec.state.guided && rec.spawnTick !== tick)
    .sort((a, b) => a.state.id - b.state.id);
  for (const rec of warheads) {
    const owner = host.pawn(rec.state.owner);
    const input = inputs.get(rec.state.owner);
    if (!owner?.alive || owner.guiding !== rec.state.id || !input) continue;
    const heading = steerWarhead(rec, input);
    out ??= new Map(inputs);
    out.set(owner.id, { ...input, yaw: heading.yaw, pitch: heading.pitch });
  }
  return out ?? inputs;
}

/**
 * Announcer lines for this tick: a global `redeemerAvailable` for every
 * Redeemer weapon pickup that returned (`pickupRespawned`) in `events`.
 */
export function redeemerAnnouncements(
  events: readonly SimEvent[],
  pickups: Iterable<Readonly<PickupState>>,
  tick: Tick,
): SimEvent[] {
  const returned = new Set<EntityId>();
  for (const e of events) {
    if (e.type === 'pickupRespawned' && e.pickupType === 'weapon') returned.add(e.pickup);
  }
  if (returned.size === 0) return [];
  const out: SimEvent[] = [];
  for (const p of pickups) {
    if (returned.has(p.id) && p.type === 'weapon' && p.weapon === 'redeemer') {
      out.push({ type: 'announcer', tick, line: 'redeemerAvailable', toPawn: NO_ENTITY });
    }
  }
  return out;
}
