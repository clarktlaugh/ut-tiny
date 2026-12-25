/**
 * P108: the Kitchen grey box holds together. Brushes are well formed, every
 * spawn and pickup stands on the navmesh, every nav link snaps, every walking
 * region a bot can end up on has a `drop` / `pad` / `jump` route back to the
 * tiles with no drop long enough to hurt, the Redeemer's fridge top cannot be
 * walked to (the hood ends in an 8 m double jump), and the volumes are where
 * the layout says: the disposal kills, the two back burners take turns, the
 * steam lifts, the juice slides. Route reachability by a scripted pawn is in
 * `src/demos/kitchen-layout/routes.test.ts`.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { bakeNavMesh, nodePosition, type NavMeshData } from '../nav/bake';
import { NavMesh } from '../nav/navMesh';
import {
  NULL_INPUT,
  TICK_RATE,
  type NavLinkKind,
  type PawnId,
  type SimEvent,
  type Vec3,
} from '../sim/types';
import { createWorld, type SimWorld } from '../sim/world';
import { worldOptions } from '../sim/world/testing';
import { KITCHEN, KITCHEN_LANDMARKS as L } from './kitchen';

/** Regions smaller than this are slivers a bot never plans through. */
const BIG_REGION = 100;
/** Links a bot of any skill can take to get down (translocate needs the disc). */
const DOWN_LINKS = new Set<NavLinkKind>(['drop', 'pad', 'jump', 'doubleJump']);
/** Fall damage starts at 20 m/s, about a 10.5 m drop: every drop link stays under it. */
const MAX_DROP = 10.5;

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const at = (name: string): Vec3 => {
  const p = L[name];
  if (!p) throw new Error(`kitchen has no landmark ${name}`);
  return p;
};

let data: NavMeshData;
let mesh: NavMesh;
let sizes: Map<number, number>;
let mainRegion: number;
/** Regions reachable from each region over down links, including itself. */
let downstream: Map<number, Set<number>>;

function regionAt(p: Vec3): number {
  const node = mesh.nearest(p, 1.5, 1);
  expect(node, `node at (${p.x}, ${p.y}, ${p.z})`).toBeGreaterThanOrEqual(0);
  return data.region[node]!;
}

beforeAll(() => {
  data = bakeNavMesh(KITCHEN);
  mesh = new NavMesh(data);
  sizes = new Map();
  for (const r of data.region) sizes.set(r, (sizes.get(r) ?? 0) + 1);
  mainRegion = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const out = new Map<number, Set<number>>();
  for (const l of data.links) {
    if (!DOWN_LINKS.has(l.kind)) continue;
    const a = data.region[l.from]!;
    const b = data.region[l.to]!;
    if (a !== b) (out.get(a) ?? out.set(a, new Set()).get(a)!).add(b);
  }
  downstream = new Map();
  for (const region of sizes.keys()) {
    const seen = new Set([region]);
    const queue = [region];
    while (queue.length > 0) {
      for (const next of out.get(queue.pop()!) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    downstream.set(region, seen);
  }
});

describe('kitchen brushes and placements', () => {
  it('has well-formed brushes, pads and volumes inside the room', () => {
    expect(KITCHEN.name).toBe('kitchen');
    expect(KITCHEN.scale).toBe(40);
    expect(KITCHEN.brushes.length).toBeGreaterThan(150);
    for (const b of KITCHEN.brushes) {
      expect(b.material).toMatch(/^[a-z]+-[a-z0-9]+$/);
      expect(b.size.x).toBeGreaterThan(0);
      expect(b.size.y).toBeGreaterThan(0);
      expect(b.size.z).toBeGreaterThan(0);
      for (const k of ['x', 'y', 'z'] as const) {
        expect(Number.isFinite(b.position[k]), b.material).toBe(true);
      }
      expect(Math.abs(b.position.x), b.material).toBeLessThanOrEqual(81);
      expect(Math.abs(b.position.z), b.material).toBeLessThanOrEqual(71);
      expect(b.position.y + b.size.y / 2, b.material).toBeLessThanOrEqual(105.5);
    }
    expect(KITCHEN.movers ?? []).toHaveLength(0);
    // Flour, sponge, toaster (scheduled) and the steam vent's kick.
    expect(KITCHEN.jumpPads).toHaveLength(4);
    expect(KITCHEN.jumpPads.filter((p) => p.schedule)).toHaveLength(1);
    expect(KITCHEN.jumpPads[2]!.schedule).toEqual({ period: 6, active: 3 });
    for (const pad of KITCHEN.jumpPads.slice(0, 3)) expect(pad.launch.y).toBeGreaterThan(20);
    expect(KITCHEN.spawns).toHaveLength(8);
    expect(KITCHEN.cameras.map((c) => c.name)).toEqual([
      'overview',
      'sink',
      'stove',
      'fridge',
      'table',
      'floor',
    ]);
    expect(KITCHEN.ambience.loops).toHaveLength(3);
    expect(KITCHEN.lights.length).toBeGreaterThanOrEqual(5);
    for (const light of KITCHEN.lights) {
      expect(light.temperatureK).toBeGreaterThanOrEqual(2000);
      expect(light.temperatureK).toBeLessThanOrEqual(7000);
    }
    const kinds = KITCHEN.volumes.map((vol) => vol.kind).sort();
    expect(kinds).toEqual([
      'damage',
      'damage',
      'kill',
      'push',
      'push',
      'slippery',
      'water',
      'water',
    ]);
    expect(KITCHEN.volumes.filter((vol) => vol.schedule)).toHaveLength(2);
  });

  it('places the §7 pickups: Redeemer on the fridge top, Super Shield in the pot, rockets on the table, Sniper on the sill', () => {
    const weapon = (w: string) => KITCHEN.pickups.find((p) => p.weapon === w)!.position;
    expect(weapon('redeemer').y).toBeCloseTo(73, 5);
    expect(regionAt({ ...weapon('redeemer'), y: 72 })).toBe(regionAt(at('fridgeTop')));
    const shield = KITCHEN.pickups.find((p) => p.type === 'superShield')!.position;
    expect(regionAt({ ...shield, y: shield.y - 1 })).toBe(regionAt(at('potFloor')));
    expect(regionAt({ ...weapon('rocket'), y: 30 })).toBe(regionAt(at('table')));
    expect(regionAt({ ...weapon('sniper'), y: 46 })).toBe(regionAt(at('sill')));
    expect(regionAt({ ...weapon('shock'), y: 13 })).toBe(regionAt(at('fridgeShelf')));
    expect(KITCHEN.pickups.filter((p) => p.type === 'weapon')).toHaveLength(9);
    const types = new Set<string>(KITCHEN.pickups.map((p) => p.weapon ?? p.type));
    for (const w of ['assault', 'mines', 'rocket', 'sniper', 'shock', 'shockScoped', 'teleporter'])
      expect(types.has(w), w).toBe(true);
    expect(types.has('shieldPack')).toBe(true);
    expect(types.has('healthPack')).toBe(true);
    expect(types.has('healthVial')).toBe(true);
  });

  it('stands every spawn and every pickup on the navmesh', () => {
    for (const [i, s] of KITCHEN.spawns.entries()) {
      expect(mesh.nearest(s.position, 0.6, 0.5), `spawn ${i}`).toBeGreaterThanOrEqual(0);
    }
    for (const [i, p] of KITCHEN.pickups.entries()) {
      const feet = { ...p.position, y: p.position.y - 1 };
      expect(
        mesh.nearest(feet, 0.8, 0.6),
        `pickup ${i} ${p.weapon ?? p.type}`,
      ).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('kitchen dead ends (P51 rule)', () => {
  it('snaps every nav link', () => {
    expect(data.unsnappedLinks).toEqual([]);
    expect(data.links).toHaveLength(KITCHEN.navLinks.length);
  });

  it('gives every walking region over 100 nodes a link route to the tiles', () => {
    const stranded: string[] = [];
    for (const [region, count] of sizes) {
      if (count <= BIG_REGION || region === mainRegion) continue;
      if (downstream.get(region)!.has(mainRegion)) continue;
      let n = 0;
      let sum = { x: 0, y: 0, z: 0 };
      for (let i = 0; i < data.region.length; i++) {
        if (data.region[i] !== region) continue;
        const p = nodePosition(data, i);
        sum = { x: sum.x + p.x, y: sum.y + p.y, z: sum.z + p.z };
        n++;
      }
      stranded.push(
        `region ${region}: ${count} nodes around (${(sum.x / n).toFixed(0)}, ${(sum.y / n).toFixed(0)}, ${(sum.z / n).toFixed(0)})`,
      );
    }
    expect(stranded).toEqual([]);
  });

  it('leads down from the rack, the sill, the sink, the pot, the hood, the fridge and the table group', () => {
    const places = [
      'rackTop',
      'sill',
      'basin',
      'sponge',
      'board',
      'bowlTop',
      'potFloor',
      'hood',
      'fridgeTop',
      'magnet',
      'notepad',
      'doorTop',
      'drawing',
      'cookbook',
      'sideMagnetA',
      'sideMagnetB',
      'eggTop',
      'fridgeShelf',
      'fridgeFloor',
      'jug',
      'crisper',
      'cushion',
      'kibbleBag',
      'dogBowl',
    ];
    for (const name of places) {
      const region = regionAt(at(name));
      expect(region, name).not.toBe(mainRegion);
      expect(downstream.get(region)!.has(mainRegion), `${name} reaches the tiles`).toBe(true);
    }
    // The counter, the table, the lid and the toaster are reached by ramps: the tiles' own region.
    for (const name of [
      'counterStove',
      'counterWest',
      'rackFoot',
      'knifeWest',
      'lidTop',
      'toasterTop',
      'slot',
      'table',
      'northRail',
      'flour',
      'broomFoot',
      'eggFoot',
    ]) {
      expect(regionAt(at(name)), name).toBe(mainRegion);
    }
  });

  it('keeps every drop link under the fall-damage threshold', () => {
    for (const l of data.links) {
      if (l.kind !== 'drop') continue;
      const link = KITCHEN.navLinks[l.index]!;
      expect(link.from.y - link.to.y, `link ${l.index}`).toBeLessThanOrEqual(MAX_DROP);
    }
  });

  it('walks a Novice from the Redeemer to the tiles with drop links only', () => {
    const path = mesh.findPath(at('fridgeTop'), at('center'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
    });
    expect(path).not.toBeNull();
    const kinds = path!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(kinds.length).toBeGreaterThanOrEqual(5);
    expect(new Set(kinds)).toEqual(new Set(['drop']));
  });

  it('walks a Novice from the hood to the tiles over the side magnets', () => {
    const path = mesh.findPath(at('hoodEast'), at('center'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
    });
    expect(path).not.toBeNull();
    const kinds = path!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(new Set(kinds)).toEqual(new Set(['drop']));
  });
});

describe('kitchen Redeemer (§7 unreachable-without-skill)', () => {
  it('cannot be walked to: the fridge top is its own region, entered by a double jump or the disc', () => {
    expect(regionAt(at('fridgeTop'))).not.toBe(mainRegion);
    expect(regionAt(at('fridgeTop'))).not.toBe(regionAt(at('hood')));
    expect(mesh.findPath(at('center'), at('fridgeTop'), { allowedLinks: new Set() })).toBeNull();
    expect(
      mesh.findPath(at('center'), at('fridgeTop'), {
        allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
      }),
    ).toBeNull();
    const skilled = mesh.findPath(at('center'), at('fridgeTop'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad', 'doubleJump']),
    });
    expect(skilled).not.toBeNull();
    const kinds = skilled!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(kinds).toContain('pad');
    expect(kinds).toContain('doubleJump');
    const disc = mesh.findPath(at('hoodEast'), at('fridgeTop'), {
      allowedLinks: new Set<NavLinkKind>(['translocate']),
    });
    expect(disc).not.toBeNull();
  });

  it('reaches the hood by the toaster, the steam or the hood magnets only with a pad or a double jump', () => {
    const walked = mesh.findPath(at('center'), at('hood'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump']),
    });
    expect(walked).toBeNull();
    const padded = mesh.findPath(at('center'), at('hood'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
    });
    expect(padded).not.toBeNull();
  });
});

/** The map with every spawn at `feet`. */
function spawnAt(feet: Vec3) {
  return { ...KITCHEN, spawns: [{ position: feet, yaw: 0, pitch: 0 }] };
}

/** Run a one-player world spawned at `feet` for up to `seconds`; returns the events that hit the pawn and its end state. */
async function soak(
  feet: Vec3,
  seconds: number,
): Promise<{ events: SimEvent[]; world: SimWorld; pawn: PawnId }> {
  const base = worldOptions({ map: spawnAt(feet), seed: 7 });
  const world = await createWorld({ ...base, rules: { ...base.rules, spawnProtection: 0 } });
  const pawn = world.addPlayer('p', { name: 'P', isBot: false });
  const events: SimEvent[] = [];
  for (let tick = 1; tick <= seconds * TICK_RATE; tick++) {
    for (const e of world.step(new Map([[pawn, NULL_INPUT]]))) {
      if ((e.type === 'damage' && e.target === pawn) || (e.type === 'death' && e.victim === pawn)) {
        events.push(e);
      }
    }
    if (events.some((e) => e.type === 'death')) break;
  }
  return { events, world, pawn };
}

const pawnOf = (world: SimWorld, pawn: PawnId) => {
  const p = world.getState().entities.find((e) => e.kind === 'pawn' && e.id === pawn);
  if (!p || p.kind !== 'pawn') throw new Error('pawn missing');
  return p;
};

describe('kitchen volumes', () => {
  it('kills in the disposal ("disposed")', async () => {
    const { events, world } = await soak(at('disposal'), 3);
    try {
      const death = events.find((e) => e.type === 'death');
      expect(death).toMatchObject({ type: 'death', damageType: 'killVolume', message: 'disposed' });
    } finally {
      world.dispose();
    }
  });

  it('burns 20 hp/s on a back burner for 4 s of every 8, and the cold front burner never', async () => {
    const { events, world } = await soak(at('burner'), 8);
    try {
      const burn = events.filter((e) => e.type === 'damage' && e.damageType === 'damageVolume');
      const total = burn.reduce((s, e) => s + (e.type === 'damage' ? e.amount : 0), 0);
      // One 4 s stretch of the 8 s cycle: about 80 hp (the carry across ticks rounds a little).
      expect(total).toBeGreaterThan(70);
      expect(total).toBeLessThanOrEqual(90);
      expect(events.some((e) => e.type === 'death')).toBe(false);
      // The hurt ticks are one contiguous half of the cycle.
      const ticks = burn.map((e) => e.tick);
      expect(ticks[ticks.length - 1]! - ticks[0]!).toBeLessThan(4.2 * TICK_RATE);
    } finally {
      world.dispose();
    }
    const cold = await soak(v(21, 36.4, -52), 8);
    try {
      expect(cold.events).toEqual([]);
    } finally {
      cold.world.dispose();
    }
  });

  it('lifts a pawn standing anywhere in the steam out of the pot and sets it down on the hood', async () => {
    for (const feet of [v(36, 38, -54.6), v(33, 38, -52), v(39, 38, -48.4)]) {
      const { events, world, pawn } = await soak(feet, 8);
      try {
        expect(events, JSON.stringify(feet)).toEqual([]);
        const p = pawnOf(world, pawn);
        // `position` is the capsule centre, 0.9 m above the feet.
        expect(p.position.y - 0.9, JSON.stringify(feet)).toBeCloseTo(72, 0);
        expect(p.position.z).toBeGreaterThan(-69.6);
        expect(p.position.z).toBeLessThan(-60.4);
        expect(Math.abs(p.position.x - feet.x)).toBeLessThan(1);
      } finally {
        world.dispose();
      }
    }
  });

  it('wets the basin and the dog bowl', async () => {
    for (const feet of [at('basin'), at('dogBowl')]) {
      const { world, pawn } = await soak(feet, 1);
      try {
        expect(world.inWater(pawn)).toBe(true);
      } finally {
        world.dispose();
      }
    }
    const dry = await soak(at('center'), 1);
    try {
      expect(dry.world.inWater(dry.pawn)).toBe(false);
    } finally {
      dry.world.dispose();
    }
  });

  it('slides on the juice: a running pawn coasts several metres after letting go', async () => {
    const run = async (feet: Vec3) => {
      const base = worldOptions({ map: spawnAt(feet), seed: 7 });
      const world = await createWorld(base);
      try {
        const pawn = world.addPlayer('p', { name: 'P', isBot: false });
        // One second running +Z (yaw π faces +Z), then let go for two seconds.
        for (let tick = 1; tick <= 3 * TICK_RATE; tick++) {
          const moveY = tick <= TICK_RATE ? 1 : 0;
          world.step(new Map([[pawn, { ...NULL_INPUT, seq: tick, yaw: Math.PI, moveY }]]));
        }
        return pawnOf(world, pawn).position.z - feet.z;
      } finally {
        world.dispose();
      }
    };
    const onJuice = await run(v(35, 0, 40));
    const onTile = await run(v(-40, 0, 20));
    // About 8.8 m of running, then a 0.1 m stop on tile against a 3 m or more slide on juice.
    expect(onTile).toBeLessThan(9.5);
    expect(onJuice - onTile).toBeGreaterThan(3);
  });
});
