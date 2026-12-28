/**
 * Kitchen props batch 1 against the grey box (issue #223, docs/ART.md "The prop pattern").
 *
 * The cabinets (counter top, lower and upper cabinets, LED strips, backsplash), the sink
 * (basin, disposal, faucet, drying rack, sponge) and what stands on the counter (the cutting
 * board, the knife across the basin, the fruit bowl and its oranges, the toaster) plus the
 * flour bag on the floor. Collision stays on the brushes, so every walkable surface, gap and
 * ledge sits on its brush group within `TOLERANCE` game meters (0.2 m = 5 mm real). Bounds
 * come from the sidecars; planes and gaps are checked on the GLB vertices.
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

/** Each prop and the brush materials it replaces. */
const GROUPS: Record<string, string[]> = {
  cabinets: ['wood-cabinet', 'stone-counter', 'tile-backsplash'],
  sink: ['steel-sink', 'steel-disposal', 'steel-faucet', 'foam-sponge', 'steel-rack'],
  counter_props: [
    'wood-board',
    'steel-knife',
    'wood-knifehandle',
    'porcelain-bowl',
    'food-orange',
    'plastic-toaster',
    'paper-flourbag',
  ],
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

/** The highest vertex over a footprint, and how many vertices lie there. */
function highest(pts: Vec3[], b: Box3, grow = 0): { y: number; n: number } {
  let y = -Infinity;
  let n = 0;
  for (const p of pts) {
    if (!inXZ(p, b, grow)) continue;
    y = Math.max(y, p.y);
    n++;
  }
  return { y, n };
}

/** Vertices on a top plane at `y` (within the tolerance) over a footprint: the plane's extent. */
function planeExtent(pts: Vec3[], b: Box3, y: number, grow = 0.3): Box3 | null {
  const on = pts.filter((p) => inXZ(p, b, grow) && Math.abs(p.y - y) <= TOLERANCE);
  return on.length ? unionBox(...on.map((p) => ({ min: p, max: p }))) : null;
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
    const group = unionBox(...boxesOf(...GROUPS[name]!));
    within(side.bounds, group, 'prop bounds');
    expect(side.bounds.min.y).toBeGreaterThanOrEqual(-0.3 - TOLERANCE);
  });
});

describe('cabinets against the counter, cabinet and backsplash brushes', () => {
  const side = sidecar('cabinets');
  const stone = boxesOf('stone-counter');
  const slabs = stone.filter((b) => b.max.y - b.min.y < 3);
  const rims = stone.filter((b) => b.max.y - b.min.y >= 3);
  const wood = boxesOf('wood-cabinet');
  const uppers = wood.filter((b) => b.min.y >= 50);
  const lowers = wood.filter((b) => b.max.y <= 36);
  const kicks = lowers.filter((b) => b.max.y <= 4);

  it('lays the counter top on every slab at 36 m, to the front edges', async () => {
    expect(slabs).toHaveLength(4);
    expect(rims).toHaveLength(2);
    sameBox(part(side, 'counterTop'), unionBox(...stone), 'counter top');
    const pts = await nodePoints('cabinets', 'counterTop');
    for (const s of slabs) {
      const top = highest(pts, s, 0.05);
      near(top.y, topOf(s), `slab top over ${s.min.x}..${s.max.x}`);
      const ext = planeExtent(pts, s, topOf(s), 0.15)!;
      expect(ext, `top plane over ${s.min.x}..${s.max.x}`).not.toBeNull();
      sameBox(ext, s, `top plane over ${s.min.x}..${s.max.x}`, ['x', 'z']);
    }
    for (const r of rims) {
      near(highest(pts, r, 0.05).y, topOf(r), 'sink rim top');
      sameBox(planeExtent(pts, r, topOf(r), 0.05)!, r, 'sink rim', ['x', 'z']);
    }
  });

  it('keeps the lower cabinets and kick on their brushes, doors and pulls under the counter edge', async () => {
    within(part(side, 'lowerCabinets'), unionBox(...lowers), 'lower cabinets');
    near(part(side, 'lowerCabinets').max.y, 34, 'carcass under the slab');
    sameBox(part(side, 'toeKick'), unionBox(...kicks), 'toe kick');
    // Nothing below the counter sticks out past its front edge (the back run's z = −46, the west run's x = −56).
    for (const node of ['lowerCabinets', 'handles', 'toeKick']) {
      for (const p of await nodePoints('cabinets', node)) {
        if (p.x < -56.5) expect(p.x, `${node} west run at z ${p.z}`).toBeLessThanOrEqual(-56);
        if (p.z < -45 && p.x > -56)
          expect(p.z, `${node} back run at x ${p.x}`).toBeLessThanOrEqual(-46);
        expect(p.y, `${node} under the slab`).toBeLessThanOrEqual(34 + TOLERANCE);
      }
    }
    // The pulls stand proud of the doors (1.5 cm) but within the overhang.
    const h = part(side, 'handles');
    expect(h.max.z).toBeGreaterThan(-47.2);
  });

  it('builds the upper cabinets to the ceiling, the LED strips inside their recess', async () => {
    sameBox(part(side, 'upperCabinets'), unionBox(...uppers), 'upper cabinets');
    const leds = part(side, 'ledStrips');
    within(leds, unionBox(...uppers), 'LED strips');
    expect(leds.min.y).toBeGreaterThanOrEqual(56);
    expect(leds.max.y).toBeLessThanOrEqual(57.01);
    const glb = await readGlb(`${DIR}cabinets.glb`);
    expect(glb.materials).toContain('emissive-led');
    // Door faces flush with the brush faces: knobs at most 1 m proud.
    within(part(side, 'upperHandles'), unionBox(...uppers), 'upper pulls', 1.0);
  });

  it('puts the backsplash on its brushes', () => {
    sameBox(part(side, 'backsplash'), unionBox(...boxesOf('tile-backsplash')), 'backsplash');
  });
});

describe('sink against the basin, disposal, faucet, rack and sponge brushes', () => {
  const side = sidecar('sink');
  const disposalBox = only('steel-disposal');
  const hole: Box3 = {
    min: { ...disposalBox.min, y: disposalBox.max.y },
    max: { ...disposalBox.max, y: 28 },
  };
  const basinBox: Box3 = {
    min: { x: -42, y: 27.5, z: -69 },
    max: { x: -26, y: 36, z: -47 },
  };

  it('lines the basin: its floor at 28 m, walls on the side brushes', async () => {
    sameBox(part(side, 'basin'), unionBox(basinBox, ...boxesOf('steel-sink')), 'basin', ['x', 'y']);
    const pts = await nodePoints('sink', 'basin');
    // The floor's top plane reaches every wall; nothing of the liner rises into the basin.
    sameBox(planeExtent(pts, basinBox, 28, 0.05)!, basinBox, 'basin floor', ['x', 'z']);
    for (const p of pts) {
      if (!inXZ(p, basinBox, -0.6)) continue;
      expect(p.y, `liner at ${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBeLessThanOrEqual(
        28 + TOLERANCE,
      );
    }
  });

  it('leaves the disposal hole open and lines it within 0.2 m of its square', async () => {
    const floor = await nodePoints('sink', 'basin');
    for (const p of floor)
      if (p.y > 27)
        expect(inXZ(p, hole, -TOLERANCE), `floor vertex in the hole ${p.x},${p.z}`).toBe(false);
    // The opening's rim reaches within 0.2 m of each corner of the square.
    for (const cx of [hole.min.x, hole.max.x])
      for (const cz of [hole.min.z, hole.max.z]) {
        const d = Math.min(
          ...floor.filter((p) => p.y > 27.9).map((p) => Math.hypot(p.x - cx, p.z - cz)),
        );
        expect(d, `rim near corner ${cx},${cz}`).toBeLessThanOrEqual(TOLERANCE);
      }
    const d = part(side, 'disposal');
    within(d, { min: { ...hole.min, y: disposalBox.min.y }, max: hole.max }, 'disposal');
    near(d.max.y, 28, 'splash guard flush with the floor');
  });

  it('keeps the faucet inside its brushes', () => {
    within(part(side, 'faucet'), unionBox(...boxesOf('steel-faucet')), 'faucet');
  });

  it('steps the rack’s treads at every rib top', async () => {
    const ribs = boxesOf('steel-rack').sort((a, b) => topOf(a) - topOf(b));
    expect(ribs).toHaveLength(10);
    const pts = await nodePoints('sink', 'rack');
    for (const r of ribs) {
      // The middle of the tread: the next step's riser wire stands on its back edge.
      const mid: Box3 = {
        min: { ...r.min, z: r.min.z + 0.4 },
        max: { ...r.max, z: r.max.z - 0.4 },
      };
      const top = highest(pts, mid, 0.05);
      near(top.y, topOf(r), `rib top ${topOf(r)}`);
      const ext = planeExtent(pts, r, topOf(r), 0.05)!;
      expect(ext.max.z - ext.min.z, `tread depth at ${topOf(r)}`).toBeGreaterThan(1.2);
      sameBox(ext, r, `tread ${topOf(r)}`, ['x']);
    }
    within(part(side, 'rack'), unionBox(...ribs), 'rack');
    within(part(side, 'dripTray'), unionBox(...ribs), 'drip tray');
    expect(part(side, 'dripTray').max.y).toBeLessThanOrEqual(topOf(ribs[0]!));
  });

  it('puts the sponge’s pad on its brush top', () => {
    sameBox(part(side, 'sponge'), only('foam-sponge'), 'sponge');
  });
});

describe('counter props against the board, knife, bowl, orange, toaster and flour brushes', () => {
  const side = sidecar('counter_props');

  it('lays the cutting board on its brush, top at 37.6 m', async () => {
    const b = only('wood-board');
    sameBox(part(side, 'board'), b, 'board');
    const ext = planeExtent(await nodePoints('counter_props', 'board'), b, topOf(b), 0.05)!;
    sameBox(ext, b, 'board top', ['x', 'z']);
  });

  it('bridges the basin with the knife: blade flat at 36.4 m from the west rim to the handle', async () => {
    const blade = only('steel-knife');
    const handle = only('wood-knifehandle');
    within(part(side, 'knifeBlade'), unionBox(blade, handle), 'blade');
    sameBox(part(side, 'knifeHandle'), handle, 'handle', ['x', 'y']);
    const pts = await nodePoints('counter_props', 'knifeBlade');
    // The blade's top (its flat and the ground edge) stays on the brush top and spans the basin and the
    // blade's width: from the west rim (x −42) to the bolster, from the edge to the spine.
    const tops = pts.filter((p) => p.y > topOf(blade) - TOLERANCE);
    for (const p of tops)
      near(p.y, topOf(blade), `blade top at ${p.x.toFixed(1)},${p.z.toFixed(1)}`);
    const ext = unionBox(...tops.map((p) => ({ min: p, max: p })));
    expect(ext.min.x).toBeLessThanOrEqual(-42);
    expect(ext.max.x).toBeGreaterThanOrEqual(blade.max.x - TOLERANCE);
    sameBox(ext, blade, 'blade top', ['z']);
    near(part(side, 'knifeHandle').max.y, topOf(handle), 'handle top');
  });

  it('fills the bowl to its 40 m rim and sets an orange on each orange brush', async () => {
    const bowl = only('porcelain-bowl');
    within(part(side, 'bowl'), bowl, 'bowl');
    near(part(side, 'bowl').max.y, topOf(bowl), 'bowl rim and fill');
    const pts = await nodePoints('counter_props', 'oranges');
    const brushes = boxesOf('food-orange');
    expect(brushes).toHaveLength(4);
    for (const o of brushes) {
      const mine = pts.filter((p) => inXZ(p, o, 0.3));
      near(Math.max(...mine.map((p) => p.y)), topOf(o), `orange top at ${o.min.x},${o.min.z}`);
      near(Math.min(...mine.map((p) => p.y)), o.min.y, `orange bottom at ${o.min.x},${o.min.z}`);
    }
    within(part(side, 'oranges'), unionBox(...brushes), 'oranges');
  });

  it('builds the toaster on its brush: flat top at 44 m, toast in the pad’s slots', async () => {
    const t = only('plastic-toaster');
    sameBox(part(side, 'toaster'), t, 'toaster');
    const pad = KITCHEN.jumpPads.find((p) => p.schedule && inXZ(p.position, t))!;
    expect(pad, 'the toaster pad').toBeDefined();
    const padBox: Box3 = {
      min: { x: pad.position.x - pad.size.x / 2, y: t.max.y, z: pad.position.z - pad.size.z / 2 },
      max: { x: pad.position.x + pad.size.x / 2, y: t.max.y, z: pad.position.z + pad.size.z / 2 },
    };
    const toast = part(side, 'toast');
    within(toast, { min: { ...padBox.min, y: t.min.y }, max: padBox.max }, 'toast');
    expect(toast.max.y).toBeGreaterThanOrEqual(topOf(t) - TOLERANCE);
    const shell = await nodePoints('counter_props', 'toaster');
    // The top round the slots is the walkable plane.
    const ext = planeExtent(shell, t, topOf(t), 0.05)!;
    sameBox(ext, t, 'toaster top', ['x', 'z']);
    within(part(side, 'toasterLever'), t, 'lever in its channel');
  });

  it('spills the flour bag and its heap inside the flour brush, the heap up to the pad', () => {
    const f = only('paper-flourbag');
    within(part(side, 'flourBag'), f, 'bag');
    within(part(side, 'flour'), f, 'flour');
    near(part(side, 'flour').max.y, topOf(f), 'heap top');
  });
});
