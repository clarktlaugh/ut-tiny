/**
 * P99 acceptance: the layout demo's Bots toggle drops bots that move. Three
 * bots join a laundry-room world with a player standing still, as in the
 * walkabout, and after 20 simulated seconds each has travelled more than
 * 10 m. Then the squad is resized and removed cleanly.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../nav';
import {
  NULL_INPUT,
  TICK_RATE,
  type Controller,
  type InputCommand,
  type PawnId,
  type PawnState,
  type Vec3,
} from '../../sim/types';
import { createWorld, type SimWorld } from '../../sim/world';
import { worldOptions } from '../../sim/world/testing';
import { createBotSquad, type BotSquad } from './bots';

let world: SimWorld;
let squad: BotSquad;
let player: PawnId;
const controllers = new Set<Controller>();
const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
let navLoads = 0;

function pawn(id: PawnId): Readonly<PawnState> | undefined {
  const e = world.getState().entities.find((x) => x.id === id);
  return e?.kind === 'pawn' ? e : undefined;
}

function step(): void {
  const state = world.getState();
  const inputs = new Map<PawnId, InputCommand>([[player, { ...NULL_INPUT, seq: world.tick + 1 }]]);
  for (const c of controllers) inputs.set(c.pawnId, c.produce(world.tick, state));
  const events = world.step(inputs);
  squad.observe(events, world.getState());
}

const flat = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);

beforeAll(async () => {
  world = await createWorld(worldOptions({ seed: 99 }));
  player = world.addPlayer('local', { name: 'You', isBot: false });
  squad = createBotSquad({
    world,
    seed: 99,
    nav: () => {
      navLoads++;
      return Promise.resolve(nav);
    },
    addController: (c) => {
      controllers.add(c);
      return () => controllers.delete(c);
    },
  });
  step();
}, 60_000);

afterAll(() => {
  squad.dispose();
  world.dispose();
});

describe('layout demo bots', () => {
  it('three bots each travel more than 10 m in 20 s', async () => {
    await squad.set(3, 3);
    expect(squad.count).toBe(3);
    expect(squad.describe()).toBe('3 × Skilled');
    const ids = squad.bots.map((b) => world.pawnFor(b.playerId));
    const travelled = new Map<PawnId, number>(ids.map((id) => [id, 0]));
    const last = new Map<PawnId, Vec3 | null>(ids.map((id) => [id, null]));
    for (let t = 0; t < 20 * TICK_RATE; t++) {
      step();
      for (const id of ids) {
        const p = pawn(id);
        const prev = last.get(id);
        if (!p?.alive) {
          last.set(id, null);
          continue;
        }
        // A step longer than 5 m in one tick is a respawn, not movement.
        if (prev && flat(prev, p.position) < 5) {
          travelled.set(id, travelled.get(id)! + flat(prev, p.position));
        }
        last.set(id, { ...p.position });
      }
    }
    const summary = ids.map((id) => `${id}: ${travelled.get(id)!.toFixed(1)} m`).join(', ');
    for (const id of ids) expect(travelled.get(id)!, summary).toBeGreaterThan(10);
  }, 120_000);

  it('resizes, changes skill and removes the squad', async () => {
    await squad.set(1, 7);
    expect(squad.count).toBe(1);
    expect(squad.describe()).toBe('1 × Godlike');
    expect(controllers.size).toBe(1);
    for (let t = 0; t < TICK_RATE; t++) step();
    await squad.set(9, -3);
    expect(squad.count).toBe(3);
    expect(squad.skill).toBe(0);
    await squad.set(0, 0);
    expect(squad.count).toBe(0);
    expect(squad.describe()).toBe('off');
    expect(controllers.size).toBe(0);
    for (let t = 0; t < TICK_RATE; t++) step();
    const pawns = world.getState().entities.filter((e) => e.kind === 'pawn');
    expect(pawns.map((p) => p.id)).toEqual([player]);
    expect(navLoads).toBe(1);
  }, 60_000);
});
