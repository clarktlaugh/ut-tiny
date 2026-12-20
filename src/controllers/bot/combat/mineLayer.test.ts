/**
 * `MineLayer` without a world: it takes the command over at the spot,
 * switches to the mines, lines up, presses fire once per mine, then hands
 * the view back smoothly and leaves the spot alone for a while.
 */
import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../../data/weapons';
import { Buttons, NULL_INPUT, TICK_RATE, type InputCommand } from '../../../sim/types';
import { EYE_HEIGHT, wrapAngle } from '../../../sim/weapons/core';
import type { BotGoal } from '../goals';
import {
  AHEAD_DISTANCE,
  LAY_DISTANCE,
  MineLayer,
  ON_SPOT_DISTANCE,
  RETURN_DONE,
  SPOT_COOLDOWN,
  throwAngles,
} from './mineLayer';
import { fakePawn } from './testing';
import { combatTuning } from './tuning';

const spot = { x: 10, y: 0, z: 0 };
const goal: BotGoal = { kind: 'layMines', score: 1, position: spot };
const base: InputCommand = { ...NULL_INPUT, yaw: 1, pitch: 0.2, moveX: 1, moveY: 0 };

function miner(x: number, weapon: 'mines' | 'assault' = 'assault') {
  return fakePawn(
    1,
    { x, y: 0.9, z: 0 },
    { weapon, owned: ['teleporter', 'assault', 'mines'], ammo: { assault: 100, mines: 8 } },
  );
}

describe('MineLayer', () => {
  it('leaves the command alone away from the spot or without a mining goal', () => {
    const layer = new MineLayer();
    const t = combatTuning(7);
    const far = miner(spot.x - LAY_DISTANCE - 1);
    expect(layer.update(1, far, goal, base, WEAPONS, t, false)).toEqual(base);
    const here = miner(spot.x - 1);
    expect(layer.update(2, here, null, base, WEAPONS, t, false)).toEqual(base);
    expect(layer.update(3, here, { ...goal, kind: 'roam' }, base, WEAPONS, t, false)).toEqual(base);
    expect(layer.update(4, here, goal, base, WEAPONS, t, true)).toEqual(base); // fighting
    expect(layer.update(5, here, goal, base, WEAPONS, combatTuning(0), false)).toEqual(base);
    expect(layer.active).toBe(false);
  });

  it('stops, switches to the mines, aims down and throws the skill count, then turns back', () => {
    const layer = new MineLayer();
    const t = combatTuning(7);
    const self = miner(spot.x - 3);
    const presses: number[] = [];
    let switched = -1;
    let cmd = base;
    for (let tick = 1; tick <= 4 * TICK_RATE; tick++) {
      cmd = layer.update(tick, self, goal, base, WEAPONS, t, false);
      if (cmd.weapon === WEAPONS.mines.slot && switched < 0) switched = tick;
      // The sim would complete the switch 18 ticks after the request.
      if (switched > 0 && tick === switched + 18) self.weapon = 'mines';
      if (cmd.buttons & Buttons.Fire) presses.push(tick);
      if (layer.active) {
        expect(cmd.moveX).toBe(0);
        expect(cmd.moveY).toBe(0);
      }
      if (presses.length === t.minesPerSpot && !layer.active) break;
    }
    expect(switched).toBe(1);
    expect(presses).toHaveLength(t.minesPerSpot);
    // No press before the mines are in hand; presses spaced by the fire rate.
    expect(presses[0]!).toBeGreaterThan(switched + 18);
    for (let i = 1; i < presses.length; i++) {
      expect(presses[i]! - presses[i - 1]!).toBeGreaterThan(0.5 * TICK_RATE);
    }
    // The throw looked at the spot, pitched down to its floor.
    const want = throwAngles(self, spot, base.yaw);
    expect(Math.abs(wrapAngle(cmd.yaw - want.yaw))).toBeLessThan(0.2);
    expect(cmd.pitch).toBeLessThan(-0.3);
    // Afterwards the view blends back to the controller's instead of snapping.
    const after = layer.update(presses.at(-1)! + 1, self, null, base, WEAPONS, t, false);
    expect(Math.abs(wrapAngle(after.yaw - base.yaw))).toBeGreaterThan(RETURN_DONE);
    let last = after;
    for (let tick = presses.at(-1)! + 2; tick < presses.at(-1)! + 2 * TICK_RATE; tick++) {
      const next = layer.update(tick, self, null, base, WEAPONS, t, false);
      expect(Math.abs(wrapAngle(next.yaw - base.yaw))).toBeLessThanOrEqual(
        Math.abs(wrapAngle(last.yaw - base.yaw)) + 1e-9,
      );
      last = next;
    }
    expect(last).toEqual(base);
  });

  it('does not lay at the same spot again until the cooldown has passed', () => {
    const layer = new MineLayer();
    const t = combatTuning(4); // one mine per spot
    const self = miner(spot.x - 2, 'mines');
    let fired = -1;
    for (let tick = 1; tick <= 2 * TICK_RATE && fired < 0; tick++) {
      if (layer.update(tick, self, goal, base, WEAPONS, t, false).buttons & Buttons.Fire)
        fired = tick;
    }
    expect(fired).toBeGreaterThan(0);
    const later = fired + Math.round(SPOT_COOLDOWN * TICK_RATE) + 1;
    for (let tick = fired + 1; tick < later; tick++) {
      const cmd = layer.update(tick, self, goal, base, WEAPONS, t, false);
      expect(cmd.buttons & Buttons.Fire).toBe(0);
      if (tick > fired + 1) expect(layer.active).toBe(false);
      if (tick > fired + 2 * TICK_RATE) expect(cmd).toEqual(base);
    }
    layer.update(later, self, goal, base, WEAPONS, t, false);
    expect(layer.active).toBe(true);
  });

  it('throws at the floor ahead when standing on the spot', () => {
    const on = throwAngles({ position: { x: spot.x + 0.5, y: 0.9, z: 0 } }, spot, 0.7);
    expect(on.yaw).toBe(0.7);
    expect(on.pitch).toBeCloseTo(-Math.atan2(EYE_HEIGHT, AHEAD_DISTANCE));
    const off = throwAngles(
      { position: { x: spot.x - ON_SPOT_DISTANCE - 1, y: 0.9, z: 0 } },
      spot,
      0.7,
    );
    expect(off.yaw).toBeCloseTo(-Math.PI / 2); // +x is yaw −π/2
    expect(off.pitch).toBeLessThan(0);
  });
});
