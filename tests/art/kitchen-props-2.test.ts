/**
 * Kitchen props batch 2 against the grey box (issue #224, docs/ART.md "The prop pattern"):
 * the range with its cooktop, burners, pot, lid, hood and dish towel; the fridge with its
 * open door, egg-tray ladder, shelf, jug, crispers, magnets, notepad, drawing and the
 * cereal box.
 *
 * Collision stays on the brushes, so every walkable surface of these models must sit on
 * its brush within `TOLERANCE` game meters (0.2 m = 5 mm real): the sidecar bounds of
 * named parts against brush bounds, and, where a surface is a slope (the lid, the towel)
 * or a stair (the egg tray), the GLB's own vertices against the brush planes. The kitchen
 * has no movers; the two scheduled back burners are their own nodes, named in the
 * sidecar's `scheduled` table with the volume each one follows.
 */
import { describe, expect, it } from 'vitest';
import type { Document } from '@gltf-transform/core';
import { KITCHEN } from '../../src/maps/kitchen';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, Vec3 } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/kitchen/props/', import.meta.url).pathname;
const TOLERANCE = 0.2;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;
/** Triangles after meshopt; the fridge's interior earns it twice the usual budget. */
const BUDGET: Record<string, number> = { stove: 30_000, fridge: 60_000 };
const PROPS = ['stove', 'fridge'];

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
const top = (b: Box3): number => b.max.y;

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

/** Placed game-space vertices of the named GLB nodes (node transforms applied, meshopt decoded). */
async function vertices(name: string, nodes: string[]): Promise<Vec3[]> {
  const glb = await readGlb(`${DIR}${name}.glb`);
  return nodePoints(glb.document, nodes, sidecar(name).placement);
}

function nodePoints(doc: Document, nodes: string[], placement: Vec3): Vec3[] {
  const out: Vec3[] = [];
  const el: number[] = [];
  for (const node of doc.getRoot().listNodes()) {
    if (!nodes.includes(node.getName())) continue;
    const m = node.getWorldMatrix();
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, el);
        const [x, y, z] = [el[0]!, el[1]!, el[2]!];
        out.push({
          x: m[0] * x + m[4] * y + m[8] * z + m[12] + placement.x,
          y: m[1] * x + m[5] * y + m[9] * z + m[13] + placement.y,
          z: m[2] * x + m[6] * y + m[10] * z + m[14] + placement.z,
        });
      }
    }
  }
  if (!out.length) throw new Error(`no vertices for ${nodes.join(', ')}`);
  return out;
}

/** Material names on a node's primitives. */
async function nodeMaterials(name: string, node: string): Promise<string[]> {
  const glb = await readGlb(`${DIR}${name}.glb`);
  const n = glb.document
    .getRoot()
    .listNodes()
    .find((x) => x.getName() === node);
  return (n?.getMesh()?.listPrimitives() ?? []).map((p) => p.getMaterial()?.getName() ?? '');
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
    expect(glb.triangles).toBeLessThanOrEqual(BUDGET[name]!);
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

describe('stove against the range, burner, pot, lid, hood and towel brushes', () => {
  const side = sidecar('stove') as PropSidecar & {
    scheduled?: Record<string, { volume: number }>;
  };
  const range = boxesOf('enamel-stove');
  const body = range.find((b) => b.min.y < 1)!;
  const panel = range.find((b) => b !== body)!;
  const burners = boxesOf('steel-burner');
  const potBrushes = brushesOf('steel-pot');
  const potBase = potBrushes.find((b) => b.shape === 'cylinder')!;
  const potRing = unionBox(...potBrushes.filter((b) => b !== potBase).map(brushBounds));
  const pot = { x: potBase.position.x, z: potBase.position.z, r: potBase.size.x / 2 };
  const lidBrush = brushesOf('steel-lid')[0]!;
  const lid = brushBounds(lidBrush);
  /** The lid ramp climbs toward +x (yaw π/2): its plane at world x. */
  const lidY = (x: number): number => {
    const f = Math.min(Math.max((x - lid.min.x) / (lid.max.x - lid.min.x), 0), 1);
    return lid.min.y + (lid.max.y - lid.min.y) * f;
  };
  const hood = brushBounds(brushesOf('steel-hood')[0]!);
  const towelBrush = brushesOf('fabric-towel')[0]!;
  const towel = brushBounds(towelBrush);
  /** The towel ramp climbs toward −z (yaw π): its plane at world z. */
  const towelY = (z: number): number => {
    const f = Math.min(Math.max((towel.max.z - z) / (towel.max.z - towel.min.z), 0), 1);
    return towel.min.y + (towel.max.y - towel.min.y) * f;
  };
  const burnerNodes = ['burnerBackLeft', 'burnerBackRight', 'burnerFrontLeft'];

  it('finds the range body and panel, three burners, a pot, a lid ramp and a towel ramp', () => {
    expect(range).toHaveLength(2);
    expect(burners).toHaveLength(3);
    expect(potBrushes.length).toBeGreaterThan(8);
    expect(lidBrush.shape).toBe('ramp');
    expect(towelBrush.shape).toBe('ramp');
  });

  it('lays the cooktop on the body brush top and keeps the range in its footprint', () => {
    near(top(part(side, 'cooktop')), top(body), 'cooktop');
    sameBox(part(side, 'cooktop'), body, 'cooktop', ['x']);
    near(part(side, 'cooktop').max.z, body.max.z, 'cooktop front edge');
    sameBox(part(side, 'range'), body, 'range', ['x', 'z']);
    expect(top(part(side, 'range'))).toBeLessThanOrEqual(top(body) + TOLERANCE);
    for (const p of ['ovenDoor', 'backguard'])
      inside(part(side, p), unionBox(body, panel), p, ['x', 'y', 'z']);
    // Handle and knobs stand proud of the front by at most 2.5 m (6 cm real).
    for (const p of ['ovenHandle', 'knobs']) {
      inside(part(side, p), body, p, ['x', 'y']);
      expect(part(side, p).max.z, p).toBeLessThanOrEqual(body.max.z + 2.5);
    }
  });

  it('fills the backguard panel', () => {
    sameBox(part(side, 'backguard'), panel, 'backguard');
  });

  it('puts a coil on every burner brush, its top at the brush top, and one under the pot', () => {
    for (const [i, name] of burnerNodes.entries()) {
      const b = burners[i]!;
      inside(part(side, name), b, name, ['x', 'z']);
      near(top(part(side, name)), top(b), `${name} top`);
    }
    const under = part(side, 'burnerFrontRight');
    inside(under, { min: { ...potRing.min, y: 0 }, max: potRing.max }, 'coil under the pot', [
      'x',
      'z',
    ]);
    near(top(under), top(burners[0]!), 'coil under the pot');
    near(part(side, 'pot').min.y, top(under), 'the pot stands on its coil');
  });

  it('names the two scheduled burners with the damage volume each one follows', () => {
    const table = side.scheduled ?? {};
    expect(Object.keys(table).sort()).toEqual(['burnerBackLeft', 'burnerBackRight']);
    for (const [name, { volume }] of Object.entries(table)) {
      const v = KITCHEN.volumes?.[volume];
      expect(v?.kind, name).toBe('damage');
      expect(v?.schedule, name).toBeDefined();
      const box = part(side, name);
      near((v!.box.min.x + v!.box.max.x) / 2, (box.min.x + box.max.x) / 2, `${name} x`, 1);
      near((v!.box.min.z + v!.box.max.z) / 2, (box.min.z + box.max.z) / 2, `${name} z`, 1);
    }
  });

  it('turns the pot on its ring: outer wall, rim height, open inside down to the floor', async () => {
    sameBox(part(side, 'pot'), potRing, 'pot', ['x', 'z']);
    near(top(part(side, 'pot')), top(potRing), 'rim');
    const pts = await vertices('stove', ['pot']);
    const floor = top(brushBounds(potBase));
    for (const p of pts) {
      const r = Math.hypot(p.x - pot.x, p.z - pot.z);
      expect(r, 'inside the ring').toBeLessThanOrEqual(pot.r + TOLERANCE);
      // Nothing between the inner wall and the axis above the floor.
      if (r < pot.r - 1 - TOLERANCE)
        expect(p.y, `floor at r ${r}`).toBeLessThanOrEqual(floor + TOLERANCE);
    }
    const floorRing = pts.filter(
      (p) => Math.hypot(p.x - pot.x, p.z - pot.z) < pot.r - 1 && Math.abs(p.y - floor) < TOLERANCE,
    );
    expect(floorRing.length, 'a floor at the brush height').toBeGreaterThan(16);
  });

  it('lays the lid on the 42° lid plane, inside the ramp, knob underneath', async () => {
    inside(part(side, 'lid'), lid, 'lid', ['x', 'z']);
    near(part(side, 'lid').max.y, lid.max.y, 'lid top edge on the rim');
    for (const p of await vertices('stove', ['lid', 'lidKnob']))
      expect(p.y, `lid at x ${p.x}`).toBeLessThanOrEqual(lidY(p.x) + TOLERANCE);
    const face = (await vertices('stove', ['lid'])).filter((p) => p.y > lidY(p.x) - 0.1);
    expect(face.length).toBeGreaterThan(20);
    expect(await nodeMaterials('stove', 'lid')).toEqual(expect.arrayContaining(['steel-lid']));
  });

  it('fills the hood brush, its top the 72 m plateau', async () => {
    sameBox(part(side, 'hood'), hood, 'hood', ['x', 'y']);
    near(part(side, 'hood').min.z, hood.min.z, 'hood back');
    expect(part(side, 'hood').max.z).toBeLessThanOrEqual(hood.max.z + TOLERANCE);
    for (const p of ['hoodFilters', 'hoodLights']) inside(part(side, p), hood, p);
    for (const p of await vertices('stove', ['hood', 'hoodFilters', 'hoodLights']))
      expect(p.y).toBeLessThanOrEqual(hood.max.y + TOLERANCE);
  });

  it('drapes the towel on the 40° towel plane from the floor to the cooktop edge', async () => {
    inside(part(side, 'towel'), towel, 'towel', ['x']);
    near(part(side, 'towel').max.z, towel.max.z, 'towel foot', 0.5);
    near(part(side, 'towel').max.y, towel.max.y, 'towel top', 0.5);
    const pts = await vertices('stove', ['towel']);
    for (const p of pts)
      expect(p.y, `towel at z ${p.z}`).toBeLessThanOrEqual(towelY(p.z) + TOLERANCE);
    // The top face follows the plane: within 0.3 m below it along the ramp.
    const ramp = pts.filter((p) => p.z > towel.min.z + 1 && p.z < towel.max.z - 1);
    const onPlane = ramp.filter((p) => towelY(p.z) - p.y < 0.3);
    expect(onPlane.length / ramp.length).toBeGreaterThan(0.4);
  });
});

describe('fridge against the cabinet, door, interior and platform brushes', () => {
  const side = sidecar('fridge');
  const steel = boxesOf('steel-fridge');
  const liner = boxesOf('plastic-fridgeliner');
  const cabinet = unionBox(...steel, ...liner);
  const linerFloor = liner.find((b) => b.min.y < 0)!;
  const linerCeiling = liner.find((b) => b !== linerFloor)!;
  /** The fresh-food room the brushes leave open (inside the walls, floor to ceiling). */
  const fresh: Box3 = {
    min: { x: linerFloor.min.x, y: top(linerFloor), z: linerFloor.min.z },
    max: { x: linerFloor.max.x, y: linerCeiling.min.y, z: linerFloor.max.z },
  };
  const door = brushBounds(brushesOf('steel-fridgedoor')[0]!);
  const cups = boxesOf('plastic-eggtray', 'food-egg').sort((a, b) => b.min.z - a.min.z);
  const one = (m: string): Box3 => brushBounds(brushesOf(m)[0]!);
  const magnets = boxesOf('plastic-magnet');
  /** The magnet brush whose footprint centre is nearest (x, z). */
  const magnetAt = (x: number, z: number): Box3 =>
    magnets.reduce((best, b) =>
      Math.hypot((b.min.x + b.max.x) / 2 - x, (b.min.z + b.max.z) / 2 - z) <
      Math.hypot((best.min.x + best.max.x) / 2 - x, (best.min.z + best.max.z) / 2 - z)
        ? b
        : best,
    );

  it('finds the cabinet, the door, twelve cups, three magnets and the interior brushes', () => {
    expect(steel.length).toBeGreaterThanOrEqual(4);
    expect(liner).toHaveLength(2);
    expect(cups).toHaveLength(12);
    expect(magnets).toHaveLength(3);
  });

  it('fills the cabinet brushes with the top at the 72 m plateau', async () => {
    sameBox(unionBox(part(side, 'cabinet'), part(side, 'freezerDoor')), cabinet, 'cabinet', [
      'x',
      'z',
    ]);
    near(top(part(side, 'cabinet')), top(cabinet), 'fridge top');
    near(top(part(side, 'freezerDoor')), top(cabinet), 'freezer door top');
    for (const p of await vertices('fridge', ['cabinet', 'freezerDoor', 'fridgeLamp']))
      expect(p.y).toBeLessThanOrEqual(top(cabinet) + TOLERANCE);
  });

  it('leaves the fresh-food room open: no cabinet inside it, its floor at the liner top', async () => {
    const pts = await vertices('fridge', ['cabinet']);
    const shrink = 0.8; // the shelf rails stand 0.6 m off the side walls
    const inRoom = pts.filter(
      (p) =>
        p.x > fresh.min.x + shrink &&
        p.x < fresh.max.x - shrink &&
        p.y > fresh.min.y + TOLERANCE &&
        p.y < fresh.max.y - TOLERANCE &&
        p.z > fresh.min.z + shrink &&
        p.z < fresh.max.z - 0.1,
    );
    expect(inRoom).toEqual([]);
    const floor = pts.filter(
      (p) => p.x > fresh.min.x && p.x < fresh.max.x && p.z > fresh.min.z && p.z < fresh.max.z - 0.5,
    );
    near(Math.min(...floor.map((p) => p.y)), fresh.min.y, 'compartment floor');
    inside(part(side, 'fridgeLamp'), fresh, 'lamp in the compartment');
  });

  it('gives the lamp its own node in an emissive slot', async () => {
    expect(await nodeMaterials('fridge', 'fridgeLamp')).toEqual(['emissive-fridgelamp']);
  });

  it('fills the open door brush; gasket, bins and handle stay close to it', () => {
    sameBox(part(side, 'door'), door, 'door', ['y', 'z']);
    near(part(side, 'door').min.x, door.min.x, 'door outer face');
    expect(part(side, 'door').max.x).toBeLessThanOrEqual(door.max.x + 0.3);
    inside(part(side, 'doorHandle'), door, 'handle', ['y', 'z']);
    expect(part(side, 'doorHandle').min.x).toBeGreaterThanOrEqual(door.min.x - 2);
    // The bins hang above the egg ladder, out of the way of anyone climbing it.
    expect(part(side, 'doorBins').min.y).toBeGreaterThan(top(cups.at(-1)!) + 10);
  });

  it('steps the egg tray up the door: every tread at its cup top', async () => {
    sameBox(part(side, 'eggTray'), unionBox(...cups), 'egg tray');
    const pts = await vertices('fridge', ['eggTray']);
    for (const [k, cup] of cups.entries()) {
      const over = pts.filter(
        (p) =>
          p.z > cup.min.z + 0.05 && p.z < cup.max.z - 0.05 && p.x > cup.min.x && p.x < cup.max.x,
      );
      expect(over.length, `cup ${k}`).toBeGreaterThan(4);
      near(Math.max(...over.map((p) => p.y)), top(cup), `cup ${k} tread`);
    }
  });

  it('lays the shelf, the jug and the crisper covers on their brushes', () => {
    sameBox(part(side, 'shelf'), one('glass-shelf'), 'shelf');
    sameBox(part(side, 'jug'), one('plastic-jug'), 'jug');
    sameBox(part(side, 'crispers'), unionBox(...boxesOf('plastic-crisper')), 'crispers');
  });

  it('keeps the jug top flat: nothing above it', async () => {
    for (const p of await vertices('fridge', ['jug']))
      expect(p.y).toBeLessThanOrEqual(top(one('plastic-jug')) + TOLERANCE);
  });

  it('puts each magnet, the notepad and the drawing on its brush, tops flat', async () => {
    sameBox(part(side, 'magnet1'), magnetAt(58, -36), 'front magnet');
    sameBox(part(side, 'sideMagnetA'), magnetAt(48, -52.5), 'side magnet A');
    sameBox(part(side, 'sideMagnetB'), magnetAt(48, -46), 'side magnet B');
    const pad = one('paper-notepad');
    sameBox(part(side, 'notepad'), pad, 'notepad', ['x', 'z']);
    near(top(part(side, 'notepad')), top(pad), 'notepad top');
    const drawing = one('paper-drawing');
    sameBox(part(side, 'drawing'), drawing, 'drawing', ['x', 'z']);
    near(top(part(side, 'drawing')), top(drawing), 'drawing top');
    for (const name of ['magnet1', 'sideMagnetA', 'sideMagnetB']) {
      const b = part(side, name);
      const pts = (await vertices('fridge', [name])).filter((p) => p.y > b.max.y - 0.5);
      expect(pts.length, name).toBeGreaterThan(8);
      for (const p of pts) near(p.y, b.max.y, `${name} top`);
    }
  });

  it('stands the cereal box on the fridge top', () => {
    sameBox(part(side, 'cereal'), one('cardboard-cereal'), 'cereal');
  });
});
