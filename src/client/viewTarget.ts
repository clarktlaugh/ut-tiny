/**
 * View-target resolution and camera placement (docs/DESIGN.md §5.1, §8.3).
 *
 * `DefaultViewTargetResolver` implements the `ViewTargetResolver` contract
 * from `src/render/viewTarget.ts`: the local pawn's eyes normally, the
 * Redeemer warhead while guiding, the translocator disc while the disc-camera
 * button is held, and a spectator view when the local pawn does not exist.
 * `cameraPoseFor` turns a resolved target into a camera pose.
 *
 * `ViewTargetController` is the renderer-side state machine on top of them
 * (the `ViewTargetController` of §8.3): per frame it resolves the target,
 * applies the mouse-look rules (velocity-stabilized and smoothed in flight,
 * gyro-leveled free look with a ±80° pitch clamp at rest, no mouse on the
 * warhead), places the camera, chooses where the audio listener sits, sizes
 * the picture-in-picture body view, and runs the 0.3 s static burst and the
 * "WARHEAD DESTROYED" message when the guided warhead is shot down. It never
 * touches Three.js, so the client's camera logic is tested without a renderer.
 */
import type {
  OverlayKind,
  ViewTarget,
  ViewTargetResolver,
  ViewTargetSettings,
} from '../render/viewTarget';
import {
  NO_ENTITY,
  type EntityState,
  type PawnId,
  type PawnState,
  type Pose,
  type ProjectileState,
  type Quat,
  type SimEvent,
  type Vec3,
  type WorldState,
} from '../sim/types';
import { anglesFromDirection, wrapAngle } from '../sim/weapons/core/math';
import { eyePosition } from '../sim/weapons/core/geometry';
import { pipRect, type PipCorner, type Rect } from '../render/overlays/layout';

export const DEFAULT_VIEW_TARGET_SETTINGS: Readonly<ViewTargetSettings> = Object.freeze({
  discCamListener: 'body',
  allowPip: false,
});

/** Speed below which a disc in flight keeps its last look direction (m/s). */
export const VELOCITY_LOOK_MIN_SPEED = 0.5;

export function findEntity(
  state: Readonly<WorldState>,
  id: number,
): Readonly<EntityState> | undefined {
  if (id === NO_ENTITY) return undefined;
  for (const e of state.entities) if (e.id === id) return e;
  return undefined;
}

export function findPawn(state: Readonly<WorldState>, id: PawnId): Readonly<PawnState> | undefined {
  const e = findEntity(state, id);
  return e?.kind === 'pawn' ? e : undefined;
}

function findProjectile(
  state: Readonly<WorldState>,
  id: number,
): Readonly<ProjectileState> | undefined {
  const e = findEntity(state, id);
  return e?.kind === 'projectile' ? e : undefined;
}

function pawnTarget(pawn: Readonly<PawnState>): ViewTarget {
  const overlay: OverlayKind = pawn.zoom > 1 ? 'zoom' : 'none';
  return {
    kind: 'pawn',
    entityId: pawn.id,
    orientation: 'eye',
    overlay,
    showViewModel: pawn.alive,
    mouseLook: true,
    listener: 'body',
    bodyPip: false,
  };
}

export class DefaultViewTargetResolver implements ViewTargetResolver {
  resolve(
    state: Readonly<WorldState>,
    localPawn: PawnId,
    settings: Readonly<ViewTargetSettings>,
  ): ViewTarget {
    const pawn = findPawn(state, localPawn);
    if (!pawn) {
      return {
        kind: 'spectator',
        entityId: NO_ENTITY,
        orientation: 'freeLook',
        overlay: 'none',
        showViewModel: false,
        mouseLook: true,
        listener: 'target',
        bodyPip: false,
      };
    }
    if (pawn.alive && pawn.guiding !== NO_ENTITY) {
      const warhead = findProjectile(state, pawn.guiding);
      if (warhead) {
        return {
          kind: 'warhead',
          entityId: warhead.id,
          orientation: 'nose',
          overlay: 'redeemerCam',
          showViewModel: false,
          // The mouse steers the warhead through the pawn's aim, not the camera.
          mouseLook: false,
          listener: 'target',
          // The nose cam is a full-screen feed with a body-health bar, no PiP (§5.1).
          bodyPip: false,
        };
      }
    }
    if (pawn.alive && pawn.viewingDisc && pawn.disc !== NO_ENTITY) {
      const disc = findProjectile(state, pawn.disc);
      if (disc) {
        return {
          kind: 'disc',
          entityId: disc.id,
          orientation: disc.landed ? 'freeLook' : 'velocity',
          overlay: disc.disrupted ? 'static' : 'translocatorCam',
          showViewModel: false,
          mouseLook: disc.landed,
          listener: settings.discCamListener,
          bodyPip: settings.allowPip,
        };
      }
    }
    return pawnTarget(pawn);
  }
}

/** Forward direction (−Z rotated by `q`). */
export function quatForward(q: Readonly<Quat>): Vec3 {
  // Third column of the rotation matrix, negated.
  return {
    x: -2 * (q.x * q.z + q.w * q.y),
    y: -2 * (q.y * q.z - q.w * q.x),
    z: -(1 - 2 * (q.x * q.x + q.y * q.y)),
  };
}

/** Inputs for one frame's camera placement. */
export interface CameraInputs {
  target: Readonly<ViewTarget>;
  state: Readonly<WorldState>;
  /** Interpolated position of the target entity this frame, if it has a view. */
  position: Readonly<Vec3> | undefined;
  /** The local player's look angles (smooth, ahead of the last tick). */
  look: { yaw: number; pitch: number };
  /** Last pose, kept when the target has none (death cam, spectator). */
  previous: Readonly<Pose> | null;
}

/**
 * Camera pose for a view target. Pawn eyes use the player's look angles;
 * a disc in flight looks along its velocity, at rest it uses free look; the
 * warhead looks along its nose. A dead pawn keeps the last pose (death cam).
 */
export function cameraPoseFor(input: CameraInputs): Pose | null {
  const { target, state, position, look, previous } = input;
  const entity = findEntity(state, target.entityId);
  if (target.kind === 'pawn') {
    if (!entity || entity.kind !== 'pawn' || !entity.alive) return previous;
    const eye = eyePosition({ position: position ?? entity.position, crouching: entity.crouching });
    return { position: eye, yaw: look.yaw, pitch: look.pitch };
  }
  if (!entity) return previous;
  const at = { ...(position ?? entity.position) };
  if (target.orientation === 'nose' && entity.kind === 'projectile') {
    return { position: at, ...anglesFromDirection(quatForward(entity.orientation)) };
  }
  if (target.orientation === 'velocity' && entity.kind === 'projectile') {
    const v = entity.velocity;
    if (Math.hypot(v.x, v.y, v.z) >= VELOCITY_LOOK_MIN_SPEED) {
      return { position: at, ...anglesFromDirection(v) };
    }
    return { position: at, yaw: previous?.yaw ?? look.yaw, pitch: previous?.pitch ?? look.pitch };
  }
  return { position: at, yaw: look.yaw, pitch: look.pitch };
}

// ---------------------------------------------------------------------------
// ViewTargetController (§5.1, §8.3)
// ---------------------------------------------------------------------------

/** Free look from a resting disc: full yaw, pitch clamped to ±80° (§5.1). */
export const FREE_LOOK_PITCH_LIMIT = (80 * Math.PI) / 180;
/** Time constant of the in-flight look smoothing, s ("mild smoothing on bounces"). */
export const VELOCITY_LOOK_SMOOTHING = 0.08;
/** Static shown when the guided warhead is shot down, s. */
export const STATIC_BURST_SECONDS = 0.3;
/** How long "WARHEAD DESTROYED" stays up after the burst, s. */
export const DESTROYED_MESSAGE_SECONDS = 2;
/** Decay time of the red flash after the body is hit while viewing remotely, s. */
export const BODY_DAMAGE_FLASH_SECONDS = 0.5;

/** What the overlays and demos need to know about the remote view this frame. */
export interface CamStatus {
  /** Seconds since the viewed warhead was launched, or null when not on the nose cam. */
  sinceLaunch: number | null;
  /** Seconds of static still to show after a shoot-down (0 when none). */
  burstRemaining: number;
  /** Seconds the "WARHEAD DESTROYED" message still shows once the burst ends (0 when none). */
  destroyedRemaining: number;
  /** Red-flash intensity from hits on the body while viewing remotely, 0..1, decaying. */
  bodyDamage: number;
  /** Running count of hits on the body while viewing remotely (edge-detected by the warning tone hook). */
  bodyHits: number;
  /** Where the client draws the body view (CSS px, y from the top), or null when not drawn. */
  pip: Rect | null;
}

export const IDLE_CAM_STATUS: Readonly<CamStatus> = Object.freeze({
  sinceLaunch: null,
  burstRemaining: 0,
  destroyedRemaining: 0,
  bodyDamage: 0,
  bodyHits: 0,
  pip: null,
});

/** Inputs for one frame of the controller. */
export interface ViewFrameInput {
  state: Readonly<WorldState>;
  localPawn: PawnId;
  /** Seconds since the previous frame. */
  dt: number;
  /** The local player's look angles (smooth, ahead of the last tick). */
  look: { yaw: number; pitch: number };
  /** Interpolated position of an entity this frame, if it has a view. */
  positionOf(id: number): Readonly<Vec3> | undefined;
  /** Drawing size in CSS pixels, for the PiP rect. */
  width: number;
  height: number;
  settings: Readonly<ViewTargetSettings>;
  /** Corner for the PiP body view (default bottom right; top left under touch controls). */
  pipCorner?: PipCorner;
}

export interface ViewFrameResult {
  target: ViewTarget;
  /** Camera pose, or null before anything can be shown (the client falls back to the map's default). */
  pose: Pose | null;
  /** Look angles the player controller must adopt (free-look re-base or pitch clamp), if any. */
  look: { yaw: number; pitch: number } | null;
  /** Where the audio listener sits this frame (null with no pose). */
  listener: Pose | null;
  status: CamStatus;
}

/** Yaw/pitch of `prev` eased toward `goal` with time constant `tau` over `dt`. */
export function smoothAngles(
  prev: { yaw: number; pitch: number },
  goal: { yaw: number; pitch: number },
  dt: number,
  tau: number,
): { yaw: number; pitch: number } {
  if (!(tau > 0) || !(dt > 0)) return { yaw: goal.yaw, pitch: goal.pitch };
  const k = 1 - Math.exp(-dt / tau);
  return {
    yaw: wrapAngle(prev.yaw + wrapAngle(goal.yaw - prev.yaw) * k),
    pitch: prev.pitch + (goal.pitch - prev.pitch) * k,
  };
}

export function clampFreeLookPitch(pitch: number): number {
  return Math.max(-FREE_LOOK_PITCH_LIMIT, Math.min(FREE_LOOK_PITCH_LIMIT, pitch));
}

/** Eye pose of a pawn, using an interpolated position when one is given. */
export function bodyEyePose(pawn: Readonly<PawnState>, position?: Readonly<Vec3>): Pose {
  return {
    position: eyePosition({ position: position ?? pawn.position, crouching: pawn.crouching }),
    yaw: pawn.yaw,
    pitch: pawn.pitch,
  };
}

/**
 * Where the audio listener sits: at the camera for the pawn view and for
 * targets whose `listener` is `target` (warhead; disc with the setting), at
 * the body's eyes for the disc cam by default so threats near you stay
 * audible (§5.1). A dead body hears from the camera.
 */
export function listenerPoseFor(
  target: Readonly<ViewTarget>,
  camera: Readonly<Pose> | null,
  pawn: Readonly<PawnState> | undefined,
  bodyPosition?: Readonly<Vec3>,
): Pose | null {
  if (target.kind === 'pawn' || target.kind === 'spectator' || target.listener === 'target') {
    return camera
      ? { position: { ...camera.position }, yaw: camera.yaw, pitch: camera.pitch }
      : null;
  }
  if (pawn && pawn.alive) return bodyEyePose(pawn, bodyPosition);
  return camera ? { position: { ...camera.position }, yaw: camera.yaw, pitch: camera.pitch } : null;
}

function sameAttachment(a: Readonly<ViewTarget> | null, b: Readonly<ViewTarget>): boolean {
  return (
    a !== null && a.kind === b.kind && a.entityId === b.entityId && a.orientation === b.orientation
  );
}

function copyPose(pose: Readonly<Pose>): Pose {
  return { position: { ...pose.position }, yaw: pose.yaw, pitch: pose.pitch };
}

export class ViewTargetController {
  private readonly resolver: ViewTargetResolver;
  private pose: Pose | null = null;
  private last: ViewTarget | null = null;
  private burst = 0;
  private destroyed = 0;
  private flash = 0;
  private hits = 0;
  private launchTime: number | null = null;
  private launchedId: number = NO_ENTITY;
  private status: CamStatus = { ...IDLE_CAM_STATUS };

  constructor(resolver: ViewTargetResolver = new DefaultViewTargetResolver()) {
    this.resolver = resolver;
  }

  /** The target of the last frame, or null before the first. */
  get target(): Readonly<ViewTarget> | null {
    return this.last;
  }

  /** The camera pose of the last frame. */
  get cameraPose(): Readonly<Pose> | null {
    return this.pose;
  }

  get camStatus(): Readonly<CamStatus> {
    return this.status;
  }

  /**
   * Feed one tick's events: launch clock, shoot-down of the viewed warhead
   * (starts the static burst), hits on the body while viewing remotely.
   */
  handleEvents(events: readonly SimEvent[], state: Readonly<WorldState>, localPawn: PawnId): void {
    const remote =
      this.last !== null && (this.last.kind === 'disc' || this.last.kind === 'warhead');
    for (const e of events) {
      switch (e.type) {
        case 'guidanceStarted':
          if (e.pawn === localPawn) {
            this.launchTime = state.time;
            this.launchedId = e.projectile;
          }
          break;
        case 'projectileDestroyed': {
          const viewing = this.last?.kind === 'warhead' && this.last.entityId === e.id;
          if (viewing || (e.id === this.launchedId && remote)) {
            this.burst = STATIC_BURST_SECONDS;
            this.destroyed = DESTROYED_MESSAGE_SECONDS;
          }
          break;
        }
        case 'guidanceEnded':
          if (e.pawn === localPawn && e.projectile === this.launchedId) {
            this.launchedId = NO_ENTITY;
          }
          break;
        case 'damage':
          if (remote && e.target === localPawn && e.amount > 0) {
            this.flash = 1;
            this.hits += 1;
          }
          break;
        default:
          break;
      }
    }
  }

  /** Resolve and place the camera for one frame. */
  frame(input: ViewFrameInput): ViewFrameResult {
    const { state, localPawn, dt, settings } = input;
    const step = Math.max(0, dt);
    this.flash = Math.max(0, this.flash - step / BODY_DAMAGE_FLASH_SECONDS);
    if (this.burst > 0) {
      this.burst = Math.max(0, this.burst - step);
    } else if (this.destroyed > 0) {
      this.destroyed = Math.max(0, this.destroyed - step);
    }

    const pawn = findPawn(state, localPawn);
    let target = this.resolver.resolve(state, localPawn, settings);
    let look = input.look;
    let lookOut: { yaw: number; pitch: number } | null = null;
    let pose: Pose | null;

    if (this.burst > 0 && target.kind !== 'warhead') {
      // Shot down: hold the last frame under static, no view model, no mouse.
      target = {
        ...target,
        overlay: 'static',
        showViewModel: false,
        mouseLook: false,
        bodyPip: false,
      };
      pose = this.pose;
    } else {
      const entering = !sameAttachment(this.last, target);
      if (target.kind === 'disc' && target.orientation === 'freeLook') {
        // Landed: carry the flight direction into free look so nothing snaps,
        // then keep the pitch inside the gyro-leveled range.
        if (entering && this.pose) look = { yaw: this.pose.yaw, pitch: this.pose.pitch };
        const pitch = clampFreeLookPitch(look.pitch);
        if (entering || pitch !== look.pitch) lookOut = { yaw: look.yaw, pitch };
        look = { yaw: look.yaw, pitch };
      }
      const position = input.positionOf(target.entityId);
      pose = cameraPoseFor({ target, state, position, look, previous: this.pose });
      if (pose && target.orientation === 'velocity' && !entering && this.pose) {
        pose = {
          position: pose.position,
          ...smoothAngles(this.pose, pose, step, VELOCITY_LOOK_SMOOTHING),
        };
      }
      if (
        target.kind === 'pawn' &&
        pawn &&
        !pawn.alive &&
        this.last !== null &&
        (this.last.kind === 'disc' || this.last.kind === 'warhead')
      ) {
        // Back from a remote cam to a body that died meanwhile: death cam at the body, not at the lost target.
        pose = bodyEyePose(pawn, input.positionOf(pawn.id));
      }
    }

    if (pose) this.pose = copyPose(pose);
    const listener = listenerPoseFor(
      target,
      this.pose,
      pawn,
      pawn ? input.positionOf(pawn.id) : undefined,
    );
    const pip =
      target.kind === 'disc' && target.bodyPip && settings.allowPip && pawn?.alive
        ? pipRect(input.width, input.height, true, input.pipCorner)
        : null;
    const sinceLaunch =
      target.kind === 'warhead' && this.launchTime !== null
        ? Math.max(0, state.time - this.launchTime)
        : null;

    this.last = target;
    this.status = {
      sinceLaunch,
      burstRemaining: this.burst,
      destroyedRemaining: this.burst > 0 ? 0 : this.destroyed,
      bodyDamage: this.flash,
      bodyHits: this.hits,
      pip,
    };
    return { target, pose: this.pose, look: lookOut, listener, status: this.status };
  }
}
