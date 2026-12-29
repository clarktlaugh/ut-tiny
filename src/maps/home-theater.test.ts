/**
 * P117: the Home Theater grey box holds together. Brushes are well formed,
 * every spawn and pickup stands on the navmesh, every nav link snaps, every
 * walking region a bot can end up on has a `drop` / `pad` / `jump` route back
 * to the carpet with no drop long enough to hurt, the Redeemer's bezel cannot
 * be walked to (the cable loops are a double-jump chain), and the volumes are
 * where the layout says: the tealight kills, the receiver's vents burn, the
 * soda slides, the subs fire on their beat. Route reachability by a scripted
 * pawn is in `src/demos/theater-layout/routes.test.ts`.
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
import { HOME_THEATER, HOME_THEATER_LANDMARKS as L } from './home-theater';

/** Regions smaller than this are slivers a bot never plans through. */
const BIG_REGION = 100;
/** Links a bot of any skill can take to get down (translocate needs the disc). */
const DOWN_LINKS = new Set<NavLinkKind>(['drop', 'pad', 'jump', 'doubleJump']);
/** Fall damage starts at 20 m/s, about a 10.5 m drop: every drop link stays under it. */
const MAX_DROP = 10.5;

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const at = (name: string): Vec3 => {
  const p = L[name];
  if (!p) throw new Error(`home theater has no landmark ${name}`);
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
  data = bakeNavMesh(HOME_THEATER);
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

describe('home theater brushes and placements', () => {
  it('has well-formed brushes, pads and volumes inside the room', () => {
    expect(HOME_THEATER.name).toBe('home-theater');
    expect(HOME_THEATER.scale).toBe(40);
    expect(HOME_THEATER.brushes.length).toBeGreaterThan(60);
    for (const b of HOME_THEATER.brushes) {
      expect(b.material).toMatch(/^[a-z]+-[a-z0-9]+$/);
      expect(b.size.x).toBeGreaterThan(0);
      expect(b.size.y).toBeGreaterThan(0);
      expect(b.size.z).toBeGreaterThan(0);
      for (const k of ['x', 'y', 'z'] as const) {
        expect(Number.isFinite(b.position[k]), b.material).toBe(true);
      }
      expect(Math.abs(b.position.x), b.material).toBeLessThanOrEqual(91);
      expect(Math.abs(b.position.z), b.material).toBeLessThanOrEqual(71);
      expect(b.position.y + b.size.y / 2, b.material).toBeLessThanOrEqual(101.5);
    }
    expect(HOME_THEATER.movers ?? []).toHaveLength(0);
    expect(HOME_THEATER.brushes.filter((b) => b.material === 'emissive-screen')).toHaveLength(1);
    // Two subwoofers (scheduled, trading beats) and the remote's three buttons.
    expect(HOME_THEATER.jumpPads).toHaveLength(5);
    const subs = HOME_THEATER.jumpPads.filter((p) => p.schedule);
    expect(subs).toHaveLength(2);
    expect(subs[0]!.schedule).toEqual({ period: 1.5, active: 0.6 });
    expect(subs[1]!.schedule).toEqual({ period: 1.5, active: 0.6, phase: 0.75 });
    for (const pad of subs) expect(pad.launch.y).toBeGreaterThan(30);
    // The two subs are never on together and one is always on within 0.9 s.
    for (let tick = 0; tick < 3 * TICK_RATE; tick++) {
      const on = subs.filter((p) => scheduleActive(p.schedule, tick)).length;
      expect(on, `tick ${tick}`).toBeLessThanOrEqual(1);
    }
    expect(HOME_THEATER.spawns).toHaveLength(8);
    expect(HOME_THEATER.cameras.map((c) => c.name)).toEqual([
      'overview',
      'screen',
      'couch',
      'table',
      'sub',
      'bezel',
    ]);
    expect(HOME_THEATER.ambience.loops).toEqual([
      'film-soundtrack',
      'subwoofer-beat',
      'receiver-fan',
    ]);
    expect(HOME_THEATER.lights.length).toBeGreaterThanOrEqual(4);
    for (const light of HOME_THEATER.lights) {
      expect(light.temperatureK).toBeGreaterThanOrEqual(2000);
      expect(light.temperatureK).toBeLessThanOrEqual(7000);
    }
    // The screen is the main light: the brightest and the one with shadows.
    const brightest = [...HOME_THEATER.lights].sort((a, b) => b.intensity - a.intensity)[0]!;
    expect(brightest.castShadow).toBe(true);
    expect(brightest.temperatureK).toBe(6500);
    expect(HOME_THEATER.volumes.map((vol) => vol.kind).sort()).toEqual([
      'damage',
      'kill',
      'slippery',
    ]);
  });

  it('places the §7 pickups: Redeemer on the bezel, Super Shield in the popcorn, rockets between the cushions, Sniper on the left tower', () => {
    const weapon = (w: string) => HOME_THEATER.pickups.find((p) => p.weapon === w)!.position;
    expect(weapon('redeemer').y).toBeCloseTo(65, 5);
    expect(regionAt({ ...weapon('redeemer'), y: 64 })).toBe(regionAt(at('bezel')));
    const shield = HOME_THEATER.pickups.find((p) => p.type === 'superShield')!.position;
    expect(regionAt({ ...shield, y: shield.y - 1 })).toBe(regionAt(at('popcorn')));
    expect(regionAt({ ...weapon('rocket'), y: 16 })).toBe(regionAt(at('trenchLeft')));
    expect(regionAt({ ...weapon('sniper'), y: 56 })).toBe(regionAt(at('towerLeft')));
    expect(regionAt({ ...weapon('shock'), y: 56 })).toBe(regionAt(at('towerRight')));
    expect(regionAt({ ...weapon('shockScoped'), y: 34 })).toBe(regionAt(at('backLane')));
    expect(HOME_THEATER.pickups.filter((p) => p.type === 'weapon')).toHaveLength(9);
    const types = new Set<string>(HOME_THEATER.pickups.map((p) => p.weapon ?? p.type));
    for (const w of ['assault', 'mines', 'rocket', 'sniper', 'shock', 'shockScoped', 'teleporter'])
      expect(types.has(w), w).toBe(true);
    expect(types.has('shieldPack')).toBe(true);
    expect(types.has('healthPack')).toBe(true);
    expect(types.has('healthVial')).toBe(true);
    // Health in the trenches (§7.2).
    const trenchVials = HOME_THEATER.pickups.filter(
      (p) => p.type === 'healthVial' && Math.abs(p.position.y - 17) < 0.01,
    );
    expect(trenchVials.length).toBeGreaterThanOrEqual(3);
  });

  it('stands every spawn and every pickup on the navmesh', () => {
    for (const [i, s] of HOME_THEATER.spawns.entries()) {
      expect(mesh.nearest(s.position, 0.6, 0.5), `spawn ${i}`).toBeGreaterThanOrEqual(0);
    }
    for (const [i, p] of HOME_THEATER.pickups.entries()) {
      const feet = { ...p.position, y: p.position.y - 1 };
      expect(
        mesh.nearest(feet, 0.8, 0.6),
        `pickup ${i} ${p.weapon ?? p.type}`,
      ).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('home theater dead ends (P51 rule)', () => {
  it('snaps every nav link', () => {
    const bad = data.unsnappedLinks.map((i) => ({ i, ...HOME_THEATER.navLinks[i]! }));
    expect(bad).toEqual([]);
    expect(data.links).toHaveLength(HOME_THEATER.navLinks.length);
  });

  it('gives every walking region over 100 nodes a link route to the carpet', () => {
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

  it('leads down from the couch tiers, the table, the bench, the towers, the loops and the bezel', () => {
    const places = [
      'cushionLeft',
      'cushionRight',
      'armLeft',
      'armRight',
      'pillow',
      'table',
      'rim',
      'popcorn',
      'chipBag',
      'beanBag',
      'receiver',
      'cableBox',
      'towerLeft',
      'towerRight',
      'loopRight0',
      'coilRight',
      'longLoopRightA',
      'longLoopRightB',
      'bezel',
      'floorCushionRight',
    ];
    for (const name of places) {
      const region = regionAt(at(name));
      expect(region, name).not.toBe(mainRegion);
      expect(downstream.get(region)!.has(mainRegion), `${name} reaches the carpet`).toBe(true);
    }
    // The couch deck (lip and trenches), the slid cushion and the back lane, and the bench with
    // the subs are reached by ramps: the carpet's own region.
    for (const name of [
      'backRampFoot',
      'backLane',
      'bench',
      'subLeft',
      'subRight',
      'lip',
      'trenchLeft',
      'trenchRight',
      'couchBlanketFoot',
      'benchBlanketFoot',
      'spill',
      'center',
    ]) {
      expect(regionAt(at(name)), name).toBe(mainRegion);
    }
    // The bench and the subs are one ledge, the back lane is reached up the slid cushion.
    expect(regionAt(at('subLeft'))).toBe(regionAt(at('bench')));
    expect(regionAt(at('subRight'))).toBe(regionAt(at('bench')));
    expect(regionAt(at('backRampFoot'))).toBe(regionAt(at('backLane')));
  });

  it('keeps every drop link under the fall-damage threshold', () => {
    for (const l of data.links) {
      if (l.kind !== 'drop') continue;
      const link = HOME_THEATER.navLinks[l.index]!;
      expect(link.from.y - link.to.y, `link ${l.index}`).toBeLessThanOrEqual(MAX_DROP);
    }
  });

  it('walks a Novice from the Redeemer to the carpet with drop and jump links only', () => {
    const path = mesh.findPath(at('bezel'), at('center'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
    });
    expect(path).not.toBeNull();
    const kinds = path!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(kinds.length).toBeGreaterThanOrEqual(8);
    expect(new Set(kinds)).toEqual(new Set(['drop']));
  });

  it('walks a Novice from a tower top to the carpet over the long loops and the receiver', () => {
    const path = mesh.findPath(at('towerRight'), at('center'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
    });
    expect(path).not.toBeNull();
    const kinds = path!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(new Set(kinds)).toEqual(new Set(['drop']));
    expect(kinds.length).toBeGreaterThanOrEqual(4);
  });
});

describe('home theater Redeemer (§7 unreachable-without-skill)', () => {
  it('cannot be walked to: the bezel is its own region, entered by the double-jump chain or the disc', () => {
    expect(regionAt(at('bezel'))).not.toBe(mainRegion);
    expect(regionAt(at('bezel'))).not.toBe(regionAt(at('towerRight')));
    expect(mesh.findPath(at('center'), at('bezel'), { allowedLinks: new Set() })).toBeNull();
    expect(
      mesh.findPath(at('center'), at('bezel'), {
        allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
      }),
    ).toBeNull();
    const skilled = mesh.findPath(at('center'), at('bezel'), {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad', 'doubleJump']),
    });
    expect(skilled).not.toBeNull();
    const kinds = skilled!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(kinds).toContain('pad');
    expect(kinds.filter((k) => k === 'doubleJump')).toHaveLength(1);
    const disc = mesh.findPath(at('towerRight'), at('bezel'), {
      allowedLinks: new Set<NavLinkKind>(['translocate']),
    });
    expect(disc).not.toBeNull();
  });

  it('reaches the towers only by a sub pad (or the disc), the back lane by the slid cushion', () => {
    for (const tower of ['towerLeft', 'towerRight']) {
      const walked = mesh.findPath(at('center'), at(tower), {
        allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'doubleJump']),
      });
      expect(walked, tower).toBeNull();
      const padded = mesh.findPath(at('center'), at(tower), {
        allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
      });
      expect(padded, tower).not.toBeNull();
    }
    const lane = mesh.findPath(at('center'), at('backLane'), { allowedLinks: new Set() });
    expect(lane).not.toBeNull();
  });
});

/** The map with every spawn at `feet`. */
function spawnAt(feet: Vec3) {
  return { ...HOME_THEATER, spawns: [{ position: feet, yaw: 0, pitch: 0 }] };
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
  return { events, world, pawn };
}

const pawnOf = (world: SimWorld, pawn: PawnId) => {
  const p = world.getState().entities.find((e) => e.kind === 'pawn' && e.id === pawn);
  if (!p || p.kind !== 'pawn') throw new Error('pawn missing');
  return p;
};

describe('home theater volumes and pads', () => {
  it('kills in the tealight\'s flame ("burned")', async () => {
    const { events, world } = await soak(at('candle'), 3);
    try {
      const death = events.find((e) => e.type === 'death');
      expect(death).toMatchObject({ type: 'death', damageType: 'killVolume', message: 'burned' });
    } finally {
      world.dispose();
    }
  });

  it("burns 10 hp/s on the receiver's vents and not on its front", async () => {
    const { events, world } = await soak(at('vents'), 3);
    try {
      const burn = events.filter((e) => e.type === 'damage' && e.damageType === 'damageVolume');
      const total = burn.reduce((s, e) => s + (e.type === 'damage' ? e.amount : 0), 0);
      expect(total).toBeGreaterThan(25);
      expect(total).toBeLessThanOrEqual(32);
      expect(events.some((e) => e.type === 'death')).toBe(false);
    } finally {
      world.dispose();
    }
    const front = await soak(at('receiver'), 3);
    try {
      expect(front.events).toEqual([]);
    } finally {
      front.world.dispose();
    }
  });

  it('slides on the soda: a running pawn coasts several metres after letting go', async () => {
    const run = async (feet: Vec3) => {
      const base = worldOptions({ map: spawnAt(feet), seed: 7 });
      const world = await createWorld(base);
      try {
        const pawn = world.addPlayer('p', { name: 'P', isBot: false });
        // One second running −X (yaw π/2 faces −X), then let go for two seconds.
        for (let tick = 1; tick <= 3 * TICK_RATE; tick++) {
          const moveY = tick <= TICK_RATE ? 1 : 0;
          world.step(new Map([[pawn, { ...NULL_INPUT, seq: tick, yaw: Math.PI / 2, moveY }]]));
        }
        return feet.x - pawnOf(world, pawn).position.x;
      } finally {
        world.dispose();
      }
    };
    // Start 4 m short of the spill so the pawn runs into it (a pawn spawned inside a volume does not
    // get an enter event until it moves).
    const onSoda = await run(v(66, 0, -18));
    const onCarpet = await run(v(66, 0, 40));
    expect(onCarpet).toBeLessThan(9.5);
    expect(onSoda - onCarpet).toBeGreaterThan(2);
  });

  it('a sub throws a pawn standing on it onto the tower only while its beat is on', async () => {
    // Spawned on the pad at tick 0: the left sub is on (phase 0) and fires at once; the right is off.
    const left = await soak(at('subLeft'), 4);
    try {
      expect(left.events.filter((e) => e.type === 'jumpPad')).toHaveLength(1);
      expect(left.events.filter((e) => e.type === 'damage')).toEqual([]);
      const p = pawnOf(left.world, left.pawn);
      expect(p.position.y - 0.9).toBeCloseTo(56, 0);
      expect(Math.abs(p.position.x - at('towerLeft').x)).toBeLessThan(4);
      expect(p.position.z).toBeGreaterThan(-52);
      expect(p.position.z).toBeLessThan(-40);
    } finally {
      left.world.dispose();
    }
    const right = await soak(at('subRight'), 1);
    try {
      expect(right.events).toEqual([]);
      expect(pawnOf(right.world, right.pawn).position.y - 0.9).toBeCloseTo(18, 0);
    } finally {
      right.world.dispose();
    }
  });

  it("the remote's far button sets a pawn down on the back lane, the near one on the right cushion", async () => {
    const far = await soak(at('buttonFar'), 3);
    try {
      expect(far.events.filter((e) => e.type === 'damage')).toEqual([]);
      const p = pawnOf(far.world, far.pawn);
      expect(p.position.y - 0.9).toBeCloseTo(34, 0);
      expect(p.position.z).toBeGreaterThan(27);
      expect(p.position.z).toBeLessThan(38);
    } finally {
      far.world.dispose();
    }
    const near = await soak(at('buttonNear'), 3);
    try {
      expect(near.events.filter((e) => e.type === 'damage')).toEqual([]);
      const p = pawnOf(near.world, near.pawn);
      expect(p.position.y - 0.9).toBeCloseTo(22, 0);
      expect(p.position.x).toBeGreaterThan(14.5);
    } finally {
      near.world.dispose();
    }
  });
});
