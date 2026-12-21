/**
 * Prop GLBs against the grey box (issue #139, docs/ART.md "The prop pattern").
 *
 * Collision stays on the brushes, so every walkable surface of a prop model
 * must sit on its brush group within `TOLERANCE` game meters (0.2 m = 5 mm
 * real): the machine tops at 34 m, the washer's tub rim and floor, the lid,
 * the 4 m gap between the machines, the dryer's drum floor and the open door
 * ramp. The sidecars carry the placed bounds of every named part; the brushes
 * come from `LAUNDRY_ROOM` itself so a map change fails here before it ships.
 */
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../src/maps/laundry-room';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/laundry/props/', import.meta.url).pathname;
const TOLERANCE = 0.2;
const MAX_TRIANGLES = 30_000;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;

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

const byMaterial = (...materials: string[]): Box3[] =>
  LAUNDRY_ROOM.brushes.filter((b) => materials.includes(b.material)).map(brushBounds);

const near = (actual: number, expected: number, what: string): void => {
  expect(Math.abs(actual - expected), `${what}: ${actual} vs ${expected}`).toBeLessThanOrEqual(
    TOLERANCE,
  );
};

/** Every face of `actual` within tolerance of `expected` (the axes given). */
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

function part(side: PropSidecar, name: string): Box3 {
  const box = side.parts[name];
  if (!box)
    throw new Error(
      `${side.prop}: sidecar has no part ${name} (has ${Object.keys(side.parts).join(', ')})`,
    );
  return box;
}

const washerGroup = unionBox(...byMaterial('enamel-washer'));
const dryerGroup = unionBox(...byMaterial('enamel-dryer'));
const lidBrush = unionBox(...byMaterial('enamel-lid'));
const doorBrush = unionBox(...byMaterial('enamel-door'));

/** The open top of the washer: the gap the rim brushes leave, and the floor they stand on. */
function washerOpening(): Box3 {
  const boxes = byMaterial('enamel-washer');
  const cx = (washerGroup.min.x + washerGroup.max.x) / 2;
  const cz = (washerGroup.min.z + washerGroup.max.z) / 2;
  const rims = boxes.filter((b) => b.max.y === washerGroup.max.y);
  const floorY = Math.min(...rims.map((b) => b.min.y));
  return {
    min: {
      x: Math.max(...rims.filter((b) => b.max.x <= cx).map((b) => b.max.x)),
      y: floorY,
      z: Math.max(...rims.filter((b) => b.max.z <= cz).map((b) => b.max.z)),
    },
    max: {
      x: Math.min(...rims.filter((b) => b.min.x >= cx).map((b) => b.min.x)),
      y: washerGroup.max.y,
      z: Math.min(...rims.filter((b) => b.min.z >= cz).map((b) => b.min.z)),
    },
  };
}

/** The dryer's drum room: between the pillars, over the base, under the top slab, in front of the back wall. */
function dryerRoom(): Box3 {
  const boxes = byMaterial('enamel-dryer');
  const cx = (dryerGroup.min.x + dryerGroup.max.x) / 2;
  const base = boxes.find(
    (b) =>
      b.min.y === dryerGroup.min.y && b.min.x === dryerGroup.min.x && b.max.x === dryerGroup.max.x,
  );
  if (!base) throw new Error('dryer base brush not found');
  const pillars = boxes.filter((b) => b.max.y === dryerGroup.max.y && b.min.y === base.max.y);
  const minX = Math.max(...pillars.filter((b) => b.max.x <= cx).map((b) => b.max.x));
  const maxX = Math.min(...pillars.filter((b) => b.min.x >= cx).map((b) => b.min.x));
  const inner = boxes.filter((b) => b.min.x === minX && b.max.x === maxX);
  const ceiling = inner.find((b) => b.max.y === dryerGroup.max.y);
  const back = inner.find((b) => b.max.z < dryerGroup.max.z);
  if (!ceiling || !back) throw new Error('dryer top slab or back wall brush not found');
  return {
    min: { x: minX, y: base.max.y, z: back.max.z },
    max: { x: maxX, y: ceiling.min.y, z: dryerGroup.max.z },
  };
}

const PROPS = ['washer', 'dryer'] as const;

describe.each(PROPS)('%s.glb', (name) => {
  const side = readSidecar(`${DIR}${name}.bounds.json`);

  it('uses material slot names that are MaterialIds of a known family', async () => {
    const glb = await readGlb(`${DIR}${name}.glb`);
    expect(glb.materials.length).toBeGreaterThan(0);
    for (const id of glb.materials) {
      expect(id, `slot ${id}`).toMatch(ID);
      expect(MATERIAL_FAMILIES, `family of ${id}`).toContain(id.split('-')[0]);
    }
    expect(glb.materials).toEqual(side.materials);
  });

  it(`has at most ${MAX_TRIANGLES} triangles after meshopt and a node per sidecar part`, async () => {
    const glb = await readGlb(`${DIR}${name}.glb`);
    expect(glb.triangles).toBeGreaterThan(0);
    expect(glb.triangles).toBeLessThanOrEqual(MAX_TRIANGLES);
    expect(glb.triangles).toBe(side.triangles);
    expect(glb.bytes).toBe(side.glbBytes);
    for (const p of Object.keys(side.parts))
      expect(glb.nodeNames, `node for part ${p}`).toContain(p);
  });

  it('is placed on the laundry room at the map scale', () => {
    expect(side.map).toBe(LAUNDRY_ROOM.name);
    expect(side.scale).toBe(LAUNDRY_ROOM.scale);
    expect(side.placement.y).toBe(0);
    for (const box of Object.values(side.parts)) {
      for (const k of ['x', 'y', 'z'] as const) expect(box.min[k]).toBeLessThanOrEqual(box.max[k]);
    }
  });
});

describe('washer against the enamel-washer and enamel-lid brushes', () => {
  const side = readSidecar(`${DIR}washer.bounds.json`);
  const cabinet = unionBox(part(side, 'cabinet'), part(side, 'top'));

  it('stands on the floor with its top at the brush top and the cabinet on the brush footprint', () => {
    near(part(side, 'feet').min.y, washerGroup.min.y, 'feet on the floor');
    near(part(side, 'top').max.y, washerGroup.max.y, 'top surface');
    sameBox(cabinet, washerGroup, 'cabinet', ['x', 'z']);
    expect(side.placement).toEqual({
      x: (washerGroup.min.x + washerGroup.max.x) / 2,
      y: washerGroup.min.y,
      z: (washerGroup.min.z + washerGroup.max.z) / 2,
    });
  });

  it('opens where the rim brushes leave the tub, down to the drum floor, with water at the kill volume top', () => {
    const opening = washerOpening();
    const tub = part(side, 'tub');
    sameBox(tub, opening, 'tub', ['x', 'z']);
    near(tub.min.y, opening.min.y, 'tub floor');
    const water = LAUNDRY_ROOM.volumes.find((v) => v.kind === 'water');
    expect(water).toBeDefined();
    near(part(side, 'water').max.y, water!.box.max.y, 'water surface');
    near(part(side, 'agitator').max.y, water!.box.max.y - 0.7, 'agitator stays under the water');
    expect(part(side, 'agitator').max.y).toBeLessThan(water!.box.max.y);
  });

  it('keeps the open lid and its console inside the lid brush, lid top included', () => {
    const lid = part(side, 'lid');
    const console_ = part(side, 'console');
    sameBox(unionBox(lid, console_), lidBrush, 'lid + console');
    near(lid.max.y, lidBrush.max.y, 'lid top edge (a nav drop link starts there)');
    near(console_.min.y, lidBrush.min.y, 'console foot');
    expect(lid.max.z).toBeLessThanOrEqual(lidBrush.max.z + TOLERANCE);
  });
});

describe('dryer against the enamel-dryer and enamel-door brushes', () => {
  const side = readSidecar(`${DIR}dryer.bounds.json`);
  const cabinet = unionBox(part(side, 'cabinet'), part(side, 'top'));

  it('stands on the floor with a flat top at the brush top and the cabinet on the brush footprint', () => {
    near(part(side, 'feet').min.y, dryerGroup.min.y, 'feet on the floor');
    near(part(side, 'top').max.y, dryerGroup.max.y, 'top surface');
    sameBox(cabinet, dryerGroup, 'cabinet', ['x', 'z']);
    // Nothing on top: the controls are on the front face, so the whole top is the brush platform.
    for (const [p, box] of Object.entries(side.parts)) {
      if (p === 'cord' || p === 'exhaust') continue; // behind the cabinet
      expect(box.max.y, `${p} does not rise above the top`).toBeLessThanOrEqual(
        dryerGroup.max.y + TOLERANCE,
      );
    }
  });

  it('has its drum floor and back wall where the drum room brushes are', () => {
    const room = dryerRoom();
    const floor = part(side, 'drumFloor');
    near(floor.max.y, room.min.y, 'drum floor');
    sameBox(floor, room, 'drum floor', ['x', 'z']);
    const back = part(side, 'drumBack');
    near(back.min.z, room.min.z, 'drum back wall');
    near(back.max.y, room.max.y, 'drum ceiling at the back wall');
    sameBox(back, room, 'drum back wall', ['x']);
    expect(
      part(side, 'baffles').min.y,
      'baffles clear the walkable floor by more than a pawn',
    ).toBeGreaterThan(room.min.y + 2);
  });

  it('lies its open door on the enamel-door ramp', () => {
    sameBox(part(side, 'door'), doorBrush, 'door');
  });
});

describe('washer and dryer together', () => {
  it('leave the dodge-jumpable gap the brushes leave', () => {
    const washer = readSidecar(`${DIR}washer.bounds.json`);
    const dryer = readSidecar(`${DIR}dryer.bounds.json`);
    const gap = part(dryer, 'cabinet').min.x - part(washer, 'cabinet').max.x;
    near(gap, dryerGroup.min.x - washerGroup.max.x, 'gap between the machines');
  });
});
