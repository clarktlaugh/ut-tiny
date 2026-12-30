/**
 * Kid's Bedroom props batch 2 against the grey box (issue #216, docs/ART.md "The prop
 * pattern"): the desk with the laptop, pencil cup, lamp and moving box; the rolling chair
 * and the backpack; the train track and the three train cars (movers); the foam pile and
 * the two jump pads; the night-light.
 *
 * Collision stays on the brushes, so every walkable surface of these models must sit on
 * its brush within `TOLERANCE` game meters (0.2 m = 5 mm real): the sidecar bounds of
 * named parts against brush bounds, and, where a surface is a slope (the laptop screen,
 * the lamp arm) or a turned box (the foam cubes), the GLB's own vertices against the
 * brush planes. The train cars are modelled at their movers' rest pose.
 */
import { describe, expect, it } from 'vitest';
import type { Document } from '@gltf-transform/core';
import { KIDS_BEDROOM } from '../../src/maps/kids-bedroom';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, Vec3 } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/bedroom/props/', import.meta.url).pathname;
const TOLERANCE = 0.2;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;
const BUDGET = 30_000;
const PROPS = ['desk', 'chair', 'train', 'pads', 'night_light'];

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
    expect(glb.triangles).toBeLessThanOrEqual(BUDGET);
    expect(glb.triangles).toBe(side.triangles);
    expect(glb.bytes).toBe(side.glbBytes);
    for (const p of Object.keys(side.parts))
      expect(glb.nodeNames, `node for part ${p}`).toContain(p);
  });

  it('is placed in the Kid’s Bedroom at the map scale, nothing under the floor', () => {
    expect(side.map).toBe(KIDS_BEDROOM.name);
    expect(side.scale).toBe(KIDS_BEDROOM.scale);
    expect(side.bounds.min.y).toBeGreaterThanOrEqual(-TOLERANCE);
  });
});

describe('desk against the desk, laptop, cup, lamp and moving-box brushes', () => {
  const side = sidecar('desk');
  const desk = brushesOf('laminate-desk').map(brushBounds);
  const deskTop = desk.find((b) => b.min.y > 20)!;
  const panels = desk.filter((b) => b !== deskTop);
  const base = unionBox(...boxesOf('plastic-laptop'));
  const screenBrush = brushesOf('emissive-screen')[0]!;
  const screen = brushBounds(screenBrush);
  /** The screen ramp climbs toward +x (yaw π/2): its plane at world x. */
  const screenY = (x: number): number => {
    const f = Math.min(Math.max((x - screen.min.x) / (screen.max.x - screen.min.x), 0), 1);
    return screen.min.y + (screen.max.y - screen.min.y) * f;
  };
  const cup = unionBox(...boxesOf('plastic-cup'));
  const lampBase = unionBox(...boxesOf('metal-lampbase'));
  const arm = brushBounds(brushesOf('metal-lamp')[0]!);
  /** The arm ramp climbs toward −z (yaw π): its plane at world z. */
  const armY = (z: number): number => {
    const f = Math.min(Math.max((arm.max.z - z) / (arm.max.z - arm.min.z), 0), 1);
    return arm.min.y + (arm.max.y - arm.min.y) * f;
  };
  const box = unionBox(...boxesOf('cardboard-box'));

  it('has one top slab, two side panels, a laptop ramp and a lamp ramp in the map', () => {
    expect(panels).toHaveLength(2);
    expect(screenBrush.shape).toBe('ramp');
    expect(brushesOf('metal-lamp')[0]!.shape).toBe('ramp');
  });

  it('lays the desk top on its slab and the panels on theirs', () => {
    sameBox(part(side, 'deskTop'), deskTop, 'desk top');
    sameBox(part(side, 'deskPanels'), unionBox(...panels), 'panels');
    inside(part(side, 'deskBack'), unionBox(deskTop, ...panels), 'modesty panel');
  });

  it('puts the keyboard deck on the base brush, keys at most a hair above it', () => {
    sameBox(part(side, 'laptopBase'), base, 'laptop base');
    inside(part(side, 'laptopKeys'), base, 'keys', ['x', 'z']);
    near(part(side, 'laptopKeys').max.y, base.max.y, 'key tops');
  });

  it('lays the lid and the screen on the 42° screen plane, up to its top edge', async () => {
    inside(part(side, 'laptopLid'), screen, 'lid', ['z']);
    inside(part(side, 'laptopScreen'), screen, 'screen', ['x', 'z']);
    near(part(side, 'laptopLid').max.y, screen.max.y, 'lid top edge');
    near(part(side, 'laptopLid').max.x, screen.max.x, 'lid top edge at the wall end');
    for (const p of await vertices('desk', ['laptopLid', 'laptopScreen']))
      expect(p.y, `lid at x ${p.x}`).toBeLessThanOrEqual(screenY(p.x) + TOLERANCE);
    for (const p of await vertices('desk', ['laptopScreen']))
      near(p.y, screenY(p.x), `screen face at x ${p.x}`);
  });

  it('gives the screen its own node in an emissive slot', async () => {
    expect(await nodeMaterials('desk', 'laptopScreen')).toEqual(['emissive-screen']);
  });

  it('keeps the pencil cup in its cylinder with the rim at the top', () => {
    sameBox(part(side, 'pencilCup'), cup, 'cup');
    inside(part(side, 'pencils'), cup, 'pencils', ['x', 'z'], 1.5);
  });

  it('tops the lamp base at its disc and walks the arm on the 29° plane to the wall', async () => {
    for (const p of await vertices('desk', ['lampBase']))
      if (
        Math.hypot(
          p.x - (lampBase.min.x + lampBase.max.x) / 2,
          p.z - (lampBase.min.z + lampBase.max.z) / 2,
        ) < 3
      )
        expect(p.y, 'lamp base top').toBeLessThanOrEqual(lampBase.max.y + TOLERANCE);
    near(part(side, 'lampBase').max.y, lampBase.max.y, 'lamp base top');
    sameBox(part(side, 'lampArm'), arm, 'lamp arm', ['x', 'z']);
    near(part(side, 'lampArm').max.y, arm.max.y, 'arm end');
    const pts = await vertices('desk', ['lampArm', 'lampLinks', 'lampHead']);
    for (const p of pts) expect(p.y, `lamp at z ${p.z}`).toBeLessThanOrEqual(armY(p.z) + TOLERANCE);
    const topFace = (await vertices('desk', ['lampArm'])).filter((p) => p.y > armY(p.z) - 0.5);
    expect(topFace.length).toBeGreaterThan(4);
    for (const p of topFace) near(p.y, armY(p.z), `arm top at z ${p.z}`);
  });

  it('keeps the lamp head clear of the bookshelf beside it', () => {
    const shelf = unionBox(...boxesOf('laminate-shelf'));
    expect(part(side, 'lampHead').min.x).toBeGreaterThanOrEqual(shelf.max.x - TOLERANCE);
  });

  it('fills the moving box brush, flaps flush with the desk top', () => {
    sameBox(part(side, 'movingBox'), box, 'moving box');
    near(top(part(side, 'movingBox')), top(deskTop), 'box top level with the desk');
  });
});

describe('chair and backpack against their brushes', () => {
  const side = sidecar('chair');
  const baseBrush = brushesOf('plastic-chairbase')[0]!;
  const column = brushBounds(brushesOf('metal-column')[0]!);
  const seats = boxesOf('fabric-seat');
  const seat = seats.find((b) => b.max.y < 20)!;
  const back = seats.find((b) => b.max.y > 20)!;
  const arms = boxesOf('plastic-chair');
  const pack = unionBox(...boxesOf('fabric-backpack'));

  it('keeps the star base and its casters inside the base cylinder, legs topped at it', async () => {
    const r = baseBrush.size.x / 2;
    for (const p of await vertices('chair', ['chairBase', 'casters']))
      expect(
        Math.hypot(p.x - baseBrush.position.x, p.z - baseBrush.position.z),
        'inside the base',
      ).toBeLessThanOrEqual(r + TOLERANCE);
    near(part(side, 'chairBase').max.y, baseBrush.position.y + baseBrush.size.y / 2, 'leg tops');
    expect(part(side, 'casters').max.y).toBeLessThanOrEqual(part(side, 'chairBase').max.y);
  });

  it('stands the gas lift in the column under the seat', () => {
    inside(
      part(side, 'gasLift'),
      { min: column.min, max: { ...column.max, y: seat.min.y } },
      'gas lift',
      ['y'],
    );
    expect(part(side, 'gasLift').min.y).toBeGreaterThanOrEqual(column.min.y - TOLERANCE);
  });

  it('tops the seat, back rail and armrests at their brushes', () => {
    near(part(side, 'seat').max.y, seat.max.y, 'seat top');
    near(part(side, 'seat').min.x, seat.min.x, 'seat front');
    sameBox(part(side, 'seat'), seat, 'seat', ['z']);
    near(part(side, 'seat').max.x, back.min.x, 'seat meets the back');
    sameBox(part(side, 'backrest'), back, 'backrest', ['x', 'z']);
    near(part(side, 'backrest').max.y, back.max.y, 'back rail (the jump from the desk lands here)');
    near(part(side, 'armrests').max.y, top(arms[0]!), 'armrest tops');
    sameBox(part(side, 'armrests'), unionBox(...arms), 'armrests', ['z']);
    near(part(side, 'armrests').min.x, unionBox(...arms).min.x, 'armrest fronts');
  });

  it('lays the backpack flat at 9 m on its footprint', async () => {
    near(part(side, 'backpack').max.y, pack.max.y, 'backpack top');
    sameBox(part(side, 'backpack'), pack, 'backpack', ['z']);
    expect(part(side, 'backpack').max.x).toBeLessThanOrEqual(pack.max.x + TOLERANCE);
    // The handle and the shoulder straps lie out of the -x end onto the open floor (P168),
    // no more than 8.5 m (21 cm real) out and never under the floor.
    expect(part(side, 'backpack').min.x).toBeGreaterThanOrEqual(pack.min.x - 8.5);
    expect(part(side, 'backpack').min.y).toBeGreaterThanOrEqual(-TOLERANCE);
    for (const p of await vertices('chair', ['backpack']))
      expect(p.y, 'nothing on top of the pack').toBeLessThanOrEqual(pack.max.y + TOLERANCE);
  });
});

describe('train track and cars against the track brushes and the movers', () => {
  const side = sidecar('train') as PropSidecar & {
    movers?: Record<string, { index: number; rest: Vec3 }>;
  };
  const track = unionBox(...boxesOf('wood-track'));
  const movers = KIDS_BEDROOM.movers ?? [];
  const nodes = ['trainEngine', 'trainCar1', 'trainCar2'];

  it('lays the track loop on the four track brushes, its top at theirs', () => {
    sameBox(unionBox(part(side, 'trackStraights'), part(side, 'trackCorners')), track, 'track');
    near(part(side, 'trackStraights').max.y, track.max.y, 'straight tops');
    near(part(side, 'trackCorners').max.y, track.max.y, 'corner tops');
  });

  it('leaves the middle of the loop open', async () => {
    const inner = { minX: -14 + 0.5, maxX: 18 - 0.5, minZ: -30 + 0.5, maxZ: 34 - 0.5 };
    const pts = await vertices('train', ['trackStraights', 'trackCorners']);
    expect(
      pts.filter(
        (p) => p.x > inner.minX && p.x < inner.maxX && p.z > inner.minZ && p.z < inner.maxZ,
      ),
    ).toEqual([]);
  });

  it('models each car at its mover’s rest pose, inside the mover brush, roof at its top', () => {
    expect(movers).toHaveLength(3);
    expect(Object.keys(side.movers ?? {})).toEqual(nodes);
    nodes.forEach((name, i) => {
      const entry = side.movers![name]!;
      expect(entry.index).toBe(i);
      expect(entry.rest).toEqual(movers[i]!.brush.position);
      const brush = brushBounds(movers[i]!.brush);
      sameBox(part(side, name), brush, name, ['x', 'z']);
      near(part(side, name).max.y, brush.max.y, `${name} roof`);
      near(part(side, name).min.y, brush.min.y, `${name} wheels on the track`);
    });
  });

  it('paints the engine in the engine’s material and the cars in theirs', async () => {
    expect(await nodeMaterials('train', 'trainEngine')).toContain(movers[0]!.brush.material);
    expect(await nodeMaterials('train', 'trainCar1')).toContain(movers[1]!.brush.material);
    expect(await nodeMaterials('train', 'trainCar2')).toContain(movers[2]!.brush.material);
  });

  it('keeps every roof flat: nothing above the brush top', async () => {
    for (const [i, name] of nodes.entries()) {
      const brush = brushBounds(movers[i]!.brush);
      for (const p of await vertices('train', [name]))
        expect(p.y, `${name}`).toBeLessThanOrEqual(brush.max.y + TOLERANCE);
    }
  });
});

describe('foam pile and jump pads against the foam brushes and the pad boxes', () => {
  const side = sidecar('pads');
  const cubes = brushesOf('foam-block').sort((a, b) => a.position.x - b.position.x);
  const [foam, cushion] = KIDS_BEDROOM.jumpPads;
  const padBox = (p: { position: Vec3; size: Vec3 }): Box3 => ({
    min: {
      x: p.position.x - p.size.x / 2,
      y: p.position.y - p.size.y / 2,
      z: p.position.z - p.size.z / 2,
    },
    max: {
      x: p.position.x + p.size.x / 2,
      y: p.position.y + p.size.y / 2,
      z: p.position.z + p.size.z / 2,
    },
  });

  it('fills each turned foam cube brush, flat on top', async () => {
    expect(cubes).toHaveLength(2);
    for (const [k, b] of cubes.entries()) {
      const pts = await vertices('pads', [`foamCube${k}`]);
      const c = Math.cos(b.yaw ?? 0);
      const s = Math.sin(b.yaw ?? 0);
      let topY = -Infinity;
      for (const p of pts) {
        const dx = p.x - b.position.x;
        const dz = p.z - b.position.z;
        const lx = dx * c - dz * s;
        const lz = dx * s + dz * c;
        expect(Math.abs(lx), `cube ${k} local x`).toBeLessThanOrEqual(b.size.x / 2 + TOLERANCE);
        expect(Math.abs(lz), `cube ${k} local z`).toBeLessThanOrEqual(b.size.z / 2 + TOLERANCE);
        topY = Math.max(topY, p.y);
      }
      near(topY, b.position.y + b.size.y / 2, `cube ${k} top`);
    }
  });

  it('fills the foam pad box', () => {
    sameBox(part(side, 'foamPad'), padBox(foam!), 'foam pad');
  });

  it('crowns the whoopee cushion at the pad top inside the pad box', () => {
    const box = padBox(cushion!);
    inside(part(side, 'whoopeeCushion'), box, 'cushion');
    near(part(side, 'whoopeeCushion').max.y, box.max.y, 'cushion crown');
    expect(part(side, 'whoopeeNozzle').max.y).toBeLessThanOrEqual(box.max.y);
    expect(part(side, 'whoopeeNozzle').min.x, 'neck toward the room').toBeGreaterThan(box.min.x);
  });
});

describe('night-light against its brush on the left wall', () => {
  const side = sidecar('night_light');
  const brush = unionBox(...boxesOf('emissive-nightlight'));

  it('fits the lamp and its lens in the brush, lens at the front', () => {
    const lamp = unionBox(part(side, 'nightLight'), part(side, 'nightLightBulb'));
    inside(lamp, brush, 'night-light');
    near(lamp.max.x, brush.max.x, 'lens front');
    near(lamp.max.y, brush.max.y, 'top');
    near(lamp.min.y, brush.min.y, 'bottom');
  });

  it('gives the lens its own node in an emissive slot', async () => {
    expect(await nodeMaterials('night_light', 'nightLightBulb')).toEqual(['emissive-nightlight']);
  });

  it('lays the outlet cover on the wall', () => {
    const plate = part(side, 'nightLightPlate');
    near(plate.min.x, brush.min.x, 'on the wall');
    expect(plate.max.x).toBeLessThanOrEqual(brush.min.x + 0.5);
  });
});
