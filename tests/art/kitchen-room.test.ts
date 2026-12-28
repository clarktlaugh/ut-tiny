/**
 * The Kitchen shell against the grey box (issue #226, docs/ART.md "The room pattern").
 *
 * The shell is the `shell` brushes made real: its slabs' room-side faces must sit on the
 * brush planes within `TOLERANCE` game meters (0.2 m = 5 mm real) so the art lands on the
 * collision the sim proves (tile tops at y 0 with the grout lines 0.3 m below them, walls at
 * x ±80 and z ±70, ceiling at 104), and the fixtures the lighting rig depends on must be where
 * the `MapDef` says: the dome fixture and its bulbs on the ceiling point light, the window on
 * the `glass-window` brush in the wall the sun comes through with the stone sill on the
 * `stone-sill` brush under it, the door on the `wood-door` brush, and nothing of the shell on
 * the `tile-backsplash` and `wood-cabinet` brushes P110's `cabinets` prop covers. Slot names
 * are `MaterialId`s of known families and the mesh stays under the room-shell budget.
 */
import { describe, expect, it } from 'vitest';
import { KITCHEN } from '../../src/maps/kitchen';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, LightDef } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/kitchen/room/', import.meta.url).pathname;
const TOLERANCE = 0.2;
/** Room shell budget (docs/ART.md section 6). */
const MAX_TRIANGLES = 40_000;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;
const S = KITCHEN.scale;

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
  const boxes = KITCHEN.brushes.filter((b) => b.material === material).map(brushBounds);
  if (!boxes.length) throw new Error(`no ${material} brush in KITCHEN`);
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
  floor: () => brushOf('tile-grout'),
  tiles: () => brushOf('tile-floor'),
  ceiling: () => brushOf('ceiling-drywall'),
  wallBack: () => wallBrush('back'),
  wallFront: () => wallBrush('front'),
  wallLeft: () => wallBrush('left'),
  wallRight: () => wallBrush('right'),
};

const side = readSidecar(`${DIR}shell.bounds.json`);
const shellBrushes = unionBox(
  ...['tile-grout', 'tile-floor', 'ceiling-drywall', 'wall-paint'].map(brushOf),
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
    for (const id of [
      'tile-floor',
      'tile-grout',
      'wall-paint',
      'ceiling-drywall',
      'glass-window',
      'wood-door',
      'stone-sill',
    ])
      expect(glb.materials).toContain(id);
    // The frosted dome is the glass over the ceiling light (§4: `emissive` is the glass over a light).
    expect(glb.materials).toContain('emissive-dome');
    // The backsplash and the cabinets are the `cabinets` prop's (P110), never the shell's.
    expect(glb.materials).not.toContain('tile-backsplash');
    expect(glb.materials).not.toContain('wood-cabinet');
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

  it('is the Kitchen at the map scale, modelled at the room origin', () => {
    expect(side.prop).toBe('shell');
    expect(side.map).toBe(KITCHEN.name);
    expect(side.scale).toBe(S);
    expect(side.placement).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('shell slabs against the shell brushes', () => {
  it.each(Object.keys(SLABS))('%s: the slab part fills its brush', (name) => {
    sameBox(part(side, name), SLABS[name]!(), name);
  });

  it('puts the tile tops at y 0 over a grout bed 0.3 m lower, the walls at x ±80 and z ±70, the ceiling at 104', () => {
    near(part(side, 'tiles').max.y, 0, 'tile tops');
    near(part(side, 'floor').max.y, brushOf('tile-grout').max.y, 'grout bed top');
    expect(part(side, 'floor').max.y).toBeLessThan(part(side, 'tiles').max.y - 0.25);
    near(part(side, 'wallLeft').max.x, -80, 'left wall face');
    near(part(side, 'wallRight').min.x, 80, 'right wall face');
    near(part(side, 'wallBack').max.z, -70, 'back wall face');
    near(part(side, 'wallFront').min.z, 70, 'front wall face');
    near(part(side, 'ceiling').min.y, 104, 'ceiling');
  });

  it('has one tile per tile-floor brush, each inside its brush', () => {
    // 56 brushes on the 20 m grid; the tiles part is their union within the chamfer.
    expect(brushesOf('tile-floor').length).toBe(56);
    const tiles = part(side, 'tiles');
    sameBox(tiles, brushOf('tile-floor'), 'tiles union');
  });

  it('keeps the slabs together within the union of the shell brushes', () => {
    const slabs = unionBox(...Object.keys(SLABS).map((n) => part(side, n)));
    sameBox(slabs, shellBrushes, 'shell slabs');
  });

  it('keeps the trim inside the room and under the §4 tolerance when it stands proud of a wall', () => {
    const baseboard = part(side, 'baseboard');
    expect(baseboard.min.x).toBeGreaterThanOrEqual(-80 - TOLERANCE);
    expect(baseboard.max.x).toBeLessThanOrEqual(80 + TOLERANCE);
    expect(baseboard.min.z).toBeGreaterThanOrEqual(-70 - TOLERANCE);
    expect(baseboard.max.z).toBeLessThanOrEqual(70 + TOLERANCE);
    near(baseboard.min.y, 0, 'baseboard foot');
    expect(baseboard.max.y).toBeLessThan(5);
  });

  it('leaves the backsplash and the upper cabinets to the cabinets prop', () => {
    // Nothing of the shell but the slabs the cabinets stand on and against (the floor, the
    // walls, the baseboard behind the toe kicks) and the sill, which stands on the backsplash's
    // top edge under the window, may stand where those brushes are.
    const covered = [...brushesOf('tile-backsplash'), ...brushesOf('wood-cabinet')];
    const slabs = new Set([...Object.keys(SLABS), 'sill', 'baseboard']);
    for (const [name, b] of Object.entries(side.parts)) {
      if (slabs.has(name)) continue;
      for (const c of covered)
        expect(overlaps(b, c, TOLERANCE), `${name} stands on a cabinets-prop brush`).toBe(false);
    }
  });
});

describe('fixtures the lighting rig and the map depend on', () => {
  const points = KITCHEN.lights.filter(
    (l): l is LightDef & { position: NonNullable<LightDef['position']> } =>
      l.kind === 'point' && !!l.position,
  );
  const ceilingLight = points.find((l) => l.position.y >= 90);
  const sun = KITCHEN.lights.find((l) => l.kind === 'directional');

  it('hangs the dome fixture and its bulbs on the MapDef ceiling light', () => {
    expect(ceilingLight).toBeDefined();
    const bulbs = part(side, 'bulbs');
    near(center(bulbs, 'x'), ceilingLight!.position.x, 'bulbs x', 0.5);
    near(center(bulbs, 'z'), ceilingLight!.position.z, 'bulbs z', 0.5);
    // The globes' centres are the light; their necks rise into the sockets above.
    expect(bulbs.min.y).toBeLessThan(ceilingLight!.position.y);
    expect(bulbs.max.y).toBeGreaterThan(ceilingLight!.position.y);
    near(ceilingLight!.position.y - bulbs.min.y, 0.023 * S, 'globe radius below the light', 0.5);
    const dome = part(side, 'dome');
    near(center(dome, 'x'), ceilingLight!.position.x, 'dome x', 0.5);
    near(center(dome, 'z'), ceilingLight!.position.z, 'dome z', 0.5);
    expect(dome.min.y).toBeLessThan(bulbs.min.y); // the dome encloses the bulbs
    expect(dome.max.x - dome.min.x).toBeGreaterThan(bulbs.max.x - bulbs.min.x);
    expect(dome.max.y).toBeGreaterThan(104 - 1.5); // flush-mounted: the dome meets the trim ring
    expect(part(side, 'fixture').max.y).toBeGreaterThanOrEqual(104 - TOLERANCE);
  });

  it('cuts the window through the back wall on the glass-window brush, the side the sun comes from', () => {
    expect(sun?.direction).toBeDefined();
    // Light travelling toward +z enters through the back (−z) wall.
    expect(sun!.direction!.z).toBeGreaterThan(0);
    const opening = brushOf('glass-window');
    const frame = part(side, 'windowFrame');
    const glass = part(side, 'windowGlass');
    sameBox(frame, opening, 'window frame', ['x', 'y']);
    near(frame.min.z, -71, 'window frame reaches the outside face', 0.5);
    expect(frame.max.z).toBeLessThanOrEqual(-70 + 1.0);
    expect(glass.min.x).toBeGreaterThan(opening.min.x);
    expect(glass.max.x).toBeLessThan(opening.max.x);
    expect(glass.min.y).toBeGreaterThan(opening.min.y);
    expect(glass.max.y).toBeLessThan(opening.max.y);
    expect(glass.min.z).toBeGreaterThanOrEqual(-71);
    expect(glass.max.z).toBeLessThanOrEqual(-70);
  });

  it('lays the stone sill on the stone-sill brush under the window, out to the wall', () => {
    const brush = brushOf('stone-sill');
    const sill = part(side, 'sill');
    sameBox(sill, brush, 'sill', ['x', 'y', 'z']);
    near(sill.max.y, brushOf('glass-window').min.y, 'sill top meets the opening');
  });

  it('puts the door on the wood-door brush in the front wall, cased, with its hardware', () => {
    const brush = brushOf('wood-door');
    const door = part(side, 'door');
    sameBox(door, brush, 'door', ['x']);
    near(door.max.y, brush.max.y, 'door top');
    expect(door.min.y).toBeGreaterThanOrEqual(0);
    expect(door.min.y).toBeLessThan(1); // the slab clears the tiles
    near(door.min.z, brush.min.z, 'door face on the brush');
    expect(door.max.z).toBeLessThanOrEqual(71); // the slab sits in a pocket in the wall
    const casing = part(side, 'doorCasing');
    expect(casing.min.x).toBeLessThan(brush.min.x);
    expect(casing.max.x).toBeGreaterThan(brush.max.x);
    expect(casing.max.y).toBeGreaterThan(brush.max.y);
    near(casing.max.z, 70, 'casing on the wall face');
    const hardware = part(side, 'doorHardware');
    expect(hardware.min.x).toBeGreaterThanOrEqual(brush.min.x);
    expect(hardware.max.x).toBeLessThanOrEqual(brush.max.x + 0.5);
    expect(hardware.min.z).toBeLessThan(brush.min.z); // the lever stands into the room
    near(part(side, 'switch').min.z, 70, 'switch on the front wall', 1);
  });
});
