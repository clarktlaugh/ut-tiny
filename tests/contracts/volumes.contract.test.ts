/**
 * Scheduled, push and slippery volume contract (docs/DESIGN.md §7.2, §7.4,
 * §7.7, §7.8; `ScheduleDef`, `VolumeDef`, `JumpPadDef`, `VolumeState` in
 * `src/sim/types.ts`). Defined by P95 (M6 contracts) as todos; P98
 * (`VolumeSystem`, `CharacterMover`) turns every one into a passing test and
 * leaves none behind.
 *
 * A schedule is active exactly when `((t + phase) mod period) < active` with
 * `t = tick × TICK_DT`, evaluated once per tick. An inactive volume or pad does
 * nothing; a volume reports it in `VolumeState.active`.
 */
import { describe, it } from 'vitest';

describe('scheduled volumes and pads (P95 → P98)', () => {
  describe('schedule', () => {
    it.todo('a volume without a schedule is always active and reports active: true');
    it.todo('a scheduled volume is active at tick 0 with phase 0 and goes inactive at t = active');
    it.todo('`phase` shifts the window earlier: with phase = active the volume starts inactive');
    it.todo(
      'the window repeats every `period` seconds and the boundary is the tick whose time crosses it',
    );
    it.todo('VolumeState.active mirrors the schedule every tick for every kind');
    it.todo('a scheduled jump pad reports JumpPadState.active');
  });

  describe('kill, damage and water', () => {
    it.todo('a scheduled kill volume kills only while active');
    it.todo('a pawn already inside when a kill volume turns on dies on that tick');
    it.todo(
      'a scheduled damage volume hurts only while active and the carry resets when it turns off',
    );
    it.todo('a scheduled water volume swims a pawn only while active (the bathtub drains)');
  });

  describe('push', () => {
    it.todo(
      'a push volume accelerates a pawn each tick by `push` × TICK_DT on top of gravity and movement',
    );
    it.todo(
      'a push volume lifts a pawn off the ground when its upward push exceeds gravity (the steam vent)',
    );
    it.todo(
      'a push volume shoves a grounded pawn sideways against its own input (the running tap)',
    );
    it.todo('an inactive push volume pushes nobody');
  });

  describe('slippery', () => {
    it.todo(
      'a slippery volume scales ground acceleration by `frictionScale` so full speed takes longer',
    );
    it.todo(
      'a slippery volume scales ground friction by `frictionScale` so a pawn slides further after letting go',
    );
    it.todo('a slippery volume leaves air movement, jumps and dodges unchanged');
    it.todo('an inactive slippery volume leaves the floor as it was');
  });

  describe('pads', () => {
    it.todo('a scheduled pad launches only while active');
    it.todo(
      'a pawn standing on a pad when it turns on is not launched until it re-enters (a pad fires on entry)',
    );
  });

  describe('world', () => {
    it.todo('the laundry room, with no schedules, behaves exactly as before P98');
    it.todo(
      'two worlds with the same inputs agree on every volume state and every pushed or slowed pawn after 600 ticks',
    );
  });
});
