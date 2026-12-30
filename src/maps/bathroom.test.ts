/**
 * P125: the Bathroom grey box holds together. Brushes are well formed, every
 * spawn and pickup stands on the navmesh, every nav link snaps, every walking
 * region a bot can end up on has a `drop` / `pad` / `jump` route back to the
 * tile with no drop long enough to hurt, the Redeemer's tank top cannot be
 * walked to (one double jump from the paper roll, or the disc), and the
 * volumes are where the layout says: the bowl flushes, the drain pulls and
 * kills on its schedule, the overflow shoves, the wet tile slides, and the
 * three pads land on the sill, the rack and the counter. Route reachability
 * by a scripted pawn is in `src/demos/bathroom-layout/routes.test.ts`.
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
import { scheduleActive } from '../sim/volumes';
import { createWorld, type SimWorld } from '../sim/world';
import { worldOptions } from '../sim/world/testing';
import { BATHROOM, BATHROOM_LANDMARKS as L } from './bathroom';

/** Regions smaller than this are slivers a bot never plans through. */
const BIG_REGION = 100;
/** Links a bot of any skill can take to get down (translocate needs the disc). */
const DOWN_LINKS = new Set<NavLinkKind>(['drop', 'pad', 'jump', 'doubleJump']);
/** Fall damage starts at 20 m/s, about a 10.5 m drop: every drop link stays under it. */
const MAX_DROP = 10.5;

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const at = (name: string): Vec3 => {
  const p = L[name];
  if (!p) throw new Error(`bathroom has no landmark ${name}`);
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
  data = bakeNavMesh(BATHROOM);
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

describe('bathroom brushes and placements', () => {
  it('has well-formed brushes, pads and volumes inside the room', () => {
    expect(BATHROOM.name).toBe('bathroom');
    expect(BATHROOM.scale).toBe(40);
    expect(BATHROOM.brushes.length).toBeGreaterThan(60);
    for (const b of BATHROOM.brushes) {
      expect(b.material).toMatch(/^[a-z]+-[a-z0-9]+$/);
      expect(b.size.x).toBeGreaterThan(0);
      expect(b.size.y).toBeGreaterThan(0);
      expect(b.size.z).toBeGreaterThan(0);
      for (const k of ['x', 'y', 'z'] as const) {
        expect(Number.isFinite(b.position[k]), b.material).toBe(true);
      }
      expect(Math.abs(b.position.x), b.material).toBeLessThanOrEqual(51);
      expect(Math.abs(b.position.z), b.material).toBeLessThanOrEqual(41);
      expect(b.position.y + b.size.y / 2, b.material).toBeLessThanOrEqual(100);
    }
    expect(BATHROOM.movers ?? []).toHaveLength(0);
    // The shower curtain is render-only: no brush, only its rod.
    expect(BATHROOM.brushes.filter((b) => b.material.startsWith('glass-'))).toHaveLength(1);
    // The duck's squeak and the two squeeze bottles: always on.
    expect(BATHROOM.jumpPads).toHaveLength(3);
    for (const pad of BATHROOM.jumpPads) {
      expect(pad.schedule).toBeUndefined();
      expect(pad.launch.y).toBeGreaterThan(30);
    }
    expect(BATHROOM.spawns).toHaveLength(8);
    expect(BATHROOM.cameras.map((c) => c.name)).toEqual([
      'overview',
      'tub',
      'toilet',
      'vanity',
      'rack',
      'window',
    ]);
    expect(BATHROOM.ambience.loops).toEqual(['running-tap', 'extractor-fan', 'tub-drain']);
    expect(BATHROOM.lights.length).toBeGreaterThanOrEqual(4);
    for (const light of BATHROOM.lights) {
      expect(light.temperatureK).toBeGreaterThanOrEqual(2000);
      expect(light.temperatureK).toBeLessThanOrEqual(7000);
    }
    // The vanity light bar is the main light: the brightest and the one with shadows.
    const brightest = [...BATHROOM.lights].sort((a, b) => b.intensity - a.intensity)[0]!;
    expect(brightest.castShadow).toBe(true);
    expect(brightest.temperatureK).toBe(3000);
    expect(BATHROOM.volumes.map((vol) => vol.kind).sort()).toEqual([
      'kill',
      'kill',
      'push',
      'push',
      'push',
      'push',
      'push',
      'slippery',
      'water',
      'water',
    ]);
  });

  it('runs the tub on a minute cycle: water for 36 s, the drain and its suction from 30 s to 40 s', () => {
    const water = BATHROOM.volumes.find((vol) => vol.kind === 'water' && vol.schedule)!;
    const drain = BATHROOM.volumes.find((vol) => vol.kind === 'kill' && vol.schedule)!;
    const suction = BATHROOM.volumes.filter((vol) => vol.kind === 'push' && vol.schedule);
    expect(water.schedule).toEqual({ period: 60, active: 36 });
    expect(drain.schedule).toEqual({ period: 60, active: 10, phase: 30 });
    expect(drain.kind === 'kill' && drain.deathMessage).toBe('drained');
    expect(suction).toHaveLength(4);
    for (const s of suction) {
      expect(s.schedule).toEqual(drain.schedule);
      if (s.kind !== 'push' || !s.push) throw new Error('suction is a push volume');
      // Harder than ground friction (58.7 m/s²) holds, and toward the drain.
      expect(Math.hypot(s.push.x, s.push.z)).toBeGreaterThan(58.7);
      expect(s.push.y).toBe(0);
      expect(Math.sign(s.push.x)).toBe(Math.sign(L.drain!.x - s.box.min.x - 0.1));
    }
    const second = (s: number) => s * TICK_RATE;
    expect(scheduleActive(water.schedule, second(0))).toBe(true);
    expect(scheduleActive(drain.schedule, second(0))).toBe(false);
    expect(scheduleActive(water.schedule, second(32))).toBe(true);
    expect(scheduleActive(drain.schedule, second(32))).toBe(true);
    expect(scheduleActive(water.schedule, second(38))).toBe(false);
    expect(scheduleActive(drain.schedule, second(38))).toBe(true);
    expect(scheduleActive(water.schedule, second(45))).toBe(false);
    expect(scheduleActive(drain.schedule, second(45))).toBe(false);
    expect(scheduleActive(water.schedule, second(61))).toBe(true);
    // The bowl always flushes, the overflow always runs.
    const bowl = BATHROOM.volumes.find((vol) => vol.kind === 'kill' && !vol.schedule)!;
    expect(bowl.kind === 'kill' && bowl.deathMessage).toBe('flushed');
    const overflow = BATHROOM.volumes.find((vol) => vol.kind === 'push' && !vol.schedule)!;
    if (overflow.kind !== 'push' || !overflow.push) throw new Error('overflow is a push volume');
    expect(overflow.push.x).toBeLessThan(-58.7);
  });

  it('places the §7 pickups: Redeemer on the tank, Super Shield in the deep end, rockets on the rack, Sniper on the counter', () => {
    const weapon = (w: string) => BATHROOM.pickups.find((p) => p.weapon === w)!.position;
    expect(weapon('redeemer').y).toBeCloseTo(31, 5);
    expect(regionAt({ ...weapon('redeemer'), y: 30 })).toBe(regionAt(at('tank')));
    const shield = BATHROOM.pickups.find((p) => p.type === 'superShield')!.position;
    expect(regionAt({ ...shield, y: shield.y - 1 })).toBe(regionAt(at('tubDeep')));
    expect(shield.x).toBeLessThan(-20);
    expect(regionAt({ ...weapon('rocket'), y: 44.4 })).toBe(regionAt(at('rack')));
    expect(regionAt({ ...weapon('sniper'), y: 32 })).toBe(regionAt(at('counter')));
    expect(regionAt({ ...weapon('shock'), y: 52 })).toBe(regionAt(at('sill')));
    expect(regionAt({ ...weapon('shockScoped'), y: 17 })).toBe(regionAt(at('seatFront')));
    expect(BATHROOM.pickups.filter((p) => p.type === 'weapon')).toHaveLength(9);
    const types = new Set<string>(BATHROOM.pickups.map((p) => p.weapon ?? p.type));
    for (const w of ['assault', 'mines', 'rocket', 'sniper', 'shock', 'shockScoped', 'teleporter'])
      expect(types.has(w), w).toBe(true);
    expect(types.has('shieldPack')).toBe(true);
    expect(types.has('healthPack')).toBe(true);
    expect(types.has('healthVial')).toBe(true);
    // Health along the ramps: three vials up the paper runway.
    const runwayVials = BATHROOM.pickups.filter(
      (p) => p.type === 'healthVial' && Math.abs(p.position.x - 47.5) < 0.01,
    );
    expect(runwayVials.length).toBeGreaterThanOrEqual(3);
  });

  it('stands every spawn and every pickup on the navmesh', () => {
    for (const [i, s] of BATHROOM.spawns.entries()) {
      expect(mesh.nearest(s.position, 0.6, 0.5), `spawn ${i}`).toBeGreaterThanOrEqual(0);
    }
    for (const [i, p] of BATHROOM.pickups.entries()) {
      const feet = { ...p.position, y: p.position.y - 1 };
      expect(
        mesh.nearest(feet, 0.8, 0.6),
        `pickup ${i} ${p.weapon ?? p.type}`,
      ).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('bathroom dead ends (P51 rule)', () => {
  it('snaps every nav link', () => {
    const bad = data.unsnappedLinks.map((i) => ({ i, ...BATHROOM.navLinks[i]! }));
    expect(bad).toEqual([]);
    expect(data.links).toHaveLength(BATHROOM.navLinks.length);
  });

  it('gives every walking region over 100 nodes a link route to the tile', () => {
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

  it('leads down from the sill, the caddies, the tank, the seat, the counter, the drawers, the rack and the stacks', () => {
    const places = [
      'sill',
      'sillWest',
      'caddyA',
      'soapShelf',
      'caddyC',
      'spout',
      'duck',
      'tank',
      'tankEast',
      'seatFront',
      'seatRight',
      'seatLeft',
      'toiletCaddy',
      'counter',
      'counterNorth',
      'counterEdge',
      'overflow',
      'washclothTop',
      'basin',
      'drawerTop',
      'drawerLow',
      'stool',
      'stoolStep',
      'scale',
      'rack',
      'rackSouth',
      'stackTall',
      'stackShort',
    ];
    for (const name of places) {
      const region = regionAt(at(name));
      expect(region, name).not.toBe(mainRegion);
      expect(downstream.get(region)!.has(mainRegion), `${name} reaches the tile`).toBe(true);
    }
    // The tub (rim, floor and tray), the runway and the roll, the hamper lid (up the robe) and
    // the pad entries are reached by ramps: the tile's own region.
    for (const name of [
      'center',
      'door',
      'towelFoot',
      'puddle',
      'rimNear',
      'rimEast',
      'rimBack',
      'rimWest',
      'tubShallow',
      'tubDeep',
      'tray',
      'trayBack',
      'runwayFoot',
      'runwayMid',
      'roll',
      'rollEdge',
      'lumps',
      'lotionEntry',
      'lotionPad',
      'shampooEntry',
      'shampooPad',
      'hamperLid',
      'robeFoot',
      'mat',
    ]) {
      expect(regionAt(at(name)), name).toBe(mainRegion);
    }
    // The basin's floor climbs out over the washcloth onto the counter: one region.
    expect(regionAt(at('basin'))).toBe(regionAt(at('counter')));
    expect(regionAt(at('washclothTop'))).toBe(regionAt(at('counter')));
  });

  it('keeps every drop link under the fall-damage threshold', () => {
    for (const l of data.links) {
      if (l.kind !== 'drop') continue;
      const link = BATHROOM.navLinks[l.index]!;
      expect(link.from.y - link.to.y, `link ${l.index}`).toBeLessThanOrEqual(MAX_DROP);
    }
  });

  it('walks a Novice from the Redeemer to the tile over the roll with drop links only', () => {
    const path = mesh.findPath(at('tank'), at('center'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
    });
    expect(path).not.toBeNull();
    const kinds = path!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(kinds.length).toBeGreaterThanOrEqual(1);
    expect(new Set(kinds)).toEqual(new Set(['drop']));
  });

  it('walks a Novice from the sill to the tile down the caddy stair', () => {
    const path = mesh.findPath(at('sill'), at('center'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
    });
    expect(path).not.toBeNull();
    const kinds = path!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(new Set(kinds)).toEqual(new Set(['drop']));
    expect(kinds.length).toBeGreaterThanOrEqual(4);
  });
});

describe('bathroom Redeemer (§7 unreachable-without-skill)', () => {
  it('cannot be walked to: the tank is its own region, entered by one double jump from the roll or the disc', () => {
    expect(regionAt(at('tank'))).not.toBe(mainRegion);
    expect(mesh.findPath(at('center'), at('tank'), { allowedLinks: new Set() })).toBeNull();
    expect(
      mesh.findPath(at('center'), at('tank'), {
        allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
      }),
    ).toBeNull();
    const skilled = mesh.findPath(at('center'), at('tank'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad', 'doubleJump']),
    });
    expect(skilled).not.toBeNull();
    const kinds = skilled!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(kinds).toEqual(['doubleJump']);
    const disc = mesh.findPath(at('roll'), at('tank'), {
      allowedLinks: new Set<NavLinkKind>(['translocate']),
    });
    expect(disc).not.toBeNull();
  });

  it('reaches the sill, the rack and the counter only by a pad (or the disc), the seat by a jump', () => {
    for (const high of ['sill', 'rack', 'counter']) {
      const walked = mesh.findPath(at('center'), at(high), {
        allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'doubleJump']),
      });
      expect(walked, high).toBeNull();
      const padded = mesh.findPath(at('center'), at(high), {
        allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
      });
      expect(padded, high).not.toBeNull();
    }
    const seat = mesh.findPath(at('center'), at('seatFront'), {
      allowedLinks: new Set<NavLinkKind>(['jump']),
    });
    expect(seat).not.toBeNull();
    expect(mesh.findPath(at('center'), at('tubDeep'), { allowedLinks: new Set() })).not.toBeNull();
  });
});

/** The map with every spawn at `feet`. */
function spawnAt(feet: Vec3) {
  return { ...BATHROOM, spawns: [{ position: feet, yaw: 0, pitch: 0 }] };
}

/** Run a one-player world spawned at `feet` for up to `seconds`; returns the events that hit the pawn and its end state. */
async function soak(
  feet: Vec3,
  seconds: number,
): Promise<{ events: SimEvent[]; world: SimWorld; pawn: PawnId; ticks: number }> {
  const base = worldOptions({ map: spawnAt(feet), seed: 7 });
  const world = await createWorld({ ...base, rules: { ...base.rules, spawnProtection: 0 } });
  const pawn = world.addPlayer('p', { name: 'P', isBot: false });
  const events: SimEvent[] = [];
  let ticks = 0;
  for (let tick = 1; tick <= seconds * TICK_RATE; tick++) {
    ticks = tick;
    for (const e of world.step(new Map([[pawn, NULL_INPUT]]))) {
      if (
        (e.type === 'damage' && e.target === pawn) ||
        (e.type === 'death' && e.victim === pawn) ||
        (e.type === 'jumpPad' && e.pawn === pawn)
      ) {
        events.push(e);
      }
    }
    if (events.some((e) => e.type === 'death')) break;
  }
  return { events, world, pawn, ticks };
}

const pawnOf = (world: SimWorld, pawn: PawnId) => {
  const p = world.getState().entities.find((e) => e.kind === 'pawn' && e.id === pawn);
  if (!p || p.kind !== 'pawn') throw new Error('pawn missing');
  return p;
};

describe('bathroom volumes and pads', () => {
  it('flushes in the bowl ("flushed")', async () => {
    const { events, world } = await soak(at('bowl'), 3);
    try {
      const death = events.find((e) => e.type === 'death');
      expect(death).toMatchObject({ type: 'death', damageType: 'killVolume', message: 'flushed' });
    } finally {
      world.dispose();
    }
  });

  it('pulls the deep end into the drain when it opens at 30 s and kills there ("drained")', async () => {
    const deep = await soak(at('tubDeep'), 45);
    try {
      const death = deep.events.find((e) => e.type === 'death');
      expect(death).toMatchObject({ type: 'death', damageType: 'killVolume', message: 'drained' });
      // Nothing before the drain opens; sucked the 6 m to the hole within a second of it.
      expect(deep.ticks).toBeGreaterThanOrEqual(30 * TICK_RATE);
      expect(deep.ticks).toBeLessThan(31.5 * TICK_RATE);
      expect(pawnOf(deep.world, deep.pawn).position.x).toBeLessThan(-39);
      expect(deep.events.filter((e) => e.type === 'damage')).toEqual([]);
    } finally {
      deep.world.dispose();
    }
    const hole = await soak(at('drain'), 45);
    try {
      expect(hole.events.find((e) => e.type === 'death')).toMatchObject({ message: 'drained' });
      expect(hole.ticks).toBeGreaterThanOrEqual(30 * TICK_RATE);
    } finally {
      hole.world.dispose();
    }
  });

  it('leaves the shallow end, the towel and the rim alone through a whole cycle', async () => {
    for (const name of ['tubShallow', 'rimWest', 'tray']) {
      const { events, world, pawn } = await soak(at(name), 62);
      try {
        expect(events, name).toEqual([]);
        const p = pawnOf(world, pawn);
        expect(Math.abs(p.position.x - at(name).x), name).toBeLessThan(0.5);
        expect(Math.abs(p.position.z - at(name).z), name).toBeLessThan(0.5);
      } finally {
        world.dispose();
      }
    }
  });

  it('tracks the tub water only while it is up, the basin water always', async () => {
    const tub = await soak(at('tubShallow'), 1);
    try {
      expect(tub.world.inWater(tub.pawn)).toBe(true);
    } finally {
      tub.world.dispose();
    }
    const basin = await soak(at('basin'), 1);
    try {
      expect(basin.world.inWater(basin.pawn)).toBe(true);
      expect(basin.events).toEqual([]);
    } finally {
      basin.world.dispose();
    }
    const rim = await soak(at('rimNear'), 1);
    try {
      expect(rim.world.inWater(rim.pawn)).toBe(false);
    } finally {
      rim.world.dispose();
    }
  });

  it('the overflow shoves a pawn off the counter onto the top drawer, unhurt', async () => {
    const { events, world, pawn } = await soak(at('overflow'), 4);
    try {
      expect(events).toEqual([]);
      const p = pawnOf(world, pawn);
      expect(p.position.y - 0.9).toBeCloseTo(29.6, 0);
      expect(p.position.x).toBeLessThan(27);
      expect(p.position.x).toBeGreaterThan(19);
    } finally {
      world.dispose();
    }
  });

  it('slides on the wet tile: a running pawn coasts on after letting go', async () => {
    const run = async (feet: Vec3) => {
      const base = worldOptions({ map: spawnAt(feet), seed: 7 });
      const world = await createWorld(base);
      try {
        const pawn = world.addPlayer('p', { name: 'P', isBot: false });
        // One second running −Z (yaw 0 faces −Z), then let go for two seconds.
        for (let tick = 1; tick <= 3 * TICK_RATE; tick++) {
          const moveY = tick <= TICK_RATE ? 1 : 0;
          world.step(new Map([[pawn, { ...NULL_INPUT, seq: tick, yaw: 0, moveY }]]));
        }
        return feet.z - pawnOf(world, pawn).position.z;
      } finally {
        world.dispose();
      }
    };
    // Start 7 m short of the wet tile (z 12..18) so the pawn lets go a stride inside it.
    const onWet = await run(v(-8, 0, 25));
    const onDry = await run(v(20, 0, 36));
    expect(onDry).toBeLessThan(9.5);
    expect(onWet - onDry).toBeGreaterThan(1.2);
  });

  it('the duck throws a pawn onto the window sill', async () => {
    const { events, world, pawn } = await soak(at('duck'), 5);
    try {
      expect(events.filter((e) => e.type === 'jumpPad')).toHaveLength(1);
      expect(events.filter((e) => e.type === 'damage')).toEqual([]);
      const p = pawnOf(world, pawn);
      expect(p.position.y - 0.9).toBeCloseTo(52, 0);
      expect(p.position.x).toBeGreaterThan(-48);
      expect(p.position.x).toBeLessThan(-24);
      expect(p.position.z).toBeLessThan(-36);
    } finally {
      world.dispose();
    }
  });

  it('the shampoo pump sets a pawn down on the rack, the lotion pump on the counter', async () => {
    const rack = await soak(at('shampooPad'), 5);
    try {
      expect(rack.events.filter((e) => e.type === 'jumpPad')).toHaveLength(1);
      expect(rack.events.filter((e) => e.type === 'damage')).toEqual([]);
      const p = pawnOf(rack.world, rack.pawn);
      expect(p.position.y - 0.9).toBeCloseTo(44.4, 0);
      expect(Math.abs(p.position.x - at('rack').x)).toBeLessThan(0.5);
      expect(p.position.z).toBeGreaterThan(-2);
      expect(p.position.z).toBeLessThan(4);
    } finally {
      rack.world.dispose();
    }
    const counter = await soak(at('lotionPad'), 5);
    try {
      expect(counter.events.filter((e) => e.type === 'jumpPad')).toHaveLength(1);
      expect(counter.events.filter((e) => e.type === 'damage')).toEqual([]);
      const p = pawnOf(counter.world, counter.pawn);
      expect(p.position.y - 0.9).toBeCloseTo(32, 0);
      expect(p.position.x).toBeGreaterThan(34);
      expect(p.position.x).toBeLessThan(43);
      expect(Math.abs(p.position.z - 36)).toBeLessThan(1);
    } finally {
      counter.world.dispose();
    }
  });
});
