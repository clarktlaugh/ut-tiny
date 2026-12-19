/**
 * Pure view models for the two remote-camera overlays (docs/DESIGN.md §5.1,
 * §11): which overlay a frame shows and the text and levels it displays. The
 * DOM component (`camOverlays.ts`) only copies these onto nodes, so the
 * readouts are tested without a document.
 */
import type { CamStatus } from '../../client/viewTarget';
import type { PawnState, Pose, ProjectileState, Vec3, WorldState } from '../../sim/types';
import type { ViewTarget } from '../viewTarget';
import type { Rect } from './layout';

/** The per-frame facts the overlays read; `ClientFrame` satisfies it. */
export interface CamOverlayFrame {
  readonly target: Readonly<ViewTarget>;
  readonly state: Readonly<WorldState>;
  /** The local pawn in `state`, if it exists. */
  readonly pawn: Readonly<PawnState> | undefined;
  /** Camera pose of this frame. */
  readonly pose: Readonly<Pose>;
  readonly cam: Readonly<CamStatus>;
}

/** Which overlay a frame shows. */
export type CamOverlayMode =
  /** Translocator disc feed (in flight, landed or disrupted). */
  | 'translocator'
  /** Redeemer nose camera. */
  | 'redeemer'
  /** Full static after the warhead was shot down (0.3 s). */
  | 'burst'
  /** Just the "WARHEAD DESTROYED" message, back in first person. */
  | 'message'
  | null;

export function overlayModeFor(
  target: Readonly<ViewTarget>,
  cam: Readonly<Pick<CamStatus, 'burstRemaining' | 'destroyedRemaining'>>,
): CamOverlayMode {
  if (cam.burstRemaining > 0) return 'burst';
  if (target.kind === 'disc') return 'translocator';
  if (target.kind === 'warhead') return 'redeemer';
  if (cam.destroyedRemaining > 0) return 'message';
  return null;
}

export type DiscStateLabel = 'IN FLIGHT' | 'LANDED' | 'DISRUPTED';

export interface TranslocatorReadout {
  state: DiscStateLabel;
  /** Body-to-disc distance, e.g. `12.4 m`. */
  distanceText: string;
  /** Body health as a fraction of 100 (shields are not shown here). */
  health: number;
  healthText: string;
  /** Where the client draws the body view, or null on low quality. */
  pip: Rect | null;
  /** Red flash from damage to the body, 0..1. */
  flash: number;
  /** Static strength: 0 for a clean feed, 1 when the disc is disrupted. */
  staticLevel: number;
}

export interface RedeemerReadout {
  /** Flashing label: on half the time, 2 Hz, from the launch clock. */
  labelOn: boolean;
  /** Missile speed, e.g. `20.0 m/s`. */
  speedText: string;
  /** Height above the ground plane, e.g. `ALT 3.2 m`. */
  altitudeText: string;
  /** Time since launch, e.g. `T+03.2`. */
  sinceLaunchText: string;
  health: number;
  healthText: string;
  /** Damage warning intensity (the body is being hit), 0..1. */
  warning: number;
  /** Warhead hit points left as a fraction, for the reticle ring. */
  warheadHealth: number;
}

export const WARHEAD_HIT_POINTS = 50;
/** Flash rate of the GUIDED MISSILE label, Hz. */
export const LABEL_FLASH_HZ = 2;

export function formatMeters(m: number): string {
  const v = Number.isFinite(m) ? Math.max(0, m) : 0;
  return `${v.toFixed(1)} m`;
}

export function formatSpeed(metersPerSecond: number): string {
  const v = Number.isFinite(metersPerSecond) ? Math.max(0, metersPerSecond) : 0;
  return `${v.toFixed(1)} m/s`;
}

/** `T+03.2`, then `T+1:03.2` past a minute. */
export function formatSinceLaunch(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const minutes = Math.floor(s / 60);
  const rest = s - minutes * 60;
  const secText = rest.toFixed(1).padStart(4, '0');
  return minutes > 0 ? `T+${minutes}:${secText}` : `T+${secText}`;
}

export function healthFraction(
  pawn: Readonly<Pick<PawnState, 'health' | 'alive'>> | undefined,
): number {
  if (!pawn || !pawn.alive) return 0;
  return Math.min(1, Math.max(0, pawn.health / 100));
}

function healthText(pawn: Readonly<Pick<PawnState, 'health' | 'alive'>> | undefined): string {
  return pawn && pawn.alive ? String(Math.max(0, Math.round(pawn.health))) : '0';
}

function findProjectile(
  state: Readonly<WorldState>,
  id: number,
): Readonly<ProjectileState> | undefined {
  for (const e of state.entities) if (e.id === id && e.kind === 'projectile') return e;
  return undefined;
}

export function distance(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function discStateLabel(
  disc: Readonly<Pick<ProjectileState, 'landed' | 'disrupted'>>,
): DiscStateLabel {
  if (disc.disrupted) return 'DISRUPTED';
  return disc.landed ? 'LANDED' : 'IN FLIGHT';
}

/** Readout for the translocator cam; null when the frame is not a disc view. */
export function translocatorReadout(frame: CamOverlayFrame): TranslocatorReadout | null {
  const { target, state, pawn, cam } = frame;
  if (target.kind !== 'disc') return null;
  const disc = findProjectile(state, target.entityId);
  const at = disc?.position ?? frame.pose.position;
  const body = pawn?.position ?? at;
  const stateLabel: DiscStateLabel = disc ? discStateLabel(disc) : 'IN FLIGHT';
  return {
    state: stateLabel,
    distanceText: formatMeters(distance(body, at)),
    health: healthFraction(pawn),
    healthText: healthText(pawn),
    pip: cam.pip,
    flash: Math.min(1, Math.max(0, cam.bodyDamage)),
    staticLevel: stateLabel === 'DISRUPTED' || target.overlay === 'static' ? 1 : 0,
  };
}

export interface RedeemerReadoutOptions {
  /** Height of the ground plane the altitude is measured from (default 0, the laundry floor). */
  groundY?: number;
}

/** Readout for the nose cam; null when the frame is not a warhead view. */
export function redeemerReadout(
  frame: CamOverlayFrame,
  options: RedeemerReadoutOptions = {},
): RedeemerReadout | null {
  const { target, state, pawn, cam } = frame;
  if (target.kind !== 'warhead') return null;
  const warhead = findProjectile(state, target.entityId);
  const v = warhead?.velocity ?? { x: 0, y: 0, z: 0 };
  const at = warhead?.position ?? frame.pose.position;
  const since = cam.sinceLaunch ?? 0;
  const groundY = options.groundY ?? 0;
  return {
    labelOn: Math.floor(since * LABEL_FLASH_HZ) % 2 === 0,
    speedText: formatSpeed(Math.hypot(v.x, v.y, v.z)),
    altitudeText: `ALT ${formatMeters(at.y - groundY)}`,
    sinceLaunchText: formatSinceLaunch(since),
    health: healthFraction(pawn),
    healthText: healthText(pawn),
    warning: Math.min(1, Math.max(0, cam.bodyDamage)),
    warheadHealth: warhead ? Math.min(1, Math.max(0, warhead.health / WARHEAD_HIT_POINTS)) : 0,
  };
}
