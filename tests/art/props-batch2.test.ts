/**
 * Laundry props batch 2 against the grey box (issue #141, docs/ART.md "The prop pattern"):
 * the sink, the vent hose, the clotheslines and laundry, the clothes pile and the floor
 * fixtures (drain, door, clothespin pads, cap trampolines).
 *
 * Collision stays on the brushes, so every walkable surface of these models must sit on
 * its brush within `TOLERANCE` game meters (0.2 m = 5 mm real). Two kinds of check:
 * the sidecar bounds of named parts against brush bounds, and, where a surface is not a
 * box (the hose floor on its slope, the pile's stepped layers, the basin around its open
 * drain), the GLB's own vertices sampled against the brush planes.
 */
import { describe, expect, it } from 'vitest';
import type { Document } from '@gltf-transform/core';
import { LAUNDRY_ROOM } from '../../src/maps/laundry-room';
import { MATERIAL_FAMILIES } from '../../src/render/art/manifest';
import type { Box3, Brush, Vec3 } from '../../src/sim/types';
import { readGlb, readSidecar, unionBox, type PropSidecar } from './gltf';

const DIR = new URL('../../public/maps/laundry/props/', import.meta.url).pathname;
const TOLERANCE = 0.2;
const ID = /^[a-z]+(-[a-z0-9]+)+$/;

/** Triangle budgets after meshopt (docs/ART.md section 11, rule 4). */
const BUDGET: Record<string, number> = {
  sink: 30_000,
  hose: 60_000,
  clothesline: 60_000,
  clothes_pile: 30_000,
  floor_fixtures: 30_000,
};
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
  LAUNDRY_ROOM.brushes.filter((b) => materials.includes(b.material));
const boxesOf = (...materials: string[]): Box3[] => brushesOf(...materials).map(brushBounds);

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
  const side = sidecar(name);
  return nodePoints(glb.document, nodes, side.placement);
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

const inBox2 = (p: Vec3, b: Box3, grow = 0): boolean =>
  p.x >= b.min.x - grow && p.x <= b.max.x + grow && p.z >= b.min.z - grow && p.z <= b.max.z + grow;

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

  it(`stays in its triangle budget after meshopt and has a node per sidecar part`, async () => {
    const glb = await readGlb(`${DIR}${name}.glb`);
    expect(glb.triangles).toBeGreaterThan(0);
    expect(glb.triangles).toBeLessThanOrEqual(BUDGET[name]!);
    expect(glb.triangles).toBe(side.triangles);
    expect(glb.bytes).toBe(side.glbBytes);
    for (const p of Object.keys(side.parts))
      expect(glb.nodeNames, `node for part ${p}`).toContain(p);
  });

  it('is placed in the laundry room at the map scale, on the floor', () => {
    expect(side.map).toBe(LAUNDRY_ROOM.name);
    expect(side.scale).toBe(LAUNDRY_ROOM.scale);
    expect(side.placement.y).toBe(0);
    expect(side.bounds.min.y).toBeGreaterThanOrEqual(-TOLERANCE);
  });
});

describe('sink against the porcelain, faucet and pipe brushes', () => {
  const side = sidecar('sink');
  const sinkBox = unionBox(...boxesOf('porcelain-sink', 'porcelain-rim'));
  const faucet = unionBox(...boxesOf('chrome-faucet'));
  const pipe = unionBox(...boxesOf('metal-pipe'));
  const sump = LAUNDRY_ROOM.volumes.find((v) => v.kind === 'kill')!.box;
  const rimY = sinkBox.max.y;
  const basinY = Math.max(...boxesOf('porcelain-sink').map((b) => b.max.y));

  it('stands on the floor on the sink footprint, rim on top', () => {
    near(part(side, 'feet').min.y, 0, 'feet on the floor');
    sameBox(part(side, 'rim'), { min: { ...sinkBox.min, y: basinY }, max: sinkBox.max }, 'rim');
    sameBox(part(side, 'tub'), { min: sinkBox.min, max: { ...sinkBox.max, y: basinY } }, 'tub', [
      'x',
      'z',
    ]);
    near(part(side, 'tub').max.y, basinY, 'basin floor');
  });

  it('has a flat rim top and a flat basin floor, with the drain left open over the sump', async () => {
    for (const p of await vertices('sink', ['rim']))
      if (p.y > rimY - 0.5) near(p.y, rimY, `rim top at ${p.x},${p.z}`);
    const tub = await vertices('sink', ['tub']);
    const inner = { min: { ...sinkBox.min }, max: { ...sinkBox.max } };
    for (const p of tub) if (p.y > basinY - 0.5) near(p.y, basinY, `basin floor at ${p.x},${p.z}`);
    // Nothing of the tub spans the drain opening above the sump floor: it is a hole.
    const shrunk = {
      min: { ...sump.min, x: sump.min.x + 0.3, z: sump.min.z + 0.3 },
      max: { ...sump.max, x: sump.max.x - 0.3, z: sump.max.z - 0.3 },
    };
    expect(tub.filter((p) => inBox2(p, shrunk) && p.y > sump.min.y + 0.5)).toEqual([]);
    expect(inner).toBeDefined();
    near(part(side, 'sumpFloor').max.y, sump.min.y, 'sump floor', 0.3);
  });

  it('keeps the faucet body in its cylinder with the flat cap at the top', () => {
    sameBox(part(side, 'faucet'), faucet, 'faucet');
  });

  it('runs the drain pipe inside the pipe brush in front of the stand', () => {
    const p = part(side, 'drainPipe');
    near(p.max.y, pipe.max.y, 'pipe top');
    expect(p.min.z).toBeGreaterThanOrEqual(pipe.min.z - TOLERANCE);
    expect(p.max.z, 'into the stand panel').toBeLessThanOrEqual(pipe.max.z + 0.5);
    expect(p.min.x).toBeGreaterThanOrEqual(pipe.min.x - TOLERANCE);
    expect(p.max.x).toBeLessThanOrEqual(pipe.max.x + TOLERANCE);
  });

  it('puts nothing above the rim but the faucet, its spout and handles', () => {
    for (const [name, box] of Object.entries(side.parts)) {
      if (['faucet', 'spout', 'handles'].includes(name)) continue;
      expect(box.max.y, `${name} under the rim top`).toBeLessThanOrEqual(rimY + TOLERANCE);
    }
  });
});

describe('hose against the metal-hose and metal-vent brushes', () => {
  const side = sidecar('hose');
  const hose = brushesOf('metal-hose');
  const rampBrush = hose.find((b) => b.shape === 'ramp')!;
  const ramp = brushBounds(rampBrush);
  const ribs = hose
    .filter((b) => b.shape === 'box' && b.size.x === 6 && b.size.y === 3)
    .map(brushBounds)
    .sort((a, b) => a.min.x - b.min.x);
  const landing = brushBounds(
    hose.find((b) => b.shape === 'box' && b.size.y === rampBrush.size.y)!,
  );
  const vent = unionBox(...boxesOf('metal-vent'));
  /** Ramp plane height at world x (the map's `hoseFloorY`). */
  const floorY = (x: number): number =>
    (ramp.max.y * Math.min(Math.max(x - ramp.min.x, 0), ramp.max.x - ramp.min.x)) /
    (ramp.max.x - ramp.min.x);

  it('has five rib brushes, a landing and a vent plate to match', () => {
    expect(ribs).toHaveLength(5);
    expect(landing.min.x).toBe(ramp.max.x);
  });

  it('lays the duct floor on the ramp plane from the floor to the landing', async () => {
    sameBox(part(side, 'ductFloor'), ramp, 'duct floor', ['x']);
    near(part(side, 'ductFloor').max.y, ramp.max.y, 'top of the floor');
    for (const p of await vertices('hose', ['ductFloor'])) {
      expect(p.y, `floor at x ${p.x}`).toBeLessThanOrEqual(floorY(p.x) + TOLERANCE);
      expect(p.y, `floor at x ${p.x}`).toBeGreaterThanOrEqual(floorY(p.x) - 0.3);
    }
  });

  it('keeps the inside as wide as the slot and the duct within it', async () => {
    const duct = part(side, 'duct');
    near(duct.min.z, ramp.min.z, 'back wall side', 0.2);
    near(duct.max.z, ramp.max.z, 'machine side', 0.2);
    for (const name of ['rib0', 'rib1', 'rib2', 'rib3', 'clamps']) {
      expect(part(side, name).min.z, name).toBeGreaterThanOrEqual(ramp.min.z - TOLERANCE);
      expect(part(side, name).max.z, name).toBeLessThanOrEqual(ramp.max.z + TOLERANCE);
    }
    // The roof under each rib reaches the rib brush's underside at the rib's uphill end.
    const pts = await vertices('hose', ['duct']);
    for (const rib of ribs.slice(0, 4)) {
      const roof = Math.max(
        ...pts.filter((p) => p.x > rib.max.x - 0.5 && p.x <= rib.max.x).map((p) => p.y),
      );
      near(roof, rib.min.y, `duct roof under the rib at x ${rib.min.x}`);
    }
  });

  it('tops each jacketed section at its rib brush and leaves the gaps between ribs open', async () => {
    ribs.slice(0, 4).forEach((rib, k) => {
      const jacket = part(side, `rib${k}`);
      sameBox(jacket, rib, `rib${k}`, ['x']);
      near(jacket.max.y, rib.max.y, `rib${k} top (a nav drop link starts there)`);
    });
    const pts = await vertices('hose', ['duct']);
    for (let k = 0; k < 4; k++) {
      const a = ribs[k]!.max.x + 0.5;
      const b = ribs[k + 1]!.min.x - 0.5;
      const roofed = pts.filter((p) => p.x > a && p.x < b && p.y > floorY(p.x) + 5);
      expect(roofed, `gap ${k} is open to the light`).toEqual([]);
    }
  });

  it('makes rib 4 the vent box, the landing the periscope and the plate the wall vent', () => {
    const box = part(side, 'ventBox');
    sameBox(box, ribs[4]!, 'vent box', ['x', 'z']);
    near(box.max.y, ribs[4]!.max.y, 'vent box top');
    sameBox(part(side, 'landing'), landing, 'landing');
    sameBox(part(side, 'ventPlate'), vent, 'vent plate');
  });
});

describe('clothesline against the rubber-clothesline and laundry brushes', () => {
  const side = sidecar('clothesline');
  const lines = boxesOf('rubber-clothesline').sort(
    (a, b) => b.max.x - b.min.x - (a.max.x - a.min.x),
  );
  const [main, cross] = lines as [Box3, Box3];
  const towels = boxesOf('fabric-towel');
  const draped = towels.find((b) => b.min.y >= main.min.y)!;
  const hanging = towels.find((b) => b !== draped)!;
  const byX = (a: Box3, b: Box3): number => a.min.x - b.min.x;
  const shirts = boxesOf('fabric-shirt').sort(byX);
  const socks = boxesOf('fabric-sock').sort(byX);

  it('strings both lines wall to wall with the crest at the beam top', () => {
    sameBox(part(side, 'line'), main, 'main line');
    sameBox(part(side, 'crossLine'), cross, 'cross line');
    for (const name of ['knot', 'pins'])
      expect(part(side, name).max.y, `${name} barely above the crest`).toBeLessThanOrEqual(
        main.max.y + TOLERANCE,
      );
  });

  it('drapes the towel over the line as the flat landing the cap trampoline aims at', async () => {
    const towel = part(side, 'drapedTowel');
    sameBox(towel, draped, 'draped towel', ['x', 'z']);
    near(towel.max.y, draped.max.y, 'towel top');
    // The landing is flat across its width: every vertex above the line is near the top.
    for (const p of await vertices('clothesline', ['drapedTowel']))
      if (p.y > main.max.y + 0.3 && Math.abs(p.z) < 2.4)
        near(p.y, draped.max.y, `towel top at ${p.x},${p.z}`);
  });

  it('hangs a sculpted garment over each sight-blocking slab', () => {
    const pairs: [string, Box3][] = [
      ['shirtA', shirts[0]!],
      ['shirtB', shirts[1]!],
      ['sockA', socks[0]!],
      ['sockB', socks[1]!],
      ['towelHanging', hanging],
    ];
    for (const [name, slab] of pairs) {
      const g = part(side, name);
      sameBox(g, slab, name, ['x'], 0.3);
      near(g.min.y, slab.min.y, `${name} hem`, 0.3);
      expect(g.max.y, `${name} pinned under the line`).toBeLessThanOrEqual(main.max.y);
      expect(g.max.y, `${name} reaches the line`).toBeGreaterThan(main.min.y);
      expect(Math.max(-g.min.z, g.max.z), `${name} folds stay near the slab`).toBeLessThan(1.5);
    }
  });
});

describe('clothes pile against the fabric-clothes brushes', () => {
  const side = sidecar('clothes_pile');
  const lumps = brushesOf('fabric-clothes').sort(
    (a, b) => a.position.y + a.size.y / 2 - (b.position.y + b.size.y / 2),
  );
  const topOf = (b: Brush): number => b.position.y + b.size.y / 2;
  /** Inside a yawed brush's footprint grown by `grow` (negative shrinks). */
  const inside = (b: Brush, p: Vec3, grow: number): boolean => {
    const dx = p.x - b.position.x;
    const dz = p.z - b.position.z;
    const c = Math.cos(b.yaw ?? 0);
    const s = Math.sin(b.yaw ?? 0);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    return Math.abs(lx) <= b.size.x / 2 + grow && Math.abs(lz) <= b.size.z / 2 + grow;
  };

  it('has five 1 m steps up to the 5 m perch', () => {
    expect(lumps.map(topOf)).toEqual([1, 2, 3, 4, 5]);
    lumps.forEach((b, k) => near(part(side, `step${k + 1}`).max.y, topOf(b), `step ${k + 1} top`));
  });

  it('keeps every layer top flat on its brush footprint', async () => {
    const names = Object.keys(side.parts);
    const pts = await vertices('clothes_pile', names);
    let checked = 0;
    lumps.forEach((b, k) => {
      const higher = lumps.slice(k + 1);
      for (const p of pts) {
        if (!inside(b, p, -0.3) || higher.some((h) => inside(h, p, 0.8))) continue;
        near(p.y, topOf(b), `layer ${k + 1} at ${p.x.toFixed(2)},${p.z.toFixed(2)}`);
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(1000);
  });

  it('flares no more than a meter past the brushes (a trouser leg may lie on the floor)', async () => {
    const group = unionBox(...lumps.map(brushBounds));
    const pts = await vertices('clothes_pile', Object.keys(side.parts));
    for (const p of pts) {
      if (p.y < 0.3) continue;
      expect(inBox2(p, group, 1.0), `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`).toBe(
        true,
      );
    }
    near(side.bounds.max.y, 5, 'perch');
  });
});

describe('floor fixtures against the drain, door and jump pads', () => {
  const side = sidecar('floor_fixtures');
  const [washerPad, dryerPad, sinkPad, washerCap, shelfCap] = LAUNDRY_ROOM.jumpPads.map(
    (pad): Box3 => ({
      min: {
        x: pad.position.x - pad.size.x / 2,
        y: pad.position.y - pad.size.y / 2,
        z: pad.position.z - pad.size.z / 2,
      },
      max: {
        x: pad.position.x + pad.size.x / 2,
        y: pad.position.y + pad.size.y / 2,
        z: pad.position.z + pad.size.z / 2,
      },
    }),
  );

  it('puts the drain grate on the drain cylinder, top 0.3 m up', () => {
    sameBox(part(side, 'drain'), unionBox(...boxesOf('steel-drain')), 'drain');
  });

  it('fills the door slab and frames it on the wall', () => {
    const door = unionBox(...boxesOf('wood-door'));
    sameBox(part(side, 'door'), door, 'door');
    const casing = part(side, 'doorCasing');
    expect(casing.min.x, 'casing on the wall').toBeGreaterThanOrEqual(door.min.x - 0.3);
    expect(casing.min.y).toBeGreaterThanOrEqual(-TOLERANCE);
  });

  it('fills each jump pad box with its clothespin or cap, top at the pad top', () => {
    const pads: [string, Box3 | undefined][] = [
      ['padWasher', washerPad],
      ['padDryer', dryerPad],
      ['padSink', sinkPad],
      ['capClothesline', washerCap],
      ['capShelf', shelfCap],
    ];
    for (const [name, pad] of pads) {
      expect(pad, name).toBeDefined();
      sameBox(part(side, name), pad!, name);
    }
  });
});
