/**
 * P99 smoke: the art tour module's stops and camera rig on the laundry room,
 * headless, on the grey box the tour falls back to: every stop is held, the
 * crosshair ray from it finds a surface, and the macro pose for that hit
 * stands `MACRO_DISTANCE` from it. The page around it is covered by the
 * preview smoke and `scripts/screenshot.ts --demo laundry-art-tour`.
 */
import { PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { applyPoseToCamera } from '../../render/scene/debugCamera';
import { MapView } from '../../render/scene/mapView';
import { CAMERA_CAPTIONS, CLOSE_UPS } from '../laundry-art-tour/stops';
import { MACRO_DISTANCE, macroPose, tourStops } from './stops';
import { TourCamera, surfaceRoots } from './tourCamera';

describe('art tour module on the laundry room', () => {
  const stops = tourStops(LAUNDRY_ROOM, CAMERA_CAPTIONS, CLOSE_UPS);
  const view = new MapView(LAUNDRY_ROOM);
  view.root.updateMatrixWorld(true);
  const roots = surfaceRoots(view);

  it('holds every stop and finds a surface under the crosshair', () => {
    expect(stops).toHaveLength(12);
    const rig = new TourCamera();
    const camera = new PerspectiveCamera(75, 16 / 9, 0.05, 2000);
    for (const stop of stops) {
      rig.hold(stop.pose);
      expect(rig.mode).toBe('tour');
      expect(rig.pose.position).toEqual(stop.pose.position);
      applyPoseToCamera(camera, stop.pose);
      const hit = rig.surfaceUnderCrosshair(roots, camera);
      expect(hit, stop.name).not.toBeNull();
      expect(hit!.distance, stop.name).toBeLessThan(200);
      const macro = macroPose(hit!.point, hit!.normal, stop.pose.position);
      rig.hold(macro, 'macro');
      expect(rig.mode).toBe('macro');
      const p = rig.pose.position;
      const d = Math.hypot(p.x - hit!.point.x, p.y - hit!.point.y, p.z - hit!.point.z);
      expect(d, stop.name).toBeCloseTo(MACRO_DISTANCE, 5);
    }
    rig.free();
    expect(rig.mode).toBe('free');
  });
});
