/**
 * Kitchen props batch 4 against the grey box (issue #292, docs/ART.md "The prop pattern"):
 * the wooden spoon leaning on the toaster, the cookbook overhanging the counter stub and the
 * broom leaning on the west counter, all three in `leaners.glb`.
 *
 * Collision stays on the brushes, so every walkable surface must sit on its brush within
 * `TOLERANCE` game meters (0.2 m = 5 mm real): the sidecar bounds of named parts against
 * brush bounds, and for the two ramps (the spoon and the broom) the GLB's own vertices
 * against the brush planes: nothing above them, and a top face that follows them.
 */
import { describe, expect, it } from 'vitest';
import { KITCHEN } from '../../src/maps/kitchen';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, Vec3 } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/kitchen/props/', import.meta.url).pathname;
const NAME = 'leaners';
const TOLERANCE = 0.2;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;
const BUDGET = 30_000;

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

const brushOf = (material: string): Brush => {
  const found = KITCHEN.brushes.filter((b) => b.material === material);
  expect(found, material).toHaveLength(1);
  return found[0]!;
};

const near = (actual: number, expected: number, what: string, tol = TOLERANCE): void => {
  expect(Math.abs(actual - expected), `${what}: ${actual} vs ${expected}`).toBeLessThanOrEqual(tol);
};

function sameBox(
  actual: Box3,
  expected: Box3,
  what: string,
  axes: ('x' | 'y' | 'z')[] = ['x', 'y', 'z'],
  tol = TOLERANCE,
): void {
  for (const k of axes) {
    near(actual.min[k], expected.min[k], `${what} min.${k}`, tol);
    near(actual.max[k], expected.max[k], `${what} max.${k}`, tol);
  }
}

function inside(
  actual: Box3,
  outer: Box3,
  what: string,
  axes: ('x' | 'y' | 'z')[] = ['x', 'y', 'z'],
): void {
  for (const k of axes) {
    expect(actual.min[k], `${what} min.${k}`).toBeGreaterThanOrEqual(outer.min[k] - TOLERANCE);
    expect(actual.max[k], `${what} max.${k}`).toBeLessThanOrEqual(outer.max[k] + TOLERANCE);
  }
}

const side = readSidecar(`${DIR}${NAME}.bounds.json`);

function part(name: string): Box3 {
  const box = side.parts[name];
  if (!box) throw new Error(`${NAME}: no part ${name} (has ${Object.keys(side.parts).join(', ')})`);
  return box;
}

/** Placed game-space vertices of the named GLB nodes (node transforms applied, meshopt decoded). */
async function vertices(nodes: string[]): Promise<Vec3[]> {
  const glb = await readGlb(`${DIR}${NAME}.glb`);
  const out: Vec3[] = [];
  const el: number[] = [];
  const p = side.placement;
  for (const node of glb.document.getRoot().listNodes()) {
    if (!nodes.includes(node.getName())) continue;
    const m = node.getWorldMatrix();
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, el);
        const [x, y, z] = [el[0]!, el[1]!, el[2]!];
        out.push({
          x: m[0] * x + m[4] * y + m[8] * z + m[12] + p.x,
          y: m[1] * x + m[5] * y + m[9] * z + m[13] + p.y,
          z: m[2] * x + m[6] * y + m[10] * z + m[14] + p.z,
        });
      }
    }
  }
  if (!out.length) throw new Error(`no vertices for ${nodes.join(', ')}`);
  return out;
}

/**
 * The walkable plane of a ramp brush: height at a world point and the distance up the slope
 * in plan (0 at the foot edge, `run` at the top). Local +Z climbs; yaw turns it to
 * (sin yaw, cos yaw) in (x, z).
 */
function rampPlane(b: Brush): {
  y: (p: Vec3) => number;
  along: (p: Vec3) => number;
  across: (p: Vec3) => number;
  run: number;
} {
  const run = b.size.z;
  const rise = b.size.y;
  const dx = Math.sin(b.yaw ?? 0);
  const dz = Math.cos(b.yaw ?? 0);
  const footX = b.position.x - (dx * run) / 2;
  const footZ = b.position.z - (dz * run) / 2;
  const base = b.position.y - rise / 2;
  const along = (p: Vec3): number => (p.x - footX) * dx + (p.z - footZ) * dz;
  const across = (p: Vec3): number => (p.x - b.position.x) * dz - (p.z - b.position.z) * dx;
  return {
    run,
    along,
    across,
    y: (p) => base + rise * Math.min(Math.max(along(p) / run, 0), 1),
  };
}

describe('leaners.glb', () => {
  it('uses material slot names that are MaterialIds of a known family', async () => {
    const glb = await readGlb(`${DIR}${NAME}.glb`);
    expect(glb.materials.length).toBeGreaterThan(0);
    for (const id of glb.materials) {
      expect(id, `slot ${id}`).toMatch(ID);
      expect(MATERIAL_FAMILIES, `family of ${id}`).toContain(id.split('-')[0]);
    }
    expect(glb.materials).toEqual(side.materials);
    for (const id of ['wood-spoon', 'paper-cookbook', 'wood-broom'])
      expect(glb.materials, id).toContain(id);
  });

  it('stays in its triangle budget after meshopt and has a node per sidecar part', async () => {
    const glb = await readGlb(`${DIR}${NAME}.glb`);
    expect(glb.triangles).toBeGreaterThan(0);
    expect(glb.triangles).toBeLessThanOrEqual(BUDGET);
    expect(glb.triangles).toBe(side.triangles);
    expect(glb.bytes).toBe(side.glbBytes);
    for (const p of Object.keys(side.parts))
      expect(glb.nodeNames, `node for part ${p}`).toContain(p);
  });

  it('is placed in the Kitchen at the map scale, nothing under the floor', () => {
    expect(side.map).toBe(KITCHEN.name);
    expect(side.scale).toBe(KITCHEN.scale);
    expect(side.bounds.min.y).toBeGreaterThanOrEqual(-TOLERANCE);
  });
});

describe('the spoon on the wood-spoon ramp', () => {
  const brush = brushOf('wood-spoon');
  const box = brushBounds(brush);
  const plane = rampPlane(brush);

  it('is a 42° ramp from the counter to the toaster top', () => {
    expect(brush.shape).toBe('ramp');
    near((Math.atan2(brush.size.y, brush.size.z) * 180) / Math.PI, 42, 'angle', 0.01);
  });

  it('fills the ramp brush: bowl at the counter, handle at the toaster top', () => {
    sameBox(part('spoon'), box, 'spoon');
  });

  it('keeps every vertex on or under the ramp plane', async () => {
    for (const p of await vertices(['spoon']))
      expect(p.y, `spoon at z ${p.z}`).toBeLessThanOrEqual(plane.y(p) + TOLERANCE);
  });

  it('lays its top face on the plane along the handle, the full walkable width', async () => {
    const pts = await vertices(['spoon']);
    // The handle: past the bowl (5.2 m of slope, about 3.9 m of plan) to the toaster.
    const handle = pts.filter((p) => plane.along(p) > 5 && plane.along(p) < plane.run - 0.5);
    const onPlane = handle.filter((p) => plane.y(p) - p.y < 0.05);
    expect(onPlane.length).toBeGreaterThan(40);
    const across = onPlane.map(plane.across);
    near(Math.min(...across), -brush.size.x / 2, 'handle west edge');
    near(Math.max(...across), brush.size.x / 2, 'handle east edge');
  });

  it('hollows the bowl under the plane at the counter end', async () => {
    const pts = await vertices(['spoon']);
    const bowl = pts.filter((p) => plane.along(p) < 3.5 && Math.abs(plane.across(p)) < 0.5);
    const deepest = Math.max(...bowl.map((p) => plane.y(p) - p.y));
    expect(deepest).toBeGreaterThan(0.3);
  });
});

describe('the cookbook on its brush', () => {
  const box = brushBounds(brushOf('paper-cookbook'));
  const stubFront = -46;

  it('overhangs the counter stub front edge', () => {
    expect(box.min.z).toBeLessThan(stubFront);
    expect(box.max.z).toBeGreaterThan(stubFront);
  });

  it('fills the brush with its case, the top board the flat step', async () => {
    sameBox(part('cookbook'), box, 'cookbook case');
    const pts = await vertices(['cookbook', 'cookbookPages', 'cookbookRibbon']);
    for (const p of pts) expect(p.y).toBeLessThanOrEqual(box.max.y + TOLERANCE);
    const top = (await vertices(['cookbook'])).filter((p) => p.y > box.max.y - 0.3);
    expect(top.length).toBeGreaterThan(8);
    for (const p of top) near(p.y, box.max.y, 'top board');
  });

  it('keeps the page block inside the boards and the ribbon hanging below the book', () => {
    inside(part('cookbookPages'), box, 'pages');
    const ribbon = part('cookbookRibbon');
    inside(ribbon, box, 'ribbon', ['x', 'z']);
    expect(ribbon.min.y).toBeLessThan(box.min.y);
    expect(ribbon.max.y).toBeLessThan(box.max.y);
  });
});

describe('the broom on the wood-broom ramp', () => {
  const brush = brushOf('wood-broom');
  const box = brushBounds(brush);
  const plane = rampPlane(brush);
  const nodes = ['broom', 'broomCap', 'broomHead', 'broomBristles'];

  it('is a 3 m wide 42° ramp from the floor to the west counter top', () => {
    expect(brush.shape).toBe('ramp');
    near(brush.size.x, 3, 'width', 0.01);
    near((Math.atan2(brush.size.y, brush.size.z) * 180) / Math.PI, 42, 'angle', 0.01);
  });

  it('fills the ramp brush from the bristles on the floor to the cap at the counter', () => {
    sameBox(unionBox(...nodes.map(part)), box, 'broom');
    near(part('broomBristles').min.y, box.min.y, 'bristles on the floor');
    near(part('broomCap').max.y, box.max.y, 'cap at the counter top');
    near(part('broomCap').min.x, box.min.x, 'cap against the counter front');
  });

  it('keeps every vertex on or under the ramp plane', async () => {
    for (const p of await vertices(nodes))
      expect(p.y, `broom at x ${p.x}`).toBeLessThanOrEqual(plane.y(p) + TOLERANCE);
  });

  it('lays the handle top on the plane over the ramp width', async () => {
    const pts = await vertices(['broom', 'broomCap']);
    const onPlane = pts.filter((p) => plane.y(p) - p.y < 0.1);
    expect(onPlane.length).toBeGreaterThan(40);
    const across = onPlane.map(plane.across);
    // The flattened pole's top stays within 0.5 m of the 1.5 m half-width.
    expect(Math.max(...across.map(Math.abs))).toBeGreaterThan(brush.size.x / 2 - 0.5);
    const alongs = onPlane.map(plane.along);
    near(Math.max(...alongs), plane.run, 'handle up to the counter edge', 0.5);
  });

  it('carries the walkable plane down to the foot on the head and bristles', async () => {
    const pts = await vertices(['broomHead', 'broomBristles']);
    const onPlane = pts.filter((p) => plane.y(p) - p.y < 0.1);
    near(Math.min(...onPlane.map(plane.along)), 0, 'bristles at the foot', 0.5);
    expect(Math.max(...onPlane.map(plane.along))).toBeGreaterThan(10);
  });
});

describe('the props this batch covers', () => {
  it('are the three leaning and overhanging Kitchen brushes', () => {
    const covered = ['wood-spoon', 'paper-cookbook', 'wood-broom'];
    const parts: Record<string, Box3> = {
      'wood-spoon': part('spoon'),
      'paper-cookbook': part('cookbook'),
      'wood-broom': unionBox(part('broom'), part('broomBristles')),
    };
    for (const m of covered) inside(parts[m]!, brushBounds(brushOf(m)), m);
    expect((side as PropSidecar).prop).toBe(NAME);
  });
});
