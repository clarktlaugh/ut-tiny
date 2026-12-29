/**
 * Kid's Bedroom props batch 1 against the grey box (issue #215, docs/ART.md "The prop pattern").
 *
 * The bed (frame, mattress, rumpled duvet over the fold brushes, the duvet corner down the
 * 35° ramp, pillow, dust bunnies, the crawl space under it), the toy chest (walls, rim,
 * tray, the lid propped against the wall, the twenty-column block stair, a few toys inside)
 * and the bookshelf (carcass, shelves, the book row with its missing-book window, the flat
 * books, the toy block and the trophy). Collision stays on the brushes, so every walkable
 * surface, gap and ledge sits on its brush group within `TOLERANCE` game meters (0.2 m = 5 mm
 * real). Bounds come from the sidecars; planes and gaps are checked on the GLB vertices.
 */
import { describe, expect, it } from 'vitest';
import { KIDS_BEDROOM } from '../../src/maps/kids-bedroom';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, Vec3 } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/bedroom/props/', import.meta.url).pathname;
const TOLERANCE = 0.2;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;

/** Triangle budget per GLB (issue #215): the bed gets 60 k for the duvet. */
const BUDGET: Record<string, number> = { bed: 60_000, toy_chest: 30_000, bookshelf: 30_000 };
const PROPS = Object.keys(BUDGET);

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
  KIDS_BEDROOM.brushes.filter((b) => materials.includes(b.material));
const only = (material: string, pick: (b: Brush) => boolean = () => true): Box3 => {
  const found = brushesOf(material).filter(pick);
  expect(found, `one ${material} brush`).toHaveLength(1);
  return brushBounds(found[0]!);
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

/** Placed game-space vertices of a prop GLB, by node name. */
async function vertices(name: string): Promise<Map<string, Vec3[]>> {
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
}

const nodePoints = (all: Map<string, Vec3[]>, name: string): Vec3[] => {
  const pts = all.get(name);
  if (!pts?.length) throw new Error(`no vertices for node ${name}`);
  return pts;
};

/** Inside a box's footprint (x, z) grown by `grow` (negative shrinks). */
const inXZ = (p: Vec3, b: Box3, grow = 0): boolean =>
  p.x >= b.min.x - grow && p.x <= b.max.x + grow && p.z >= b.min.z - grow && p.z <= b.max.z + grow;
const inBox = (p: Vec3, b: Box3, grow = 0): boolean =>
  inXZ(p, b, grow) && p.y >= b.min.y - grow && p.y <= b.max.y + grow;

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
    expect(glb.triangles).toBeLessThanOrEqual(BUDGET[name]!);
    expect(glb.triangles).toBe(side.triangles);
    expect(glb.bytes).toBe(side.glbBytes);
    for (const p of Object.keys(side.parts))
      expect(glb.nodeNames, `node for part ${p}`).toContain(p);
  });

  it('is placed in the Kid’s Bedroom at the map scale, on the floor', () => {
    expect(side.map).toBe(KIDS_BEDROOM.name);
    expect(side.scale).toBe(KIDS_BEDROOM.scale);
    expect(side.placement.y).toBe(0);
    expect(side.bounds.min.y).toBeGreaterThanOrEqual(-TOLERANCE);
  });
});

describe('bed against the mattress, headboard, leg, duvet, pillow and dust-bunny brushes', () => {
  const side = sidecar('bed');
  const slab = only('fabric-mattress');
  const board = only('wood-headboard');
  const pillow = only('fabric-pillow');
  const lumps = brushesOf('fabric-duvet')
    .filter((b) => b.shape === 'box')
    .map(brushBounds)
    .sort((a, b) => topOf(a) - topOf(b));
  const ramp = brushesOf('fabric-duvet').find((b) => b.shape === 'ramp')!;
  const rampBox = brushBounds(ramp);
  /** Height of the ramp plane at z: it climbs toward −Z (yaw π) from the floor to the plateau. */
  const rampY = (z: number): number =>
    (ramp.size.y * Math.min(Math.max(rampBox.max.z - z, 0), ramp.size.z)) / ramp.size.z;

  it('frames the plateau: mattress top at 22 m, rails, headboard and pillow on their brushes', () => {
    expect(lumps.map(topOf)).toEqual([23, 24]);
    near(part(side, 'mattress').max.y, topOf(slab), 'mattress top');
    sameBox(part(side, 'frame'), { min: { ...slab.min }, max: { ...slab.max, y: 13 } }, 'frame', [
      'x',
      'y',
    ]);
    near(part(side, 'frame').max.z, slab.max.z, 'foot rail');
    sameBox(part(side, 'headboard'), board, 'headboard');
    sameBox(part(side, 'pillow'), pillow, 'pillow');
  });

  it('keeps the crawl space open: nothing but legs and dust bunnies below 8 m under the bed', async () => {
    const pts = await vertices('bed');
    near(part(side, 'underside').min.y, slab.min.y, 'crawl-space ceiling');
    const inside: Box3 = {
      min: { ...slab.min, z: board.max.z },
      max: { ...slab.max },
    };
    let checked = 0;
    for (const name of ['frame', 'underside', 'mattress', 'duvet', 'duvetRamp', 'pillow']) {
      for (const p of nodePoints(pts, name)) {
        if (!inXZ(p, inside, -0.3)) continue;
        expect(p.y, `${name} at ${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBeGreaterThanOrEqual(
          slab.min.y - TOLERANCE,
        );
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
    const legs = brushesOf('wood-bedleg').map(brushBounds);
    for (const p of nodePoints(pts, 'legs'))
      expect(
        legs.some((l) => inBox(p, l, TOLERANCE)),
        `leg vertex ${p.x},${p.z}`,
      ).toBe(true);
    within(
      part(side, 'dustBunnies'),
      unionBox(...brushesOf('fabric-dustbunny').map(brushBounds)),
      'dust bunnies',
    );
  });

  it('lays the duvet on the plateau and over each fold at its brush top', async () => {
    const pts = nodePoints(await vertices('bed'), 'duvet');
    const [a, b] = lumps as [Box3, Box3];
    // P164: the duvet rolls over each fold edge in a 2.6 m cosine (plus 0.15 m wobble), so
    // only the band within ROLL of an edge leaves its plane; the tops either side hold.
    const ROLL = 1.5;
    const counts = [0, 0, 0];
    for (const p of pts) {
      if (!inXZ(p, slab, -1) || p.z < pillow.max.z + 2) continue;
      if (inXZ(p, b, -ROLL)) {
        near(p.y, topOf(b), `fold B at ${p.x.toFixed(1)},${p.z.toFixed(1)}`);
        counts[2]!++;
      } else if (inXZ(p, a, -ROLL) && !inXZ(p, b, ROLL)) {
        near(p.y, topOf(a), `fold A at ${p.x.toFixed(1)},${p.z.toFixed(1)}`);
        counts[1]!++;
      } else if (!inXZ(p, a, ROLL)) {
        near(p.y, topOf(slab), `plateau at ${p.x.toFixed(1)},${p.z.toFixed(1)}`);
        counts[0]!++;
      }
    }
    expect(counts[0]).toBeGreaterThan(1000);
    expect(counts[1]).toBeGreaterThan(50);
    expect(counts[2]).toBeGreaterThan(50);
    const duvet = part(side, 'duvet');
    near(duvet.max.y, topOf(b), 'duvet top');
    expect(duvet.max.x, 'hangs over the room side').toBeLessThanOrEqual(slab.max.x + 0.3);
    expect(duvet.max.z, 'hangs over the foot').toBeLessThanOrEqual(slab.max.z + 0.5);
    expect(duvet.min.y, 'hangs above the crawl space').toBeGreaterThan(slab.min.y + 4);
  });

  it('rolls the duvet over each fold edge instead of stepping (P164)', async () => {
    const pts = nodePoints(await vertices('bed'), 'duvet');
    const [a, b] = lumps as [Box3, Box3];
    // Across the middle of the folds (z −26..−22), every vertex between x −62 and −38 is part
    // of a 2.6 m roll or a top: sorted by x, no two neighbours climb more than 1.1 m per m (the
    // cosine roll peaks near 0.6; P102's 0.8 m smoothstep hit 1.2) and the flanks hold
    // vertices part way up.
    const row = pts
      .filter((p) => Math.abs(p.z + 24) < 2 && p.x > a.min.x - 2 && p.x < a.max.x + 2)
      .filter((p) => p.y > topOf(slab) - 0.5);
    const strip = new Map<number, number>();
    for (const p of row) {
      const k = Math.round(p.x * 10);
      strip.set(k, Math.max(strip.get(k) ?? -Infinity, p.y));
    }
    const xs = [...strip.keys()].sort((m, n) => m - n);
    for (let i = 1; i < xs.length; i++) {
      const dx = (xs[i]! - xs[i - 1]!) / 10;
      const dy = Math.abs(strip.get(xs[i]!)! - strip.get(xs[i - 1]!)!);
      expect(dy / Math.max(dx, 0.3), `slope at x ${xs[i]! / 10}`).toBeLessThan(1.1);
    }
    const midA = row.filter((p) => p.y > topOf(slab) + 0.3 && p.y < topOf(a) - 0.3).length;
    const midB = row.filter((p) => p.y > topOf(a) + 0.3 && p.y < topOf(b) - 0.3).length;
    expect(midA, 'vertices part way up fold A').toBeGreaterThan(12);
    expect(midB, 'vertices part way up fold B').toBeGreaterThan(12);
  });

  it('drapes the corner down the 35° ramp on its plane, flanks to the floor', async () => {
    const pts = nodePoints(await vertices('bed'), 'duvetRamp');
    let checked = 0;
    for (const p of pts) {
      if (p.x < rampBox.min.x + 0.5 || p.x > rampBox.max.x - 0.5) continue;
      if (p.z < rampBox.min.z + 0.5 || p.z > rampBox.max.z - 0.5) continue;
      if (p.y < 0.5) continue; // the back panel at the crawl space
      near(p.y, rampY(p.z), `ramp at ${p.x.toFixed(1)},${p.z.toFixed(1)}`);
      checked++;
    }
    expect(checked).toBeGreaterThan(200);
    const box = part(side, 'duvetRamp');
    within(
      box,
      {
        min: { ...rampBox.min, x: rampBox.min.x - 0.3 },
        max: { ...rampBox.max, x: rampBox.max.x + 0.3, z: rampBox.max.z + 1.5 },
      },
      'ramp drape',
    );
    near(box.min.y, 0, 'flanks reach the floor');
  });
});

describe('toy chest against the chest, tray and block brushes', () => {
  const side = sidecar('toy_chest');
  const chest = brushesOf('wood-chest').map(brushBounds);
  const bottom = chest.find((b) => topOf(b) < 1)!;
  const walls = chest
    .filter((b) => topOf(b) > 19 && b.max.x - b.min.x < 3)
    .sort((a, b) => a.min.x - b.min.x);
  const lintel = chest.find((b) => b.max.x - b.min.x > 20 && topOf(b) > 19)!;
  const tray = only('wood-tray');
  const stair = brushesOf('wood-block', 'plastic-block')
    .filter((b) => b.position.x < 20)
    .map(brushBounds)
    .sort((a, b) => topOf(a) - topOf(b));

  it('builds the walls, lintel, bottom and tray on their brushes, rim at 20 m', () => {
    sameBox(part(side, 'bottom'), bottom, 'bottom');
    sameBox(part(side, 'wallL'), walls[0]!, 'left wall');
    sameBox(part(side, 'wallR'), walls[1]!, 'right wall');
    sameBox(part(side, 'front'), lintel, 'front lintel');
    sameBox(part(side, 'tray'), tray, 'tray');
    for (const n of ['wallL', 'wallR', 'front']) near(part(side, n).max.y, 20, `${n} rim`);
    const back = part(side, 'back');
    expect(back.max.z - back.min.z, 'back panel is thin').toBeLessThanOrEqual(TOLERANCE);
    near(back.min.z, -60, 'back panel on the wall line');
  });

  it('leaves the inside open: nothing of the chest itself between the walls but the tray', async () => {
    const pts = await vertices('toy_chest');
    const inner: Box3 = {
      min: { x: walls[0]!.max.x, y: bottom.max.y, z: -60 + TOLERANCE },
      max: { x: walls[1]!.min.x, y: 20, z: lintel.min.z },
    };
    for (const name of ['bottom', 'wallL', 'wallR', 'front', 'back', 'tray']) {
      for (const p of nodePoints(pts, name)) {
        if (!inBox(p, inner, -TOLERANCE) || inBox(p, tray, TOLERANCE)) continue;
        throw new Error(`${name} vertex inside the chest at ${p.x},${p.y},${p.z}`);
      }
    }
  });

  it('props the lid upright against the wall over the back of the rim', () => {
    const lid = part(side, 'lid');
    expect(lid.min.y).toBeGreaterThanOrEqual(20 - 0.3);
    expect(lid.min.z).toBeGreaterThanOrEqual(-60 - TOLERANCE);
    expect(lid.max.z, 'covers at most the last 1.3 m of the rim').toBeLessThanOrEqual(-60 + 1.3);
    near(lid.max.y - 20, 16, 'lid as tall as the chest is deep');
  });

  it('stacks twenty block columns as the stair, each tread at its brush top', async () => {
    expect(stair).toHaveLength(20);
    const pts = await vertices('toy_chest');
    stair.forEach((b, k) => {
      const box = part(side, `block${k}`);
      sameBox(box, b, `block ${k}`, ['x', 'z']);
      near(box.min.y, 0, `block ${k} on the floor`);
      // The tread: the highest vertices over the brush footprint are the brush top (studs 0.14 m proud).
      const tread = nodePoints(pts, `block${k}`).filter((p) => inXZ(p, b, TOLERANCE));
      const high = Math.max(...tread.map((p) => p.y));
      expect(high, `block ${k} tread`).toBeGreaterThanOrEqual(topOf(b) - 0.05);
      expect(high, `block ${k} tread`).toBeLessThanOrEqual(topOf(b) + TOLERANCE);
    });
  });

  it('keeps the toys inside the chest and clear of the rocket and its ammo', () => {
    const rocket = KIDS_BEDROOM.pickups.filter(
      (p) => p.weapon === 'rocket' && inXZ(p.position, bottom),
    );
    expect(rocket).toHaveLength(2);
    for (const n of ['ball', 'looseBlocks', 'plush']) {
      const box = part(side, n);
      within(
        box,
        {
          min: { x: walls[0]!.max.x, y: 0, z: -60 },
          max: { x: walls[1]!.min.x, y: 20, z: lintel.max.z },
        },
        n,
      );
      for (const p of rocket) {
        const dx = Math.max(box.min.x - p.position.x, 0, p.position.x - box.max.x);
        const dz = Math.max(box.min.z - p.position.z, 0, p.position.z - box.max.z);
        expect(Math.hypot(dx, dz), `${n} to the ${p.type} at ${p.position.x}`).toBeGreaterThan(2.5);
      }
    }
  });
});

describe('bookshelf against the shelf, book, toy block and trophy brushes', () => {
  const side = sidecar('bookshelf');
  const shelf = brushesOf('laminate-shelf').map(brushBounds);
  const sides = shelf.filter((b) => b.max.y - b.min.y > 40).sort((a, b) => a.min.x - b.min.x);
  const boards = shelf.filter((b) => b.max.y - b.min.y <= 2).sort((a, b) => topOf(a) - topOf(b));
  const books = brushesOf('paper-book').map(brushBounds);
  const row = books.filter((b) => b.max.y - b.min.y > 5).sort((a, b) => a.min.x - b.min.x);
  const flat = books.filter((b) => b.max.y - b.min.y <= 5).sort((a, b) => topOf(a) - topOf(b));

  it('builds the carcass on its brushes: shelves at 12, 24, 36 and the top at 48', () => {
    expect(boards.map(topOf)).toEqual([12, 24, 36, 48]);
    sameBox(part(side, 'sideL'), sides[0]!, 'left side');
    sameBox(part(side, 'sideR'), sides[1]!, 'right side');
    boards.forEach((b, i) => sameBox(part(side, `shelf${i + 1}`), b, `shelf ${i + 1}`));
    const back = part(side, 'back');
    expect(back.max.z - back.min.z).toBeLessThanOrEqual(TOLERANCE);
    near(back.min.z, -60, 'back panel on the wall line');
  });

  it('stands the book row on level 2 with tops at 34 m and the missing-book window open', async () => {
    expect(row).toHaveLength(2);
    sameBox(part(side, 'books'), unionBox(...row), 'book row');
    const pts = nodePoints(await vertices('bookshelf'), 'books');
    const gap = { min: row[0]!.max.x, max: row[1]!.min.x };
    for (const p of pts) {
      const inGap = p.x > gap.min + TOLERANCE && p.x < gap.max - TOLERANCE;
      expect(inGap && p.y > row[0]!.min.y + TOLERANCE, `book in the window at ${p.x},${p.y}`).toBe(
        false,
      );
    }
    // Book tops: every half meter along the row, the books there reach 34 m within the tolerance.
    for (const b of row) {
      for (let x = b.min.x + 0.5; x < b.max.x - 0.5; x += 0.5) {
        const high = Math.max(...pts.filter((p) => Math.abs(p.x - x) < 0.5).map((p) => p.y));
        near(high, topOf(b), `book top at x ${x.toFixed(1)}`);
      }
    }
  });

  it('puts the flat books, the toy block and the trophy on their brushes', () => {
    expect(flat).toHaveLength(2);
    sameBox(part(side, 'floorBook'), flat[0]!, 'floor book');
    sameBox(part(side, 'flatBook'), flat[1]!, 'picture book on level 3');
    const block = only('plastic-block', (b) => b.position.x > 20);
    sameBox(part(side, 'toyBlock'), block, 'toy block', ['x', 'z']);
    near(part(side, 'toyBlock').min.y, block.min.y, 'toy block on level 1');
    near(part(side, 'toyBlock').max.y, topOf(block), 'toy block top (studs)');
    const cup = only('metal-trophy');
    within(part(side, 'trophy'), cup, 'trophy');
    near(part(side, 'trophy').max.y, topOf(cup), 'trophy rim');
    near(part(side, 'trophy').min.y, 48, 'trophy on the top');
  });
});
