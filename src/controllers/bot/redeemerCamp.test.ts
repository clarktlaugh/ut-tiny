/**
 * P48 acceptance, camping half: an Adept bot alone on the laundry room, with
 * the Redeemer away, goes to the shelf before it returns, paces there (never
 * standing still long enough to count as stuck), and takes it within 5 s of
 * the respawn. The shelf is reached by the dryer-corner pad and its wall
 * dodge (R4): the translocate link starts on the cross line (P54), far from
 * the dryer top. Since P51 the shelf has drop links down (R11), so once the
 * Redeemer is back every pickup in the room is a reachable roam target; the
 * camper still has to step onto the Redeemer at its feet first. P78 makes
 * that a choice: once the camp goal ends, the camper's goal is the Redeemer
 * pickup (a pickup at its feet outranks any roam), not `roam`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { LAUNDRY_LANDMARKS, LAUNDRY_ROOM } from '../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../nav';
import type { MoverState } from '../../sim/movement';
import {
  Buttons,
  NULL_INPUT,
  TICK_RATE,
  type PawnId,
  type PawnState,
  type PickupState,
  type Vec3,
} from '../../sim/types';
import { createWorld, type SimWorld } from '../../sim/world';
import { worldOptions } from '../../sim/world/testing';
import { CombatBotController } from './combat/controller';
import { worldSenses } from './senses';

/** Seconds until the Redeemer returns once the bot stands on the dryer top. */
const RESPAWN_IN = 30;
/** The acceptance window after the respawn, s. */
const PICKUP_WINDOW = 5;
/** A bot alive within one meter for longer than this is stuck, s. */
const STUCK_SECONDS = 5;

function moverOf(world: SimWorld, pawn: PawnId): MoverState {
  const slots = (world as unknown as { slots: Map<PawnId, { mover: MoverState | null }> }).slots;
  const mover = slots.get(pawn)?.mover;
  if (!mover) throw new Error(`pawn ${pawn} has no mover`);
  return mover;
}

describe('Redeemer camping (laundry room)', () => {
  let world: SimWorld;
  afterEach(() => world.dispose());

  it('an Adept bot camps the shelf and takes the Redeemer within 5 s of its respawn', async () => {
    const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
    world = await createWorld(worldOptions({ seed: 4848 }));
    const pawnId = world.addPlayer('bot:0', { name: 'Bot', isBot: true, skill: 4 });
    const bot = new CombatBotController({
      pawnId,
      nav,
      senses: worldSenses(world),
      skill: 4,
      seed: 48,
      map: LAUNDRY_ROOM,
    });
    let tick = 0;
    const pawn = (): PawnState => world.getEntity(pawnId) as PawnState;
    while (!pawn().alive && tick < 400) {
      tick++;
      world.step(
        new Map([[pawnId, { ...NULL_INPUT, seq: tick, buttons: tick % 2 ? Buttons.Fire : 0 }]]),
      );
    }
    expect(pawn().alive).toBe(true);
    // Start on the dryer top, facing the room, with the Redeemer away.
    const dryer = LAUNDRY_LANDMARKS.dryerTop!;
    world.mover.teleport(
      pawnId,
      moverOf(world, pawnId),
      { x: dryer.x, y: dryer.y + 0.9, z: dryer.z },
      Math.PI,
    );
    bot.follower.reset();
    const redeemer = world.pickups.states().find((p) => p.weapon === 'redeemer') as PickupState;
    redeemer.available = false;
    redeemer.respawnAt = tick + RESPAWN_IN * TICK_RATE;
    const respawnAt = redeemer.respawnAt;

    let state = world.getState();
    let respawnedTick = -1;
    let takenTick = -1;
    let onShelfTick = -1;
    let campedTick = -1;
    /** Goals held between the respawn and the pickup (P78), as `kind#pickup`. */
    const goalsAfter: string[] = [];
    const log: string[] = [];
    let stillSince: Vec3 | null = null;
    let stillTicks = 0;
    let longestStill = 0;
    const end = respawnAt + PICKUP_WINDOW * TICK_RATE;
    for (; tick <= end && takenTick < 0; tick++) {
      const cmd = bot.produce(tick, state);
      const events = world.step(new Map([[pawnId, cmd]]));
      state = world.getState();
      bot.observe(events, state);
      const p = pawn();
      for (const e of events) {
        if (e.type === 'pickupRespawned' && e.pickup === redeemer.id) respawnedTick = tick;
        if (e.type === 'pickupTaken' && e.pawn === pawnId && e.pickup === redeemer.id)
          takenTick = tick;
      }
      if (onShelfTick < 0 && p.position.y > 72 && p.grounded) onShelfTick = tick;
      if (campedTick < 0 && bot.currentGoal?.kind === 'campRedeemer') campedTick = tick;
      if (respawnedTick >= 0 && takenTick < 0) {
        const g = `${bot.currentGoal?.kind}#${bot.currentGoal?.pickup ?? '-'}`;
        if (goalsAfter[goalsAfter.length - 1] !== g) goalsAfter.push(g);
      }
      if (!p.alive) {
        stillSince = null;
        stillTicks = 0;
      } else if (
        stillSince &&
        Math.hypot(p.position.x - stillSince.x, p.position.z - stillSince.z) < 1
      ) {
        stillTicks++;
        longestStill = Math.max(longestStill, stillTicks / TICK_RATE);
      } else {
        stillSince = { ...p.position };
        stillTicks = 0;
      }
      if (tick % TICK_RATE === 0) {
        log.push(
          `${((tick - respawnAt) / TICK_RATE).toFixed(0)}s goal=${bot.currentGoal?.kind}#${bot.currentGoal?.pickup ?? '-'} ` +
            `${bot.follower.currentStatus} link=${bot.follower.currentLink?.kind ?? '-'} alive=${p.alive} ` +
            `pos=(${p.position.x.toFixed(1)},${p.position.y.toFixed(1)},${p.position.z.toFixed(1)})`,
        );
      }
    }
    console.log(log.join('\n'));
    console.log(
      `camp goal at ${campedTick >= 0 ? ((campedTick - respawnAt) / TICK_RATE).toFixed(1) : '-'} s, ` +
        `on the shelf at ${onShelfTick >= 0 ? ((onShelfTick - respawnAt) / TICK_RATE).toFixed(1) : '-'} s, ` +
        `respawned at ${respawnedTick >= 0 ? ((respawnedTick - respawnAt) / TICK_RATE).toFixed(1) : '-'} s, ` +
        `taken at ${takenTick >= 0 ? ((takenTick - respawnAt) / TICK_RATE).toFixed(2) : '-'} s; ` +
        `longest still ${longestStill.toFixed(1)} s; goals after the respawn ${goalsAfter.join(' → ')}`,
    );
    expect(campedTick, 'the camp goal was chosen').toBeGreaterThan(0);
    expect(onShelfTick, 'the bot got onto the shelf').toBeGreaterThan(0);
    expect(onShelfTick).toBeLessThan(respawnAt);
    expect(respawnedTick).toBeGreaterThan(0);
    expect(takenTick, 'the Redeemer was taken').toBeGreaterThan(0);
    expect((takenTick - respawnedTick) / TICK_RATE).toBeLessThanOrEqual(PICKUP_WINDOW);
    expect(longestStill).toBeLessThan(STUCK_SECONDS);
    // P78: once the camp goal ends, the camper goes for the Redeemer itself,
    // never off to roam.
    const decided = goalsAfter.filter((g) => !g.startsWith('campRedeemer#'));
    expect(decided, 'a goal was chosen after the respawn').not.toHaveLength(0);
    expect(decided).toEqual(decided.map(() => `getWeapon#${redeemer.id}`));
  }, 180_000);
});
