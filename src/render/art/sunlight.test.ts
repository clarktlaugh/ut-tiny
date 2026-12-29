import { describe, expect, it } from 'vitest';
import { Box3, DirectionalLight, ShaderChunk, Vector3 } from 'three';
import { KIDS_BEDROOM } from '../../maps/kids-bedroom';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { kelvinToColor } from '../scene/materials';
import { luminance } from './lightmapped';
import { probeLitLightsChunk, sunMaskedChunk } from './probes';
import {
  SUN_APERTURE_MARKER,
  SUN_PARS,
  SUN_UNIFORMS,
  apertureAt,
  clearSunAperture,
  setSunAperture,
} from './sunAperture';
import {
  SUN_DRIFT_DEGREES,
  SUN_DRIFT_PERIOD,
  driftedSunDirection,
  exitPoint,
  findSunWindow,
  fitSunShadow,
  sunFootprint,
  sunIntensity,
  windowCorners,
} from './sunlight';

const sunDef = KIDS_BEDROOM.lights.find((l) => l.kind === 'directional')!;
const sunDir = new Vector3(
  sunDef.direction!.x,
  sunDef.direction!.y,
  sunDef.direction!.z,
).normalize();
const room = new Box3(new Vector3(-70, 0, -60), new Vector3(70, 96, 60));

describe('the sun as the real-time light (P160)', () => {
  it("is the bedroom's first castShadow light; the fixture bakes", () => {
    const first = KIDS_BEDROOM.lights.find((l) => l.castShadow);
    expect(first?.kind).toBe('directional');
    const fixture = KIDS_BEDROOM.lights.find((l) => l.kind === 'point' && l.position!.y >= 80);
    expect(fixture?.castShadow).toBe(false);
    // The laundry is unchanged: its bulb comes first and casts.
    expect(LAUNDRY_ROOM.lights.find((l) => l.castShadow)?.kind).toBe('point');
  });

  it('finds the window the sun enters by: the glass on the back wall, its room face', () => {
    const w = findSunWindow(KIDS_BEDROOM, sunDef.direction!)!;
    expect(w).not.toBeNull();
    expect(w.origin.toArray()).toEqual([-14, 36, -60]);
    expect(w.u.toArray()).toEqual([40, 0, 0]);
    expect(w.v.toArray()).toEqual([0, 40, 0]);
    // A sun travelling away from the wall finds no window there.
    expect(findSunWindow(KIDS_BEDROOM, { x: 0, y: -1, z: -1 })).toBeNull();
    expect(findSunWindow({ brushes: [] }, sunDef.direction!)).toBeNull();
  });

  it('traces the footprint to the carpet and the left wall, and onto the bed plateau', () => {
    const w = findSunWindow(KIDS_BEDROOM, sunDef.direction!)!;
    const pts = sunFootprint(w, sunDir, room);
    expect(pts).toHaveLength(8);
    const exits = pts.filter((_, i) => i % 2 === 1);
    // Three corners reach the carpet, the top-left one the left wall (bedroom_scene.sun_footprint).
    expect(exits.filter((p) => Math.abs(p.y) < 1e-6)).toHaveLength(3);
    expect(exits.some((p) => Math.abs(p.x + 70) < 1e-6)).toBe(true);
    const bottomLeft = exitPoint(windowCorners(w)[0]!, sunDir, room)!;
    expect(bottomLeft.x).toBeCloseTo(-46.7, 1);
    expect(bottomLeft.z).toBeCloseTo(-17.5, 1);
    // The bed plateau (22 m, x -70..-31, z -60..16) is in the beam: §7.5 wants bars on the duvet.
    expect(apertureAt(new Vector3(-40, 22, -10), w, sunDir)).toBe(true);
    expect(apertureAt(new Vector3(-55, 22, 0), w, sunDir)).toBe(true);
    // Behind the wall, or beside the beam, nothing.
    expect(apertureAt(new Vector3(0, 50, -70), w, sunDir)).toBe(false);
    expect(apertureAt(new Vector3(50, 0, 0), w, sunDir)).toBe(false);
  });

  it('fits an orthographic shadow camera round the footprint', () => {
    const w = findSunWindow(KIDS_BEDROOM, sunDef.direction!)!;
    const pts = sunFootprint(w, sunDir, room);
    const light = new DirectionalLight();
    fitSunShadow(light, sunDir, pts);
    const dir = light.target.position.clone().sub(light.position).normalize();
    expect(dir.angleTo(sunDir)).toBeLessThan(1e-6);
    const cam = light.shadow.camera;
    cam.position.copy(light.position);
    cam.lookAt(light.target.position);
    cam.updateMatrixWorld();
    for (const p of pts) {
      const ndc = p.clone().project(cam);
      for (const c of [ndc.x, ndc.y, ndc.z]) expect(Math.abs(c)).toBeLessThan(1);
    }
    // Footprint-sized, not room-sized: the beam's section is the window seen along the sun.
    expect(cam.right - cam.left).toBeLessThan(60);
    expect(cam.top - cam.bottom).toBeLessThan(60);
  });

  it('drifts ±1° about the MapDef direction over four minutes, about ±2.6 m on the carpet', () => {
    const base = sunDef.direction!;
    expect(driftedSunDirection(base, 0).angleTo(sunDir)).toBeLessThan(1e-9);
    const quarter = driftedSunDirection(base, SUN_DRIFT_PERIOD / 4);
    expect((quarter.angleTo(sunDir) * 180) / Math.PI).toBeCloseTo(SUN_DRIFT_DEGREES, 2);
    expect(quarter.y).toBeCloseTo(sunDir.y, 9); // elevation kept: the bars slide sideways
    expect(driftedSunDirection(base, SUN_DRIFT_PERIOD).angleTo(sunDir)).toBeLessThan(1e-9);
    // The top of the window to the carpet is ~137 m along the ray: 1° walks the bar ~2.4 m.
    const w = findSunWindow(KIDS_BEDROOM, base)!;
    const top = windowCorners(w)[3]!;
    const a = exitPoint(
      top,
      sunDir,
      new Box3(new Vector3(-500, 0, -60), new Vector3(500, 96, 500)),
    )!;
    const b = exitPoint(
      top,
      quarter,
      new Box3(new Vector3(-500, 0, -60), new Vector3(500, 96, 500)),
    )!;
    expect(a.distanceTo(b)).toBeGreaterThan(2);
    expect(a.distanceTo(b)).toBeLessThan(3);
  });

  it("drives the sun at the bake's illuminance: lux / 683 over the colour's luminance", () => {
    const color = kelvinToColor(5500);
    expect(sunIntensity(700, color)).toBeCloseTo(700 / 683 / luminance(color), 9);
  });

  it('masks the directional term of probe-lit and static shaders by the aperture uniforms', () => {
    expect(ShaderChunk.lights_fragment_begin.split(SUN_APERTURE_MARKER)).toHaveLength(2);
    const probe = probeLitLightsChunk(sunMaskedChunk(ShaderChunk.lights_fragment_begin));
    expect(probe).toContain('directLight.color *= utSunAperture( geometryPosition );');
    expect(() => sunMaskedChunk('nothing')).toThrow(/aperture/);
    expect(SUN_PARS).toContain('float utSunAperture( const in vec3 viewPosition )');
    const w = findSunWindow(KIDS_BEDROOM, sunDef.direction!)!;
    setSunAperture(w, sunDir);
    expect(SUN_UNIFORMS.utSunOn.value).toBe(1);
    expect(SUN_UNIFORMS.utSunWinU.value.toArray()).toEqual([40, 0, 0]);
    expect(SUN_UNIFORMS.utSunSoft.value.x).toBeCloseTo(0.6 / 40, 9);
    clearSunAperture();
    expect(SUN_UNIFORMS.utSunOn.value).toBe(0);
  });
});
