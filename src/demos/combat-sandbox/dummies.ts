/**
 * Target dummies for the combat sandbox (P32; docs/DESIGN.md §13 M2, §18.8).
 *
 * Each dummy guards a post on the laundry floor (or the washer rim) and never
 * fires. A stationary dummy stands on its point and walks back to it after a
 * rocket knocks it away; a strafer runs back and forth between two points,
 * pausing briefly at each end. Every dummy turns to face the player, so its
 * strafing is always side to side across the player's view.
 *
 * Dummies die and respawn like any pawn. The world respawns them at a random
 * map spawn; the sandbox teleports them back to their post on the same tick
 * (`sandbox.ts`), so the controller only ever steers from the post.
 */
import type {
  Controller,
  InputCommand,
  PawnId,
  Pose,
  Tick,
  Vec3,
  WorldState,
} from '../../sim/types';

export type DummyKind = 'stationary' | 'strafer';

export interface DummyPost {
  readonly name: string;
  readonly kind: DummyKind;
  /** Feet positions: one for a stationary dummy, the two ends of the run for a strafer. */
  readonly points: readonly Readonly<Vec3>[];
  /** Stick deflection while moving, 0–1 (strafers only). */
  readonly speed: number;
  /** Ticks to wait at each end of a strafe run. */
  readonly pauseTicks: number;
}

/** Feet height of the washer top (34 m, `MACHINE.height` in the map). */
const WASHER_TOP = 34;

/**
 * The player's start and respawn pose: open floor left of center, facing +X
 * toward the dummies, with the washer and dryer on the left of the view.
 */
export const PLAYER_START: Readonly<Pose> = Object.freeze({
  position: Object.freeze({ x: -10, y: 0, z: 14 }),
  yaw: -Math.PI / 2,
  pitch: 0,
});

/**
 * The posts. All are on open floor clear of the jump pads (11, −8) and
 * (38, −8), the drain and the clothes pile, except the washer-rim dummy,
 * which is the high target for the rocket's splash and the shock beam's reach.
 */
export const DUMMY_POSTS: readonly DummyPost[] = Object.freeze([
  {
    name: 'Near post',
    kind: 'stationary',
    points: [{ x: 4, y: 0, z: 10 }],
    speed: 0,
    pauseTicks: 0,
  },
  {
    name: 'Far post',
    kind: 'stationary',
    points: [{ x: 28, y: 0, z: 20 }],
    speed: 0,
    pauseTicks: 0,
  },
  {
    name: 'Slow strafer',
    kind: 'strafer',
    points: [
      { x: 16, y: 0, z: -2 },
      { x: 16, y: 0, z: 12 },
    ],
    speed: 0.5,
    pauseTicks: 30,
  },
  {
    name: 'Fast strafer',
    kind: 'strafer',
    points: [
      { x: 40, y: 0, z: 4 },
      { x: 40, y: 0, z: 26 },
    ],
    speed: 1,
    pauseTicks: 12,
  },
  {
    name: 'Washer rim',
    kind: 'stationary',
    points: [{ x: 14, y: WASHER_TOP, z: -27 }],
    speed: 0,
    pauseTicks: 0,
  },
]);

/** Closer than this (horizontal meters) counts as standing on a point. */
export const ARRIVE_RADIUS = 0.8;
/** A stationary dummy only walks home when pushed further than this. */
export const HOME_RADIUS = 1.5;

/** Yaw that faces from `from` toward `to` (yaw 0 faces −Z, yaw −π/2 faces +X). */
export function yawToward(from: Readonly<Vec3>, to: Readonly<Vec3>): number {
  return Math.atan2(-(to.x - from.x), -(to.z - from.z));
}

/** Horizontal distance. */
export function flatDistance(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

/**
 * Stick values that move a pawn at `from`, looking along `yaw`, toward `to`
 * with deflection `speed`. Forward is (−sin yaw, −cos yaw) and right is
 * (cos yaw, −sin yaw) in XZ, matching the character mover.
 */
export function steer(
  from: Readonly<Vec3>,
  yaw: number,
  to: Readonly<Vec3>,
  speed: number,
): { moveX: number; moveY: number } {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dz);
  if (!(len > 1e-6) || speed <= 0) return { moveX: 0, moveY: 0 };
  const ux = dx / len;
  const uz = dz / len;
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  return {
    moveX: (ux * c - uz * s) * speed,
    moveY: (-ux * s - uz * c) * speed,
  };
}

export interface DummyControllerOptions {
  pawnId: PawnId;
  post: DummyPost;
  /** The pawn to face (the player); the dummy faces along its run when it is missing. */
  watch?: PawnId;
}

export class DummyController implements Controller {
  readonly pawnId: PawnId;
  readonly post: DummyPost;
  private readonly watch: PawnId | undefined;
  private seq = 0;
  private leg = 0;
  private waitUntil: Tick = 0;
  private wasAlive = false;

  constructor(options: DummyControllerOptions) {
    this.pawnId = options.pawnId;
    this.post = options.post;
    this.watch = options.watch;
  }

  /** Index of the point the dummy is heading for. */
  get target(): number {
    return this.leg;
  }

  produce(tick: Tick, state: Readonly<WorldState>): InputCommand {
    this.seq += 1;
    let self: Readonly<Vec3> | null = null;
    let alive = false;
    let watched: Readonly<Vec3> | null = null;
    for (const e of state.entities) {
      if (e.kind !== 'pawn') continue;
      if (e.id === this.pawnId) {
        self = e.position;
        alive = e.alive;
      } else if (e.id === this.watch && e.alive) {
        watched = e.position;
      }
    }
    if (alive && !this.wasAlive) {
      // Fresh life: start the run from the first end again.
      this.leg = 0;
      this.waitUntil = 0;
    }
    this.wasAlive = alive;
    const points = this.post.points;
    const home = points[0] ?? { x: 0, y: 0, z: 0 };
    const idle: InputCommand = {
      seq: this.seq,
      moveX: 0,
      moveY: 0,
      yaw: 0,
      pitch: 0,
      buttons: 0,
      weapon: 0,
    };
    if (!self || !alive) return idle;

    const runAxis = points[1] ? yawToward(home, points[1]) + Math.PI / 2 : 0;
    const yaw = watched ? yawToward(self, watched) : runAxis;
    idle.yaw = yaw;

    if (this.post.kind === 'stationary' || points.length < 2) {
      if (flatDistance(self, home) <= HOME_RADIUS) return idle;
      return { ...idle, ...steer(self, yaw, home, 1) };
    }

    const goal = points[this.leg] ?? home;
    if (flatDistance(self, goal) <= ARRIVE_RADIUS) {
      this.leg = (this.leg + 1) % points.length;
      this.waitUntil = tick + this.post.pauseTicks;
    }
    if (tick < this.waitUntil) return idle;
    return { ...idle, ...steer(self, yaw, points[this.leg] ?? home, this.post.speed) };
  }
}
