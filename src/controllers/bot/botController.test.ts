/**
 * Controller-level behavior that the smoke run does not pin down: the
 * respawn press, command sanity, hearing through `observe`, that a bot
 * fires at a visible enemy in front of it, the view sweep while walking, and
 * getting off dead-end ledges (P35).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../nav';
import {
  Buttons,
  TICK_RATE,
  type InputCommand,
  type PawnId,
  type PawnState,
} from '../../sim/types';
import type { MoverState } from '../../sim/movement';
import { createWorld, type SimWorld } from '../../sim/world';
import { worldOptions } from '../../sim/world/testing';
import { BotController, SWEEP_AMPLITUDE, dodgeButton, yawToward } from './botController';
import { feetOf } from './pathFollower';
import { worldSenses } from './senses';

describe('bot controller', () => {
  let nav: NavMesh;
  let world: SimWorld;
  let bot: BotController;
  let other: PawnId;

  beforeAll(async () => {
    nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
    world = await createWorld(worldOptions({ seed: 99 }));
    const pawnId = world.addPlayer('bot:0', { name: 'Bot', isBot: true, skill: 4 });
    other = world.addPlayer('bot:1', { name: 'Other', isBot: true, skill: 0 });
    bot = new BotController({
      pawnId,
      nav,
      senses: worldSenses(world),
      skill: 4,
      seed: 5,
      map: LAUNDRY_ROOM,
    });
  });
  afterAll(() => world.dispose());

  const pawn = (id: PawnId): PawnState => world.getEntity(id) as PawnState;

  it('presses Fire on alternate ticks to respawn once allowed, and nothing before', () => {
    const state = world.getState();
    expect(pawn(bot.pawnId).alive).toBe(false);
    const early = bot.produce(1, state);
    expect(early.buttons & Buttons.Fire).toBe(0);
    const at = pawn(bot.pawnId).respawnAt;
    const even = at % 2 === 0 ? at : at + 1;
    expect(bot.produce(even, state).buttons & Buttons.Fire).toBe(Buttons.Fire);
    expect(bot.produce(even + 1, state).buttons & Buttons.Fire).toBe(0);
  });

  it('produces bounded, finite commands with increasing sequence numbers once alive', () => {
    let state = world.getState();
    let last: InputCommand | null = null;
    for (let tick = 1; tick <= 4 * TICK_RATE; tick++) {
      const cmd = bot.produce(tick, state);
      if (last) expect(cmd.seq).toBeGreaterThan(last.seq);
      last = cmd;
      for (const n of [cmd.moveX, cmd.moveY, cmd.yaw, cmd.pitch])
        expect(Number.isFinite(n)).toBe(true);
      expect(Math.abs(cmd.moveX)).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.abs(cmd.moveY)).toBeLessThanOrEqual(1 + 1e-9);
      expect(cmd.weapon).toBeGreaterThanOrEqual(0);
      expect(cmd.weapon).toBeLessThanOrEqual(8);
      const events = world.step(new Map([[bot.pawnId, cmd]]));
      state = world.getState();
      bot.observe(events, state);
    }
    expect(pawn(bot.pawnId).alive).toBe(true);
    expect(bot.currentGoal).not.toBeNull();
  });

  it('hears an enemy shoot, turns, sees it and fires back', () => {
    // Stand both pawns on the floor 12 m apart, the bot facing away.
    let state = world.getState();
    const enemyAlive = (): boolean => pawn(other).alive;
    const t0 = state.tick;
    for (let tick = t0 + 1; !enemyAlive() && tick < t0 + 400; tick++) {
      const cmd: InputCommand = {
        seq: tick,
        moveX: 0,
        moveY: 0,
        yaw: 0,
        pitch: 0,
        buttons: tick % 2 ? Buttons.Fire : 0,
        weapon: 0,
      };
      world.step(new Map([[other, cmd]]));
    }
    expect(enemyAlive()).toBe(true);
    const slots = (world as unknown as { slots: Map<PawnId, { mover: MoverState | null }> }).slots;
    const me = slots.get(bot.pawnId)!.mover!;
    const foe = slots.get(other)!.mover!;
    world.mover.teleport(bot.pawnId, me, { x: -50, y: 0.9, z: -40 }, Math.PI / 2);
    world.mover.teleport(other, foe, { x: -38, y: 0.9, z: -40 }, Math.PI / 2);
    state = world.getState();
    let shots = 0;
    const from = state.tick;
    for (let tick = from + 1; tick <= from + 4 * TICK_RATE; tick++) {
      const inputs = new Map<PawnId, InputCommand>();
      inputs.set(bot.pawnId, bot.produce(tick, state));
      // The enemy faces the bot (+x is yaw −π/2) and fires a burst at the start.
      inputs.set(other, {
        seq: tick,
        moveX: 0,
        moveY: 0,
        yaw: Math.PI / 2,
        pitch: 0,
        buttons: tick - from <= 6 ? Buttons.Fire : 0,
        weapon: 0,
      });
      const events = world.step(inputs);
      state = world.getState();
      bot.observe(events, state);
      shots += events.filter((e) => e.type === 'shotFired' && e.pawn === bot.pawnId).length;
    }
    expect(shots).toBeGreaterThan(0);
  });
});

describe('bot controller roaming alone (P35)', () => {
  let nav: NavMesh;
  beforeAll(() => {
    nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
  });

  /** A lone Novice bot teleported to `start`, run for `seconds`. */
  async function lone(
    start: { x: number; y: number; z: number },
    seconds: number,
    each: (bot: BotController, self: PawnState, cmd: InputCommand) => boolean | void,
  ): Promise<{ bot: BotController; self: PawnState }> {
    const world = await createWorld(worldOptions({ seed: 7 }));
    try {
      const pawnId = world.addPlayer('bot:0', { name: 'Bot', isBot: true, skill: 0 });
      const bot = new BotController({
        pawnId,
        nav,
        senses: worldSenses(world),
        skill: 0,
        seed: 11,
        map: LAUNDRY_ROOM,
      });
      let state = world.getState();
      // Spawn first (the bot presses Fire), then move it.
      for (let tick = state.tick + 1; !(world.getEntity(pawnId) as PawnState).alive; tick++) {
        world.step(new Map([[pawnId, bot.produce(tick, state)]]));
        state = world.getState();
      }
      const slots = (world as unknown as { slots: Map<PawnId, { mover: MoverState | null }> })
        .slots;
      world.mover.teleport(pawnId, slots.get(pawnId)!.mover!, start, 0);
      state = world.getState();
      const from = state.tick;
      for (let tick = from + 1; tick <= from + seconds * TICK_RATE; tick++) {
        const cmd = bot.produce(tick, state);
        const events = world.step(new Map([[pawnId, cmd]]));
        state = world.getState();
        bot.observe(events, state);
        if (each(bot, world.getEntity(pawnId) as PawnState, cmd) === true) break;
      }
      return { bot, self: world.getEntity(pawnId) as PawnState };
    } finally {
      world.dispose();
    }
  }

  it('sweeps its view to both sides of the way it walks', async () => {
    let left = 0;
    let right = 0;
    let walked = 0;
    await lone({ x: 0, y: 0.9, z: 10 }, 8, (_bot, self, cmd) => {
      const speed = Math.hypot(self.velocity.x, self.velocity.z);
      if (!self.grounded || speed < 5) return;
      walked++;
      const heading = yawToward(v0, { x: self.velocity.x, y: 0, z: self.velocity.z })!;
      const off = Math.atan2(Math.sin(cmd.yaw - heading), Math.cos(cmd.yaw - heading));
      left = Math.max(left, off);
      right = Math.min(right, off);
    });
    expect(walked).toBeGreaterThan(2 * TICK_RATE);
    expect(left).toBeGreaterThan(SWEEP_AMPLITUDE * 0.6);
    expect(right).toBeLessThan(-SWEEP_AMPLITUDE * 0.6);
  }, 60_000);

  it.each([
    ['the shelf', { x: 14, y: 72.95, z: -45 }],
    ['the hose ribs', { x: 56, y: 50.95, z: -47 }],
  ])(
    'gets down from %s to somewhere it can roam the room from',
    async (_name, start) => {
      const drain = { x: 0, y: 0, z: 0 };
      let back = -1;
      const { self } = await lone(start, 40, (bot, me) => {
        if (!me.alive || !me.grounded) return;
        // Since P51 the route graph knows the way down from the start, so wait
        // until the bot has actually come down before asking what it can reach.
        if (me.position.y > start.y - 5) return;
        if (bot.follower.canReach(feetOf(me), drain, 0)) {
          back = me.position.y;
          return true;
        }
      });
      expect(self.alive).toBe(true);
      expect(back).toBeGreaterThan(0);
      expect(back).toBeLessThan(start.y - 5);
    },
    120_000,
  );
});

const v0 = { x: 0, y: 0, z: 0 };

describe('dodgeButton', () => {
  it('picks the dodge bit closest to the direction relative to yaw', () => {
    // Yaw 0: forward is −z, right is +x.
    expect(dodgeButton({ x: 0, y: 0, z: -1 }, 0)).toBe(Buttons.DodgeForward);
    expect(dodgeButton({ x: 0, y: 0, z: 1 }, 0)).toBe(Buttons.DodgeBack);
    expect(dodgeButton({ x: 1, y: 0, z: 0 }, 0)).toBe(Buttons.DodgeRight);
    expect(dodgeButton({ x: -1, y: 0, z: 0 }, 0)).toBe(Buttons.DodgeLeft);
    // Yaw π/2 turns the view toward −x, so −x is now forward.
    expect(dodgeButton({ x: -1, y: 0, z: 0 }, Math.PI / 2)).toBe(Buttons.DodgeForward);
  });
});
