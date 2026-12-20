/**
 * Translocator use by bots (P48; docs/DESIGN.md §9 "Translocator use
 * (skill ≥ Skilled): to reach the Redeemer shelf and to escape when low",
 * §5.1 "Bots do not need the camera").
 *
 * Two uses share one helper, `TranslocatorUse`, which takes the controller's
 * command over for the few seconds a throw-and-teleport takes:
 *
 * - **Link** (`mode: 'link'`): the path follower stands at the start of a
 *   `translocate` nav link and reports where its far end is. The helper
 *   switches to the translocator, aims the lob at the far end (the lower arc
 *   when world geometry leaves it clear, else the higher one), throws, waits
 *   for the disc to land there (or to pass over the landing on its way
 *   down), and teleports. A disc that lands elsewhere is recalled with a tap
 *   and thrown again, up to `LINK_ATTEMPTS` times.
 * - **Escape** (`mode: 'escape'`): a retreating bot throws the disc away
 *   from its enemy (toward where the retreat is heading when that is not
 *   back toward the enemy), then teleports as soon as the disc is over
 *   walkable ground far enough from the enemy, in flight or at rest.
 *
 * The bot reads the disc straight from the snapshot (`PawnState.disc` →
 * the projectile's `landed`, `disrupted`, position): the same facts the
 * disc camera shows a player. A disrupted disc is recalled, never used.
 *
 * Ballistics come from the weapon table and the lob gravity, so the pitch
 * solution matches what the sim does with the throw; `launchPitches` is
 * also how the path follower decides a map's `translocate` link is within
 * the disc's reach at all.
 */
import { WEAPONS } from '../../data/weapons';
import type { NavMesh } from '../../nav';
import type { WeaponTable } from '../../sim/inventory';
import { owns } from '../../sim/inventory';
import {
  Buttons,
  NO_ENTITY,
  TICK_RATE,
  type InputCommand,
  type PawnState,
  type ProjectileState,
  type Tick,
  type Vec3,
  type WorldState,
} from '../../sim/types';
import {
  LOB_GRAVITY,
  anglesFromDirection,
  directionFromAngles,
  eyePosition,
  wrapAngle,
} from '../../sim/weapons/core';
import { distance, horizontalDirection, horizontalDistance } from './math';
import type { BotSenses } from './types';

/** Skill level (§9: Skilled) from which bots use the translocator. */
export const TRANSLOCATOR_SKILL = 3;

export interface DiscBallistics {
  /** Launch speed, m/s. */
  speed: number;
  /** Gravity on the disc, m/s². */
  gravity: number;
}

/** The sim's disc: `WEAPONS.teleporter` throw speed under the lob gravity. */
export const DISC_BALLISTICS: Readonly<DiscBallistics> = Object.freeze({
  speed: WEAPONS.teleporter.primary.projectileSpeed ?? 28,
  gravity: LOB_GRAVITY,
});

/** View turn rate while lining up a throw, rad/s. */
export const THROW_TURN_RATE = 8;
/** Throw once the view is within this of the solution, rad. */
export const THROW_ALIGN = 0.03;
/** Ticks between fire presses while a throw has not produced a disc. */
export const THROW_RETRY_TICKS = 6;
/** A disc at rest counts as landed at the link end within this distance, m (horizontal, vertical). */
export const LAND_TOLERANCE = 3;
export const LAND_VERTICAL = 2;
/** In flight, teleport once the disc is this close (horizontally) above the landing, m. */
export const EARLY_TELEPORT_DISTANCE = 1.5;
/** The disc must be within this above a mesh node to count as over walkable ground, m. */
export const OVER_MESH_HEIGHT = 3;
/** Link throws before the link is given up. */
export const LINK_ATTEMPTS = 2;
/** Seconds a single link throw may take before it is recalled. */
export const LINK_THROW_SECONDS = 5;
/** Escape: launch pitch of the throw, rad (about 22°: far and still quick). */
export const ESCAPE_PITCH = 0.38;
/** Escape: the disc must be at least this far from the enemy to teleport to it, m. */
export const ESCAPE_MIN_DISTANCE = 10;
/** Escape: in flight, no teleport before the disc has flown this long, s. */
export const ESCAPE_MIN_FLIGHT = 0.4;
/** Escape: a throw that found no safe spot in this long is recalled, s. */
export const ESCAPE_SECONDS = 3.5;
/** Seconds between escapes. */
export const ESCAPE_COOLDOWN = 6;
/** Seconds one use may take in all (two high arcs and a recall fit) before failing. */
export const USE_TIMEOUT = 12;
/** Arc sampling step for the clearance check, s. */
export const ARC_SAMPLE_SECONDS = 0.1;
/** Aim this much above the landing so the disc lands on it, not on its lip, m. */
export const LANDING_LIFT = 0.3;

/**
 * Launch pitches that carry a disc from `origin` to `target` in a vacuum
 * (gravity only), lower arc first; empty when the target is out of reach.
 */
export function launchPitches(
  origin: Readonly<Vec3>,
  target: Readonly<Vec3>,
  b: Readonly<DiscBallistics> = DISC_BALLISTICS,
): number[] {
  const d = horizontalDistance(origin, target);
  const h = target.y - origin.y;
  const g = b.gravity;
  const v2 = b.speed * b.speed;
  if (d < 1e-3) {
    if (h > v2 / (2 * g)) return [];
    return [h > 0 ? Math.PI / 2 - 1e-3 : -(Math.PI / 2 - 1e-3)];
  }
  const disc = v2 * v2 - g * (g * d * d + 2 * h * v2);
  if (disc < 0) return [];
  const root = Math.sqrt(disc);
  const low = Math.atan((v2 - root) / (g * d));
  const high = Math.atan((v2 + root) / (g * d));
  return high - low < 1e-6 ? [low] : [low, high];
}

/** Whether a disc thrown from `origin` can reach `target` at all (gravity only). */
export function discCanReach(
  origin: Readonly<Vec3>,
  target: Readonly<Vec3>,
  b: Readonly<DiscBallistics> = DISC_BALLISTICS,
): boolean {
  return launchPitches(origin, target, b).length > 0;
}

/** Seconds a disc launched at `pitch` takes to cover `horizontal` meters. */
export function flightSeconds(
  horizontal: number,
  pitch: number,
  b: Readonly<DiscBallistics> = DISC_BALLISTICS,
): number {
  const vh = b.speed * Math.cos(pitch);
  return vh > 1e-6 ? horizontal / vh : 0;
}

/** Position of a disc `t` seconds after launch from `origin` along `yaw`/`pitch`. */
export function arcPoint(
  origin: Readonly<Vec3>,
  yaw: number,
  pitch: number,
  t: number,
  b: Readonly<DiscBallistics> = DISC_BALLISTICS,
): Vec3 {
  const dir = directionFromAngles(yaw, pitch);
  return {
    x: origin.x + dir.x * b.speed * t,
    y: origin.y + dir.y * b.speed * t - 0.5 * b.gravity * t * t,
    z: origin.z + dir.z * b.speed * t,
  };
}

/**
 * True when nothing in the world blocks the arc for `seconds` after launch:
 * the arc is sampled every `ARC_SAMPLE_SECONDS` and each chord is checked
 * with `canSee` (a world raycast, so pawns do not count).
 */
export function arcClear(
  canSee: BotSenses['canSee'],
  origin: Readonly<Vec3>,
  yaw: number,
  pitch: number,
  seconds: number,
  b: Readonly<DiscBallistics> = DISC_BALLISTICS,
): boolean {
  let prev: Vec3 = { ...origin };
  const n = Math.max(1, Math.ceil(seconds / ARC_SAMPLE_SECONDS));
  for (let i = 1; i <= n; i++) {
    const t = (seconds * i) / n;
    const next = arcPoint(origin, yaw, pitch, t, b);
    if (!canSee(prev, next)) return false;
    prev = next;
  }
  return true;
}

export interface ThrowSolution {
  yaw: number;
  pitch: number;
  /** Flight time to the target, s. */
  seconds: number;
}

/**
 * The throw that lands a disc on `target` from a pawn standing at `self`:
 * the lower arc when its flight is clear of geometry, else the higher one,
 * else (both blocked) the lower one anyway, so a throw is still attempted.
 * Null when the target is out of the disc's reach.
 */
export function solveThrow(
  self: Readonly<Pick<PawnState, 'position' | 'crouching'>>,
  target: Readonly<Vec3>,
  canSee: BotSenses['canSee'],
  b: Readonly<DiscBallistics> = DISC_BALLISTICS,
): ThrowSolution | null {
  const eye = eyePosition(self);
  const aim = { x: target.x, y: target.y + LANDING_LIFT, z: target.z };
  const pitches = launchPitches(eye, aim, b);
  if (pitches.length === 0) return null;
  const yaw = anglesFromDirection({ x: aim.x - eye.x, y: 0, z: aim.z - eye.z }).yaw;
  const d = horizontalDistance(eye, aim);
  let fallback: ThrowSolution | null = null;
  for (const pitch of pitches) {
    const seconds = flightSeconds(d, pitch, b);
    const solution = { yaw, pitch, seconds };
    fallback ??= solution;
    if (arcClear(canSee, eye, yaw, pitch, seconds, b)) return solution;
  }
  return fallback;
}

export type TranslocateMode = 'link' | 'escape';

export interface TranslocateRequest {
  mode: TranslocateMode;
  /**
   * Link: where the disc should land (the link's far end, feet level).
   * Escape: where the retreat is heading, as a direction hint.
   */
  target: Readonly<Vec3>;
  /** Escape: the enemy to get away from (capsule center). */
  threat?: Readonly<Vec3>;
}

export type TranslocateStatus =
  | 'idle'
  /** Switching to the translocator or lining up the throw. */
  | 'aiming'
  /** Disc out, waiting for the moment to teleport. */
  | 'thrown'
  /** Alt pressed; waiting for the disc to be consumed. */
  | 'teleporting'
  /** The teleport happened (one tick). */
  | 'teleported'
  /** Gave up (one tick). */
  | 'failed';

export interface TranslocateDeps {
  nav: Pick<NavMesh, 'nearest'>;
  senses: Pick<BotSenses, 'canSee'>;
  weapons: WeaponTable;
  ballistics?: Readonly<DiscBallistics>;
}

interface Use {
  mode: TranslocateMode;
  startTick: Tick;
  /** Tick the current throw was pressed, or -1. */
  throwTick: Tick;
  /** Tick the disc was first seen out for the current throw, or -1. */
  outTick: Tick;
  attempts: number;
  /** Fire pressed last tick (a press needs a release before the next). */
  firedLastTick: boolean;
  /** Tap recall in progress: Fire was pressed on this tick, release next. */
  recallTick: Tick;
  /** Alt pressed: the teleport is on its way. */
  teleporting: boolean;
  yaw: number;
  pitch: number;
}

export class TranslocatorUse {
  private readonly deps: TranslocateDeps;
  private readonly b: Readonly<DiscBallistics>;
  private use: Use | null = null;
  private lastStatus: TranslocateStatus = 'idle';

  constructor(deps: TranslocateDeps) {
    this.deps = deps;
    this.b = deps.ballistics ?? DISC_BALLISTICS;
  }

  /** True while a use is in progress (the command is the helper's). */
  get active(): boolean {
    return this.use !== null;
  }

  /** What the last `update` did. */
  get status(): TranslocateStatus {
    return this.lastStatus;
  }

  /** The mode in progress, if any. */
  get mode(): TranslocateMode | null {
    return this.use?.mode ?? null;
  }

  /** Throws made by the current use, for tests. */
  get attempts(): number {
    return this.use?.attempts ?? 0;
  }

  reset(): void {
    this.use = null;
    this.lastStatus = 'idle';
  }

  /** Whether the pawn can start a use at all: alive, owns the weapon, not guiding. */
  static canUse(self: Readonly<PawnState>): boolean {
    return self.alive && owns(self, 'teleporter') && self.guiding === NO_ENTITY;
  }

  /**
   * One tick: the command to send instead of `cmd`. Link mode zeroes the
   * movement (the bot stands at the link start); escape mode keeps it. The
   * view, buttons and weapon request are the helper's in both.
   */
  update(
    tick: Tick,
    self: Readonly<PawnState>,
    state: Readonly<WorldState>,
    req: Readonly<TranslocateRequest>,
    cmd: Readonly<InputCommand>,
  ): InputCommand {
    let use = this.use;
    if (!use || use.mode !== req.mode) {
      use = {
        mode: req.mode,
        startTick: tick,
        throwTick: -1,
        outTick: -1,
        attempts: 0,
        firedLastTick: false,
        recallTick: -1,
        teleporting: false,
        yaw: cmd.yaw,
        pitch: cmd.pitch,
      };
      this.use = use;
    }
    const base: InputCommand = req.mode === 'link' ? { ...cmd, moveX: 0, moveY: 0 } : { ...cmd };
    base.buttons &= ~(Buttons.Fire | Buttons.AltFire | Buttons.CamView);
    base.weapon = 0;

    if (!TranslocatorUse.canUse(self)) return this.finish('failed', base, use);
    if ((tick - use.startTick) / TICK_RATE > USE_TIMEOUT && !use.teleporting) {
      return this.finish('failed', base, use);
    }

    const disc = this.discOf(self, state);

    // The teleport consumed the disc: done.
    if (use.teleporting) {
      if (!disc) return this.finish('teleported', base, use);
      return this.emit('teleporting', {
        ...base,
        buttons: base.buttons | Buttons.AltFire,
        yaw: use.yaw,
        pitch: use.pitch,
      });
    }

    // A recall tap: Fire went down on `recallTick`; let it up the next tick
    // (the module recalls on the release), then rethrow or give up.
    if (use.recallTick >= 0) {
      if (tick <= use.recallTick + 1) {
        return this.emit('thrown', { ...base, yaw: use.yaw, pitch: use.pitch });
      }
      use.recallTick = -1;
      use.throwTick = -1;
      use.outTick = -1;
      if (use.mode === 'escape' || use.attempts >= LINK_ATTEMPTS) {
        return this.finish('failed', base, use);
      }
    }

    // Hold the translocator first.
    if (self.weapon !== 'teleporter' || self.pendingWeapon !== null) {
      const want = self.pendingWeapon === 'teleporter' ? 0 : this.deps.weapons.teleporter.slot;
      use.firedLastTick = false;
      return this.emit('aiming', { ...base, weapon: want, yaw: use.yaw, pitch: use.pitch });
    }

    if (!disc) {
      if (use.throwTick >= 0 && use.outTick >= 0) {
        // The disc was out and is gone without our doing: thrown away by death
        // or recalled by the sim. Count the attempt and throw again.
        use.throwTick = -1;
        use.outTick = -1;
        if (use.attempts >= LINK_ATTEMPTS || use.mode === 'escape') {
          return this.finish('failed', base, use);
        }
      }
      return this.aimAndThrow(tick, self, req, base, use);
    }

    if (use.outTick < 0) use.outTick = tick;
    if (disc.disrupted) return this.recall(tick, base, use);
    const decision =
      use.mode === 'link'
        ? this.linkDecision(tick, disc, req.target, use)
        : this.escapeDecision(tick, disc, req, use);
    if (decision === 'teleport') {
      use.teleporting = true;
      return this.emit('teleporting', {
        ...base,
        buttons: base.buttons | Buttons.AltFire,
        yaw: use.yaw,
        pitch: use.pitch,
      });
    }
    if (decision === 'recall') return this.recall(tick, base, use);
    return this.emit('thrown', { ...base, yaw: use.yaw, pitch: use.pitch });
  }

  private discOf(self: Readonly<PawnState>, state: Readonly<WorldState>): ProjectileState | null {
    if (self.disc === NO_ENTITY) return null;
    const e = state.entities.find((x) => x.id === self.disc);
    return e?.kind === 'projectile' ? e : null;
  }

  /** Turn toward the throw solution and press Fire once aligned. */
  private aimAndThrow(
    tick: Tick,
    self: Readonly<PawnState>,
    req: Readonly<TranslocateRequest>,
    base: InputCommand,
    use: Use,
  ): InputCommand {
    const want = this.throwAngles(self, req);
    if (!want) return this.finish('failed', base, use);
    const step = THROW_TURN_RATE / TICK_RATE;
    use.yaw = wrapAngle(use.yaw + clamp(wrapAngle(want.yaw - use.yaw), step));
    use.pitch += clamp(want.pitch - use.pitch, step);
    const aligned =
      Math.abs(wrapAngle(want.yaw - use.yaw)) <= THROW_ALIGN &&
      Math.abs(want.pitch - use.pitch) <= THROW_ALIGN;
    let buttons = base.buttons;
    const retry = use.throwTick < 0 || tick - use.throwTick >= THROW_RETRY_TICKS;
    if (aligned && retry && !use.firedLastTick) {
      buttons |= Buttons.Fire;
      if (use.throwTick < 0 || use.outTick >= 0) use.attempts++;
      use.throwTick = tick;
      use.outTick = -1;
      use.firedLastTick = true;
    } else {
      use.firedLastTick = false;
    }
    return this.emit('aiming', { ...base, buttons, yaw: use.yaw, pitch: use.pitch });
  }

  private throwAngles(
    self: Readonly<PawnState>,
    req: Readonly<TranslocateRequest>,
  ): { yaw: number; pitch: number } | null {
    if (req.mode === 'link') {
      const s = solveThrow(self, req.target, this.deps.senses.canSee, this.b);
      return s ? { yaw: s.yaw, pitch: s.pitch } : null;
    }
    const dir = escapeDirection(self.position, req.target, req.threat);
    if (!dir) return null;
    return { yaw: anglesFromDirection(dir).yaw, pitch: ESCAPE_PITCH };
  }

  /** Link mode: teleport when the disc is at (or about to be over) the landing. */
  private linkDecision(
    tick: Tick,
    disc: Readonly<ProjectileState>,
    target: Readonly<Vec3>,
    use: Use,
  ): 'wait' | 'teleport' | 'recall' {
    const horizontal = horizontalDistance(disc.position, target);
    const above = disc.position.y - target.y;
    if (disc.landed) {
      if (horizontal <= LAND_TOLERANCE && Math.abs(above) <= LAND_VERTICAL) return 'teleport';
      return 'recall';
    }
    if (
      horizontal <= EARLY_TELEPORT_DISTANCE &&
      above >= -0.2 &&
      above <= OVER_MESH_HEIGHT &&
      disc.velocity.y <= 0 &&
      this.overMesh(disc.position)
    ) {
      return 'teleport';
    }
    if ((tick - use.outTick) / TICK_RATE > LINK_THROW_SECONDS) return 'recall';
    return 'wait';
  }

  /** Escape mode: teleport once the disc is over walkable ground away from the threat. */
  private escapeDecision(
    tick: Tick,
    disc: Readonly<ProjectileState>,
    req: Readonly<TranslocateRequest>,
    use: Use,
  ): 'wait' | 'teleport' | 'recall' {
    const age = (tick - use.outTick) / TICK_RATE;
    const farEnough = !req.threat || distance(disc.position, req.threat) >= ESCAPE_MIN_DISTANCE;
    if (disc.landed) return farEnough && this.overMesh(disc.position) ? 'teleport' : 'recall';
    if (
      age >= ESCAPE_MIN_FLIGHT &&
      farEnough &&
      disc.velocity.y <= 0 &&
      this.overMesh(disc.position)
    )
      return 'teleport';
    if (age > ESCAPE_SECONDS) return 'recall';
    return 'wait';
  }

  /** True when a mesh node lies within `OVER_MESH_HEIGHT` below (or just above) the point. */
  private overMesh(p: Readonly<Vec3>): boolean {
    const probe = { x: p.x, y: p.y - OVER_MESH_HEIGHT / 2, z: p.z };
    return this.deps.nav.nearest(probe, 0.75, OVER_MESH_HEIGHT / 2 + 0.5) >= 0;
  }

  /** Tap Fire for one tick: the module recalls the disc on the release. */
  private recall(tick: Tick, base: InputCommand, use: Use): InputCommand {
    use.recallTick = tick;
    use.teleporting = false;
    return this.emit('thrown', {
      ...base,
      buttons: base.buttons | Buttons.Fire,
      yaw: use.yaw,
      pitch: use.pitch,
    });
  }

  private emit(status: TranslocateStatus, cmd: InputCommand): InputCommand {
    this.lastStatus = status;
    return cmd;
  }

  private finish(status: 'teleported' | 'failed', base: InputCommand, use: Use): InputCommand {
    this.use = null;
    this.lastStatus = status;
    return { ...base, yaw: use.yaw, pitch: use.pitch };
  }
}

/**
 * Horizontal direction for an escape throw: toward `heading` (where the
 * retreat goes) unless that leads back toward the threat, in which case
 * straight away from the threat. Null only when nothing gives a direction.
 */
export function escapeDirection(
  self: Readonly<Vec3>,
  heading: Readonly<Vec3>,
  threat: Readonly<Vec3> | undefined,
): Vec3 | null {
  const toHeading = horizontalDirection(self, heading);
  if (!threat) return toHeading;
  const toThreat = horizontalDirection(self, threat);
  if (!toThreat) return toHeading;
  const away = { x: -toThreat.x, y: 0, z: -toThreat.z };
  if (toHeading && toHeading.x * away.x + toHeading.z * away.z > 0.2) return toHeading;
  return away;
}

function clamp(v: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, v));
}
