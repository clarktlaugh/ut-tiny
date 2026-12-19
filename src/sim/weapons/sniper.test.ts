/**
 * P36: Sniper Rifle (docs/DESIGN.md §5, slot 5): 70 body / 140 head, 1.33 s,
 * 20 / 40 ammo, alt-fire scope 2×–8× with wheel adjust, sway while moving.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { WEAPONS } from '../../data/weapons';
import { killPawn } from '../damage';
import { tickPawn, type PawnRecord } from '../pawn';
import {
  Buttons,
  TICK_DT,
  TICK_RATE,
  type InputCommand,
  type PawnId,
  type SimEvent,
} from '../types';
import { createWorld } from '../world';
import { flatMap, worldOptions } from '../world/testing';
import { rateTicks, WeaponSystem } from './core';
import { TEST_RULES, TestHost, input } from './core/testing';
import {
  SNIPER_MODULE,
  SWAY_AMPLITUDE,
  ZOOMING_KEY,
  ZOOM_RATE,
  ZOOM_STEP,
  scopeSway,
} from './sniper';

const hosts: TestHost[] = [];

async function setup() {
  const host = await TestHost.create();
  hosts.push(host);
  return { host, system: new WeaponSystem(host, [SNIPER_MODULE]) };
}

afterEach(() => {
  while (hosts.length) hosts.pop()?.physics.dispose();
});

function ofType<T extends SimEvent['type']>(events: SimEvent[], type: T) {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}

const FIRE = input({ buttons: Buttons.Fire });
const ALT = input({ buttons: Buttons.AltFire });
const NONE = input();
const ZOOM = WEAPONS.sniper.alt.zoom ?? { min: 0, max: 0 };

/** Run `cmd` for `ticks` ticks starting at `from`; returns the next tick. */
function hold(system: WeaponSystem, rec: PawnRecord, cmd: InputCommand, from: number, ticks = 1) {
  for (let t = from; t < from + ticks; t++) system.tickPawn(rec, cmd, t);
  return from + ticks;
}

describe('sniper rifle: damage', () => {
  it('a body shot deals 70', async () => {
    const { host, system } = await setup();
    // Aim at the chest: the eye (1.6 m) is above the head line (1.5 m).
    const shooter = host.addPawn({ weapon: 'sniper', pitch: -Math.atan2(0.6, 20) });
    const target = host.addPawn({ feet: { x: 0, y: 0, z: -20 } });

    const events = system.tickPawn(shooter, FIRE, 10);

    const [hit] = ofType(events, 'hitscan');
    expect(hit).toMatchObject({ weapon: 'sniper', hitPawn: target.state.id, headshot: false });
    expect(ofType(events, 'damage')[0]).toMatchObject({
      target: target.state.id,
      amount: 70,
      damageType: 'sniper',
    });
    expect(target.state.health).toBe(30);
  });

  it('a headshot deals 140 and flags the hit event', async () => {
    const { host, system } = await setup();
    // Level aim: the eye height (1.6 m) is inside the target's head zone.
    const shooter = host.addPawn({ weapon: 'sniper' });
    const target = host.addPawn({ feet: { x: 0, y: 0, z: -20 } });
    target.state.health = 150;

    const events = system.tickPawn(shooter, FIRE, 10);

    expect(ofType(events, 'hitscan')[0]).toMatchObject({
      hitPawn: target.state.id,
      headshot: true,
    });
    expect(ofType(events, 'damage')[0]?.amount).toBe(140);
    expect(target.state.health).toBe(10);
  });

  it('a headshot kills a fresh pawn with the sniper damage type', async () => {
    const { host, system } = await setup();
    const shooter = host.addPawn({ weapon: 'sniper' });
    const target = host.addPawn({ feet: { x: 0, y: 0, z: -20 } });

    const events = system.tickPawn(shooter, FIRE, 10);

    expect(target.state.alive).toBe(false);
    expect(ofType(events, 'death')[0]).toMatchObject({
      victim: target.state.id,
      killer: shooter.state.id,
      damageType: 'sniper',
      weapon: 'sniper',
    });
  });
});

describe('sniper rifle: rate and ammo', () => {
  it('fires every 1.33 s while held', async () => {
    const { host, system } = await setup();
    const shooter = host.addPawn({ weapon: 'sniper' });
    const period = rateTicks(WEAPONS.sniper.primary);
    expect(period).toBe(Math.round(1.33 * TICK_RATE));

    const shots: number[] = [];
    for (let t = 0; t < 3 * TICK_RATE; t++) {
      if (ofType(system.tickPawn(shooter, FIRE, t), 'shotFired').length) shots.push(t);
    }
    expect(shots).toEqual([0, period, 2 * period]);
  });

  it('starts with 20 rounds, spends one per shot, holds at most 40', async () => {
    const { host, system } = await setup();
    const shooter = host.addPawn({ weapon: 'sniper' });
    expect(WEAPONS.sniper.ammo).toEqual({ start: 20, max: 40, perPickup: 10 });
    expect(shooter.state.ammo.sniper).toBe(20);

    system.tickPawn(shooter, FIRE, 0);
    expect(shooter.state.ammo.sniper).toBe(19);
  });

  it('switches away when the last round is fired and cannot fire dry', async () => {
    const { host, system } = await setup();
    const shooter = host.addPawn({ weapon: 'sniper' });
    shooter.state.ammo.sniper = 1;

    const events = system.tickPawn(shooter, FIRE, 0);
    expect(ofType(events, 'shotFired')).toHaveLength(1);
    expect(shooter.state.ammo.sniper).toBe(0);
    expect(shooter.state.pendingWeapon).not.toBe('sniper');
    expect(shooter.state.pendingWeapon).not.toBeNull();

    shooter.state.pendingWeapon = null; // stay on the empty rifle
    const later = system.tickPawn(shooter, FIRE, 200);
    expect(ofType(later, 'shotFired')).toHaveLength(0);
  });

  it('alt fire never shoots or spends ammo', async () => {
    const { host, system } = await setup();
    const shooter = host.addPawn({ weapon: 'sniper' });
    host.addPawn({ feet: { x: 0, y: 0, z: -20 } });
    let events: SimEvent[] = [];
    for (let t = 0; t < 120; t++) events = events.concat(system.tickPawn(shooter, ALT, t));
    expect(ofType(events, 'shotFired')).toHaveLength(0);
    expect(shooter.state.ammo.sniper).toBe(20);
  });
});

describe('sniper rifle: zoom', () => {
  it('pressing alt snaps to 2×, holding zooms in at ZOOM_RATE up to 8×', async () => {
    const { host, system } = await setup();
    const rec = host.addPawn({ weapon: 'sniper' });
    expect(rec.state.zoom).toBe(1);

    let t = hold(system, rec, ALT, 0);
    expect(rec.state.zoom).toBe(ZOOM.min);

    t = hold(system, rec, ALT, t, TICK_RATE / 2);
    expect(rec.state.zoom).toBeCloseTo(ZOOM.min + (ZOOM_RATE * TICK_RATE * TICK_DT) / 2, 6);

    hold(system, rec, ALT, t, 5 * TICK_RATE);
    expect(rec.state.zoom).toBe(ZOOM.max);
  });

  it('releasing keeps the zoom; the next press drops the scope without re-zooming', async () => {
    const { host, system } = await setup();
    const rec = host.addPawn({ weapon: 'sniper' });

    let t = hold(system, rec, ALT, 0, 30);
    const zoomed = rec.state.zoom;
    expect(zoomed).toBeGreaterThan(ZOOM.min);
    t = hold(system, rec, NONE, t, 30);
    expect(rec.state.zoom).toBe(zoomed);

    t = hold(system, rec, ALT, t, 30); // press and keep holding
    expect(rec.state.zoom).toBe(1);
    expect(system.stateFor(rec.state.id).custom[ZOOMING_KEY]).toBe(0);

    t = hold(system, rec, NONE, t);
    hold(system, rec, ALT, t);
    expect(rec.state.zoom).toBe(ZOOM.min);
  });

  it('the wheel steps the zoom while zoomed, clamped to 2×–8×', async () => {
    const { host, system } = await setup();
    const rec = host.addPawn({ weapon: 'sniper' });
    const next = input({ buttons: Buttons.NextWeapon });
    const prev = input({ buttons: Buttons.PrevWeapon });

    // Unzoomed, the wheel does nothing to the scope.
    let t = hold(system, rec, next, 0);
    expect(rec.state.zoom).toBe(1);

    t = hold(system, rec, ALT, t);
    t = hold(system, rec, NONE, t);
    t = hold(system, rec, next, t);
    expect(rec.state.zoom).toBe(ZOOM.min + ZOOM_STEP);
    for (let i = 0; i < 20; i++) t = hold(system, rec, next, t);
    expect(rec.state.zoom).toBe(ZOOM.max);
    for (let i = 0; i < 20; i++) t = hold(system, rec, prev, t);
    expect(rec.state.zoom).toBe(ZOOM.min);
  });

  it('firing keeps the zoom', async () => {
    const { host, system } = await setup();
    const rec = host.addPawn({ weapon: 'sniper' });
    let t = hold(system, rec, ALT, 0, 20);
    const zoomed = rec.state.zoom;
    t = hold(system, rec, NONE, t);
    const events = system.tickPawn(rec, FIRE, t);
    expect(ofType(events, 'shotFired')).toHaveLength(1);
    expect(rec.state.zoom).toBe(zoomed);
  });

  it('resets when a weapon switch starts', async () => {
    const { host, system } = await setup();
    const rec = host.addPawn({ weapon: 'sniper', give: ['assault'] });
    const t = hold(system, rec, ALT, 0, 20);
    expect(rec.state.zoom).toBeGreaterThan(1);

    const ctx = { tick: t, rules: TEST_RULES, weapons: WEAPONS };
    tickPawn(rec, input({ weapon: WEAPONS.assault.slot }), ctx);
    expect(rec.state.pendingWeapon).toBe('assault');
    hold(system, rec, NONE, t);
    expect(rec.state.zoom).toBe(1);
  });

  it('resets on death and stays reset after respawn', async () => {
    const { host, system } = await setup();
    const rec = host.addPawn({ weapon: 'sniper' });
    hold(system, rec, ALT, 0, 20);
    expect(rec.state.zoom).toBeGreaterThan(1);
    killPawn(rec.state, 20, TEST_RULES);
    expect(rec.state.zoom).toBe(1);
    // A held alt on the respawned pawn does not carry the old zoom over.
    system.tickPawn(rec, ALT, 21);
    expect(rec.state.zoom).toBe(1);
  });
});

describe('sniper rifle: sway', () => {
  const still = { zoom: 4, velocity: { x: 0, y: 0, z: 0 }, crouching: false };
  const running = { zoom: 4, velocity: { x: 8.8, y: 0, z: 0 }, crouching: false };

  it('is zero unzoomed or standing still', () => {
    for (let t = 0; t < 120; t += 7) {
      expect(scopeSway({ ...running, zoom: 1 }, t)).toEqual({ yaw: 0, pitch: 0 });
      expect(scopeSway(still, t)).toEqual({ yaw: 0, pitch: 0 });
    }
  });

  it('grows with speed up to the amplitude, halved while crouching', () => {
    let peak = 0;
    let walkPeak = 0;
    let crouchPeak = 0;
    for (let t = 0; t < 4 * TICK_RATE; t++) {
      peak = Math.max(peak, Math.abs(scopeSway(running, t).yaw));
      walkPeak = Math.max(
        walkPeak,
        Math.abs(scopeSway({ ...running, velocity: { x: 0, y: -20, z: 4.4 } }, t).yaw),
      );
      crouchPeak = Math.max(
        crouchPeak,
        Math.abs(scopeSway({ ...running, crouching: true }, t).yaw),
      );
      const fast = scopeSway({ ...running, velocity: { x: 30, y: 0, z: 0 } }, t);
      expect(Math.abs(fast.yaw)).toBeLessThanOrEqual(SWAY_AMPLITUDE + 1e-12);
      expect(Math.abs(fast.pitch)).toBeLessThanOrEqual(SWAY_AMPLITUDE / 2 + 1e-12);
    }
    expect(peak).toBeCloseTo(SWAY_AMPLITUDE, 3);
    expect(walkPeak).toBeCloseTo(SWAY_AMPLITUDE / 2, 3);
    expect(crouchPeak).toBeCloseTo(SWAY_AMPLITUDE / 2, 3);
  });

  it('bends a zoomed, moving shot by exactly the sway the client reads', async () => {
    const { host, system } = await setup();
    const rec = host.addPawn({ weapon: 'sniper' });
    let t = hold(system, rec, ALT, 0);
    t = hold(system, rec, NONE, t);
    rec.state.velocity = { x: 8.8, y: 0, z: 0 };
    // Pick a tick with a sizable yaw offset.
    while (Math.abs(scopeSway(rec.state, t).yaw) < SWAY_AMPLITUDE / 2) t++;
    const sway = scopeSway(rec.state, t);

    const [hit] = ofType(system.tickPawn(rec, FIRE, t), 'hitscan');
    expect(hit).toBeDefined();
    if (!hit) return;
    const d = { x: hit.to.x - hit.from.x, z: hit.to.z - hit.from.z };
    // Yaw 0 faces −z; positive yaw turns toward −x (directionFromAngles).
    const yaw = Math.atan2(-d.x, -d.z);
    expect(yaw).toBeCloseTo(sway.yaw, 6);
  });
});

describe('sniper rifle in the world', () => {
  async function worldWithSniper() {
    const world = await createWorld(worldOptions({ map: flatMap(), seed: 5 }));
    const id: PawnId = world.addPlayer('p1', { name: 'P1', isBot: false, skill: 0 });
    world.step(new Map([[id, input({ buttons: Buttons.Jump })]])); // respawn
    const pawn = world.weapons.host.pawn(id);
    if (!pawn) throw new Error('no pawn');
    if (!pawn.owned.includes('sniper')) pawn.owned.push('sniper');
    if (!pawn.owned.includes('assault')) pawn.owned.push('assault');
    pawn.ammo.sniper = 20;
    pawn.ammo.assault = 100;
    pawn.weapon = 'sniper';
    pawn.pendingWeapon = null;
    return { world, id, pawn };
  }

  const step = (world: Awaited<ReturnType<typeof createWorld>>, id: PawnId, cmd: InputCommand) =>
    world.step(new Map([[id, cmd]]));

  it('registers the sniper module and writes zoom into the snapshot', async () => {
    const { world, id, pawn } = await worldWithSniper();
    expect(world.weapons.module('sniper')).toBe(SNIPER_MODULE);
    for (let i = 0; i < 30; i++) step(world, id, ALT);
    expect(pawn.zoom).toBeGreaterThan(ZOOM.min);
    const snap = world.getEntity(id);
    expect(snap?.kind === 'pawn' ? snap.zoom : 0).toBe(pawn.zoom);
    world.dispose();
  });

  it('while zoomed the wheel adjusts the scope instead of switching weapons', async () => {
    const { world, id, pawn } = await worldWithSniper();
    step(world, id, ALT);
    step(world, id, input());
    expect(pawn.zoom).toBe(ZOOM.min);

    step(world, id, input({ buttons: Buttons.NextWeapon }));
    expect(pawn.zoom).toBe(ZOOM.min + ZOOM_STEP);
    expect(pawn.weapon).toBe('sniper');
    expect(pawn.pendingWeapon).toBeNull();

    // Unzoomed, the wheel cycles weapons again.
    step(world, id, ALT);
    step(world, id, input());
    expect(pawn.zoom).toBe(1);
    step(world, id, input({ buttons: Buttons.PrevWeapon }));
    expect(pawn.pendingWeapon).not.toBeNull();
    world.dispose();
  });

  it('a slot switch resets the zoom, and it stays reset on the new weapon', async () => {
    const { world, id, pawn } = await worldWithSniper();
    for (let i = 0; i < 10; i++) step(world, id, ALT);
    expect(pawn.zoom).toBeGreaterThan(1);
    step(world, id, input({ weapon: WEAPONS.assault.slot, buttons: Buttons.AltFire }));
    expect(pawn.zoom).toBe(1);
    for (let i = 0; i < TICK_RATE; i++) step(world, id, ALT);
    expect(pawn.weapon).toBe('assault');
    expect(pawn.zoom).toBe(1);
    world.dispose();
  });

  it('a stray zoom on an unscoped weapon is cleared', async () => {
    const { world, id, pawn } = await worldWithSniper();
    pawn.weapon = 'assault';
    pawn.zoom = 3;
    step(world, id, input());
    expect(pawn.zoom).toBe(1);
    world.dispose();
  });
});
