/**
 * Laundry prop touch-ups (issue #168, P80): the catch-ledge prop for the three P51
 * `metal-bracket` brushes on the right wall, the dryer cord rerouted to the shell's 240 V
 * receptacle, and the dryer's drum lamp lens under the scene's `DRUM_LAMP`.
 *
 * Collision stays on the brushes, so each ledge top (a walkable surface) must sit on its
 * brush within `TOLERANCE` game meters (0.2 m = 5 mm real); the dryer checks are about
 * where render-only parts land in the room.
 */
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../src/maps/laundry-room';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Document } from '@gltf-transform/core';
import type { Box3, Brush, Vec3 } from '../../src/sim/types';
import { readGlb, readSidecar, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/laundry/props/', import.meta.url).pathname;
const TOLERANCE = 0.2;
const MAX_TRIANGLES = 30_000;

/** The shell's 240 V receptacle (`OUTLET_240` in `rooms/laundry_shell.py`), game meters. */
const OUTLET_240 = { x: 50.8, y: 44, z: -49.6 };
/** P68's louvered vent plate on the back wall spans these x (game meters). */
const VENT_PLATE_X = { min: 53, max: 59 };

function brushBounds(b: Brush): Box3 {
  const { x: sx, y: sy, z: sz } = b.size;
  return {
    min: { x: b.position.x - sx / 2, y: b.position.y - sy / 2, z: b.position.z - sz / 2 },
    max: { x: b.position.x + sx / 2, y: b.position.y + sy / 2, z: b.position.z + sz / 2 },
  };
}

/** The inverse of `shelf.py`'s `_shelf_brush` for `metal-bracket`: the right-wall catch ledges. */
const ledgeBrushes = (): Brush[] =>
  LAUNDRY_ROOM.brushes.filter(
    (b) => b.material === 'metal-bracket' && !(Math.abs(b.position.x) <= 21 && b.size.x <= 1),
  );

function part(side: PropSidecar, name: string): Box3 {
  const box = side.parts[name];
  if (!box)
    throw new Error(
      `${side.prop}: sidecar has no part ${name} (has ${Object.keys(side.parts).join(', ')})`,
    );
  return box;
}

/** Placed game-space bounds of one material slot of a GLB node. */
function slotBox(doc: Document, node: string, material: string, placement: Vec3): Box3 {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  const el: number[] = [];
  for (const n of doc.getRoot().listNodes()) {
    if (n.getName() !== node) continue;
    const m = n.getWorldMatrix();
    for (const prim of n.getMesh()?.listPrimitives() ?? []) {
      const pos = prim.getAttribute('POSITION');
      if (!pos || prim.getMaterial()?.getName() !== material) continue;
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, el);
        const [x, y, z] = [el[0]!, el[1]!, el[2]!];
        const p = {
          x: m[0] * x + m[4] * y + m[8] * z + m[12] + placement.x,
          y: m[1] * x + m[5] * y + m[9] * z + m[13] + placement.y,
          z: m[2] * x + m[6] * y + m[10] * z + m[14] + placement.z,
        };
        for (const k of ['x', 'y', 'z'] as const) {
          min[k] = Math.min(min[k], p[k]);
          max[k] = Math.max(max[k], p[k]);
        }
      }
    }
  }
  if (min.x === Infinity) throw new Error(`no ${material} vertices on node ${node}`);
  return { min, max };
}

const near = (actual: number, expected: number, what: string): void => {
  expect(Math.abs(actual - expected), `${what}: ${actual} vs ${expected}`).toBeLessThanOrEqual(
    TOLERANCE,
  );
};

describe('catch ledges (P80)', () => {
  const side = readSidecar(`${DIR}ledges.bounds.json`);
  const NAMES: Record<number, string> = { 61: 'catchShelf', 49: 'ledgeUpper', 38: 'ledgeLower' };

  it('covers exactly the three right-wall metal-bracket brushes', () => {
    const tops = ledgeBrushes()
      .map((b) => b.position.y + b.size.y / 2)
      .sort((a, b) => a - b);
    expect(tops).toEqual([38, 49, 61]);
  });

  it('models each ledge top on its brush top and footprint', () => {
    for (const b of ledgeBrushes()) {
      const brush = brushBounds(b);
      const name = NAMES[brush.max.y];
      if (!name) throw new Error(`unexpected ledge top ${brush.max.y}`);
      const top = part(side, name);
      near(top.max.y, brush.max.y, `${name} top`);
      for (const k of ['x', 'z'] as const) {
        near(top.min[k], brush.min[k], `${name} min.${k}`);
        near(top.max[k], brush.max[k], `${name} max.${k}`);
      }
      // The brackets hang under the top, inside the footprint and against the wall.
      const bracket = part(side, `${name}Bracket`);
      expect(bracket.max.y).toBeLessThanOrEqual(brush.min.y + TOLERANCE);
      for (const k of ['x', 'z'] as const) {
        expect(bracket.min[k]).toBeGreaterThanOrEqual(brush.min[k] - TOLERANCE);
        expect(bracket.max[k]).toBeLessThanOrEqual(brush.max[k] + TOLERANCE);
      }
    }
  });

  it('is a valid prop GLB in budget', async () => {
    const glb = await readGlb(`${DIR}ledges.glb`);
    expect(glb.triangles).toBeLessThanOrEqual(MAX_TRIANGLES);
    expect(glb.materials).toEqual(side.materials);
    for (const id of glb.materials) {
      expect(MATERIAL_FAMILIES as readonly string[]).toContain(id.split('-')[0]);
    }
    for (const p of Object.keys(side.parts)) expect(glb.nodeNames).toContain(p);
  });
});

describe('dryer cord and drum lamp (P80)', () => {
  const side = readSidecar(`${DIR}dryer.bounds.json`);

  it('plugs the cord into the 240 V receptacle, clear of the vent plate', async () => {
    // The plug is the cord part's plastic-plug slot (the cord is one part behind the cabinet).
    const glb = await readGlb(`${DIR}dryer.glb`);
    const plug = slotBox(glb.document, 'cord', 'plastic-plug', side.placement);
    const c = {
      x: (plug.min.x + plug.max.x) / 2,
      y: (plug.min.y + plug.max.y) / 2,
      z: (plug.min.z + plug.max.z) / 2,
    };
    const d = Math.hypot(c.x - OUTLET_240.x, c.y - OUTLET_240.y, c.z - OUTLET_240.z);
    expect(d, `plug at (${c.x}, ${c.y}, ${c.z})`).toBeLessThanOrEqual(2);
    // Neither the plug nor the cord reaches the plate.
    expect(plug.max.x).toBeLessThan(VENT_PLATE_X.min);
    expect(part(side, 'cord').max.x).toBeLessThan(VENT_PLATE_X.min);
    // The plug stands in front of the wall face (z -50), not in it.
    expect(plug.min.z).toBeGreaterThan(-50);
  });

  it('has a lens in the top of the drum opening, off the walkable floor', () => {
    const lens = part(side, 'drumLamp');
    const floor = part(side, 'drumFloor');
    expect(lens.min.y).toBeGreaterThan(27);
    expect(lens.max.y).toBeLessThanOrEqual(part(side, 'drumBack').max.y + TOLERANCE);
    for (const k of ['x', 'z'] as const) {
      expect(lens.min[k]).toBeGreaterThanOrEqual(floor.min[k]);
      expect(lens.max[k]).toBeLessThanOrEqual(floor.max[k]);
    }
    expect(side.materials.some((m) => m === 'glass-lens' || m === 'plastic-lens')).toBe(true);
  });

  it('keeps the lens a named node in the GLB', async () => {
    const glb = await readGlb(`${DIR}dryer.glb`);
    expect(glb.nodeNames).toContain('drumLamp');
  });
});
