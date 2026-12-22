/**
 * Laundry props batch 1 against the grey box (issue #140, docs/ART.md "The prop pattern").
 *
 * The shelf with its brackets, bottles and box of dryer sheets; the folding table;
 * the woven basket; the ironing board and the iron. Collision stays on the brushes,
 * so every walkable surface and gap sits on its brush group within `TOLERANCE`
 * game meters (0.2 m = 5 mm real): the shelf top, the bottle and box tops, the
 * table top, the basket rim, floor, weave gap and doorway, the board's ramp plane
 * and the iron plate, and the iron body's top (P79). Bounds come from the sidecars; the plane, the gap and the
 * doorway are checked on the GLB vertices themselves.
 */
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../src/maps/laundry-room';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import { PAWN_CAPSULE } from '../../src/sim/physics/physicsWorld';
import { NULL_INPUT, TICK_RATE, type Box3, type Brush, type Vec3 } from '../../src/sim/types';
import { createWorld } from '../../src/sim/world';
import { worldOptions } from '../../src/sim/world/testing';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/laundry/props/', import.meta.url).pathname;
const TOLERANCE = 0.2;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;

/** Triangle budget per GLB (docs/ART.md section 11): the basket's weave gets the 60 k of baskets and hoses. */
const BUDGET: Record<string, number> = {
  shelf: 30_000,
  table: 30_000,
  basket: 60_000,
  ironing_board: 30_000,
};
const PROPS = Object.keys(BUDGET);

/** Axis-aligned game-space bounds of a box or cylinder brush (yaw included), as `lib/brushes.py` computes them. */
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
  LAUNDRY_ROOM.brushes.filter((b) => materials.includes(b.material));
const byMaterial = (...materials: string[]): Box3[] => brushesOf(...materials).map(brushBounds);
const only = (material: string): Box3 => {
  const boxes = byMaterial(material);
  expect(boxes, `one ${material} brush`).toHaveLength(1);
  return boxes[0]!;
};

const near = (actual: number, expected: number, what: string): void => {
  expect(Math.abs(actual - expected), `${what}: ${actual} vs ${expected}`).toBeLessThanOrEqual(
    TOLERANCE,
  );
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

function within(inner: Box3, outer: Box3, what: string): void {
  for (const k of ['x', 'y', 'z'] as const) {
    expect(inner.min[k], `${what} min.${k}`).toBeGreaterThanOrEqual(outer.min[k] - TOLERANCE);
    expect(inner.max[k], `${what} max.${k}`).toBeLessThanOrEqual(outer.max[k] + TOLERANCE);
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

/** Placed game-space vertices of every node of a prop GLB, by node name. */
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

const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** Height of the iron's shell at z: its top ring, whose height depends on z alone (`iron_parts`). */
function visibleTop(shell: readonly Vec3[], z: number): number {
  let top = -Infinity;
  for (const p of shell) if (Math.abs(p.z - z) <= 0.4) top = Math.max(top, p.y);
  expect(top, `shell vertices near z ${z}`).toBeGreaterThan(0);
  return top;
}

/** Seconds a pawn stands on the iron while its health is watched. */
const BURN_SECONDS = 3;

/**
 * Spawn a pawn just above `at` in the laundry room (no spawn protection), let
 * it settle for a second, then stand still for `BURN_SECONDS`: feet height,
 * grounded and the health lost while standing.
 */
async function standOnIron(at: Vec3): Promise<{ feet: number; grounded: boolean; lost: number }> {
  const base = worldOptions({ seed: 79 });
  const world = await createWorld({
    ...base,
    map: { ...LAUNDRY_ROOM, spawns: [{ position: at, yaw: 0, pitch: 0 }] },
    rules: { ...base.rules, spawnProtection: 0 },
  });
  try {
    const pawn = world.addPlayer('p', { name: 'Ironer', isBot: false });
    const state = () => {
      const e = world.getState().entities.find((x) => x.kind === 'pawn' && x.id === pawn);
      if (!e || e.kind !== 'pawn') throw new Error('pawn missing');
      return e;
    };
    const step = () => world.step(new Map([[pawn, { ...NULL_INPUT, seq: world.tick + 1 }]]));
    for (let i = 0; i < TICK_RATE; i++) step();
    const before = state().health;
    for (let i = 0; i < BURN_SECONDS * TICK_RATE; i++) step();
    const after = state();
    expect(after.alive).toBe(true);
    return {
      feet: after.position.y - PAWN_CAPSULE.halfHeight - PAWN_CAPSULE.radius,
      grounded: after.grounded,
      lost: before - after.health,
    };
  } finally {
    world.dispose();
  }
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

  it(`stays in its triangle budget after meshopt with a node per sidecar part`, async () => {
    const glb = await readGlb(`${DIR}${name}.glb`);
    expect(glb.triangles).toBeGreaterThan(0);
    expect(glb.triangles).toBeLessThanOrEqual(BUDGET[name]!);
    expect(glb.triangles).toBe(side.triangles);
    expect(glb.bytes).toBe(side.glbBytes);
    for (const p of Object.keys(side.parts))
      expect(glb.nodeNames, `node for part ${p}`).toContain(p);
  });

  it('is placed on the laundry room at the map scale', () => {
    expect(side.map).toBe(LAUNDRY_ROOM.name);
    expect(side.scale).toBe(LAUNDRY_ROOM.scale);
    for (const box of Object.values(side.parts)) {
      for (const k of ['x', 'y', 'z'] as const) expect(box.min[k]).toBeLessThanOrEqual(box.max[k]);
    }
  });
});

describe('shelf against the wood-shelf, bottle, dryer-sheet and bracket brushes', () => {
  const side = sidecar('shelf');
  const plank = only('wood-shelf');

  it('puts the plank exactly on the shelf brush, its top the walkable 72 m plane', () => {
    sameBox(part(side, 'shelf'), plank, 'shelf');
    expect(side.placement).toEqual({
      x: (plank.min.x + plank.max.x) / 2,
      y: plank.min.y,
      z: (plank.min.z + plank.max.z) / 2,
    });
  });

  it('stands the bottles on the shelf with their flat tops (caps included) at the brush tops', () => {
    for (const [body, cap, material] of [
      ['detergent', 'detergentCap', 'plastic-detergent'],
      ['bleach', 'bleachCap', 'plastic-bleach'],
    ] as const) {
      const brush = only(material);
      sameBox(unionBox(part(side, body), part(side, cap)), brush, `${body} + cap`);
      near(part(side, cap).max.y, brush.max.y, `${cap} top`);
      near(part(side, body).max.y, brush.max.y, `${body} shoulder (walkable around the cap)`);
      within(part(side, cap), brush, cap);
      near(part(side, body).min.y, plank.max.y, `${body} on the plank`);
    }
  });

  it('keeps the box of dryer sheets on its brush, the sheet inside the lid line', () => {
    const brush = only('cardboard-sheets');
    sameBox(part(side, 'sheets'), brush, 'sheets');
    within(part(side, 'sheet'), brush, 'sheet');
  });

  it('hangs a bracket on each bracket brush under the plank', () => {
    const brackets = brushesOf('metal-bracket')
      .filter((b) => b.position.y < plank.min.y && Math.abs(b.position.x) <= 21)
      .map(brushBounds)
      .sort((a, b) => a.min.x - b.min.x);
    expect(brackets).toHaveLength(2);
    sameBox(part(side, 'bracketL'), brackets[0]!, 'bracketL');
    sameBox(part(side, 'bracketR'), brackets[1]!, 'bracketR');
  });
});

describe('table against the wood-table and metal-leg brushes', () => {
  const side = sidecar('table');
  const top = only('wood-table');
  const legs = byMaterial('metal-leg');

  it('lays the top on the table brush, the walkable 30 m plane', () => {
    sameBox(part(side, 'top'), top, 'top');
    for (const [p, box] of Object.entries(side.parts))
      expect(box.max.y, `${p} under the top`).toBeLessThanOrEqual(top.max.y + TOLERANCE);
  });

  it('stands on four legs from the floor to the top, inside the leg brushes', () => {
    near(part(side, 'legFeet').min.y, 0, 'feet on the floor');
    near(part(side, 'legs').max.y, top.min.y, 'legs reach the top');
    within(unionBox(part(side, 'legs'), part(side, 'legFeet')), unionBox(...legs), 'legs');
  });

  it('keeps every bar and brace that is not a leg above the pawns walking under the table', async () => {
    const pts = (await vertices('table')).get('legs') ?? [];
    expect(pts.length).toBeGreaterThan(0);
    const inLeg = (p: Vec3): boolean =>
      legs.some(
        (b) =>
          p.x >= b.min.x - TOLERANCE &&
          p.x <= b.max.x + TOLERANCE &&
          p.z >= b.min.z - TOLERANCE &&
          p.z <= b.max.z + TOLERANCE,
      );
    for (const p of pts) if (!inLeg(p)) expect(p.y, 'bar height').toBeGreaterThanOrEqual(24);
  });
});

describe('basket against the fabric-basket slats', () => {
  const side = sidecar('basket');
  const slats = byMaterial('fabric-basket');
  const cage = unionBox(...slats);
  const lower = slats.filter((b) => b.min.y === cage.min.y);
  const upper = slats.filter((b) => b.max.y === cage.max.y);
  const gap = {
    min: Math.max(...lower.map((b) => b.max.y)),
    max: Math.min(...upper.map((b) => b.min.y)),
  };
  const wall = Math.min(...lower.map((b) => Math.min(b.max.x - b.min.x, b.max.z - b.min.z)));
  const front = lower.filter((b) => b.min.z === cage.min.z && b.max.z - b.min.z === wall);
  const door = {
    min: Math.min(...front.map((b) => b.max.x)),
    max: Math.max(...front.map((b) => b.min.x)),
  };

  it('reads the brushes as a cage with a weave gap and a doorway', () => {
    expect(gap.max - gap.min).toBeGreaterThan(2);
    expect(front).toHaveLength(2);
    expect(door.max - door.min).toBeGreaterThan(2);
  });

  it('puts the rim on the slat tops, the whole cage wide', () => {
    const rim = part(side, 'rim');
    near(rim.max.y, cage.max.y, 'rim top');
    sameBox(rim, cage, 'rim', ['x', 'z']);
    sameBox(unionBox(part(side, 'weaveLow'), part(side, 'weaveHigh')), cage, 'weave', ['x', 'z']);
    within(side.bounds, cage, 'basket');
  });

  it('floors the inside on the table top, between the inner faces of the walls', () => {
    const floor = part(side, 'basketFloor');
    near(floor.max.y, cage.min.y, 'basket floor');
    const inner: Box3 = {
      min: { x: cage.min.x + wall, y: cage.min.y, z: cage.min.z + wall },
      max: { x: cage.max.x - wall, y: cage.min.y, z: cage.max.z - wall },
    };
    sameBox(floor, inner, 'basket floor', ['x', 'z']);
  });

  it('leaves the weave gap open: only the stakes cross it', async () => {
    near(part(side, 'weaveLow').max.y, gap.min, 'lower band top');
    near(part(side, 'weaveHigh').min.y, gap.max, 'upper band bottom');
    expect(part(side, 'weaveLow').max.y).toBeLessThanOrEqual(gap.min + 1e-6);
    expect(part(side, 'weaveHigh').min.y).toBeGreaterThanOrEqual(gap.max - 1e-6);
    for (const [node, pts] of await vertices('basket')) {
      if (node === 'stakes' || node === 'doorPostL' || node === 'doorPostR') continue;
      for (const p of pts)
        expect(
          p.y <= gap.min + TOLERANCE || p.y >= gap.max - TOLERANCE,
          `${node} vertex at y ${p.y} in the gap`,
        ).toBe(true);
    }
  });

  it('cuts the doorway through the room-side wall, bound by the posts', async () => {
    near(part(side, 'doorPostL').max.x, door.min, 'left post');
    near(part(side, 'doorPostR').min.x, door.max, 'right post');
    for (const [node, pts] of await vertices('basket')) {
      for (const p of pts) {
        const inDoor =
          p.x > door.min + TOLERANCE &&
          p.x < door.max - TOLERANCE &&
          p.z < cage.min.z + wall - TOLERANCE &&
          p.y > cage.min.y + TOLERANCE;
        expect(inDoor, `${node} vertex in the doorway at ${p.x}, ${p.y}, ${p.z}`).toBe(false);
      }
    }
  });
});

describe('ironing board and iron against their brushes', () => {
  const side = sidecar('ironing_board');
  const ramp = brushesOf('fabric-ironing-board')[0]!;
  const box = brushBounds(ramp);
  /** Height of the ramp surface at z (it climbs toward +z at yaw 0, as `laundry-room.ts` builds it). */
  const surface = (z: number): number => box.min.y + (ramp.size.y * (z - box.min.z)) / ramp.size.z;
  const iron = only('metal-iron');
  const burn = LAUNDRY_ROOM.volumes.find((v) => v.kind === 'damage');
  const bodyBrushes = brushesOf('plastic-iron');
  const bodyRamp = bodyBrushes.find((b) => b.shape === 'ramp')!;
  /** Collision top of the iron body at z: the ramp climbs toward −z (yaw π), from the box top. */
  const bodyTop = (z: number): number => {
    const r = brushBounds(bodyRamp);
    expect(bodyRamp.yaw).toBeCloseTo(Math.PI, 9);
    const t = Math.min(1, Math.max(0, (r.max.z - z) / (r.max.z - r.min.z)));
    return r.min.y + bodyRamp.size.y * t;
  };

  it('reads the ramp brush as the 35 degree board', () => {
    expect(ramp.shape).toBe('ramp');
    expect(ramp.yaw ?? 0).toBe(0);
    const angle = (Math.atan2(ramp.size.y, ramp.size.z) * 180) / Math.PI;
    expect(angle).toBeCloseTo(35, 6);
  });

  it('lays the cover over the whole ramp, from the floor to the table edge', () => {
    const cover = part(side, 'cover');
    sameBox(cover, box, 'cover');
    const board = ['cover', 'deck', 'legs', 'legFeet'].map((p) => part(side, p));
    within(unionBox(...board), box, 'board, deck and folded legs');
  });

  it('puts the cover top on the ramp plane and everything else under it', async () => {
    const parts = await vertices('ironing_board');
    let onPlane = 0;
    for (const [node, pts] of parts) {
      if (node.startsWith('iron')) continue;
      for (const p of pts) {
        expect(p.y, `${node} vertex above the ramp at z ${p.z}`).toBeLessThanOrEqual(
          surface(p.z) + TOLERANCE,
        );
        expect(p.y, `${node} vertex under the floor`).toBeGreaterThanOrEqual(-1e-3);
        expect(p.z, `${node} past the table edge`).toBeLessThanOrEqual(box.max.z + 1e-3);
        if (node === 'cover' && Math.abs(p.y - surface(p.z)) <= TOLERANCE) onPlane++;
      }
    }
    // The cover's top face is the walkable plane: a good share of its vertices sit on it.
    expect(onPlane).toBeGreaterThan((parts.get('cover')?.length ?? 0) / 4);
  });

  it('fills the iron brush with the plate, its rim the burning surface', () => {
    sameBox(part(side, 'ironPlate'), iron, 'iron plate');
    expect(burn).toBeDefined();
    near(part(side, 'ironPlate').max.y, burn!.box.min.y, 'plate top under the burn volume');
    sameBox(part(side, 'ironPlate'), burn!.box, 'plate footprint under the burn volume', [
      'x',
      'z',
    ]);
  });

  it('holds the iron body to its brushes (P79)', () => {
    const body = part(side, 'ironBody');
    sameBox(body, unionBox(...bodyBrushes.map(brushBounds)), 'iron body', ['x', 'z']);
    near(body.min.y, iron.max.y, 'body seated on the plate');
    // The burn volume reaches above anyone standing on the body.
    expect(burn!.box.max.y).toBeGreaterThan(body.max.y + 1);
  });

  it('puts the body brush top on the shell top along the iron (P79)', async () => {
    const shell = (await vertices('ironing_board')).get('ironBody')!;
    const z0 = Math.ceil(part(side, 'ironBody').min.z + 1);
    const z1 = Math.floor(part(side, 'ironBody').max.z - 1);
    for (let z = z0; z <= z1; z += 0.5) {
      near(bodyTop(z), visibleTop(shell, z), `body top at z ${z}`);
    }
  });

  it('stands a pawn on the visible iron top and burns it at 10 dps (P79)', async () => {
    const shell = (await vertices('ironing_board')).get('ironBody')!;
    for (const z of [26, 29, 32]) {
      const run = await standOnIron(v3(-18, bodyTop(z) + 0.5, z));
      near(run.feet, visibleTop(shell, z), `feet on the iron at z ${z}`);
      expect(run.grounded, `grounded on the iron at z ${z}`).toBe(true);
      // 10 dps over the measured seconds, released in whole points.
      expect(
        Math.abs(run.lost - 10 * BURN_SECONDS),
        `burn at z ${z}: ${run.lost}`,
      ).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  it('runs the cord over the table edge to the floor and the front wall', () => {
    const cord = part(side, 'ironCord');
    expect(cord.min.y).toBeGreaterThanOrEqual(-1e-3);
    near(cord.max.z, 50, 'plugged in at the front wall');
    expect(cord.min.x, 'beside the board, not over it').toBeGreaterThanOrEqual(
      iron.min.x - TOLERANCE,
    );
  });
});
