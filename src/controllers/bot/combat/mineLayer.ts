/**
 * Mine laying (P47, docs/DESIGN.md §9): acts on the `layMines` goal from
 * `goals.ts`. The controller walks the bot to the spot (a valuable pickup's
 * approach); once it stands within `LAY_DISTANCE`, the layer takes the
 * command over for a moment: stop, switch to the mines, turn to throw at the
 * spot (or at the floor ahead when standing on it), press fire once per mine
 * the skill lays, then hand the view back, blending toward wherever the
 * controller is looking so the turn does not snap.
 *
 * Nothing here reads the sim: the thrown mines show up in the snapshot and
 * make the goal disappear by itself (`mineSpots` skips mined spots). A spot
 * just laid is left alone for `SPOT_COOLDOWN` even if the goal lingers.
 */
import type { WeaponTable } from '../../../sim/inventory';
import {
  Buttons,
  TICK_RATE,
  type InputCommand,
  type PawnState,
  type Tick,
  type Vec3,
} from '../../../sim/types';
import { EYE_HEIGHT, rateTicks, wrapAngle } from '../../../sim/weapons/core';
import { yawToward } from '../botController';
import type { BotGoal } from '../goals';
import { horizontalDistance } from '../math';
import { CENTER_TO_FEET } from './aim';
import type { CombatTuning } from './tuning';

/** The layer acts once the bot stands this close to the spot, m (horizontal, vertical). */
export const LAY_DISTANCE = 4;
export const LAY_VERTICAL = 2.5;
/** Standing closer than this to the spot, the mine goes to the floor ahead instead. */
export const ON_SPOT_DISTANCE = 1.5;
/** Floor point ahead the mine is thrown at when standing on the spot, m. */
export const AHEAD_DISTANCE = 2.5;
/** View turn rate while lining up the throw, rad/s. */
export const LAY_TURN_RATE = 6;
/** Throw once the view is within this of the throw direction, rad. */
export const LAY_ALIGN = 0.12;
/** ...or once the mines have been in hand this long, s. */
export const LAY_TIMEOUT = 1.5;
/** A lay that has not finished after this long is abandoned, s. */
export const LAY_GIVE_UP = 6;
/** A spot just laid at is not laid at again for this long, s. */
export const SPOT_COOLDOWN = 10;
/** Rate the view blends back to the controller's after a lay, rad/s. */
export const RETURN_RATE = 8;
/** Within this of the controller's view the blend ends, rad. */
export const RETURN_DONE = 0.05;

interface Lay {
  spot: Vec3;
  startTick: Tick;
  /** Tick the mines came into hand, or -1. */
  inHandTick: Tick;
  thrown: number;
  lastFireTick: Tick;
  yaw: number;
  pitch: number;
}

interface View {
  yaw: number;
  pitch: number;
}

export class MineLayer {
  private lay: Lay | null = null;
  private returning: View | null = null;
  private cooldownSpot: Vec3 | null = null;
  private cooldownUntil: Tick = 0;

  /** True while a lay is in progress (the command is the layer's). */
  get active(): boolean {
    return this.lay !== null;
  }

  /** Mines thrown by the current or last lay, for tests. */
  get thrown(): number {
    return this.lay?.thrown ?? 0;
  }

  reset(): void {
    this.lay = null;
    this.returning = null;
  }

  /**
   * The command to send this tick: `cmd` untouched unless the bot stands at
   * its `layMines` spot with nobody to fight, or is still turning back from
   * a lay.
   */
  update(
    tick: Tick,
    self: Readonly<PawnState>,
    goal: Readonly<BotGoal> | null,
    cmd: Readonly<InputCommand>,
    weapons: WeaponTable,
    tuning: Readonly<CombatTuning>,
    fighting: boolean,
  ): InputCommand {
    const spot = goal?.kind === 'layMines' ? goal.position : null;
    const atSpot =
      spot !== null &&
      !fighting &&
      self.grounded &&
      horizontalDistance(self.position, spot) <= LAY_DISTANCE &&
      Math.abs(spot.y - (self.position.y - CENTER_TO_FEET)) <= LAY_VERTICAL;
    const cooled =
      spot !== null &&
      this.cooldownSpot !== null &&
      tick < this.cooldownUntil &&
      horizontalDistance(spot, this.cooldownSpot) < 1;

    if (!atSpot || cooled || tuning.minesPerSpot <= 0) {
      if (this.lay) this.finish(tick, this.lay, false);
      return this.blendBack(cmd, fighting);
    }

    let lay = this.lay;
    if (!lay) {
      lay = {
        spot: { ...spot },
        startTick: tick,
        inHandTick: -1,
        thrown: 0,
        lastFireTick: -1_000,
        yaw: cmd.yaw,
        pitch: cmd.pitch,
      };
      this.lay = lay;
      this.returning = null;
    }
    if ((tick - lay.startTick) / TICK_RATE > LAY_GIVE_UP) {
      this.finish(tick, lay, true);
      return this.blendBack(cmd, fighting);
    }

    // Line up: at the spot itself, or the floor ahead when standing on it.
    const want = throwAngles(self, lay.spot, lay.yaw);
    const step = LAY_TURN_RATE / TICK_RATE;
    lay.yaw = wrapAngle(lay.yaw + clamp(wrapAngle(want.yaw - lay.yaw), step));
    lay.pitch += clamp(want.pitch - lay.pitch, step);
    const aligned =
      Math.abs(wrapAngle(want.yaw - lay.yaw)) <= LAY_ALIGN &&
      Math.abs(want.pitch - lay.pitch) <= LAY_ALIGN;

    let weapon = 0;
    let buttons = 0;
    if (self.weapon !== 'mines') {
      if (self.pendingWeapon !== 'mines') weapon = weapons.mines.slot;
      lay.inHandTick = -1;
    } else if (self.pendingWeapon === null) {
      if (lay.inHandTick < 0) lay.inHandTick = tick;
      const waited = (tick - lay.inHandTick) / TICK_RATE >= LAY_TIMEOUT;
      const ready = tick - lay.lastFireTick > rateTicks(weapons.mines.primary) + 1;
      if ((aligned || waited) && ready) {
        buttons |= Buttons.Fire;
        lay.lastFireTick = tick;
        lay.thrown++;
      }
    }
    // Every mine thrown: done, once the last press has left the hand.
    if (lay.thrown >= tuning.minesPerSpot && tick > lay.lastFireTick) {
      this.finish(tick, lay, true);
      return this.blendBack(cmd, fighting);
    }
    return { ...cmd, moveX: 0, moveY: 0, yaw: lay.yaw, pitch: lay.pitch, buttons, weapon };
  }

  private finish(tick: Tick, lay: Lay, cooldown: boolean): void {
    this.returning = { yaw: lay.yaw, pitch: lay.pitch };
    if (cooldown) {
      this.cooldownSpot = lay.spot;
      this.cooldownUntil = tick + Math.round(SPOT_COOLDOWN * TICK_RATE);
    }
    this.lay = null;
  }

  /** After a lay, turn back toward the controller's view instead of snapping. */
  private blendBack(cmd: Readonly<InputCommand>, fighting: boolean): InputCommand {
    const r = this.returning;
    if (!r) return { ...cmd };
    if (fighting) {
      this.returning = null;
      return { ...cmd };
    }
    const step = RETURN_RATE / TICK_RATE;
    const dy = wrapAngle(cmd.yaw - r.yaw);
    const dp = cmd.pitch - r.pitch;
    r.yaw = wrapAngle(r.yaw + clamp(dy, step));
    r.pitch += clamp(dp, step);
    if (Math.abs(dy) <= RETURN_DONE && Math.abs(dp) <= RETURN_DONE) this.returning = null;
    return { ...cmd, yaw: r.yaw, pitch: r.pitch };
  }
}

/**
 * View angles that throw a mine at `spot` from where the bot stands: toward
 * the spot, pitched down to its floor; standing on the spot, `fallbackYaw`
 * and the floor `AHEAD_DISTANCE` ahead.
 */
export function throwAngles(
  self: Readonly<Pick<PawnState, 'position'>>,
  spot: Readonly<Vec3>,
  fallbackYaw: number,
): View {
  const horizontal = horizontalDistance(self.position, spot);
  const feetY = self.position.y - CENTER_TO_FEET;
  if (horizontal < ON_SPOT_DISTANCE) {
    return { yaw: fallbackYaw, pitch: -Math.atan2(EYE_HEIGHT, AHEAD_DISTANCE) };
  }
  const yaw = yawToward(self.position, spot) ?? fallbackYaw;
  const drop = feetY + EYE_HEIGHT - spot.y;
  return { yaw, pitch: -Math.atan2(drop, horizontal) };
}

function clamp(v: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, v));
}
