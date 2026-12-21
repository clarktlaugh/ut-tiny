/**
 * The laundry room shell against the grey box (issue #142, docs/ART.md "The room pattern").
 *
 * The shell is the six `shell` brushes made real: its slabs' room-side faces must sit on
 * the brush planes within `TOLERANCE` game meters (0.2 m = 5 mm real) so the art lands on
 * the collision the sim proves (floor top at y 0, walls at x ±60 and z ±50, ceiling at
 * 96), and the fixtures the lighting rig depends on must be where the `MapDef` says: the
 * bulb globe on the point light, the window slit above the shelf on the wall the sun
 * comes through, the door jamb around the `wood-door` brush, the vent duct behind the
 * `metal-vent` plate. Slot names are `MaterialId`s of known families and the mesh stays
 * under the room-shell budget.
 */
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../src/maps/laundry-room';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, LightDef } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/laundry/room/', import.meta.url).pathname;
const TOLERANCE = 0.2;
/** Room shell budget (docs/ART.md section 6). */
const MAX_TRIANGLES = 40_000;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;

const SHELL_MATERIALS = [
  'floor-concrete',
  'ceiling-drywall',
  'wall-back',
  'wall-front',
  'wall-left',
  'wall-right',
] as const;

/** Sidecar part that stands for each shell brush. */
const PART_OF: Record<(typeof SHELL_MATERIALS)[number], string> = {
  'floor-concrete': 'floor',
  'ceiling-drywall': 'ceiling',
  'wall-back': 'wallBack',
  'wall-front': 'wallFront',
  'wall-left': 'wallLeft',
  'wall-right': 'wallRight',
};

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

function brushOf(material: string): Box3 {
  const boxes = LAUNDRY_ROOM.brushes.filter((b) => b.material === material).map(brushBounds);
  if (!boxes.length) throw new Error(`no ${material} brush in LAUNDRY_ROOM`);
  return unionBox(...boxes);
}

const near = (actual: number, expected: number, what: string, tol = TOLERANCE): void => {
  expect(Math.abs(actual - expected), `${what}: ${actual} vs ${expected}`).toBeLessThanOrEqual(tol);
};

function sameBox(
  actual: Box3,
  expected: Box3,
  what: string,
  axes: ('x' | 'y' | 'z')[] = ['x', 'y', 'z'],
): void {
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

const center = (b: Box3, k: 'x' | 'y' | 'z'): number => (b.min[k] + b.max[k]) / 2;

const side = readSidecar(`${DIR}shell.bounds.json`);
const shellBrushes = unionBox(...SHELL_MATERIALS.map(brushOf));

describe('shell.glb', () => {
  it('uses material slot names that are MaterialIds of a known family, as the sidecar lists', async () => {
    const glb = await readGlb(`${DIR}shell.glb`);
    expect(glb.materials.length).toBeGreaterThan(0);
    for (const id of glb.materials) {
      expect(id, `slot ${id}`).toMatch(ID);
      expect(MATERIAL_FAMILIES, `family of ${id}`).toContain(id.split('-')[0]);
    }
    expect(glb.materials).toEqual(side.materials);
    // The per-wall ids the grey box uses, so the material library serves both.
    for (const id of ['wall-back', 'wall-front', 'wall-left', 'wall-right', 'ceiling-drywall'])
      expect(glb.materials).toContain(id);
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

  it('is the laundry room at the map scale, modelled at the room origin', () => {
    expect(side.prop).toBe('shell');
    expect(side.map).toBe(LAUNDRY_ROOM.name);
    expect(side.scale).toBe(LAUNDRY_ROOM.scale);
    expect(side.placement).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('shell slabs against the shell brushes', () => {
  it.each(SHELL_MATERIALS)('%s: the slab part fills its brush', (material) => {
    sameBox(part(side, PART_OF[material]), brushOf(material), PART_OF[material]);
  });

  it('puts the floor top at y 0, the walls at x ±60 and z ±50 and the ceiling at 96', () => {
    near(part(side, 'floor').max.y, 0, 'floor top');
    near(part(side, 'wallLeft').max.x, -60, 'left wall face');
    near(part(side, 'wallRight').min.x, 60, 'right wall face');
    near(part(side, 'wallBack').max.z, -50, 'back wall face');
    near(part(side, 'wallFront').min.z, 50, 'front wall face');
    near(part(side, 'ceiling').min.y, 96, 'ceiling');
  });

  it('keeps the slabs together within the union of the shell brushes', () => {
    const slabs = unionBox(...SHELL_MATERIALS.map((m) => part(side, PART_OF[m])));
    sameBox(slabs, shellBrushes, 'shell slabs');
  });

  it('keeps the trim inside the room and under the §4 tolerance when it stands proud of a wall', () => {
    // The baseboard is render-only and stands off the collision wall; keep it thin.
    const baseboard = part(side, 'baseboard');
    expect(baseboard.min.x).toBeGreaterThanOrEqual(-60 - TOLERANCE);
    expect(baseboard.max.x).toBeLessThanOrEqual(60 + TOLERANCE);
    expect(baseboard.min.z).toBeGreaterThanOrEqual(-50 - TOLERANCE);
    expect(baseboard.max.z).toBeLessThanOrEqual(50 + TOLERANCE);
    near(baseboard.min.y, 0, 'baseboard foot');
    expect(baseboard.max.y).toBeLessThan(5);
  });
});

describe('fixtures the lighting rig and the map depend on', () => {
  const bulbLight = LAUNDRY_ROOM.lights.find(
    (l): l is LightDef & { position: NonNullable<LightDef['position']> } =>
      l.kind === 'point' && !!l.position,
  );
  const sun = LAUNDRY_ROOM.lights.find((l) => l.kind === 'directional');

  it('hangs the bulb globe on the MapDef point light', () => {
    expect(bulbLight).toBeDefined();
    const bulb = part(side, 'bulb');
    near(center(bulb, 'x'), bulbLight!.position.x, 'bulb x', 0.5);
    near(center(bulb, 'z'), bulbLight!.position.z, 'bulb z', 0.5);
    // The globe is the lower part; its centre is the light. Neck and screw shell rise above.
    expect(bulb.min.y).toBeLessThan(bulbLight!.position.y);
    expect(bulb.max.y).toBeGreaterThan(bulbLight!.position.y);
    near(
      bulbLight!.position.y - bulb.min.y,
      0.03 * LAUNDRY_ROOM.scale,
      'globe radius below the light',
      0.5,
    );
    expect(part(side, 'fixture').max.y).toBeGreaterThanOrEqual(96 - TOLERANCE);
  });

  it('cuts the window slit through the back wall, above the shelf, on the side the sun comes from', () => {
    expect(sun?.direction).toBeDefined();
    // Light travelling toward +z enters through the back (−z) wall.
    expect(sun!.direction!.z).toBeGreaterThan(0);
    const frame = part(side, 'windowFrame');
    const glass = part(side, 'windowGlass');
    const shelf = brushOf('wood-shelf');
    near(frame.min.z, -51, 'window frame reaches the outside face', 0.5);
    expect(frame.max.z).toBeLessThanOrEqual(-50 + 1.0);
    expect(glass.min.y).toBeGreaterThan(shelf.max.y + 2);
    expect(glass.max.y).toBeLessThan(96 - 2);
    expect(glass.min.x).toBeGreaterThan(shelf.min.x);
    expect(glass.max.x).toBeLessThan(shelf.max.x);
    expect(glass.min.z).toBeGreaterThanOrEqual(-51);
    expect(glass.max.z).toBeLessThanOrEqual(-50);
    expect(glass.max.y - glass.min.y).toBeLessThan(frame.max.y - frame.min.y);
  });

  it('lines the door opening of the right wall with a jamb around the wood-door brush', () => {
    const door = brushOf('wood-door');
    const jamb = part(side, 'doorJamb');
    expect(jamb.min.x).toBeGreaterThanOrEqual(60 - TOLERANCE);
    expect(jamb.max.x).toBeLessThanOrEqual(61);
    expect(jamb.min.z).toBeLessThan(door.min.z);
    expect(jamb.max.z).toBeGreaterThan(door.max.z);
    expect(jamb.max.y).toBeGreaterThan(door.max.y);
    near(jamb.min.y, door.min.y, 'jamb foot');
    expect(jamb.min.z).toBeGreaterThan(door.min.z - 1.5);
    expect(jamb.max.z).toBeLessThan(door.max.z + 1.5);
  });

  it('runs the dryer duct through the back wall behind the metal-vent plate and caps it outside', () => {
    const vent = brushOf('metal-vent');
    const duct = part(side, 'ventDuct');
    const hood = part(side, 'ventHood');
    expect(center(duct, 'x')).toBeGreaterThan(vent.min.x);
    expect(center(duct, 'x')).toBeLessThan(vent.max.x);
    expect(center(duct, 'y')).toBeGreaterThan(vent.min.y);
    expect(center(duct, 'y')).toBeLessThan(vent.max.y);
    expect(duct.max.z).toBeGreaterThan(-51); // the collar inside the room
    expect(duct.min.z).toBeLessThan(-51); // through the wall
    expect(hood.max.z).toBeLessThanOrEqual(-51); // outside, so no daylight leaks in
    expect(hood.min.x).toBeLessThan(duct.min.x);
    expect(hood.max.x).toBeGreaterThan(duct.max.x);
  });

  it('puts the hookups and outlets on the back wall behind the machines', () => {
    const washer = brushOf('enamel-washer');
    for (const name of ['hookupBox', 'hookupValves', 'standpipe', 'outlets']) {
      const box = part(side, name);
      expect(box.max.z, `${name} stays behind the machines`).toBeLessThan(washer.min.z);
      expect(box.min.z, `${name} starts in the back wall`).toBeGreaterThanOrEqual(-51);
    }
    const hookups = part(side, 'hookupValves');
    expect(hookups.min.x).toBeGreaterThan(washer.min.x);
    expect(hookups.max.x).toBeLessThan(washer.max.x);
    near(part(side, 'switch').min.z, 50, 'switch on the front wall', 0.5);
  });
});
