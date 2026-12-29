/**
 * Home Theater props batch 1 against the grey box (issue #232, docs/ART.md "The prop pattern").
 *
 * The couch (the amphitheater: frame deck and lip, armrests, seat cushions with the trench gaps,
 * back cushions on the lane, the slid back cushion as the 37° ramp, the throw pillow, the remote
 * with its three pads, the throw blanket as the 40° ramp) and the coffee table (top, legs, the
 * coaster, the popcorn bowl's rim and pit, the popcorn, the kernel stair, the chip bag, the cup
 * and its spill). Collision stays on the brushes, so every walkable surface, gap and ledge sits
 * on its brush within `TOLERANCE` game meters (0.2 m = 5 mm real). Bounds come from the
 * sidecars; planes are checked on the GLB vertices.
 */
import { describe, expect, it } from 'vitest';
import { HOME_THEATER } from '../../src/maps/home-theater';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, Vec3 } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/theater/props/', import.meta.url).pathname;
const TOLERANCE = 0.2;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;
/** A pawn's head (standing height plus a jump) under which nothing render-only hangs. */
const HEADROOM = 3.6;

/** Each prop, the brush materials it replaces and its triangle budget. */
const GROUPS: Record<string, { materials: string[]; budget: number }> = {
  couch: {
    materials: [
      'leather-couch',
      'leather-cushion',
      'fabric-pillow',
      'plastic-remote',
      'fabric-throw',
    ],
    budget: 60_000,
  },
  coffee_table: {
    materials: [
      'wood-table',
      'porcelain-bowl',
      'food-popcorn',
      'plastic-chipbag',
      'glass-cup',
      'food-soda',
    ],
    budget: 30_000,
  },
};
const PROPS = Object.keys(GROUPS);

/** The bench's fleece blanket is `fabric-throw` too; it is not this batch's. */
const isCouchThrow = (b: Brush): boolean => b.material !== 'fabric-throw' || b.position.z > -30;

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
  HOME_THEATER.brushes.filter((b) => materials.includes(b.material) && isCouchThrow(b));
const boxesOf = (...materials: string[]): Box3[] => brushesOf(...materials).map(brushBounds);
const only = (material: string): Box3 => {
  const found = boxesOf(material);
  expect(found, `one ${material} brush`).toHaveLength(1);
  return found[0]!;
};
const topOf = (b: Box3): number => b.max.y;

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

async function nodePoints(prop: string, ...nodes: string[]): Promise<Vec3[]> {
  const all = await vertices(prop);
  return nodes.flatMap((node) => {
    const pts = all.get(node);
    if (!pts?.length) throw new Error(`${prop}: no vertices for node ${node}`);
    return pts;
  });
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
async function topPlane(prop: string, node: string | string[], b: Box3, what: string) {
  const pts = await nodePoints(prop, ...(Array.isArray(node) ? node : [node]));
  near(highest(pts, b, -0.05), topOf(b), `${what} top`);
  const ext = planeExtent(pts, b, topOf(b), 0.05);
  expect(ext, `${what} top plane`).not.toBeNull();
  sameBox(ext!, b, `${what} top plane`, ['x', 'z']);
}

/** A ramp brush's surface height at world (x, z), with its rise direction from the yaw. */
function rampSurface(b: Brush): (p: Vec3) => number {
  const bb = brushBounds(b);
  const climbsZ = Math.abs(Math.sin(b.yaw ?? 0)) < 0.5;
  const up = Math.cos(b.yaw ?? 0) > 0 ? 1 : -1; // yaw 0 climbs toward +Z, yaw π toward −Z
  return (p) => {
    const lo = climbsZ ? bb.min.z : bb.min.x;
    const hi = climbsZ ? bb.max.z : bb.max.x;
    const c = climbsZ ? p.z : p.x;
    const s = Math.min(Math.max((c - lo) / (hi - lo), 0), 1);
    return bb.min.y + (bb.max.y - bb.min.y) * (up > 0 ? s : 1 - s);
  };
}

describe.each(PROPS)('%s.glb', (name) => {
  const side = sidecar(name);
  const group = GROUPS[name]!;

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
    expect(glb.triangles).toBeLessThanOrEqual(group.budget);
    expect(glb.triangles).toBe(side.triangles);
    expect(glb.bytes).toBe(side.glbBytes);
    for (const p of Object.keys(side.parts))
      expect(glb.nodeNames, `node for part ${p}`).toContain(p);
  });

  it('is placed in the Home Theater at the map scale, within its brush group', () => {
    expect(side.map).toBe(HOME_THEATER.name);
    expect(side.scale).toBe(HOME_THEATER.scale);
    within(side.bounds, unionBox(...boxesOf(...group.materials)), 'prop bounds');
    expect(side.bounds.min.y).toBeGreaterThanOrEqual(-TOLERANCE);
  });
});

describe('couch against the leather, cushion, pillow, remote and throw brushes', () => {
  const side = sidecar('couch');
  const frameBoxes = boxesOf('leather-couch');
  const deck = frameBoxes.find((b) => b.max.y === 16)!;
  const arms = frameBoxes.filter((b) => b.max.y === 24).sort((a, b) => a.min.x - b.min.x);
  const back = frameBoxes.find((b) => b.max.y === 34)!;
  const cushionBrushes = brushesOf('leather-cushion');
  const slid = cushionBrushes.find((b) => b.shape === 'ramp')!;
  const seats = cushionBrushes
    .filter((b) => b.shape !== 'ramp')
    .map(brushBounds)
    .sort((a, b) => a.min.x - b.min.x);
  const slidBox = brushBounds(slid);
  const throwBrush = brushesOf('fabric-throw')[0]!;
  const throwBox = brushBounds(throwBrush);
  const remote = only('plastic-remote');
  // The trenches: between each seat cushion and the slid cushion, from the lip to the back.
  const trenches: Box3[] = [
    { min: { ...seats[0]!.min, x: seats[0]!.max.x }, max: { ...seats[0]!.max, x: slidBox.min.x } },
    { min: { ...seats[1]!.min, x: slidBox.max.x }, max: { ...seats[1]!.max, x: seats[1]!.min.x } },
  ];

  it('finds the brushes it models', () => {
    expect(frameBoxes).toHaveLength(4);
    expect(arms).toHaveLength(2);
    expect(seats).toHaveLength(2);
    expect(brushesOf('fabric-throw')).toHaveLength(1);
    expect(throwBrush.shape).toBe('ramp');
    for (const t of trenches) near(t.max.x - t.min.x, 4.5, 'trench width');
  });

  it('lays the deck at 16 m to the brush’s edges: the lip and the trench floors', async () => {
    const pts = await nodePoints('couch', 'frame');
    // In front of the back cushions nothing of the frame rises over the deck.
    const front: Box3 = { min: deck.min, max: { ...deck.max, z: seats[0]!.max.z - 0.3 } };
    near(highest(pts, front, -0.05), topOf(deck), 'deck top');
    const ext = planeExtent(pts, deck, topOf(deck), 0.05)!;
    sameBox(ext, deck, 'deck plane', ['x']);
    near(ext.min.z, deck.min.z, 'deck plane at the lip');
    expect(ext.max.z).toBeGreaterThanOrEqual(front.max.z);
    // Frame and plinth stay inside the frame brushes.
    within(part(side, 'frame'), unionBox(...frameBoxes), 'frame');
    within(part(side, 'plinth'), unionBox(...frameBoxes), 'plinth');
  });

  it('keeps the trenches open: nothing but the remote over the deck between the cushions', async () => {
    const all = await vertices('couch');
    for (const [node, pts] of all) {
      if (node === 'remote' || node.startsWith('button')) continue;
      for (const t of trenches) {
        const over = pts.filter((p) => inXZ(p, t, -0.3));
        if (over.length)
          expect(Math.max(...over.map((p) => p.y)), `${node} in a trench`).toBeLessThanOrEqual(
            topOf(deck) + TOLERANCE,
          );
      }
    }
  });

  it('flattens both armrests at 24 m to their edges', async () => {
    await topPlane('couch', 'armLeft', arms[0]!, 'left arm');
    await topPlane('couch', 'armRight', arms[1]!, 'right arm');
  });

  it('runs the back lane at 34 m across the back cushions and the frame', async () => {
    await topPlane('couch', ['frame', 'backLeft', 'backRight'], back, 'back lane');
    within(part(side, 'backLeft'), back, 'left back cushion');
    within(part(side, 'backRight'), back, 'right back cushion');
  });

  it('lays the seat cushions on their brushes, tops at 22 m', async () => {
    await topPlane('couch', 'seatLeft', seats[0]!, 'left seat');
    await topPlane('couch', 'seatRight', seats[1]!, 'right seat');
    within(part(side, 'seatLeft'), seats[0]!, 'left seat');
    within(part(side, 'seatRight'), seats[1]!, 'right seat');
  });

  it('lays the slid back cushion on the 37° ramp plane from the lip to the lane', async () => {
    const surf = rampSurface(slid);
    const pts = await nodePoints('couch', 'slidCushion');
    for (const p of pts)
      expect(p.y, `above the ramp at z ${p.z.toFixed(1)}`).toBeLessThanOrEqual(surf(p) + TOLERANCE);
    const on = pts.filter((p) => Math.abs(p.y - surf(p)) <= TOLERANCE);
    sameBox(unionBox(...on.map((p) => ({ min: p, max: p }))), slidBox, 'ramp face', ['x', 'z']);
    within(part(side, 'slidCushion'), slidBox, 'slid cushion');
    near(slidBox.max.y, topOf(back), 'ramp meets the lane');
  });

  it('plumps the pillow on the left seat, its crown the 27 m step', async () => {
    const pillow = only('fabric-pillow');
    const pts = await nodePoints('couch', 'pillow');
    near(highest(pts, pillow, 0.05), topOf(pillow), 'pillow crown');
    within(part(side, 'pillow'), pillow, 'pillow');
    const ext = planeExtent(pts, pillow, topOf(pillow))!;
    expect(ext.max.x - ext.min.x).toBeGreaterThan(0.7 * (pillow.max.x - pillow.min.x));
    expect(ext.max.z - ext.min.z).toBeGreaterThan(0.7 * (pillow.max.z - pillow.min.z));
  });

  it('lays the remote in the right trench, a raised button over each pad', async () => {
    within(part(side, 'remote'), remote, 'remote');
    await topPlane('couch', 'remote', remote, 'remote');
    const pads = HOME_THEATER.jumpPads.filter((p) => inXZ(p.position, remote));
    expect(pads).toHaveLength(3);
    pads.sort((a, b) => a.position.z - b.position.z);
    for (const [k, pad] of pads.entries()) {
      const b = part(side, `button${k}`);
      const padBox: Box3 = {
        min: { x: pad.position.x - pad.size.x / 2, y: 0, z: pad.position.z - pad.size.z / 2 },
        max: { x: pad.position.x + pad.size.x / 2, y: 0, z: pad.position.z + pad.size.z / 2 },
      };
      expect(inXZ(b.min, padBox) && inXZ(b.max, padBox), `button${k} over its pad`).toBe(true);
      near(b.max.y, topOf(remote), `button${k} top`);
    }
  });

  it('lays the throw on the 40° ramp from the carpet to the lip, its sides to the carpet', async () => {
    const surf = rampSurface(throwBrush);
    const pts = await nodePoints('couch', 'throwBlanket');
    for (const p of pts) {
      const lim = p.z <= throwBox.max.z ? surf(p) : topOf(deck);
      expect(p.y, `over the ramp at z ${p.z.toFixed(1)}`).toBeLessThanOrEqual(lim + TOLERANCE);
      expect(p.x).toBeGreaterThanOrEqual(throwBox.min.x - TOLERANCE);
      expect(p.x).toBeLessThanOrEqual(throwBox.max.x + TOLERANCE);
    }
    const on = pts.filter((p) => p.z <= throwBox.max.z && Math.abs(p.y - surf(p)) <= TOLERANCE);
    sameBox(unionBox(...on.map((p) => ({ min: p, max: p }))), throwBox, 'throw face', ['x', 'z']);
    // The sides hang to the carpet.
    expect(part(side, 'throwBlanket').min.y).toBeLessThanOrEqual(TOLERANCE);
  });
});

describe('coffee table against the table, bowl, popcorn, chip bag, cup and spill brushes', () => {
  const side = sidecar('coffee_table');
  const tableBrushes = brushesOf('wood-table');
  const slab = tableBrushes.filter((b) => b.shape === 'box').map(brushBounds)[0]!;
  const legs = tableBrushes.filter((b) => b.shape === 'cylinder');
  const bowlBrushes = brushesOf('porcelain-bowl');
  const bowlBase = bowlBrushes.find((b) => b.shape === 'cylinder')!;
  const axis = { x: bowlBase.position.x, z: bowlBase.position.z };
  const outerR = bowlBase.size.x / 2;
  const rimY = Math.max(...bowlBrushes.map((b) => brushBounds(b).max.y));
  const popcorn = brushesOf('food-popcorn');
  const fill = popcorn.find((b) => b.shape === 'cylinder')!;
  const fillBox = brushBounds(fill);
  const innerR = fill.size.x / 2;
  const kernels = popcorn
    .filter((b) => b.shape === 'box')
    .map(brushBounds)
    .filter((b) => b.min.y === topOf(slab))
    .sort((a, b) => a.max.y - b.max.y);
  const inner = popcorn
    .filter((b) => b.shape === 'box')
    .map(brushBounds)
    .find((b) => b.min.y > topOf(slab))!;
  const r = (p: Vec3): number => Math.hypot(p.x - axis.x, p.z - axis.z);

  it('finds the brushes it models', () => {
    expect(legs).toHaveLength(4);
    expect(bowlBrushes.length).toBeGreaterThan(2);
    expect(kernels).toHaveLength(3);
    expect(inner).toBeDefined();
    expect(kernels.map(topOf)).toEqual([17, 18, 19]);
  });

  it('lays the top on the slab: the 16 m plateau to its edges', async () => {
    sameBox(part(side, 'tableTop'), slab, 'table top');
    await topPlane('coffee_table', 'tableTop', slab, 'table');
  });

  it('tapers the legs inside their cylinders and keeps the apron over a pawn’s head', async () => {
    const pts = await nodePoints('coffee_table', 'tableBase');
    const apron = slab.min.y - 2.5;
    for (const p of pts) {
      expect(p.y, 'base under the top').toBeLessThanOrEqual(slab.min.y + 1e-3);
      if (p.y >= apron - 1e-3) continue;
      const d = Math.min(
        ...legs.map((l) => Math.hypot(p.x - l.position.x, p.z - l.position.z) - l.size.x / 2),
      );
      expect(d, `leg vertex ${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`).toBeLessThan(
        TOLERANCE,
      );
    }
    expect(apron).toBeGreaterThan(HEADROOM);
  });

  it('lays the coaster flat on the top, inside its edges', () => {
    const c = part(side, 'coaster');
    within(c, { min: { ...slab.min, y: topOf(slab) }, max: slab.max }, 'coaster', TOLERANCE);
    near(c.min.y, topOf(slab), 'coaster underside');
    near(c.max.y, topOf(slab), 'coaster top');
  });

  it('turns the bowl inside its ring, the flat rim at 20 m from the inner wall to the outer', async () => {
    const pts = await nodePoints('coffee_table', 'bowl');
    for (const p of pts) {
      expect(r(p), 'inside the ring').toBeLessThanOrEqual(outerR + 1e-3);
      expect(p.y).toBeLessThanOrEqual(rimY + 1e-3);
      // Inside the inner wall the bowl stays under the popcorn.
      if (r(p) < innerR - TOLERANCE) expect(p.y).toBeLessThanOrEqual(topOf(fillBox));
    }
    const rim = pts.filter((p) => Math.abs(p.y - rimY) <= TOLERANCE);
    expect(Math.min(...rim.map(r))).toBeLessThanOrEqual(innerR + TOLERANCE);
    expect(Math.max(...rim.map(r))).toBeGreaterThanOrEqual(outerR - TOLERANCE);
    expect(Math.min(...rim.map(r))).toBeGreaterThanOrEqual(innerR - TOLERANCE);
    near(part(side, 'bowl').min.y, topOf(slab), 'bowl on the top');
  });

  it('fills the pit with popcorn to the 18 m fill, inside the inner wall', async () => {
    const pts = await nodePoints('coffee_table', 'popcorn');
    near(Math.max(...pts.map((p) => p.y)), topOf(fillBox), 'popcorn crown');
    for (const p of pts) {
      expect(r(p)).toBeLessThanOrEqual(innerR + TOLERANCE);
      expect(p.y).toBeLessThanOrEqual(topOf(fillBox) + TOLERANCE);
    }
    // The pit: 2 m from the popcorn to the rim.
    near(rimY - topOf(fillBox), 2, 'pit depth', 1e-6);
  });

  it('crowns the inner kernel and the three stair columns at their brush tops', async () => {
    const ik = await nodePoints('coffee_table', 'innerKernel');
    near(Math.max(...ik.map((p) => p.y)), topOf(inner), 'inner kernel crown');
    // It sits down in the popcorn: inside its brush's footprint, its crown the brush's top.
    within(
      part(side, 'innerKernel'),
      { min: { ...inner.min, y: fillBox.min.y }, max: inner.max },
      'inner kernel',
    );
    const stair = await nodePoints('coffee_table', 'kernelStair');
    for (const k of kernels) {
      // The columns touch: measure each crown away from its neighbours.
      const mine = stair.filter((p) => inXZ(p, k, -0.3));
      expect(mine.length).toBeGreaterThan(0);
      near(Math.max(...mine.map((p) => p.y)), topOf(k), `kernel ${topOf(k)} crown`);
    }
    // Every stair vertex is on one of the kernel brushes.
    expect(stair.every((p) => kernels.some((k) => inXZ(p, k, TOLERANCE)))).toBe(true);
    within(part(side, 'kernelStair'), unionBox(...kernels), 'kernel stair');
  });

  it('lays the chip bag on its brush, its puffed top the 8 m step', async () => {
    const bag = only('plastic-chipbag');
    within(part(side, 'chipBag'), bag, 'chip bag');
    const pts = await nodePoints('coffee_table', 'chipBag');
    near(highest(pts, bag, 0.2), topOf(bag), 'bag top');
    const ext = planeExtent(pts, bag, topOf(bag))!;
    expect(ext.max.x - ext.min.x).toBeGreaterThan(0.6 * (bag.max.x - bag.min.x));
    expect(ext.max.z - ext.min.z).toBeGreaterThan(0.7 * (bag.max.z - bag.min.z));
  });

  it('lays the cup on its side in its brush, mouth toward the spill', async () => {
    const cup = only('glass-cup');
    const film = only('food-soda');
    sameBox(part(side, 'cup'), cup, 'cup', ['x', 'z']);
    within(part(side, 'cup'), cup, 'cup');
    // The mouth is the open end nearest the spill: the rim's vertices lie on the brush face there.
    const pts = await nodePoints('coffee_table', 'cup');
    const mouthX = film.max.x;
    near(Math.min(...pts.map((p) => p.x)), mouthX, 'mouth at the spill');
  });

  it('spreads the soda flat inside the spill, over most of it', () => {
    const film = only('food-soda');
    const spill = part(side, 'spill');
    within(spill, film, 'spill');
    expect(spill.max.y).toBeLessThanOrEqual(topOf(film) + TOLERANCE);
    expect(spill.max.x - spill.min.x).toBeGreaterThan(0.85 * (film.max.x - film.min.x));
    expect(spill.max.z - spill.min.z).toBeGreaterThan(0.85 * (film.max.z - film.min.z));
  });
});
