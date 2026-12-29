/**
 * The Home Theater shell against the grey box (issue #234, docs/ART.md "The room pattern").
 *
 * The shell is the `shell` brushes made real: its slabs' room-side faces must sit on the
 * brush planes within `TOLERANCE` game meters (0.2 m = 5 mm real) so the art lands on the
 * collision the sim proves (carpet top at y 0, walls at x ±90 and z ±70, ceiling at 100), and
 * the fixtures the lighting rig depends on must be where the `MapDef` says: the two sconces on
 * the `metal-sconce` brushes with their globes centred on the sconce point lights, the door on
 * the `wood-door` brush in the right wall, no window (the design lists none and the `MapDef`
 * has no `glass-window` brush and no sun), and nothing of the shell on the screen wall's prop
 * brushes, because the screen, whose light is the map's real-time shadow light, is P120's prop.
 * Slot names are `MaterialId`s of known families and the mesh stays under the room-shell budget.
 */
import { describe, expect, it } from 'vitest';
import { HOME_THEATER } from '../../src/maps/home-theater';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, LightDef } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/theater/room/', import.meta.url).pathname;
const TOLERANCE = 0.2;
/** Room shell budget (docs/ART.md section 6). */
const MAX_TRIANGLES = 40_000;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;
const S = HOME_THEATER.scale;
/** The sconce globe (`theater_shell.SCONCE.globe_r`, 2 cm) and the screen light's Cycles radius
 * (`theater_scene.SCREEN_RADIUS`, 0.2 m), in game meters. */
const GLOBE_R = 0.02 * S;
const SCREEN_LIGHT_R = 0.2 * S;

type Axis = 'x' | 'y' | 'z';

/** Axis-aligned game-space bounds of a brush (yaw included), as `lib/brushes.py` computes them. */
function brushBounds(b: Brush): Box3 {
  const { x: sx, y: sy, z: sz } = b.size;
  const hx = sx / 2;
  const hz = b.shape === 'cylinder' ? hx : sz / 2;
  const c = Math.abs(Math.cos(b.yaw ?? 0));
  const s = Math.abs(Math.sin(b.yaw ?? 0));
  const ex = hx * c + hz * s;
  const ez = hx * s + hz * c;
  return {
    min: { x: b.position.x - ex, y: b.position.y - sy / 2, z: b.position.z - ez },
    max: { x: b.position.x + ex, y: b.position.y + sy / 2, z: b.position.z + ez },
  };
}

function brushesOf(material: string): Box3[] {
  const boxes = HOME_THEATER.brushes.filter((b) => b.material === material).map(brushBounds);
  if (!boxes.length) throw new Error(`no ${material} brush in HOME_THEATER`);
  return boxes;
}

const brushOf = (material: string): Box3 => unionBox(...brushesOf(material));

const near = (actual: number, expected: number, what: string, tol = TOLERANCE): void => {
  expect(Math.abs(actual - expected), `${what}: ${actual} vs ${expected}`).toBeLessThanOrEqual(tol);
};

function sameBox(actual: Box3, expected: Box3, what: string, axes: Axis[] = ['x', 'y', 'z']): void {
  for (const k of axes) {
    near(actual.min[k], expected.min[k], `${what} min.${k}`);
    near(actual.max[k], expected.max[k], `${what} max.${k}`);
  }
}

function part(side: PropSidecar, name: string): Box3 {
  const box = side.parts[name];
  if (!box)
    throw new Error(
      `${side.prop}: sidecar has no part ${name} (has ${Object.keys(side.parts).join(', ')})`,
    );
  return box;
}

const center = (b: Box3, k: Axis): number => (b.min[k] + b.max[k]) / 2;

function overlaps(a: Box3, b: Box3, margin = 0): boolean {
  return (['x', 'y', 'z'] as const).every(
    (k) => a.max[k] > b.min[k] + margin && a.min[k] < b.max[k] - margin,
  );
}

/** The four `wall-paint` brushes by the side of the room they close. */
function wallBrush(side: 'back' | 'front' | 'left' | 'right'): Box3 {
  const walls = brushesOf('wall-paint');
  const pick = walls.find((w) => {
    const alongX = w.max.x - w.min.x > w.max.z - w.min.z;
    if (side === 'back') return alongX && w.max.z <= 0;
    if (side === 'front') return alongX && w.min.z >= 0;
    if (side === 'left') return !alongX && w.max.x <= 0;
    return !alongX && w.min.x >= 0;
  });
  if (!pick) throw new Error(`no ${side} wall brush`);
  return pick;
}

const SLABS: Record<string, () => Box3> = {
  floor: () => brushOf('carpet-floor'),
  ceiling: () => brushOf('ceiling-drywall'),
  wallBack: () => wallBrush('back'),
  wallFront: () => wallBrush('front'),
  wallLeft: () => wallBrush('left'),
  wallRight: () => wallBrush('right'),
};

const side = readSidecar(`${DIR}shell.bounds.json`);
const shellBrushes = unionBox(...['carpet-floor', 'ceiling-drywall', 'wall-paint'].map(brushOf));

type PointLight = LightDef & { position: NonNullable<LightDef['position']> };
const points = HOME_THEATER.lights.filter(
  (l): l is PointLight => l.kind === 'point' && !!l.position,
);
const sconceLights = points.filter((l) => l.temperatureK <= 3000 && Math.abs(l.position.x) > 60);
const screenLight = points.find((l) => l.temperatureK >= 6000);

describe('shell.glb', () => {
  it('uses material slot names that are MaterialIds of a known family, as the sidecar lists', async () => {
    const glb = await readGlb(`${DIR}shell.glb`);
    expect(glb.materials.length).toBeGreaterThan(0);
    for (const id of glb.materials) {
      expect(id, `slot ${id}`).toMatch(ID);
      expect(MATERIAL_FAMILIES, `family of ${id}`).toContain(id.split('-')[0]);
    }
    expect(glb.materials).toEqual(side.materials);
    // The ids the grey box uses for the shell, so the material library serves both.
    for (const id of ['carpet-floor', 'wall-paint', 'ceiling-drywall', 'wood-door', 'metal-sconce'])
      expect(glb.materials).toContain(id);
    // The sconce globes are glass over a light; the room has no window, so no window glass.
    expect(glb.materials).toContain('glass-bulb');
    expect(glb.materials).not.toContain('glass-window');
    // The screen wall is P120's `screen`, `speakers` and `console` props, never the shell's.
    for (const id of ['plastic-bezel', 'emissive-screen', 'wood-console', 'wood-speaker'])
      expect(glb.materials).not.toContain(id);
  });

  it(`has at most ${MAX_TRIANGLES} triangles after meshopt and a node per sidecar part`, async () => {
    const glb = await readGlb(`${DIR}shell.glb`);
    expect(glb.triangles).toBeGreaterThan(0);
    expect(glb.triangles).toBeLessThanOrEqual(MAX_TRIANGLES);
    expect(glb.triangles).toBe(side.triangles);
    expect(glb.bytes).toBe(side.glbBytes);
    for (const p of Object.keys(side.parts))
      expect(glb.nodeNames, `node for part ${p}`).toContain(p);
  });

  it('is the Home Theater at the map scale, modelled at the room origin', () => {
    expect(side.prop).toBe('shell');
    expect(side.map).toBe(HOME_THEATER.name);
    expect(side.scale).toBe(S);
    expect(side.placement).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('shell slabs against the shell brushes', () => {
  it.each(Object.keys(SLABS))('%s: the slab part fills its brush', (name) => {
    sameBox(part(side, name), SLABS[name]!(), name);
  });

  it('puts the carpet top at y 0, the walls at x ±90 and z ±70, the ceiling at 100', () => {
    near(part(side, 'floor').max.y, 0, 'carpet top');
    near(part(side, 'wallLeft').max.x, -90, 'left wall face');
    near(part(side, 'wallRight').min.x, 90, 'right wall face');
    near(part(side, 'wallBack').max.z, -70, 'screen wall face');
    near(part(side, 'wallFront').min.z, 70, 'front wall face');
    near(part(side, 'ceiling').min.y, 100, 'ceiling');
  });

  it('keeps the slabs together within the union of the shell brushes', () => {
    const slabs = unionBox(...Object.keys(SLABS).map((n) => part(side, n)));
    sameBox(slabs, shellBrushes, 'shell slabs');
  });

  it('keeps the trim inside the room and under the §4 tolerance when it stands proud of a wall', () => {
    const baseboard = part(side, 'baseboard');
    expect(baseboard.min.x).toBeGreaterThanOrEqual(-90 - TOLERANCE);
    expect(baseboard.max.x).toBeLessThanOrEqual(90 + TOLERANCE);
    expect(baseboard.min.z).toBeGreaterThanOrEqual(-70 - TOLERANCE);
    expect(baseboard.max.z).toBeLessThanOrEqual(70 + TOLERANCE);
    near(baseboard.min.y, 0, 'baseboard foot');
    expect(baseboard.max.y).toBeLessThan(5);
  });

  it('leaves the screen wall and the furniture to the props', () => {
    // Nothing of the shell but the slabs and the baseboard (behind the bench and the subs) may
    // stand where a prop brush is: the screen, the bench, the towers, the subs, the couch, the table.
    const covered = [
      'plastic-bezel',
      'emissive-screen',
      'wood-console',
      'wood-subwoofer',
      'wood-speaker',
      'leather-couch',
      'wood-table',
    ].flatMap(brushesOf);
    const slabs = new Set([...Object.keys(SLABS), 'baseboard']);
    for (const [name, b] of Object.entries(side.parts)) {
      if (slabs.has(name)) continue;
      for (const c of covered)
        expect(overlaps(b, c, TOLERANCE), `${name} stands on a prop brush`).toBe(false);
    }
  });
});

describe('fixtures the lighting rig and the map depend on', () => {
  it('has two dimmed sconce lights and the screen as the first castShadow light, no sun', () => {
    expect(sconceLights).toHaveLength(2);
    expect(screenLight).toBeDefined();
    expect(HOME_THEATER.lights.find((l) => l.castShadow)).toBe(screenLight);
    expect(HOME_THEATER.lights.some((l) => l.kind === 'directional')).toBe(false);
    expect(HOME_THEATER.brushes.some((b) => b.material === 'glass-window')).toBe(false);
    expect(side.parts.windowFrame).toBeUndefined();
    expect(side.parts.windowGlass).toBeUndefined();
  });

  it('stands each sconce body on its metal-sconce brush, flush with its wall', () => {
    const brushes = brushesOf('metal-sconce').sort((a, b) => a.min.x - b.min.x);
    expect(brushes).toHaveLength(2);
    sameBox(part(side, 'sconceLeft'), brushes[0]!, 'left sconce');
    sameBox(part(side, 'sconceRight'), brushes[1]!, 'right sconce');
    near(part(side, 'sconceLeft').min.x, -90, 'left sconce on the wall');
    near(part(side, 'sconceRight').max.x, 90, 'right sconce on the wall');
  });

  it('centres a frosted globe on each MapDef sconce light, in front of its body', () => {
    const bulbs = part(side, 'sconceBulbs');
    const [left, right] = [...sconceLights].sort((a, b) => a.position.x - b.position.x);
    // The part is both globes: its x extremes are the globes' far sides, its y and z their centres.
    near(bulbs.min.x + GLOBE_R, left!.position.x, 'left globe centre x', 0.5);
    near(bulbs.max.x - GLOBE_R, right!.position.x, 'right globe centre x', 0.5);
    for (const l of [left!, right!]) {
      near(center(bulbs, 'y'), l.position.y, 'globe centre y', 0.5);
      near(center(bulbs, 'z'), l.position.z, 'globe centre z', 0.5);
    }
    // In front of the body (the light is 1 m game off the brush face), not inside it.
    expect(bulbs.min.x).toBeGreaterThan(part(side, 'sconceLeft').max.x - GLOBE_R);
    expect(bulbs.max.x).toBeLessThan(part(side, 'sconceRight').min.x + GLOBE_R);
    const sockets = part(side, 'sconceSockets');
    expect(sockets.min.x).toBeLessThan(bulbs.min.x); // the sockets bridge body and globe
    expect(sockets.max.x).toBeGreaterThan(bulbs.max.x);
  });

  it('keeps the screen light in front of the glass with room for its Cycles radius', () => {
    // The screen is P120's prop; the rig puts a 0.2 m point at the MapDef position so the bake's
    // by-place rule (docs/ART.md section 8) finds it. The sphere must stop short of the glass.
    const glass = brushOf('emissive-screen');
    const p = screenLight!.position;
    expect(p.x).toBeGreaterThan(glass.min.x);
    expect(p.x).toBeLessThan(glass.max.x);
    expect(p.y).toBeGreaterThan(glass.min.y);
    expect(p.y).toBeLessThan(glass.max.y);
    expect(p.z - glass.max.z).toBeGreaterThan(SCREEN_LIGHT_R);
  });

  it('puts the door on the wood-door brush in the right wall, cased, with its hardware', () => {
    const brush = brushOf('wood-door');
    const door = part(side, 'door');
    sameBox(door, brush, 'door', ['z']);
    near(door.max.y, brush.max.y, 'door top');
    expect(door.min.y).toBeGreaterThanOrEqual(0);
    expect(door.min.y).toBeLessThan(1); // the slab clears the carpet
    near(door.min.x, brush.min.x, 'door face on the brush');
    expect(door.max.x).toBeLessThanOrEqual(91); // the slab sits in a pocket in the wall
    const casing = part(side, 'doorCasing');
    expect(casing.min.z).toBeLessThan(brush.min.z);
    expect(casing.max.z).toBeGreaterThan(brush.max.z);
    expect(casing.max.y).toBeGreaterThan(brush.max.y);
    near(casing.max.x, 90, 'casing on the wall face');
    const hardware = part(side, 'doorHardware');
    expect(hardware.min.z).toBeGreaterThanOrEqual(brush.min.z);
    expect(hardware.max.z).toBeLessThanOrEqual(brush.max.z + 0.5);
    expect(hardware.min.x).toBeLessThan(brush.min.x); // the lever stands into the room
    near(part(side, 'switch').max.x, 90, 'switch on the right wall', 1);
    // The baseboard stops at the casing.
    const baseboard = part(side, 'baseboard');
    expect(baseboard.max.z).toBeGreaterThan(brush.max.z);
  });
});
