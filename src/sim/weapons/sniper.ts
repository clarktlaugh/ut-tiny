/**
 * Sniper Rifle (docs/DESIGN.md §5, slot 5).
 *
 * The generic path in `core/` runs the primary from the `WEAPONS.sniper` row:
 * hitscan, 70 damage, ×2 (140) above the head line, 1.33 s between shots,
 * one round each from a 20 / 40 pool. The `hitscan` event carries `headshot`
 * so the rules can call the HEADSHOT announcer line and the renderer can draw
 * the tracer.
 *
 * This module adds the scope (the `action` alt with `zoom: { min, max }`):
 *
 * - **Hold alt to zoom in.** A press while unzoomed snaps to `zoom.min` (2×);
 *   holding keeps zooming in at `ZOOM_RATE` per second up to `zoom.max` (8×).
 *   Releasing keeps the current zoom. A press while zoomed drops the scope.
 * - **Scroll adjusts.** While zoomed, `NextWeapon` / `PrevWeapon` (the wheel)
 *   step the zoom by `ZOOM_STEP`, clamped to the range. The world keeps those
 *   bits from switching weapons while a pawn is zoomed (`simWorld.ts`).
 * - **Reset.** Zoom returns to 1 when a switch starts, on death (`killPawn`)
 *   and on respawn (`resetInventory`); the world also clears it whenever the
 *   held weapon has no scope.
 * - **Sway.** Moving while zoomed sways the aim. `scopeSway` is a pure
 *   function of the snapshot (zoom, velocity, crouch) and the tick, so the
 *   client draws exactly the offset the shot uses.
 *
 * The zoom lives in `PawnState.zoom` (the snapshot); `state.custom` only
 * remembers whether the current alt hold is zooming.
 */
import { Buttons, TICK_DT, type PawnState, type Tick, type WeaponId, type ZoomDef } from '../types';
import { directionFromAngles, fireHitscan, type WeaponModule } from './core';
import type { WeaponTable } from '../inventory';

/** Zoom gained per second while alt is held, × (2× to 8× in 1.2 s). */
export const ZOOM_RATE = 5;
/** Zoom change per wheel notch while zoomed, ×. */
export const ZOOM_STEP = 1;
/** `state.custom` key: 1 while the current alt hold is zooming in. */
export const ZOOMING_KEY = 'zooming';

/** Horizontal speed at which sway reaches its full amplitude, m/s (ground speed, §4). */
export const SWAY_FULL_SPEED = 8.8;
/** Yaw sway amplitude at full speed, rad (≈1.1°); pitch sway is half of it. */
export const SWAY_AMPLITUDE = 0.02;
/** Crouching scales the sway by this. */
export const SWAY_CROUCH_SCALE = 0.5;
/** Sway frequencies, Hz: a slow figure of eight. */
export const SWAY_YAW_HZ = 0.6;
export const SWAY_PITCH_HZ = 1.2;

/** Aim offset added to the view angles, rad. */
export interface ScopeSway {
  yaw: number;
  pitch: number;
}

const NO_SWAY: Readonly<ScopeSway> = Object.freeze({ yaw: 0, pitch: 0 });

/**
 * Aim sway of a scoped pawn at `tick`: zero unless zoomed (`zoom > 1`) and
 * moving; grows linearly with horizontal speed up to `SWAY_FULL_SPEED`.
 * Pure, so the client reads the same offset from the snapshot.
 */
export function scopeSway(
  pawn: Readonly<Pick<PawnState, 'zoom' | 'velocity' | 'crouching'>>,
  tick: Tick,
): ScopeSway {
  if (!(pawn.zoom > 1)) return { ...NO_SWAY };
  const speed = Math.hypot(pawn.velocity.x, pawn.velocity.z);
  if (!(speed > 0)) return { ...NO_SWAY };
  const amount =
    SWAY_AMPLITUDE *
    Math.min(1, speed / SWAY_FULL_SPEED) *
    (pawn.crouching ? SWAY_CROUCH_SCALE : 1);
  const t = tick * TICK_DT;
  return {
    yaw: amount * Math.sin(2 * Math.PI * SWAY_YAW_HZ * t),
    pitch: 0.5 * amount * Math.sin(2 * Math.PI * SWAY_PITCH_HZ * t),
  };
}

/** The scope range of a weapon's alt fire, or undefined if it has none. */
export function zoomRangeOf(weapons: WeaponTable, weapon: WeaponId | null): ZoomDef | undefined {
  return weapon === null ? undefined : weapons[weapon].alt.zoom;
}

function clampZoom(zoom: number, range: Readonly<ZoomDef>): number {
  return Math.max(range.min, Math.min(range.max, zoom));
}

export const SNIPER_MODULE: WeaponModule = {
  id: 'sniper',

  update: (ctx) => {
    const { pawn, state, input } = ctx;
    const range = zoomRangeOf(ctx.host.weapons, ctx.weapon);
    if (!range || pawn.pendingWeapon !== null) {
      pawn.zoom = 1;
      state.custom[ZOOMING_KEY] = 0;
      return;
    }
    const altDown = (input.buttons & Buttons.AltFire) !== 0;

    if (ctx.pressed.alt) {
      if (pawn.zoom > 1) {
        pawn.zoom = 1;
        state.custom[ZOOMING_KEY] = 0;
      } else {
        pawn.zoom = range.min;
        state.custom[ZOOMING_KEY] = 1;
      }
    } else if (altDown && state.custom[ZOOMING_KEY]) {
      pawn.zoom = clampZoom(pawn.zoom + ZOOM_RATE * TICK_DT, range);
    }
    if (!altDown) state.custom[ZOOMING_KEY] = 0;

    if (pawn.zoom > 1) {
      if (input.buttons & Buttons.NextWeapon) pawn.zoom = clampZoom(pawn.zoom + ZOOM_STEP, range);
      else if (input.buttons & Buttons.PrevWeapon)
        pawn.zoom = clampZoom(pawn.zoom - ZOOM_STEP, range);
    }
  },

  fire: {
    // The shot leaves along the swayed aim; unzoomed or still, sway is zero.
    primary: (ctx) => {
      const sway = scopeSway(ctx.shooter, ctx.tick);
      if (sway.yaw === 0 && sway.pitch === 0) {
        fireHitscan(ctx);
        return;
      }
      const direction = directionFromAngles(
        ctx.shooter.yaw + sway.yaw,
        ctx.shooter.pitch + sway.pitch,
      );
      fireHitscan({ ...ctx, direction });
    },
  },
};
