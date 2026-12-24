/**
 * The tour's camera rig (P76). In `tour` and `macro` mode the camera stands
 * at a fixed position (a stop, or `MACRO_DISTANCE` from the surface under the
 * crosshair) and the player's look angles turn it, so the mouse, the touch
 * look pad and the player's own `setView` all work as usual; the local pawn
 * is parked out of sight and the view model is hidden. In `free` mode the
 * client's default view target rules apply (the pawn's eyes).
 *
 * Two pieces plug into the client: `resolver` (a `ViewTargetResolver` that
 * answers `spectator` while the camera is fixed) and `plugin` (a frame hook
 * that writes the fixed pose into the view, hides the body and moves the
 * audio listener to the camera, so the ambience is heard from the stop).
 */
import { Group, Raycaster, Vector2, Vector3, type Camera, type Object3D } from 'three';
import type { Client, ClientFrame, ClientPlugin } from '../../client';
import { DefaultViewTargetResolver } from '../../client';
import type { ViewTarget, ViewTargetResolver } from '../../render/viewTarget';
import { NO_ENTITY, type Pose, type Vec3 } from '../../sim/types';
import type { TourMode } from './query';
import { macroPose } from './stops';

/** What the crosshair ray found. */
export interface SurfaceHit {
  readonly point: Vec3;
  /** Unit normal in world space, facing the ray. */
  readonly normal: Vec3;
  readonly distance: number;
  /** `object.name` of the mesh hit (its slot or part name). */
  readonly name: string;
}

const SPECTATOR: Readonly<ViewTarget> = Object.freeze({
  kind: 'spectator',
  entityId: NO_ENTITY,
  orientation: 'freeLook',
  overlay: 'none',
  showViewModel: false,
  mouseLook: true,
  listener: 'target',
  bodyPip: false,
});

export class TourCamera {
  private modeValue: TourMode = 'tour';
  /** The fixed position while the camera is not on the pawn. */
  private position: Vec3 = { x: 0, y: 40, z: 0 };
  private client: Client | null = null;
  private readonly fallback = new DefaultViewTargetResolver();
  private readonly raycaster = new Raycaster();
  private readonly center = new Vector2(0, 0);
  private readonly normalScratch = new Vector3();

  readonly resolver: ViewTargetResolver = {
    resolve: (state, localPawn, settings) =>
      this.modeValue === 'free' ? this.fallback.resolve(state, localPawn, settings) : SPECTATOR,
  };

  readonly plugin: ClientPlugin = {
    frame: (f) => this.frame(f),
  };

  attach(client: Client): void {
    this.client = client;
  }

  get mode(): TourMode {
    return this.modeValue;
  }

  /** The camera's pose this frame: fixed position with the player's look, or the pawn's eyes. */
  get pose(): Pose {
    const c = this.client;
    if (this.modeValue === 'free') {
      const p = c?.view.camera.position;
      const look = c?.player.view ?? { yaw: 0, pitch: 0 };
      return {
        position: p ? { x: p.x, y: p.y, z: p.z } : { ...this.position },
        ...look,
      };
    }
    const look = c?.player.view ?? { yaw: 0, pitch: 0 };
    return { position: { ...this.position }, yaw: look.yaw, pitch: look.pitch };
  }

  /** Hold the camera at `pose` in `mode` (`tour` or `macro`) and face its angles. */
  hold(pose: Readonly<Pose>, mode: Exclude<TourMode, 'free'> = 'tour'): void {
    this.modeValue = mode;
    this.position = { ...pose.position };
    this.client?.player.setView(pose.yaw, pose.pitch);
  }

  /** Give the camera back to the pawn. */
  free(): void {
    this.modeValue = 'free';
  }

  /**
   * The first surface under the crosshair, among `roots` (the art layer when
   * it is on, else the grey box), as the camera stands this frame.
   */
  surfaceUnderCrosshair(roots: readonly Object3D[], camera?: Camera): SurfaceHit | null {
    const cam = camera ?? this.client?.view.camera;
    if (!cam) return null;
    cam.updateMatrixWorld();
    this.raycaster.setFromCamera(this.center, cam);
    const hits = this.raycaster.intersectObjects(roots as Object3D[], true);
    for (const hit of hits) {
      if (!isShown(hit.object)) continue;
      const n = hit.normal ?? hit.face?.normal;
      if (!n) continue;
      // `intersection.normal` is in the mesh's local space; bring it to the world.
      this.normalScratch.copy(n).transformDirection(hit.object.matrixWorld);
      if (this.normalScratch.dot(this.raycaster.ray.direction) > 0) this.normalScratch.negate();
      return {
        point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
        normal: { x: this.normalScratch.x, y: this.normalScratch.y, z: this.normalScratch.z },
        distance: hit.distance,
        name: hit.object.name,
      };
    }
    return null;
  }

  /**
   * Lock the camera `MACRO_DISTANCE` from the surface under the crosshair.
   * Returns the hit, or null (nothing under the crosshair; the camera stays).
   */
  macro(roots: readonly Object3D[]): SurfaceHit | null {
    const hit = this.surfaceUnderCrosshair(roots);
    if (!hit) return null;
    const from = this.pose.position;
    this.hold(macroPose(hit.point, hit.normal, from), 'macro');
    return hit;
  }

  private frame(f: ClientFrame): void {
    const c = this.client;
    if (!c || this.modeValue === 'free') return;
    const look = c.player.view;
    const pose: Pose = { position: this.position, yaw: look.yaw, pitch: look.pitch };
    c.view.setCameraPose(pose);
    // The client shows the body for anything but the pawn view; the parked pawn stays out of sight.
    const body = c.view.objectFor(f.localPawn);
    if (body) body.visible = false;
    // Hear the room from the camera, not from where the pawn was parked.
    const listener = c.scene.getObjectByName('listener');
    if (listener) {
      listener.position.set(pose.position.x, pose.position.y, pose.position.z);
      listener.rotation.set(pose.pitch, pose.yaw, 0);
    }
  }
}

/** True when the object and every ancestor are visible (the raycaster does not check). */
function isShown(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** The roots to raycast: the art layer when shown, else the brushes and prop boxes. */
export function surfaceRoots(mapView: {
  readonly art: Group;
  readonly brushes: Group;
  readonly props: Group;
}): Object3D[] {
  return mapView.art.visible ? [mapView.art] : [mapView.brushes, mapView.props];
}
