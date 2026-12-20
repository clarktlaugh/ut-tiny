/**
 * P54: the laundry room's translocator route to the Redeemer shelf (§7.1,
 * §9). The link leaves the cross line's back half and lands on the shelf's
 * left end; the disc can make it, one of its two arcs is clear of the room,
 * and a Skilled bot placed at the link start teleports onto the shelf and
 * takes the Redeemer within 20 s.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { PICKUPS } from '../data/pickups';
import { WEAPONS } from '../data/weapons';
import { CombatBotController } from '../controllers/bot/combat/controller';
import { PathFollower } from '../controllers/bot/pathFollower';
import { worldSenses } from '../controllers/bot/senses';
import { skillProfile } from '../controllers/bot/skill';
import {
  LANDING_LIFT,
  arcClear,
  discCanReach,
  flightSeconds,
  launchPitches,
} from '../controllers/bot/translocate';
import { NavMesh, bakeNavMesh } from '../nav';
import type { MoverState } from '../sim/movement';
import {
  Buttons,
  NULL_INPUT,
  TICK_RATE,
  type InputCommand,
  type PawnId,
  type PawnState,
  type Vec3,
} from '../sim/types';
import { EYE_HEIGHT } from '../sim/weapons/core';
import { createWorld, type SimWorld } from '../sim/world';
import { TEST_WORLD_RULES } from '../sim/world/testing';
import { LAUNDRY_LANDMARKS as L, LAUNDRY_ROOM } from './laundry-room';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

const link = (() => {
  const l = LAUNDRY_ROOM.navLinks.find((x) => x.kind === 'translocate');
  if (!l) throw new Error('the laundry room has no translocate link');
  return l;
})();

async function laundryWorld(seed: number): Promise<SimWorld> {
  return createWorld({
    map: LAUNDRY_ROOM,
    seed,
    rules: TEST_WORLD_RULES,
    weapons: WEAPONS,
    pickups: PICKUPS,
  });
}

function moverOf(world: SimWorld, pawn: PawnId): MoverState {
  const slots = (world as unknown as { slots: Map<PawnId, { mover: MoverState | null }> }).slots;
  const mover = slots.get(pawn)?.mover;
  if (!mover) throw new Error(`pawn ${pawn} has no mover`);
  return mover;
}

/** Press Fire on alternate ticks until the pawn is alive; returns the tick reached. */
function respawn(world: SimWorld, pawn: PawnId): number {
  let tick = 0;
  const alive = (): boolean => (world.getEntity(pawn) as PawnState | undefined)?.alive === true;
  while (!alive() && tick < 400) {
    tick++;
    const cmd: InputCommand = { ...NULL_INPUT, seq: tick, buttons: tick % 2 ? Buttons.Fire : 0 };
    world.step(new Map([[pawn, cmd]]));
  }
  expect(alive()).toBe(true);
  return tick;
}

describe('laundry room translocator route', () => {
  let world: SimWorld;
  afterEach(() => world.dispose());

  it('starts on the cross line and has a clear arc within the disc’s reach', async () => {
    expect(link.from).toEqual(L.crossLineBack);
    const eye = v(link.from.x, link.from.y + EYE_HEIGHT, link.from.z);
    const aim = v(link.to.x, link.to.y + LANDING_LIFT, link.to.z);
    expect(discCanReach(eye, aim)).toBe(true);
    const pitches = launchPitches(eye, aim);
    expect(pitches).toHaveLength(2);

    world = await laundryWorld(1);
    const senses = worldSenses(world);
    const d = Math.hypot(aim.x - eye.x, aim.z - eye.z);
    const yaw = Math.atan2(-(aim.x - eye.x), -(aim.z - eye.z));
    const clear = pitches.map((p) => arcClear(senses.canSee, eye, yaw, p, flightSeconds(d, p)));
    // One clear arc is enough; today both clear the shelf lip and the detergent bottle.
    expect(clear).toContain(true);
    expect(clear).toEqual([true, true]);

    const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
    const follower = new PathFollower(nav, { allowedLinks: skillProfile(3).allowedLinks });
    expect(follower.unreachableLinks).toEqual([]);
  });

  it('takes a Skilled bot from the cross line onto the shelf to the Redeemer', async () => {
    const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
    world = await laundryWorld(5454);
    const pawnId = world.addPlayer('bot:0', { name: 'Bot', isBot: true, skill: 3 });
    const bot = new CombatBotController({
      pawnId,
      nav,
      senses: worldSenses(world),
      skill: 3,
      seed: 54,
      map: LAUNDRY_ROOM,
      // Only weapon pickups are worth a trip, so the Redeemer is the goal.
      weights: { roam: 0, getHealth: 0, getShield: 0, getAmmo: 0, layMines: 0 },
    });
    let tick = respawn(world, pawnId);
    // Standing at the link start, facing the shelf (the spawn loadout has the translocator).
    world.mover.teleport(
      pawnId,
      moverOf(world, pawnId),
      v(link.from.x, link.from.y + 0.9, link.from.z),
      Math.PI,
    );
    // Already holding the Scoped Shock Rifle (no ammo pool), so the shelf's
    // Redeemer is the weapon worth the trip rather than the rifle on the clothesline.
    world.weapons.host.pawn(pawnId)!.owned.push('shockScoped');
    bot.follower.reset();

    let state = world.getState();
    const redeemer = state.entities.find((e) => e.kind === 'pickup' && e.weapon === 'redeemer')!.id;
    const startTick = tick;
    let teleportTick = -1;
    let takenTick = -1;
    let sawRedeemerGoal = false;
    const log: string[] = [];
    const end = tick + 20 * TICK_RATE;
    for (; tick <= end && takenTick < 0; tick++) {
      const cmd = bot.produce(tick, state);
      const events = world.step(new Map([[pawnId, cmd]]));
      state = world.getState();
      bot.observe(events, state);
      const goal = bot.currentGoal;
      if (goal?.kind === 'getWeapon' && goal.pickup === redeemer) sawRedeemerGoal = true;
      for (const e of events) {
        if (e.type === 'teleport' && e.pawn === pawnId && teleportTick < 0) teleportTick = tick;
        if (e.type === 'pickupTaken' && e.pawn === pawnId && e.pickup === redeemer)
          takenTick = tick;
      }
      if (tick % TICK_RATE === 0) {
        const p = state.entities.find((e) => e.id === pawnId) as PawnState;
        log.push(
          `${((tick - startTick) / TICK_RATE).toFixed(0)}s goal=${goal?.kind} link=${bot.follower.currentLink?.kind ?? '-'} ` +
            `tl=${bot.translocator.status} weapon=${p.weapon} pos=(${p.position.x.toFixed(1)},${p.position.y.toFixed(1)},${p.position.z.toFixed(1)})`,
        );
      }
    }
    console.log(log.join('\n'));
    console.log(
      `teleported after ${((teleportTick - startTick) / TICK_RATE).toFixed(2)} s, ` +
        `took the Redeemer after ${((takenTick - startTick) / TICK_RATE).toFixed(2)} s`,
    );
    expect(sawRedeemerGoal).toBe(true);
    expect(teleportTick, 'the bot teleported').toBeGreaterThan(0);
    expect(takenTick, 'the Redeemer was taken').toBeGreaterThan(teleportTick);
    expect((takenTick - startTick) / TICK_RATE).toBeLessThanOrEqual(20);
    const pawn = state.entities.find((e) => e.id === pawnId) as PawnState;
    expect(pawn.alive).toBe(true);
    expect(pawn.position.y).toBeGreaterThan(L.shelf!.y - 1);
  }, 120_000);
});
