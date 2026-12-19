/**
 * P37: Scoped Super Shock Rifle (docs/DESIGN.md §5, slot 7): the shock beam
 * with the sniper's scope, 2×–6×.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { WEAPONS } from '../../data/weapons';
import { tickPawn, type PawnRecord } from '../pawn';
import {
  Buttons,
  PAWN_STATS,
  TICK_RATE,
  type InputCommand,
  type PawnId,
  type SimEvent,
} from '../types';
import { createWorld } from '../world';
import { flatMap, worldOptions } from '../world/testing';
import { rateTicks, WeaponSystem } from './core';
import { TEST_RULES, TestHost, input } from './core/testing';
import { SHOCK_SCOPED_MODULE } from './shockScoped';
import { ZOOM_STEP } from './sniper';

const hosts: TestHost[] = [];

async function setup() {
  const host = await TestHost.create();
  hosts.push(host);
  return { host, system: new WeaponSystem(host, [SHOCK_SCOPED_MODULE]) };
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
const NEXT = input({ buttons: Buttons.NextWeapon });
const PREV = input({ buttons: Buttons.PrevWeapon });
const ZOOM = WEAPONS.shockScoped.alt.zoom ?? { min: 0, max: 0 };

function hold(system: WeaponSystem, rec: PawnRecord, cmd: InputCommand, from: number, ticks = 1) {
  for (let t = from; t < from + ticks; t++) system.tickPawn(rec, cmd, t);
  return from + ticks;
}

describe('scoped shock rifle: beam', () => {
  it('kills a fully loaded pawn in one shot', async () => {
    const { host, system } = await setup();
    const shooter = host.addPawn({ weapon: 'shockScoped' });
    const target = host.addPawn({ feet: { x: 0, y: 0, z: -30 } });
    target.state.health = PAWN_STATS.healthMax;
    target.state.shield = PAWN_STATS.shieldMax;

    const events = system.tickPawn(shooter, FIRE, 10);

    expect(target.state.alive).toBe(false);
    expect(ofType(events, 'hitscan')[0]).toMatchObject({
      weapon: 'shockScoped',
      hitPawn: target.state.id,
    });
    expect(ofType(events, 'death')[0]).toMatchObject({
      victim: target.state.id,
      killer: shooter.state.id,
      weapon: 'shockScoped',
    });
  });

  it('fires every 0.75 s while held', async () => {
    const { host, system } = await setup();
    const shooter = host.addPawn({ weapon: 'shockScoped' });
    const interval = rateTicks(WEAPONS.shockScoped.primary);
    expect(interval).toBe(0.75 * TICK_RATE);
    let shots = 0;
    for (let t = 0; t < interval * 3; t++) {
      shots += ofType(system.tickPawn(shooter, FIRE, t), 'shotFired').length;
    }
    expect(shots).toBe(3);
  });

  it('alt fire never shoots', async () => {
    const { host, system } = await setup();
    const shooter = host.addPawn({ weapon: 'shockScoped' });
    host.addPawn({ feet: { x: 0, y: 0, z: -20 } });
    let shots = 0;
    for (let t = 0; t < 30; t++)
      shots += ofType(system.tickPawn(shooter, ALT, t), 'shotFired').length;
    expect(shots).toBe(0);
  });
});

describe('scoped shock rifle: zoom', () => {
  it('the range is 2×–6×; alt snaps to 2× and holding clamps at 6×', async () => {
    expect(ZOOM).toEqual({ min: 2, max: 6 });
    const { host, system } = await setup();
    const rec = host.addPawn({ weapon: 'shockScoped' });
    const t = hold(system, rec, ALT, 0);
    expect(rec.state.zoom).toBe(2);
    hold(system, rec, ALT, t, 5 * TICK_RATE);
    expect(rec.state.zoom).toBe(6);
  });

  it('the wheel steps the zoom and clamps to 2×–6×', async () => {
    const { host, system } = await setup();
    const rec = host.addPawn({ weapon: 'shockScoped' });
    let t = hold(system, rec, ALT, 0);
    t = hold(system, rec, NONE, t);
    t = hold(system, rec, NEXT, t);
    expect(rec.state.zoom).toBe(ZOOM.min + ZOOM_STEP);
    for (let i = 0; i < 20; i++) t = hold(system, rec, NEXT, t);
    expect(rec.state.zoom).toBe(6);
    for (let i = 0; i < 20; i++) t = hold(system, rec, PREV, t);
    expect(rec.state.zoom).toBe(2);
  });

  it('resets when a weapon switch starts', async () => {
    const { host, system } = await setup();
    const rec = host.addPawn({ weapon: 'shockScoped', give: ['assault'] });
    const t = hold(system, rec, ALT, 0, 20);
    expect(rec.state.zoom).toBeGreaterThan(1);
    const ctx = { tick: t, rules: TEST_RULES, weapons: WEAPONS };
    tickPawn(rec, input({ weapon: WEAPONS.assault.slot }), ctx);
    expect(rec.state.pendingWeapon).toBe('assault');
    hold(system, rec, NONE, t);
    expect(rec.state.zoom).toBe(1);
  });
});

describe('scoped shock rifle in the world', () => {
  it('registers the module; a slot switch resets the zoom', async () => {
    const world = await createWorld(worldOptions({ map: flatMap(), seed: 5 }));
    const id: PawnId = world.addPlayer('p1', { name: 'P1', isBot: false, skill: 0 });
    const step = (cmd: InputCommand) => world.step(new Map([[id, cmd]]));
    step(input({ buttons: Buttons.Jump })); // respawn
    const pawn = world.weapons.host.pawn(id);
    if (!pawn) throw new Error('no pawn');
    for (const w of ['shockScoped', 'assault'] as const) {
      if (!pawn.owned.includes(w)) pawn.owned.push(w);
    }
    pawn.ammo.assault = 100;
    pawn.weapon = 'shockScoped';
    pawn.pendingWeapon = null;
    expect(world.weapons.module('shockScoped')).toBe(SHOCK_SCOPED_MODULE);

    for (let i = 0; i < 10; i++) step(ALT);
    expect(pawn.zoom).toBeGreaterThan(ZOOM.min);
    step(input({ weapon: WEAPONS.assault.slot }));
    expect(pawn.zoom).toBe(1);
    for (let i = 0; i < TICK_RATE; i++) step(ALT);
    expect(pawn.weapon).toBe('assault');
    expect(pawn.zoom).toBe(1);
    world.dispose();
  });
});
