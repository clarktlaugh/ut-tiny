/**
 * Home Theater props batch 2 against the grey box (issue #233, docs/ART.md "The prop pattern"):
 * the screen with its bezel ledge, mount and hanging cable; the speaker towers and the
 * subwoofers with their pulsing cones; the media console with the receiver, the cable box, the
 * centre speaker, the tealight and the discs.
 *
 * Collision stays on the brushes, so every walkable surface of these models must sit on its
 * brush within `TOLERANCE` game meters (0.2 m = 5 mm real): the sidecar bounds of named parts
 * against brush bounds, and the GLB's own vertices: nothing a pawn could stand in floats just
 * above a walkable top unless it is inside another brush. The theater has no movers; the two
 * sub cones are their own nodes, named in the sidecar's `scheduled` table with the jump pad each
 * one pulses with.
 */
import { describe, expect, it } from 'vitest';
import type { Document } from '@gltf-transform/core';
import { HOME_THEATER } from '../../src/maps/home-theater';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, Vec3 } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/theater/props/', import.meta.url).pathname;
const TOLERANCE = 0.2;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;
const BUDGET = 30_000;
const PROPS = ['screen', 'speakers', 'console'];
const SIDES = ['Left', 'Right'] as const;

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
  HOME_THEATER.brushes.filter((b) => materials.includes(b.material));
const boxesOf = (...materials: string[]): Box3[] => brushesOf(...materials).map(brushBounds);
const top = (b: Box3): number => b.max.y;
const cx = (b: Box3): number => (b.min.x + b.max.x) / 2;
const cz = (b: Box3): number => (b.min.z + b.max.z) / 2;
/** The brush of a list whose centre is on the given side of x = 0. */
const onSide = (boxes: Box3[], side: 'Left' | 'Right'): Box3[] =>
  boxes.filter((b) => (side === 'Left' ? cx(b) < 0 : cx(b) > 0));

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

/** `actual` lies inside `outer` grown by `tol` on the given axes. */
function inside(
  actual: Box3,
  outer: Box3,
  what: string,
  axes: ('x' | 'y' | 'z')[] = ['x', 'y', 'z'],
  tol = TOLERANCE,
): void {
  for (const k of axes) {
    expect(actual.min[k], `${what} min.${k}`).toBeGreaterThanOrEqual(outer.min[k] - tol);
    expect(actual.max[k], `${what} max.${k}`).toBeLessThanOrEqual(outer.max[k] + tol);
  }
}

function part(side: PropSidecar, name: string): Box3 {
  const box = side.parts[name];
  if (!box)
    throw new Error(`${side.prop}: no part ${name} (has ${Object.keys(side.parts).join(', ')})`);
  return box;
}

const sidecar = (name: string): PropSidecar => readSidecar(`${DIR}${name}.bounds.json`);

/** Placed game-space vertices of the GLB's nodes (all, or the named ones), tagged by node. */
async function vertices(name: string, nodes?: string[]): Promise<{ node: string; p: Vec3 }[]> {
  const glb = await readGlb(`${DIR}${name}.glb`);
  return nodePoints(glb.document, sidecar(name).placement, nodes);
}

function nodePoints(doc: Document, placement: Vec3, nodes?: string[]): { node: string; p: Vec3 }[] {
  const out: { node: string; p: Vec3 }[] = [];
  const el: number[] = [];
  for (const node of doc.getRoot().listNodes()) {
    if (nodes && !nodes.includes(node.getName())) continue;
    const m = node.getWorldMatrix();
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, el);
        const [x, y, z] = [el[0]!, el[1]!, el[2]!];
        out.push({
          node: node.getName(),
          p: {
            x: m[0] * x + m[4] * y + m[8] * z + m[12] + placement.x,
            y: m[1] * x + m[5] * y + m[9] * z + m[13] + placement.y,
            z: m[2] * x + m[6] * y + m[10] * z + m[14] + placement.z,
          },
        });
      }
    }
  }
  if (!out.length) throw new Error(`no vertices for ${name}`);
  return out;
}

const within = (p: Vec3, b: Box3, grow = 0): boolean =>
  p.x >= b.min.x - grow &&
  p.x <= b.max.x + grow &&
  p.y >= b.min.y - grow &&
  p.y <= b.max.y + grow &&
  p.z >= b.min.z - grow &&
  p.z <= b.max.z + grow;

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

  it('is placed in the Home Theater at the map scale, nothing under the floor', () => {
    expect(side.map).toBe(HOME_THEATER.name);
    expect(side.scale).toBe(HOME_THEATER.scale);
    expect(side.bounds.min.y).toBeGreaterThanOrEqual(-TOLERANCE);
  });

  it('floats nothing above a walkable top that is not inside a brush', async () => {
    // Pawn space: the 3 m over any brush top, inside its footprint: 0.5 m in from the edges (the
    // cable drapes over the tower's back edge), 1 m on the cable brushes (a 1.6 m round cable
    // bends over about a metre where it steps down from one rung onto the next).
    const all = HOME_THEATER.brushes.map(brushBounds);
    const tops = HOME_THEATER.brushes
      .map((b) => ({ box: brushBounds(b), inset: b.material === 'plastic-cable' ? 1 : 0.5 }))
      .filter(({ box: b }) => b.max.x - b.min.x > 1.2 && b.max.z - b.min.z > 1.2);
    const pts = await vertices(name);
    const bad: string[] = [];
    for (const { node, p } of pts) {
      if (node === 'flame') continue; // inside the kill volume, checked below
      for (const { box: b, inset: e } of tops) {
        const footprint =
          p.x > b.min.x + e && p.x < b.max.x - e && p.z > b.min.z + e && p.z < b.max.z - e;
        if (!footprint || p.y <= b.max.y + TOLERANCE || p.y > b.max.y + 3) continue;
        if (all.some((o) => within(p, o, TOLERANCE))) continue;
        bad.push(
          `${node} over ${b.max.y} (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})`,
        );
        break;
      }
    }
    expect(bad.slice(0, 8), `${bad.length} vertices float over a walkable top`).toEqual([]);
  });
});

describe('screen against the bezel, screen-face and cable brushes', () => {
  const side = sidecar('screen');
  const bezel = boxesOf('plastic-bezel')[0]!;
  const face = boxesOf('emissive-screen')[0]!;
  const cables = boxesOf('plastic-cable');

  it('finds the panel, its lit face and 2 x 8 cable brushes', () => {
    expect(boxesOf('plastic-bezel')).toHaveLength(1);
    expect(boxesOf('emissive-screen')).toHaveLength(1);
    expect(cables).toHaveLength(16);
  });

  it('makes the top bezel ledge the full brush top, the panel inside its brush', () => {
    sameBox(part(side, 'bezel'), bezel, 'bezel', ['x', 'z']);
    near(top(part(side, 'bezel')), top(bezel), 'bezel top');
    inside(part(side, 'panel'), unionBox(bezel, face), 'panel');
    near(part(side, 'panel').min.y, bezel.min.y, 'panel bottom');
  });

  it('puts the emissive glass on the screen-face brush', () => {
    sameBox(part(side, 'screen'), face, 'screen');
  });

  it('keeps the mount behind the panel, its hooks just past the top corners and under the ledge', () => {
    const mount = part(side, 'mount');
    expect(mount.max.z).toBeLessThanOrEqual(bezel.min.z + 1.0);
    expect(mount.max.y).toBeLessThan(top(bezel));
    expect(mount.max.x).toBeLessThanOrEqual(bezel.max.x + 2.5);
    expect(mount.min.x).toBeGreaterThanOrEqual(bezel.min.x - 2.5);
  });

  it.each(SIDES)(
    'hangs the %s cable: the coil, five rungs and two long loops on their brushes',
    (s) => {
      const mine = onSide(cables, s).sort((a, b) => top(b) - top(a)); // coil, rungs 4..0, A, B
      expect(mine).toHaveLength(8);
      const [coil, r4, r3, r2, r1, r0, loopA, loopB] = mine as [Box3, ...Box3[]];
      const named: [string, Box3, number][] = [
        [`coil${s}`, coil, 0.75],
        [`rung${s}4`, r4!, 0.65],
        [`rung${s}3`, r3!, 0.7],
        [`rung${s}2`, r2!, 0.7],
        [`rung${s}1`, r1!, 0.7],
        [`rung${s}0`, r0!, 0.7],
        [`longLoop${s}A`, loopA!, 0.75],
        [`longLoop${s}B`, loopB!, 0.75],
      ];
      for (const [n, brush, cover] of named) {
        const p = part(side, n);
        near(top(p), top(brush), `${n} top`);
        inside(p, brush, n);
        // The run covers most of its brush; the bends at its ends (in `cable*`) fill the rest.
        for (const k of ['x', 'z'] as const)
          expect(
            (p.max[k] - p.min[k]) / (brush.max[k] - brush.min[k]),
            `${n} covers ${k}`,
          ).toBeGreaterThanOrEqual(cover);
      }
      const cable = part(side, `cable${s}`);
      expect(top(cable)).toBeLessThanOrEqual(top(bezel) + TOLERANCE);
    },
  );

  it('leaves the bezel hop and the tower tops clear: nothing of the cable over the bezel', async () => {
    const pts = await vertices(
      'screen',
      SIDES.map((s) => `cable${s}`),
    );
    for (const { p } of pts) {
      const overBezel =
        p.x > bezel.min.x && p.x < bezel.max.x && p.z > bezel.min.z && p.z < bezel.max.z;
      if (overBezel) expect(p.y, 'cable inside the panel only').toBeLessThanOrEqual(top(bezel));
    }
  });
});

describe('speakers against the tower, sub and grille-cloth brushes', () => {
  const side = sidecar('speakers') as PropSidecar & {
    scheduled?: Record<string, { jumpPad: number }>;
  };
  const towers = boxesOf('wood-speaker');
  const subs = boxesOf('wood-subwoofer');
  const cloth = boxesOf('fabric-grille');

  it('finds two towers, two subs and four grille cloths', () => {
    expect(towers).toHaveLength(2);
    expect(subs).toHaveLength(2);
    expect(cloth).toHaveLength(4);
  });

  it.each(SIDES)('stands the %s tower on its brush with its top the landing', (s) => {
    const brush = onSide(towers, s)[0]!;
    const front = onSide(cloth, s).find((c) => top(c) > 30)!;
    const t = part(side, `tower${s}`);
    sameBox(t, brush, `tower${s}`, ['x', 'z']);
    near(top(t), top(brush), `tower${s} top`);
    near(t.min.y, 0, `tower${s} on the carpet`);
    inside(part(side, `grille${s}`), front, `grille${s}`, ['x', 'z']);
    inside(part(side, `drivers${s}`), unionBox(brush, front), `drivers${s}`);
  });

  it.each(SIDES)(
    'makes the %s sub top the 18 m pad, the grille flush in it, the cone under it',
    (s) => {
      const brush = onSide(subs, s)[0]!;
      const front = onSide(cloth, s).find((c) => top(c) < 30)!;
      const topPlate = part(side, `subTop${s}`);
      sameBox(topPlate, brush, `subTop${s}`, ['x', 'z']);
      near(top(topPlate), top(brush), `subTop${s}`);
      sameBox(part(side, `sub${s}`), brush, `sub${s}`, ['x', 'z']);
      const grille = part(side, `subGrille${s}`);
      near(top(grille), top(brush), `subGrille${s} top`);
      inside(grille, brush, `subGrille${s}`);
      const cone = part(side, `subCone${s}`);
      inside(cone, brush, `subCone${s}`, ['x', 'z']);
      expect(top(cone), 'the cone has room to pulse under the grille').toBeLessThan(
        top(brush) - 0.5,
      );
      inside(part(side, `subCloth${s}`), front, `subCloth${s}`, ['x', 'y']);
      near(part(side, `subCloth${s}`).max.z, front.max.z, `subCloth${s} front`);
    },
  );

  it('names each sub cone with the scheduled jump pad it pulses with', () => {
    const table = side.scheduled ?? {};
    expect(Object.keys(table).sort()).toEqual(['subConeLeft', 'subConeRight']);
    for (const [name, { jumpPad }] of Object.entries(table)) {
      const pad = HOME_THEATER.jumpPads[jumpPad];
      expect(pad?.schedule, name).toBeDefined();
      const cone = part(side, name);
      near(pad!.position.x, cx(cone), `${name} x`, 0.5);
      near(pad!.position.z, cz(cone), `${name} z`, 0.5);
    }
  });
});

describe('console against the bench and the brushes on it', () => {
  const side = sidecar('console');
  const bench = boxesOf('wood-console')[0]!;
  const receiver = boxesOf('metal-receiver')[0]!;
  const display = boxesOf('emissive-display')[0]!;
  const cableBox = boxesOf('plastic-cablebox')[0]!;
  const centre = boxesOf('fabric-speaker')[0]!;
  const candle = boxesOf('glass-candle')[0]!;
  const flameVolume = HOME_THEATER.volumes!.find((v) => v.kind === 'kill')!;
  const vents = HOME_THEATER.volumes!.find((v) => v.kind === 'damage')!;

  it('makes the bench top the 18 m ledge across the whole brush', () => {
    const t = part(side, 'benchTop');
    sameBox(t, bench, 'benchTop', ['x', 'z']);
    near(top(t), top(bench), 'benchTop');
    for (const p of ['bench', 'benchDoors', 'drawers', 'benchInside'])
      inside(part(side, p), bench, p);
  });

  it('puts the receiver, the cable box and the centre speaker on their brushes', () => {
    for (const [n, brush] of [
      ['receiver', receiver],
      ['cableBox', cableBox],
      ['centreSpeaker', centre],
    ] as const) {
      const p = part(side, n);
      sameBox(p, brush, n, ['x', 'z']);
      near(top(p), top(brush), `${n} top`);
      near(p.min.y, top(bench), `${n} on the bench`);
    }
    sameBox(part(side, 'receiverDisplay'), display, 'receiverDisplay');
  });

  it('lays the receiver vents over the back half of its top, where the damage volume is', async () => {
    // The grille stands 0.2 mm proud of the lid, so it is what is over the lid; the lid is the brush top.
    const pts = await vertices('console', ['receiver']);
    const vent = pts.filter(({ p }) => p.y > top(receiver) + 0.005);
    expect(vent.length).toBeGreaterThan(50);
    for (const { p } of vent) {
      expect(p.y).toBeLessThanOrEqual(top(receiver) + TOLERANCE);
      inside({ min: p, max: p }, vents.box, 'vent grille', ['x', 'z']);
    }
  });

  it('sets the tealight on its brush and its flame inside the kill volume', () => {
    sameBox(part(side, 'candle'), candle, 'candle', ['x', 'z']);
    near(top(part(side, 'candle')), top(candle), 'candle top');
    inside(part(side, 'flame'), flameVolume.box, 'flame', ['x', 'y', 'z'], 0.05);
  });

  it('keeps the loose discs within 0.2 m of the bench top', () => {
    const d = part(side, 'discs');
    near(d.min.y, top(bench), 'discs bottom');
    expect(top(d)).toBeLessThanOrEqual(top(bench) + TOLERANCE);
    inside(d, bench, 'discs', ['x', 'z']);
  });
});
