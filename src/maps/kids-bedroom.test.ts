/**
 * P100: the Kid's Bedroom grey box holds together. Brushes are well formed,
 * every spawn and pickup stands on the navmesh, every nav link snaps, every
 * walking region a bot can end up on has a `drop` / `pad` / `jump` route back
 * to the carpet with no drop long enough to hurt, the Redeemer shelf cannot be
 * walked to (the lamp arm ends in a double jump), and the kill and damage
 * volumes are where the layout says (the register duct, the laptop exhaust).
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
import { MoverSystem } from '../sim/movers';
import { rotateVec } from '../sim/physics/shapes';
import { createWorld, type SimWorld } from '../sim/world';
import { worldOptions } from '../sim/world/testing';
import { KIDS_BEDROOM, KIDS_BEDROOM_LANDMARKS as L } from './kids-bedroom';

/** Regions smaller than this are slivers a bot never plans through. */
const BIG_REGION = 100;
/** Links a bot of any skill can take to get down (translocate needs the disc). */
const DOWN_LINKS = new Set<NavLinkKind>(['drop', 'pad', 'jump', 'doubleJump']);
/** Fall damage starts at 20 m/s, about a 10.5 m drop: every drop link stays under it. */
const MAX_DROP = 10.5;

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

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
  data = bakeNavMesh(KIDS_BEDROOM);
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

describe("kid's bedroom brushes and placements", () => {
  it('has well-formed brushes, movers, pads and volumes inside the room', () => {
    const all = [...KIDS_BEDROOM.brushes, ...(KIDS_BEDROOM.movers ?? []).map((m) => m.brush)];
    expect(all.length).toBeGreaterThan(60);
    for (const b of all) {
      expect(b.material).toMatch(/^[a-z]+-[a-z0-9]+$/);
      expect(b.size.x).toBeGreaterThan(0);
      expect(b.size.y).toBeGreaterThan(0);
      expect(b.size.z).toBeGreaterThan(0);
      for (const k of ['x', 'y', 'z'] as const) {
        expect(Number.isFinite(b.position[k]), b.material).toBe(true);
      }
      expect(Math.abs(b.position.x)).toBeLessThanOrEqual(71);
      expect(Math.abs(b.position.z)).toBeLessThanOrEqual(61);
      expect(b.position.y + b.size.y / 2).toBeLessThanOrEqual(97);
    }
    expect(KIDS_BEDROOM.movers).toHaveLength(3);
    for (const m of KIDS_BEDROOM.movers ?? []) {
      expect(m.motion.kind).toBe('path');
      if (m.motion.kind === 'path') {
        expect(m.motion.mode).toBe('loop');
        expect(m.motion.waypoints).toHaveLength(4);
        expect(m.motion.speed).toBeGreaterThan(8.8);
        expect(m.motion.faceTravel).toBe(true);
      }
      expect(m.knockback).toBeGreaterThan(0);
      expect(m.contactDamage).toBeGreaterThan(0);
      expect(m.phase ?? 0).toBeGreaterThanOrEqual(0);
      expect(m.phase ?? 0).toBeLessThan(1);
    }
    expect(KIDS_BEDROOM.jumpPads).toHaveLength(2);
    for (const pad of KIDS_BEDROOM.jumpPads) expect(pad.launch.y).toBeGreaterThan(20);
    expect(KIDS_BEDROOM.spawns).toHaveLength(8);
    expect(KIDS_BEDROOM.cameras.map((c) => c.name)).toEqual([
      'overview',
      'bed',
      'chest',
      'bookshelf',
      'desk',
      'train',
    ]);
    expect(KIDS_BEDROOM.ambience.loops).toHaveLength(3);
    for (const light of KIDS_BEDROOM.lights) {
      expect(light.temperatureK).toBeGreaterThanOrEqual(2000);
      expect(light.temperatureK).toBeLessThanOrEqual(7000);
    }
  });

  it('the train cars point along the track on all four legs and swing round the corners (P162)', () => {
    const movers = KIDS_BEDROOM.movers!;
    const sys = new MoverSystem(movers);
    const path = (movers[0]!.motion as { waypoints: Vec3[]; speed: number }).waypoints;
    const speed = (movers[0]!.motion as { speed: number }).speed;
    for (const [i, m] of movers.entries()) {
      // Each car is long along +X: the first leg's direction at its rest pose.
      expect(m.brush.size.x).toBeGreaterThan(m.brush.size.z);
      expect(m.brush.yaw ?? 0).toBe(0);
      for (let leg = 0; leg < 4; leg++) {
        const a = path[leg]!;
        const b = path[(leg + 1) % 4]!;
        // Ticks until this car (its phase counted) is half way along the leg.
        let along = 0;
        for (let k = 0; k < leg; k++)
          along += Math.hypot(path[(k + 1) % 4]!.x - path[k]!.x, path[(k + 1) % 4]!.z - path[k]!.z);
        along += Math.hypot(b.x - a.x, b.z - a.z) / 2;
        const loop = 2 * (36 + 68);
        const tick = Math.round(
          ((((along / loop - (m.phase ?? 0)) % 1) + 1) % 1) * (loop / speed) * TICK_RATE,
        );
        const pose = sys.poseAt(i, tick);
        const dir = rotateVec(pose.rotation, v(1, 0, 0));
        const legDir = { x: Math.sign(b.x - a.x), z: Math.sign(b.z - a.z) };
        expect(dir.x, `car ${i} leg ${leg}`).toBeCloseTo(legDir.x, 5);
        expect(dir.z, `car ${i} leg ${leg}`).toBeCloseTo(legDir.z, 5);
        expect(
          Math.abs(pose.position.x - (a.x + b.x) / 2) + Math.abs(pose.position.z - (a.z + b.z) / 2),
        ).toBeLessThan(0.5);
      }
    }
    // The engine at a corner is half way round it: its long axis at 45°.
    const toCorner = ((36 / 208 - (movers[0]!.phase ?? 0) + 1) % 1) * (208 / speed) * TICK_RATE;
    const corner = rotateVec(sys.poseAt(0, Math.round(toCorner)).rotation, v(1, 0, 0));
    // Within half a tick (0.15 m of the 7.2 m arc, under 2°) of the diagonal.
    expect(Math.abs(Math.atan2(corner.z, corner.x) - Math.PI / 4)).toBeLessThan(0.035);
  });

  it('places the §7.5 pickups: Redeemer on the top shelf, Super Shield under the bed, rockets in the chest, Sniper on the desk', () => {
    const weapon = (w: string) => KIDS_BEDROOM.pickups.find((p) => p.weapon === w)!.position;
    expect(weapon('redeemer').y).toBeCloseTo(49, 5);
    expect(regionAt({ ...weapon('redeemer'), y: 48 })).toBe(regionAt(L.shelfTop!));
    const shield = KIDS_BEDROOM.pickups.find((p) => p.type === 'superShield')!.position;
    expect(shield.y).toBeLessThan(8);
    expect(shield.x).toBeLessThan(-31);
    expect(shield.z).toBeLessThan(16);
    expect(regionAt({ ...weapon('rocket'), y: 0.4 })).toBe(regionAt(L.chestFloor!));
    expect(regionAt({ ...weapon('sniper'), y: 30 })).toBe(regionAt(L.deskTop!));
    expect(KIDS_BEDROOM.pickups.filter((p) => p.type === 'weapon')).toHaveLength(9);
    const types = new Set<string>(KIDS_BEDROOM.pickups.map((p) => p.weapon ?? p.type));
    for (const w of ['assault', 'mines', 'rocket', 'sniper', 'shock', 'shockScoped', 'teleporter'])
      expect(types.has(w), w).toBe(true);
  });

  it('stands every spawn and every pickup on the navmesh', () => {
    for (const [i, s] of KIDS_BEDROOM.spawns.entries()) {
      expect(mesh.nearest(s.position, 0.6, 0.5), `spawn ${i}`).toBeGreaterThanOrEqual(0);
    }
    for (const [i, p] of KIDS_BEDROOM.pickups.entries()) {
      const feet = { ...p.position, y: p.position.y - 1 };
      expect(
        mesh.nearest(feet, 0.8, 0.6),
        `pickup ${i} ${p.weapon ?? p.type}`,
      ).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("kid's bedroom dead ends (P51 rule)", () => {
  it('snaps every nav link', () => {
    expect(data.unsnappedLinks).toEqual([]);
    expect(data.links).toHaveLength(KIDS_BEDROOM.navLinks.length);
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

  it('leads down from the bed, the chest, the stairs, the desk, the lamp arm and every shelf', () => {
    const places: [string, Vec3][] = [
      ['fold top', L.foldTop!],
      ['chest rim', L.chestRim!],
      ['chest tray', L.chestTray!],
      ['stair top', L.stairTop!],
      ['desk top', L.deskTop!],
      ['laptop top', L.laptopTop!],
      ['lamp arm end', L.lampArmEnd!],
      ['top shelf', L.shelfTop!],
      ['shelf level 3', L.shelf3!],
      ['shelf corridor', L.shelfCorridor!],
      ['shelf level 1', L.shelf1!],
      ['chair seat', L.chairSeat!],
      ['backpack', L.backpack!],
    ];
    for (const [name, p] of places) {
      const region = regionAt(p);
      expect(region, name).not.toBe(mainRegion);
      expect(downstream.get(region)!.has(mainRegion), `${name} reaches the carpet`).toBe(true);
    }
    // The bed plateau itself is the carpet's region: the duvet corner is a walkable ramp.
    expect(regionAt(L.bedFoot!)).toBe(mainRegion);
    expect(regionAt(L.underBed!)).toBe(mainRegion);
    expect(regionAt(L.chestFloor!)).toBe(mainRegion);
  });

  it('keeps every drop link under the fall-damage threshold', () => {
    for (const l of data.links) {
      if (l.kind !== 'drop') continue;
      const link = KIDS_BEDROOM.navLinks[l.index]!;
      expect(link.from.y - link.to.y, `link ${l.index}`).toBeLessThanOrEqual(MAX_DROP);
    }
  });

  it('walks a Novice from the Redeemer to the rug with drop links only', () => {
    const path = mesh.findPath(L.shelfTop!, L.rug!, {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
    });
    expect(path).not.toBeNull();
    const kinds = path!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(kinds.length).toBeGreaterThanOrEqual(3);
    expect(new Set(kinds)).toEqual(new Set(['drop']));
  });
});

describe("kid's bedroom Redeemer (§7 unreachable-without-skill)", () => {
  it('cannot be walked to: the top shelf is its own region, entered by a double jump or the disc', () => {
    expect(regionAt(L.shelfTop!)).not.toBe(mainRegion);
    expect(regionAt(L.shelfTop!)).not.toBe(regionAt(L.deskTop!));
    expect(mesh.findPath(L.rug!, L.shelfTop!, { allowedLinks: new Set() })).toBeNull();
    expect(
      mesh.findPath(L.rug!, L.shelfTop!, {
        allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad']),
      }),
    ).toBeNull();
    const skilled = mesh.findPath(L.rug!, L.shelfTop!, {
      allowedLinks: new Set<NavLinkKind>(['drop', 'jump', 'pad', 'doubleJump']),
    });
    expect(skilled).not.toBeNull();
    const kinds = skilled!.waypoints.flatMap((w) => (w.link ? [w.link.kind] : []));
    expect(kinds).toContain('pad');
    expect(kinds).toContain('doubleJump');
    const disc = mesh.findPath(L.laptopTop!, L.shelfTop!, {
      allowedLinks: new Set<NavLinkKind>(['translocate']),
    });
    expect(disc).not.toBeNull();
  });
});

/** The map with every spawn at `feet`. */
function spawnAt(feet: Vec3) {
  return { ...KIDS_BEDROOM, spawns: [{ position: feet, yaw: 0, pitch: 0 }] };
}

/** Run a one-player world spawned at `feet` for up to `seconds`; returns the events that hit the pawn. */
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

describe("kid's bedroom volumes", () => {
  it('kills in the register duct ("ducted")', async () => {
    const { events, world } = await soak(v(14, -6, -55), 3);
    try {
      const death = events.find((e) => e.type === 'death');
      expect(death).toMatchObject({ type: 'death', damageType: 'killVolume', message: 'ducted' });
    } finally {
      world.dispose();
    }
  });

  it('burns 10 hp/s on the laptop exhaust strip and nowhere else on the desk', async () => {
    const { events, world } = await soak(v(66, 30, -41), 2);
    try {
      const burn = events.filter((e) => e.type === 'damage' && e.damageType === 'damageVolume');
      const total = burn.reduce((s, e) => s + (e.type === 'damage' ? e.amount : 0), 0);
      expect(total).toBeGreaterThan(10);
      expect(total).toBeLessThanOrEqual(21);
      expect(events.some((e) => e.type === 'death')).toBe(false);
    } finally {
      world.dispose();
    }
    const quiet = await soak(L.deskTop!, 2);
    try {
      expect(quiet.events).toEqual([]);
    } finally {
      quiet.world.dispose();
    }
  });

  it('has no other kill or damage volumes', () => {
    expect(KIDS_BEDROOM.volumes.map((vol) => vol.kind).sort()).toEqual(['damage', 'kill']);
  });
});
