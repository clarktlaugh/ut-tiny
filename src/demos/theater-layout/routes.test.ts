/**
 * P117 acceptance: every §7.2 route is reachable in a headless scripted run
 * with the live movement tuning, pad landings deal no fall damage, and the
 * hazards do what the map says. One world is shared; the pawn is teleported
 * to each route's start with the demo's own teleporter (runner shared by the
 * layout demos, `src/demos/layout/routeRunner.ts`).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NULL_INPUT, Buttons, TICK_RATE, type PawnId, type Pose, type Vec3 } from '../../sim/types';
import { createWorld, type SimWorld } from '../../sim/world';
import { worldOptions } from '../../sim/world/testing';
import { describe as whereIs, feetY, horizontalDistance } from '../layout/routeDriver';
import {
  createRouteRunner,
  routeFailures,
  runSummary,
  type RouteRunner,
} from '../layout/routeRunner';
import { installTeleporter, type Teleporter } from '../layout/teleport';
import { HOME_THEATER } from '../../maps/home-theater';
import { PLACES } from './places';
import { ROUTES } from './routes';

/** The tealight's flame: inside the candle's kill volume. */
const FLAME: Vec3 = { x: -47, y: 19.2, z: -60 };

let world: SimWorld;
let teleporter: Teleporter;
let pawn: PawnId;
let runner: RouteRunner;

beforeAll(async () => {
  const base = worldOptions({ map: HOME_THEATER, seed: 117 });
  // No spawn protection: the hazards must hurt a freshly respawned pawn.
  world = await createWorld({ ...base, rules: { ...base.rules, spawnProtection: 0 } });
  teleporter = installTeleporter(world.mover);
  pawn = world.addPlayer('local', { name: 'Walker', isBot: false });
  runner = createRouteRunner({ world, pawn, teleporter, killAt: FLAME });
  // First tick: the pawn spawns at a map spawn point.
  runner.step();
  expect(runner.pawnState().alive).toBe(true);
}, 60_000);

afterAll(() => {
  teleporter.dispose();
  world.dispose();
});

describe('home theater layout routes (§7.2)', () => {
  it.each(ROUTES.map((r) => [r.id, r] as const))(
    '%s is reachable: %s',
    (_id, route) => {
      const log = runner.run(route);
      const p = runner.pawnState();
      expect(routeFailures(route, log, p, world.inWater(pawn)), runSummary(route, log, p)).toEqual(
        [],
      );
    },
    120_000,
  );

  it('respawns after a hazard death and plays on', () => {
    const r1 = ROUTES[0];
    if (!r1) throw new Error('no routes');
    const log = runner.run(r1);
    expect(log.death).toBeNull();
    expect(runner.pawnState().alive).toBe(true);
  }, 60_000);
});

describe('teleport destinations', () => {
  it('every place stands on solid ground, clear of geometry', () => {
    const places = PLACES(world.options.map, runner.ground);
    expect(places.length).toBe(world.options.map.cameras.length + ROUTES.length + 2);
    expect(new Set(places.map((p) => p.id)).size).toBe(places.length);
    for (const place of places) {
      runner.settleAt(place.pose);
      for (let i = 0; i < TICK_RATE; i++) runner.step({ ...NULL_INPUT, yaw: place.pose.yaw });
      const p = runner.pawnState();
      const where = `${place.id}: ${whereIs(p)}`;
      expect(p.alive, where).toBe(true);
      expect(p.grounded, where).toBe(true);
      expect(horizontalDistance(p.position, place.pose.position), where).toBeLessThan(0.3);
      expect(Math.abs(feetY(p) - place.pose.position.y), where).toBeLessThan(0.3);
    }
  }, 120_000);

  it('camera places stand below the camera eye, facing its way', () => {
    const places = PLACES(world.options.map, runner.ground);
    for (const cam of world.options.map.cameras) {
      const place = places.find((p) => p.id === `camera:${cam.name}`);
      expect(place).toBeDefined();
      const eye: Vec3 = cam.pose.position;
      expect(place!.pose.position.x).toBeCloseTo(eye.x, 5);
      expect(place!.pose.position.z).toBeCloseTo(eye.z, 5);
      expect(place!.pose.position.y).toBeLessThanOrEqual(eye.y);
      expect(place!.pose.yaw).toBe(cam.pose.yaw);
      expect(place!.pose.pitch).toBe(cam.pose.pitch);
    }
  });

  it('a request made while dead is applied on the respawn tick', () => {
    const h2 = ROUTES.find((r) => r.id === 'H1');
    if (!h2) throw new Error('H1 missing');
    runner.run(h2);
    expect(runner.pawnState().alive).toBe(false);
    const target: Pose = { position: { x: 0, y: 0, z: 10 }, yaw: 1, pitch: 0.2 };
    teleporter.request(pawn, target);
    expect(teleporter.pending(pawn)).toEqual(target);
    let respawnTick = -1;
    for (let i = 0; i < 4 * TICK_RATE && respawnTick < 0; i++) {
      const events = runner.step({ ...NULL_INPUT, buttons: i % 2 ? Buttons.Fire : 0 });
      if (events.some((e) => e.type === 'respawn' && e.pawn === pawn)) respawnTick = world.tick;
    }
    expect(respawnTick).toBeGreaterThan(0);
    const p = runner.pawnState();
    expect(p.alive).toBe(true);
    expect(horizontalDistance(p.position, target.position)).toBeLessThan(0.1);
    expect(p.yaw).toBeCloseTo(1, 5);
    expect(teleporter.pending(pawn)).toBeUndefined();
  }, 60_000);
});
