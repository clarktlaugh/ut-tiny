/**
 * P99 smoke: the layout module's DOM-free core mounts on the laundry room
 * as the walkabout page mounts it (client rules, the live movement config,
 * the laundry places and routes), a Go-to request lands the player at a
 * route start, bots join and leave, and every marker kind the room has gets
 * a toggle. The page around it is covered by the preview smoke and
 * `scripts/screenshot.ts --demo laundry-walkabout`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../nav';
import { MapView } from '../../render/scene/mapView';
import { createMovementConfig } from '../../sim/movement';
import {
  NULL_INPUT,
  TICK_RATE,
  type Controller,
  type InputCommand,
  type PawnId,
  type PawnState,
} from '../../sim/types';
import { PLACES } from '../laundry-walkabout/places';
import { ROUTES } from '../laundry-walkabout/routes';
import { createBotSquad } from './bots';
import { createLayoutCore, type LayoutCore } from './core';
import { createMarkerToggles } from './markers';
import { findPlace } from './places';
import { feetY, horizontalDistance } from './routeDriver';

let core: LayoutCore;
let player: PawnId;
const controllers = new Set<Controller>();

function pawn(id: PawnId): Readonly<PawnState> | undefined {
  const e = core.world.getState().entities.find((x) => x.id === id);
  return e?.kind === 'pawn' ? e : undefined;
}

function step(): void {
  const { world } = core;
  const state = world.getState();
  const inputs = new Map<PawnId, InputCommand>([[player, { ...NULL_INPUT, seq: world.tick + 1 }]]);
  for (const c of controllers) inputs.set(c.pawnId, c.produce(world.tick, state));
  world.step(inputs);
}

beforeAll(async () => {
  core = await createLayoutCore({
    map: LAUNDRY_ROOM,
    routes: ROUTES,
    places: PLACES,
    seed: 31,
    movement: createMovementConfig(),
  });
  player = core.world.addPlayer('local', { name: 'You', isBot: false });
  step();
}, 60_000);

afterAll(() => {
  core.teleporter.dispose();
  core.world.dispose();
});

describe('layout module on the laundry room', () => {
  it('lists the cameras, routes and hazards as places', () => {
    expect(core.places.length).toBe(LAUNDRY_ROOM.cameras.length + ROUTES.length);
    expect(core.places[0]!.id).toBe(`camera:${LAUNDRY_ROOM.cameras[0]!.name}`);
  });

  it('teleports the player to a route start', () => {
    const r4 = findPlace(core.places, 'R4');
    expect(r4).toBeDefined();
    core.teleporter.request(player, r4!.pose);
    for (let i = 0; i < TICK_RATE / 2; i++) step();
    const p = pawn(player)!;
    expect(horizontalDistance(p.position, r4!.pose.position)).toBeLessThan(0.5);
    expect(Math.abs(feetY(p) - r4!.pose.position.y)).toBeLessThan(0.5);
  });

  it('adds and removes bots', async () => {
    const squad = createBotSquad({
      world: core.world,
      seed: 31,
      nav: () => Promise.resolve(new NavMesh(bakeNavMesh(LAUNDRY_ROOM))),
      addController: (c) => {
        controllers.add(c);
        return () => controllers.delete(c);
      },
    });
    await squad.set(2, 5);
    for (let i = 0; i < TICK_RATE; i++) step();
    expect(squad.bots.every((b) => pawn(core.world.pawnFor(b.playerId))?.alive)).toBe(true);
    squad.dispose();
    step();
    expect(core.world.getState().entities.filter((e) => e.kind === 'pawn')).toHaveLength(1);
  }, 60_000);

  it('offers a toggle per marker kind', () => {
    const t = createMarkerToggles(new MapView(LAUNDRY_ROOM).markers);
    expect(t.present).toEqual(['spawn', 'pickup', 'jumpPad', 'volume', 'navLink']);
  });
});
