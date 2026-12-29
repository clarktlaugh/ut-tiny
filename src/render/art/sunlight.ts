/**
 * The sun as a map's real-time shadow light (P160; docs/ART.md sections 8
 * and 13, "The Kid's Bedroom"): the art path's `DirectionalLight` in the
 * bake's units, its shadow camera fitted to the window's sun footprint, the
 * drift of the blind bars, and the window **aperture** every art shader
 * multiplies the directional term by.
 *
 * Why an aperture: a shadow camera fitted to the footprint covers the beam
 * and nothing else, and three.js lights everything outside a shadow frustum.
 * The room's walls are lightmapped statics that cast nothing at run time, so
 * without a mask the sun would light the whole room. The aperture traces
 * each fragment back along the sun to the window plane and keeps the light
 * only where the ray leaves through the opening; inside the beam the shadow
 * map adds the blinds' bars, the bed and the pawns. On the low preset (no
 * shadow maps at all) the aperture alone keeps the patch where the window
 * puts it.
 *
 * The uniforms are one shared set (`SUN_UNIFORMS`): every hooked material
 * reads the same objects, so moving the sun is one write per frame.
 */
import { Box3, Color, Matrix4, Quaternion, Vector3, type DirectionalLight } from 'three';
import type { Brush, LightDef, MapDef, Vec3 } from '../../sim/types';
import { kelvinToColor } from '../scene/materials';
import { LUMENS_PER_WATT, luminance } from './lightmapped';
import { clearSunAperture, setSunAperture, type SunWindow } from './sunAperture';

export type { SunWindow } from './sunAperture';

/**
 * Illuminance of the sun through the blinds in the bake (`SUN_LUX` in
 * `tools/art/blender/rooms/bedroom_scene.py`, docs/ART.md section 13): 700 lx
 * at 5500 K, two stops over the fixture's floor light.
 */
export const DEFAULT_SUN_LUX = 700;

/** Shadow map edge of the sun (the quality preset may resize it). */
export const SUN_SHADOW_MAP_SIZE = 2048;

/** The bars drift: the direction swings about the MapDef's by this much... */
export const SUN_DRIFT_DEGREES = 1;
/** ...over this period, in seconds of simulation time. */
export const SUN_DRIFT_PERIOD = 240;

/** Margin round the fitted footprint, game meters (PCF taps and the aperture's soft edge). */
export const SUN_FIT_MARGIN = 2;

// ---------------------------------------------------------------------------
// The window and the footprint
// ---------------------------------------------------------------------------

function brushBox(brush: Brush): Box3 {
  const { x, y, z } = brush.size;
  const p = brush.position;
  return new Box3(
    new Vector3(p.x - x / 2, p.y - y / 2, p.z - z / 2),
    new Vector3(p.x + x / 2, p.y + y / 2, p.z + z / 2),
  );
}

/**
 * The window a sun travelling along `direction` enters by: the `glass-*`
 * brush on a wall (thin on x or z) that the sun crosses toward the room
 * (the side facing the middle of the map), the largest if there are several. Its rectangle is the brush's face on the
 * room side, so a fragment behind the glass never counts as inside. Null for
 * a map without one (the sun then shines unmasked).
 */
export function findSunWindow(map: Pick<MapDef, 'brushes'>, direction: Vec3): SunWindow | null {
  const dir = new Vector3(direction.x, direction.y, direction.z).normalize();
  // The room is on the side of the glass that faces the map's middle.
  const extent = new Box3();
  for (const brush of map.brushes) extent.union(brushBox(brush));
  const middle = extent.isEmpty() ? new Vector3() : extent.getCenter(new Vector3());
  let best: { window: SunWindow; area: number } | null = null;
  for (const brush of map.brushes) {
    if (!brush.material.startsWith('glass-') || (brush.yaw ?? 0) !== 0) continue;
    if (brush.shape && brush.shape !== 'box') continue;
    const box = brushBox(brush);
    const size = box.getSize(new Vector3());
    let window: SunWindow | null = null;
    const at = box.getCenter(new Vector3());
    if (size.z < size.x && size.z < size.y) {
      // On a wall across z: the sun must travel from the glass toward the room.
      const inward = Math.sign(middle.z - at.z);
      if (inward === 0 || Math.sign(dir.z) !== inward || Math.abs(dir.z) < 1e-3) continue;
      const z = inward > 0 ? box.max.z : box.min.z;
      window = {
        origin: new Vector3(box.min.x, box.min.y, z),
        u: new Vector3(size.x, 0, 0),
        v: new Vector3(0, size.y, 0),
      };
    } else if (size.x < size.z && size.x < size.y) {
      const inward = Math.sign(middle.x - at.x);
      if (inward === 0 || Math.sign(dir.x) !== inward || Math.abs(dir.x) < 1e-3) continue;
      const x = inward > 0 ? box.max.x : box.min.x;
      window = {
        origin: new Vector3(x, box.min.y, box.min.z),
        u: new Vector3(0, 0, size.z),
        v: new Vector3(0, size.y, 0),
      };
    }
    if (!window) continue;
    const area = window.u.length() * window.v.length();
    if (!best || area > best.area) best = { window, area };
  }
  return best?.window ?? null;
}

/** The window's four corners. */
export function windowCorners(window: SunWindow): Vector3[] {
  const { origin, u, v } = window;
  return [
    origin.clone(),
    origin.clone().add(u),
    origin.clone().add(v),
    origin.clone().add(u).add(v),
  ];
}

/**
 * Where a ray from `origin` along `direction` leaves `room` (the map's
 * bounds): the far face of the box, which is the carpet or a wall for a ray
 * coming in through a window. Null when the ray misses the box.
 */
export function exitPoint(origin: Vector3, direction: Vector3, room: Box3): Vector3 | null {
  let tExit = Infinity;
  for (const axis of ['x', 'y', 'z'] as const) {
    const d = direction[axis];
    if (Math.abs(d) < 1e-9) continue;
    const t = ((d > 0 ? room.max[axis] : room.min[axis]) - origin[axis]) / d;
    tExit = Math.min(tExit, t);
  }
  if (!Number.isFinite(tExit) || tExit <= 0) return null;
  return origin.clone().addScaledVector(direction, tExit);
}

/** The window corners and their exits from the room: the beam's eight corners. */
export function sunFootprint(window: SunWindow, direction: Vector3, room: Box3): Vector3[] {
  const dir = direction.clone().normalize();
  const out: Vector3[] = [];
  for (const corner of windowCorners(window)) {
    out.push(corner);
    const exit = exitPoint(corner, dir, room);
    if (exit) out.push(exit);
  }
  return out;
}

/**
 * Fit an orthographic shadow camera looking along `direction` round
 * `points` (the footprint): the light sits `standoff` behind the nearest
 * point, the frustum spans the points plus `margin` on every side. Sets the
 * light's position and target and updates the camera's projection.
 */
export function fitSunShadow(
  light: DirectionalLight,
  direction: Vector3,
  points: readonly Vector3[],
  margin = SUN_FIT_MARGIN,
  standoff = 10,
): void {
  const dir = direction.clone().normalize();
  const center = new Vector3();
  for (const p of points) center.add(p);
  center.multiplyScalar(1 / Math.max(1, points.length));
  // Light-space basis as three.js builds the shadow camera's (`lookAt` with the default up):
  // the camera looks down its -Z, so +Z points back at the light.
  const look = new Matrix4().lookAt(new Vector3(), dir, light.shadow.camera.up);
  const toLight = new Quaternion().setFromRotationMatrix(look).invert();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minD = Infinity;
  let maxD = -Infinity;
  const tmp = new Vector3();
  for (const p of points) {
    tmp.subVectors(p, center).applyQuaternion(toLight);
    minX = Math.min(minX, tmp.x);
    maxX = Math.max(maxX, tmp.x);
    minY = Math.min(minY, tmp.y);
    maxY = Math.max(maxY, tmp.y);
    const depth = tmp.subVectors(p, center).dot(dir);
    minD = Math.min(minD, depth);
    maxD = Math.max(maxD, depth);
  }
  // The light sits on the axis through the footprint's centre, `standoff` before its first point.
  const back = minD - standoff;
  light.position.copy(center).addScaledVector(dir, back);
  light.target.position.copy(center).addScaledVector(dir, back + 1);
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
  const cam = light.shadow.camera;
  cam.left = minX - margin;
  cam.right = maxX + margin;
  cam.bottom = minY - margin;
  cam.top = maxY + margin;
  cam.near = Math.max(0.1, standoff - margin);
  cam.far = maxD - back + margin;
  cam.updateProjectionMatrix();
}

// ---------------------------------------------------------------------------
// The light
// ---------------------------------------------------------------------------

/** Directional intensity in the bake's units: irradiance in W/m² of a sun of `lux`. */
export function sunIntensity(lux: number, color: Color): number {
  return lux / LUMENS_PER_WATT / Math.max(1e-3, luminance(color));
}

/**
 * The drifting direction at `time` seconds: the MapDef's swung about the
 * vertical so it moves ±`SUN_DRIFT_DEGREES` of arc with a `SUN_DRIFT_PERIOD` period,
 * which walks the bars sideways across the carpet (about ±2.6 game m in the
 * Kid's Bedroom). The baked bounce stays put; at that amplitude nobody sees it.
 */
export function driftedSunDirection(base: Vec3, time: number, out = new Vector3()): Vector3 {
  out.set(base.x, base.y, base.z);
  if (out.lengthSq() === 0) out.set(0, -1, 0);
  out.normalize();
  // A turn of `a` about the vertical moves the direction by `a × horizontal`, so divide by
  // the horizontal part to swing the sun itself by the drift (a straight-down sun stays put).
  const horizontal = Math.hypot(out.x, out.z);
  if (horizontal < 1e-6) return out;
  const swing =
    ((SUN_DRIFT_DEGREES * Math.PI) / 180) * Math.sin((2 * Math.PI * time) / SUN_DRIFT_PERIOD);
  return out.applyAxisAngle(new Vector3(0, 1, 0), swing / horizontal);
}

/** Saved placeholder settings of the grey box's directional light. */
export interface SunSnapshot {
  intensity: number;
  color: Color;
  position: Vector3;
  target: Vector3;
  camera: { left: number; right: number; top: number; bottom: number; near: number; far: number };
  mapSize: number;
  bias: number;
  normalBias: number;
}

export function snapshotSun(light: DirectionalLight): SunSnapshot {
  const c = light.shadow.camera;
  return {
    intensity: light.intensity,
    color: light.color.clone(),
    position: light.position.clone(),
    target: light.target.position.clone(),
    camera: {
      left: c.left,
      right: c.right,
      top: c.top,
      bottom: c.bottom,
      near: c.near,
      far: c.far,
    },
    mapSize: light.shadow.mapSize.x,
    bias: light.shadow.bias,
    normalBias: light.shadow.normalBias,
  };
}

export function restoreSun(light: DirectionalLight, s: SunSnapshot): void {
  light.intensity = s.intensity;
  light.color.copy(s.color);
  light.position.copy(s.position);
  light.target.position.copy(s.target);
  Object.assign(light.shadow.camera, s.camera);
  light.shadow.camera.updateProjectionMatrix();
  if (light.shadow.mapSize.x !== s.mapSize) {
    light.shadow.mapSize.set(s.mapSize, s.mapSize);
    light.shadow.map?.dispose();
    light.shadow.map = null;
  }
  light.shadow.bias = s.bias;
  light.shadow.normalBias = s.normalBias;
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
}

/** Everything `MapView` needs to move a configured sun. */
export interface ArtSun {
  light: DirectionalLight;
  def: LightDef;
  window: SunWindow | null;
  room: Box3;
}

/**
 * Drive the art path's sun in the bake's units: the bake's illuminance as
 * irradiance, the shadow camera fitted to the window's footprint (the whole
 * room when the map has no window), a 2048 map and a bias for lightmapped
 * receivers, and the aperture pointed at the window.
 */
export function configureArtSun(sun: ArtSun, lux = DEFAULT_SUN_LUX, time = 0): void {
  const { light, def } = sun;
  light.color = kelvinToColor(def.temperatureK);
  light.intensity = sunIntensity(lux, light.color);
  if (light.shadow.mapSize.x !== SUN_SHADOW_MAP_SIZE) {
    light.shadow.mapSize.set(SUN_SHADOW_MAP_SIZE, SUN_SHADOW_MAP_SIZE);
    light.shadow.map?.dispose();
    light.shadow.map = null;
  }
  light.shadow.bias = -0.0008;
  // Game meters: 0.15 m is 4 mm of real surface, enough for the slats' 2 mm-thick edges.
  light.shadow.normalBias = 0.15;
  updateArtSun(sun, time);
}

/** Move the sun to its drifted direction at `time` and refit the shadow camera and aperture. */
export function updateArtSun(sun: ArtSun, time: number): void {
  const dir = driftedSunDirection(sun.def.direction ?? { x: -0.4, y: -1, z: -0.3 }, time);
  const points = sun.window
    ? sunFootprint(sun.window, dir, sun.room)
    : [
        sun.room.min.clone(),
        sun.room.max.clone(),
        new Vector3(sun.room.min.x, sun.room.max.y, sun.room.min.z),
        new Vector3(sun.room.max.x, sun.room.min.y, sun.room.max.z),
        new Vector3(sun.room.min.x, sun.room.min.y, sun.room.max.z),
        new Vector3(sun.room.max.x, sun.room.max.y, sun.room.min.z),
        new Vector3(sun.room.min.x, sun.room.max.y, sun.room.max.z),
        new Vector3(sun.room.max.x, sun.room.min.y, sun.room.min.z),
      ];
  fitSunShadow(sun.light, dir, points);
  if (sun.window) setSunAperture(sun.window, dir);
  else clearSunAperture();
}
