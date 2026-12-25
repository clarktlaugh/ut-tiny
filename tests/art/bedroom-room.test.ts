/**
 * The Kid's Bedroom shell against the grey box (issue #217, docs/ART.md "The room pattern").
 *
 * The shell is the `shell` brushes made real: its slabs' room-side faces must sit on the
 * brush planes within `TOLERANCE` game meters (0.2 m = 5 mm real) so the art lands on the
 * collision the sim proves (floor top at y 0, walls at x ±70 and z ±60, ceiling at 96, the
 * register's duct floor at −6), and the fixtures the lighting rig depends on must be where
 * the `MapDef` says: the paper-shade fixture and its bulb on the ceiling point light, the
 * window and its blinds on the `glass-window` brush in the wall the sun comes through, the
 * door on the `wood-door` brush, the `emissive-nightlight` brush left to the night-light prop,
 * the register grille on the `metal-register` bars. Slot names are `MaterialId`s of known
 * families and the mesh stays under the room-shell budget.
 */
import { describe, expect, it } from 'vitest';
import { KIDS_BEDROOM } from '../../src/maps/kids-bedroom';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, LightDef } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/bedroom/room/', import.meta.url).pathname;
const TOLERANCE = 0.2;
/** Room shell budget (docs/ART.md section 6). */
const MAX_TRIANGLES = 40_000;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;
const S = KIDS_BEDROOM.scale;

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
  const boxes = KIDS_BEDROOM.brushes.filter((b) => b.material === material).map(brushBounds);
  if (!boxes.length) throw new Error(`no ${material} brush in KIDS_BEDROOM`);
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
const shellBrushes = unionBox(
  ...['carpet-floor', 'metal-duct', 'ceiling-drywall', 'wall-paint'].map(brushOf),
);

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
    for (const id of ['carpet-floor', 'wall-paint', 'ceiling-drywall', 'glass-window', 'wood-door'])
      expect(glb.materials).toContain(id);
    // The paper shade is the design's fixture (§7.5).
    expect(glb.materials).toContain('paper-shade');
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

  it("is the Kid's Bedroom at the map scale, modelled at the room origin", () => {
    expect(side.prop).toBe('shell');
    expect(side.map).toBe(KIDS_BEDROOM.name);
    expect(side.scale).toBe(S);
    expect(side.placement).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('shell slabs against the shell brushes', () => {
  it.each(Object.keys(SLABS))('%s: the slab part fills its brush', (name) => {
    sameBox(part(side, name), SLABS[name]!(), name);
  });

  it('puts the floor top at y 0, the walls at x ±70 and z ±60, the ceiling at 96, the duct at −6', () => {
    near(part(side, 'floor').max.y, 0, 'floor top');
    near(part(side, 'wallLeft').max.x, -70, 'left wall face');
    near(part(side, 'wallRight').min.x, 70, 'right wall face');
    near(part(side, 'wallBack').max.z, -60, 'back wall face');
    near(part(side, 'wallFront').min.z, 60, 'front wall face');
    near(part(side, 'ceiling').min.y, 96, 'ceiling');
    // The duct boot: the brush is its floor; its walls rise to the carpet around the register.
    const duct = part(side, 'duct');
    const ductFloor = brushOf('metal-duct');
    sameBox(duct, ductFloor, 'duct', ['x', 'z']);
    near(duct.min.y, ductFloor.min.y, 'duct floor');
    near(duct.max.y, 0, 'duct walls reach the carpet');
  });

  it('keeps the slabs together within the union of the shell brushes', () => {
    const slabs = unionBox(part(side, 'duct'), ...Object.keys(SLABS).map((n) => part(side, n)));
    sameBox(slabs, shellBrushes, 'shell slabs');
  });

  it('keeps the trim inside the room and under the §4 tolerance when it stands proud of a wall', () => {
    const baseboard = part(side, 'baseboard');
    expect(baseboard.min.x).toBeGreaterThanOrEqual(-70 - TOLERANCE);
    expect(baseboard.max.x).toBeLessThanOrEqual(70 + TOLERANCE);
    expect(baseboard.min.z).toBeGreaterThanOrEqual(-60 - TOLERANCE);
    expect(baseboard.max.z).toBeLessThanOrEqual(60 + TOLERANCE);
    near(baseboard.min.y, 0, 'baseboard foot');
    expect(baseboard.max.y).toBeLessThan(5);
  });

  it('lays the register grille flush in the carpet on the metal-register bars', () => {
    const bars = brushOf('metal-register');
    const grille = part(side, 'register');
    // The bars sit on the brushes; the frame's flange laps the carpet by about 12 mm real.
    for (const k of ['x', 'z'] as const) {
      near(grille.min[k], bars.min[k], `register min.${k}`, 0.6);
      near(grille.max[k], bars.max[k], `register max.${k}`, 0.6);
    }
    near(grille.max.y, 0, 'grille flush with the carpet');
    expect(grille.min.y).toBeGreaterThanOrEqual(bars.min.y - 0.5); // the bars' ledge, 6 mm under them
    // The grille sits over the duct, which it must not fill: the slots are the kill volume's mouth.
    const duct = brushOf('metal-duct');
    expect(center(grille, 'x')).toBeCloseTo(center(duct, 'x'), 0);
    expect(center(grille, 'z')).toBeCloseTo(center(duct, 'z'), 0);
  });
});

describe('fixtures the lighting rig and the map depend on', () => {
  const points = KIDS_BEDROOM.lights.filter(
    (l): l is LightDef & { position: NonNullable<LightDef['position']> } =>
      l.kind === 'point' && !!l.position,
  );
  const ceilingLight = points.find((l) => l.position.y >= 80);
  const nightLight = points.find((l) => l.temperatureK <= 2400);
  const sun = KIDS_BEDROOM.lights.find((l) => l.kind === 'directional');

  it('hangs the paper-shade fixture and its bulb on the MapDef ceiling light', () => {
    expect(ceilingLight).toBeDefined();
    const bulb = part(side, 'bulb');
    near(center(bulb, 'x'), ceilingLight!.position.x, 'bulb x', 0.5);
    near(center(bulb, 'z'), ceilingLight!.position.z, 'bulb z', 0.5);
    // The globe is the lower part; its centre is the light. Neck and screw shell rise above.
    expect(bulb.min.y).toBeLessThan(ceilingLight!.position.y);
    expect(bulb.max.y).toBeGreaterThan(ceilingLight!.position.y);
    near(ceilingLight!.position.y - bulb.min.y, 0.03 * S, 'globe radius below the light', 0.5);
    const shade = part(side, 'shade');
    near(center(shade, 'x'), ceilingLight!.position.x, 'shade x', 0.5);
    near(center(shade, 'z'), ceilingLight!.position.z, 'shade z', 0.5);
    expect(shade.min.y).toBeLessThan(bulb.min.y); // the drum and its diffuser enclose the bulb
    expect(shade.max.y).toBeGreaterThan(bulb.max.y - 1);
    expect(shade.max.x - shade.min.x).toBeGreaterThan(bulb.max.x - bulb.min.x);
    expect(part(side, 'fixture').max.y).toBeGreaterThanOrEqual(96 - TOLERANCE);
  });

  it('cuts the window through the back wall on the glass-window brush, the side the sun comes from', () => {
    expect(sun?.direction).toBeDefined();
    // Light travelling toward +z enters through the back (−z) wall.
    expect(sun!.direction!.z).toBeGreaterThan(0);
    const opening = brushOf('glass-window');
    const frame = part(side, 'windowFrame');
    const glass = part(side, 'windowGlass');
    sameBox(frame, opening, 'window frame', ['x', 'y']);
    near(frame.min.z, -61, 'window frame reaches the outside face', 0.5);
    expect(frame.max.z).toBeLessThanOrEqual(-60 + 1.0);
    expect(glass.min.x).toBeGreaterThan(opening.min.x);
    expect(glass.max.x).toBeLessThan(opening.max.x);
    expect(glass.min.y).toBeGreaterThan(opening.min.y);
    expect(glass.max.y).toBeLessThan(opening.max.y);
    expect(glass.min.z).toBeGreaterThanOrEqual(-61);
    expect(glass.max.z).toBeLessThanOrEqual(-60);
    expect(part(side, 'windowTrim').max.y).toBeLessThanOrEqual(opening.min.y + TOLERANCE);
  });

  it('hangs the blinds inside the window opening, just inside the wall, down to the sill', () => {
    const opening = brushOf('glass-window');
    const blinds = part(side, 'blinds');
    expect(blinds.min.x).toBeGreaterThan(opening.min.x);
    expect(blinds.max.x).toBeLessThan(opening.max.x);
    expect(blinds.max.y).toBeLessThan(opening.max.y);
    expect(blinds.max.y).toBeGreaterThan(opening.max.y - 3);
    expect(blinds.min.y).toBeGreaterThan(opening.min.y);
    expect(blinds.min.y).toBeLessThan(opening.min.y + 5);
    expect(blinds.min.z).toBeGreaterThanOrEqual(-60); // in the room, not in the wall
    expect(blinds.max.z).toBeLessThanOrEqual(-60 + 0.1 * S); // within 10 cm of the wall
  });

  it('puts the door on the wood-door brush in the front wall, cased, with its hardware', () => {
    const brush = brushOf('wood-door');
    const door = part(side, 'door');
    sameBox(door, brush, 'door', ['x']);
    near(door.max.y, brush.max.y, 'door top');
    expect(door.min.y).toBeGreaterThanOrEqual(0);
    expect(door.min.y).toBeLessThan(1); // the slab clears the carpet
    near(door.min.z, brush.min.z, 'door face on the brush');
    expect(door.max.z).toBeLessThanOrEqual(61); // the slab sits in a pocket in the wall
    const casing = part(side, 'doorCasing');
    expect(casing.min.x).toBeLessThan(brush.min.x);
    expect(casing.max.x).toBeGreaterThan(brush.max.x);
    expect(casing.max.y).toBeGreaterThan(brush.max.y);
    near(casing.max.z, 60, 'casing on the wall face');
    const hardware = part(side, 'doorHardware');
    expect(hardware.min.x).toBeGreaterThanOrEqual(brush.min.x);
    expect(hardware.max.x).toBeLessThanOrEqual(brush.max.x + 0.5);
    expect(hardware.min.z).toBeLessThan(brush.min.z); // the lever stands into the room
  });

  it('leaves the emissive-nightlight brush to the night-light prop and puts the switch by the door', () => {
    expect(nightLight).toBeDefined();
    const plug = brushOf('emissive-nightlight');
    // P103's night_light.glb carries its own plate there: nothing of the shell but the wall
    // slab may stand in front of the brush, or the two plates fight.
    for (const [name, b] of Object.entries(side.parts)) {
      if (name === 'wallLeft') continue;
      const inFront = b.max.x > -70 + 0.05 && b.min.x < plug.max.x;
      const overlapsYZ =
        b.max.y > plug.min.y &&
        b.min.y < plug.max.y &&
        b.max.z > plug.min.z &&
        b.min.z < plug.max.z;
      expect(inFront && overlapsYZ, `${name} stands at the night-light brush`).toBe(false);
    }
    near(part(side, 'switch').min.z, 60, 'switch on the front wall', 1);
  });
});
