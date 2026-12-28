/**
 * Kitchen props batch 3 against the grey box (issue #225, docs/ART.md "The prop pattern").
 *
 * The table, its three chairs (east with the cushion and the rung, north with the booster, the
 * knocked-over ladder-back as the 42° ramp of route R12) and the place mat; the floor props by
 * the table (the kibble bag, the dog bowl and its water, the kibble heaps, the juice spill and
 * paper towels). Collision stays on the brushes, so every walkable surface, gap and ledge sits
 * on its brush within `TOLERANCE` game meters (0.2 m = 5 mm real). Bounds come from the
 * sidecars; planes are checked on the GLB vertices.
 */
import { describe, expect, it } from 'vitest';
import { KITCHEN } from '../../src/maps/kitchen';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, Vec3 } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/kitchen/props/', import.meta.url).pathname;
const TOLERANCE = 0.2;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;
const BUDGET = 30_000;
/** A pawn's head (standing height plus a jump) under which nothing render-only hangs. */
const HEADROOM = 3.6;

/** Each prop and the brush materials it replaces. */
const GROUPS: Record<string, string[]> = {
  table: ['wood-table', 'wood-chair', 'fabric-cushion', 'plastic-booster'],
  floor_props: ['paper-kibblebag', 'steel-dogbowl', 'food-kibble', 'food-juice'],
};
const PROPS = Object.keys(GROUPS);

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

const brushesOf = (...materials: string[]): Brush[] =>
  KITCHEN.brushes.filter((b) => materials.includes(b.material));
const boxesOf = (...materials: string[]): Box3[] => brushesOf(...materials).map(brushBounds);
const only = (material: string): Box3 => {
  const found = boxesOf(material);
  expect(found, `one ${material} brush`).toHaveLength(1);
  return found[0]!;
};
const topOf = (b: Box3): number => b.max.y;
const isIn = (b: Box3, o: Box3): boolean =>
  b.min.x >= o.min.x - 1e-6 &&
  b.max.x <= o.max.x + 1e-6 &&
  b.min.z >= o.min.z - 1e-6 &&
  b.max.z <= o.max.z + 1e-6;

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

function within(inner: Box3, outer: Box3, what: string, tol = TOLERANCE): void {
  for (const k of ['x', 'y', 'z'] as const) {
    expect(inner.min[k], `${what} min.${k}`).toBeGreaterThanOrEqual(outer.min[k] - tol);
    expect(inner.max[k], `${what} max.${k}`).toBeLessThanOrEqual(outer.max[k] + tol);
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

const sidecar = (name: string): PropSidecar => readSidecar(`${DIR}${name}.bounds.json`);

const cache = new Map<string, Promise<Map<string, Vec3[]>>>();

/** Placed game-space vertices of a prop GLB, by node name. */
function vertices(name: string): Promise<Map<string, Vec3[]>> {
  let hit = cache.get(name);
  if (!hit) {
    hit = (async () => {
      const side = sidecar(name);
      const glb = await readGlb(`${DIR}${name}.glb`);
      const out = new Map<string, Vec3[]>();
      const e: number[] = [];
      for (const node of glb.document.getRoot().listNodes()) {
        const m = node.getWorldMatrix();
        const pts: Vec3[] = [];
        for (const prim of node.getMesh()?.listPrimitives() ?? []) {
          const pos = prim.getAttribute('POSITION');
          if (!pos) continue;
          for (let i = 0; i < pos.getCount(); i++) {
            pos.getElement(i, e);
            const [x, y, z] = [e[0]!, e[1]!, e[2]!];
            pts.push({
              x: m[0] * x + m[4] * y + m[8] * z + m[12] + side.placement.x,
              y: m[1] * x + m[5] * y + m[9] * z + m[13] + side.placement.y,
              z: m[2] * x + m[6] * y + m[10] * z + m[14] + side.placement.z,
            });
          }
        }
        out.set(node.getName(), pts);
      }
      return out;
    })();
    cache.set(name, hit);
  }
  return hit;
}

async function nodePoints(prop: string, node: string): Promise<Vec3[]> {
  const pts = (await vertices(prop)).get(node);
  if (!pts?.length) throw new Error(`${prop}: no vertices for node ${node}`);
  return pts;
}

/** Inside a box's footprint (x, z) grown by `grow` (negative shrinks). */
const inXZ = (p: Vec3, b: Box3, grow = 0): boolean =>
  p.x >= b.min.x - grow && p.x <= b.max.x + grow && p.z >= b.min.z - grow && p.z <= b.max.z + grow;

/** The highest vertex over a footprint. */
function highest(pts: Vec3[], b: Box3, grow = 0): number {
  return Math.max(...pts.filter((p) => inXZ(p, b, grow)).map((p) => p.y));
}

/** Vertices on a top plane at `y` (within the tolerance) over a footprint: the plane's extent. */
function planeExtent(pts: Vec3[], b: Box3, y: number, grow = 0.3): Box3 | null {
  const on = pts.filter((p) => inXZ(p, b, grow) && Math.abs(p.y - y) <= TOLERANCE);
  return on.length ? unionBox(...on.map((p) => ({ min: p, max: p }))) : null;
}

/** The top plane over a brush reaches its edges and nothing rises above it. */
async function topPlane(prop: string, node: string, b: Box3, what: string): Promise<void> {
  const pts = await nodePoints(prop, node);
  near(highest(pts, b, -0.05), topOf(b), `${what} top`);
  const ext = planeExtent(pts, b, topOf(b), 0.05);
  expect(ext, `${what} top plane`).not.toBeNull();
  sameBox(ext!, b, `${what} top plane`, ['x', 'z']);
}

describe.each(PROPS)('%s.glb', (name) => {
  const side = sidecar(name);

  it('uses material slot names that are MaterialIds of a known family', async () => {
    const glb = await readGlb(`${DIR}${name}.glb`);
    expect(glb.materials.length).toBeGreaterThan(0);
    for (const id of glb.materials) {
      expect(id, `slot ${id}`).toMatch(ID);
      expect(MATERIAL_FAMILIES, `family of ${id}`).toContain(id.split('-')[0]);
    }
    expect(glb.materials).toEqual(side.materials);
  });

  it('stays in its triangle budget after meshopt and has a node per sidecar part', async () => {
    const glb = await readGlb(`${DIR}${name}.glb`);
    expect(glb.triangles).toBeGreaterThan(0);
    expect(glb.triangles).toBeLessThanOrEqual(BUDGET);
    expect(glb.triangles).toBe(side.triangles);
    expect(glb.bytes).toBe(side.glbBytes);
    for (const p of Object.keys(side.parts))
      expect(glb.nodeNames, `node for part ${p}`).toContain(p);
  });

  it('is placed in the Kitchen at the map scale, within its brush group', () => {
    expect(side.map).toBe(KITCHEN.name);
    expect(side.scale).toBe(KITCHEN.scale);
    within(side.bounds, unionBox(...boxesOf(...GROUPS[name]!)), 'prop bounds');
    expect(side.bounds.min.y).toBeGreaterThanOrEqual(-TOLERANCE);
  });
});

describe('table against the table, chair, cushion and booster brushes', () => {
  const side = sidecar('table');
  const tableBoxes = boxesOf('wood-table');
  const slab = tableBoxes.find((b) => b.max.y - b.min.y < 3)!;
  const legs = brushesOf('wood-table').filter((b) => b.shape === 'cylinder');
  const chairs = brushesOf('wood-chair');
  const ramp = chairs.find((b) => b.shape === 'ramp')!;
  const boxes = chairs.filter((b) => b.shape !== 'ramp').map(brushBounds);
  const eastArea: Box3 = { min: { x: 44, y: 0, z: 16 }, max: { x: 62, y: 30, z: 32 } };
  const northArea: Box3 = { min: { x: 12, y: 0, z: 6 }, max: { x: 28, y: 30, z: 22 } };
  const east = boxes.filter((b) => isIn(b, eastArea));
  const north = boxes.filter((b) => isIn(b, northArea));
  const rung = east.find((b) => b.max.y - b.min.y <= 1)!;
  const eastRail = east.find((b) => b.max.y === 30)!;
  const northRail = north.find((b) => b.max.y === 30)!;
  // The ramp: from its foot on the tiles up to the table's west edge, rising toward +x.
  const rb = brushBounds(ramp);
  const rampY = (x: number): number =>
    (topOf(rb) * Math.min(Math.max(x - rb.min.x, 0), rb.max.x - rb.min.x)) / (rb.max.x - rb.min.x);

  it('finds the brushes it models', () => {
    expect(legs).toHaveLength(4);
    expect(east).toHaveLength(7);
    expect(north).toHaveLength(6);
    expect(boxes).toHaveLength(east.length + north.length);
    expect(rung).toBeDefined();
    expect(eastRail).toBeDefined();
    expect(northRail).toBeDefined();
    near(rb.max.x, slab.min.x, 'ramp meets the table edge');
  });

  it('lays the top on the slab: the 30 m plateau to its edges', async () => {
    sameBox(part(side, 'tableTop'), slab, 'table top');
    await topPlane('table', 'tableTop', slab, 'table');
  });

  it('turns the legs inside their cylinders and keeps the apron over a pawn’s head', async () => {
    const pts = await nodePoints('table', 'tableBase');
    for (const p of pts) {
      expect(p.y, 'base under the top').toBeLessThanOrEqual(slab.min.y + 1e-3);
      if (p.y >= slab.min.y - 3.2) continue; // the apron and the leg blocks
      const d = Math.min(
        ...legs.map((l) => Math.hypot(p.x - l.position.x, p.z - l.position.z) - l.size.x / 2),
      );
      expect(d, `leg vertex ${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`).toBeLessThan(
        TOLERANCE,
      );
    }
    expect(slab.min.y - 3.2).toBeGreaterThan(HEADROOM);
  });

  it('lays the place mat flat on the top, inside its edges', () => {
    const mat = part(side, 'placeMat');
    for (const k of ['x', 'z'] as const) {
      expect(mat.min[k]).toBeGreaterThanOrEqual(slab.min[k]);
      expect(mat.max[k]).toBeLessThanOrEqual(slab.max[k]);
    }
    near(mat.min.y, topOf(slab), 'mat underside');
    near(mat.max.y, topOf(slab), 'mat top');
  });

  it('keeps the east chair on its brushes: the back rail’s 30 m top, the rung’s 10 m step', async () => {
    within(part(side, 'chairEast'), unionBox(...east), 'east chair');
    await topPlane('table', 'chairEast', eastRail, 'east back rail');
    sameBox(part(side, 'chairEastRung'), rung, 'rung');
    await topPlane('table', 'chairEastRung', rung, 'rung');
    // Nothing of the frame rises over the cushion's footprint above the seat.
    const seatTop = Math.max(...east.filter((b) => b.max.y === 18).map(topOf));
    const cushion = only('fabric-cushion');
    const frame = await nodePoints('table', 'chairEast');
    expect(highest(frame, cushion, -0.5)).toBeLessThanOrEqual(seatTop + TOLERANCE);
  });

  it('ties the cushion on the seat, its top the 20 m step', async () => {
    const cushion = only('fabric-cushion');
    await topPlane('table', 'cushion', cushion, 'cushion');
    // The ties loop round the back posts and hang down beside the seat board.
    const seat = east.find((b) => b.max.y === 18 && b.max.x - b.min.x > 10)!;
    within(part(side, 'cushion'), unionBox(cushion, eastRail, seat), 'cushion and ties');
  });

  it('pushes the north chair in on its brushes, the booster inside its brush', async () => {
    within(part(side, 'chairNorth'), unionBox(...north), 'north chair');
    await topPlane('table', 'chairNorth', northRail, 'north back rail');
    const booster = only('plastic-booster');
    within(part(side, 'booster'), booster, 'booster');
    expect(part(side, 'booster').max.y).toBeLessThanOrEqual(topOf(booster) + 1e-3);
  });

  it('lays the fallen ladder-back on the 42° ramp plane from the tiles to the table edge', async () => {
    const pts = await nodePoints('table', 'fallenChair');
    for (const p of pts) {
      expect(p.y, `above the ramp at x ${p.x.toFixed(1)}`).toBeLessThanOrEqual(
        rampY(p.x) + TOLERANCE,
      );
      expect(p.y).toBeGreaterThanOrEqual(-0.01);
    }
    const on = pts.filter((p) => Math.abs(p.y - rampY(p.x)) <= TOLERANCE);
    const ext = unionBox(...on.map((p) => ({ min: p, max: p })));
    sameBox(ext, rb, 'ramp face', ['x', 'z']);
    // The face is walkable all the way: the rails, slats and stretchers across it (the posts
    // have vertices only at their ends) leave no gap along the slope wider than 4 m (10 cm real).
    const run = rb.max.x - rb.min.x;
    const len = Math.hypot(run, topOf(rb));
    const along = (p: Vec3): number => ((p.x - rb.min.x) / run) * len;
    const ss = [0, ...on.map(along), len].sort((a, b) => a - b);
    const gap = Math.max(...ss.slice(1).map((v, i) => v - ss[i]!));
    expect(gap, 'widest gap along the ramp').toBeLessThanOrEqual(4.0 + TOLERANCE);
  });

  it('hangs the seat and front legs under the ramp and the table top, over a pawn’s head', async () => {
    const pts = await nodePoints('table', 'fallenChairUnder');
    for (const p of pts) {
      expect(p.y, 'over the tiles').toBeGreaterThanOrEqual(-0.01);
      if (p.x <= rb.max.x)
        expect(p.y, `under the ramp at x ${p.x.toFixed(1)}`).toBeLessThanOrEqual(rampY(p.x));
      else {
        expect(p.y, 'under the table top').toBeLessThanOrEqual(slab.min.y);
        expect(p.y, 'over a pawn under the table').toBeGreaterThan(HEADROOM);
      }
      expect(p.z).toBeGreaterThanOrEqual(rb.min.z);
      expect(p.z).toBeLessThanOrEqual(rb.max.z);
    }
  });
});

describe('floor props against the kibble bag, dog bowl, kibble and juice brushes', () => {
  const side = sidecar('floor_props');

  it('lays the kibble bag on its brush, its top the 10 m step', async () => {
    const bag = only('paper-kibblebag');
    sameBox(part(side, 'kibbleBag'), bag, 'kibble bag');
    await topPlane('floor_props', 'kibbleBag', bag, 'kibble bag');
  });

  it('rolls the dog bowl’s rim at 1.4 m, the water just under it', async () => {
    const bowl = only('steel-dogbowl');
    const b = brushesOf('steel-dogbowl')[0]!;
    sameBox(part(side, 'dogBowl'), bowl, 'dog bowl');
    for (const p of await nodePoints('floor_props', 'dogBowl'))
      expect(
        Math.hypot(p.x - b.position.x, p.z - b.position.z),
        'inside the bowl cylinder',
      ).toBeLessThanOrEqual(b.size.x / 2 + 1e-3);
    const water = part(side, 'bowlWater');
    near(water.max.y, topOf(bowl), 'water level');
    expect(water.max.y).toBeLessThanOrEqual(topOf(bowl));
    expect(water.max.x - water.min.x).toBeGreaterThan(0.85 * b.size.x);
    const vol = KITCHEN.volumes.find((v) => v.kind === 'water' && inXZ(b.position, v.box));
    expect(vol, 'the bowl’s water volume').toBeDefined();
    near(vol!.box.min.y, water.max.y, 'volume floor on the water');
  });

  it('heaps the kibble on each kibble brush, inside its cylinder, to its 1.6 m top', async () => {
    const heaps = brushesOf('food-kibble');
    expect(heaps).toHaveLength(6);
    const pts = await nodePoints('floor_props', 'kibble');
    for (const h of heaps) {
      const mine = pts.filter((p) => Math.hypot(p.x - h.position.x, p.z - h.position.z) < 2.5);
      expect(mine.length).toBeGreaterThan(0);
      for (const p of mine)
        expect(Math.hypot(p.x - h.position.x, p.z - h.position.z)).toBeLessThanOrEqual(
          h.size.x / 2 + TOLERANCE,
        );
      near(Math.max(...mine.map((p) => p.y)), h.position.y + h.size.y / 2, 'heap top');
    }
    const counted = pts.filter((p) =>
      heaps.some((h) => Math.hypot(p.x - h.position.x, p.z - h.position.z) < 2.5),
    );
    expect(counted).toHaveLength(pts.length);
  });

  it('spreads the juice and the towels flat inside the spill', () => {
    const film = only('food-juice');
    const juice = part(side, 'juice');
    within(juice, film, 'juice');
    within(part(side, 'paperTowels'), film, 'towels');
    expect(part(side, 'paperTowels').max.y).toBeLessThanOrEqual(topOf(film) + TOLERANCE);
    // The puddle covers most of the slippery rectangle it marks.
    expect(juice.max.x - juice.min.x).toBeGreaterThan(0.85 * (film.max.x - film.min.x));
    expect(juice.max.z - juice.min.z).toBeGreaterThan(0.85 * (film.max.z - film.min.z));
  });
});
