/**
 * P40: Redeemer (docs/DESIGN.md §5, §5.1, slot 8): unguided and guided
 * warheads at 20 m/s with 50 hp, turn clamps with inertia, early detonation,
 * shoot-down fizzle, shooter-death detonation, 250 / 50 m blast with falloff
 * and self-kill, frozen guiding body, auto-switch afterwards, and the
 * "Redeemer available" announcement.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { WEAPONS } from '../../data/weapons';
import type { PawnRecord } from '../pawn';
import {
  Buttons,
  NO_ENTITY,
  NULL_INPUT,
  TICK_DT,
  TICK_RATE,
  type InputCommand,
  type PawnId,
  type PickupState,
  type ProjectileState,
  type SimEvent,
  type Vec3,
} from '../types';
import { createWorld } from '../world';
import { flatMap, worldOptions } from '../world/testing';
import {
  FIZZLE_RADIUS,
  GUIDE_PITCH_RATE,
  GUIDE_YAW_RATE,
  WeaponSystem,
  anglesFromDirection,
  eyePosition,
  type ProjectileRecord,
} from './core';
import { STANDING_CENTER_Y, TestHost, input } from './core/testing';
import {
  GUIDE_INERTIA_SECONDS,
  REDEEMER_MODULE,
  guidedWarhead,
  isWarhead,
  redeemerAnnouncements,
  steerWarheads,
} from './redeemer';
import { SNIPER_MODULE } from './sniper';

const hosts: TestHost[] = [];

async function setup() {
  const host = await TestHost.create();
  hosts.push(host);
  const system = new WeaponSystem(host, [REDEEMER_MODULE, SNIPER_MODULE]);
  // Up on a ledge of air so a level shot flies for a long time.
  const shooter = host.addPawn({ weapon: 'redeemer', feet: { x: 0, y: 30, z: 60 } });
  return { host, system, shooter };
}

afterEach(() => {
  while (hosts.length) hosts.pop()?.physics.dispose();
});

function ofType<T extends SimEvent['type']>(events: readonly SimEvent[], type: T) {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}

const NONE = input();
const FIRE = input({ buttons: Buttons.Fire });
const ALT = input({ buttons: Buttons.AltFire });
const DEG = Math.PI / 180;

/** One world-style tick of the system: the pawns fire, then the projectiles move. */
function advance(
  system: WeaponSystem,
  host: TestHost,
  commands: Map<PawnId, InputCommand>,
  tick: number,
): SimEvent[] {
  const events: SimEvent[] = [];
  for (const rec of host.records.values()) {
    events.push(...system.tickPawn(rec, commands.get(rec.state.id) ?? NONE, tick));
  }
  events.push(...system.step(tick, steerWarheads(system, host, commands, tick)));
  return events;
}

function warheadOf(system: WeaponSystem, owner: PawnRecord): ProjectileRecord {
  const rec = system.projectilesOf(owner.state.id).find(isWarhead);
  if (!rec) throw new Error('no warhead in flight');
  return rec;
}

/** Fire `mode` once at `tick`; returns the warhead and the events. */
function fire(
  system: WeaponSystem,
  host: TestHost,
  shooter: PawnRecord,
  cmd: InputCommand,
  tick: number,
) {
  const events = advance(system, host, new Map([[shooter.state.id, cmd]]), tick);
  return { warhead: warheadOf(system, shooter), events };
}

describe('launch', () => {
  it('primary fires an unguided 20 m/s warhead with 50 hp and spends the only round', async () => {
    const { host, system, shooter } = await setup();
    const { warhead, events } = fire(system, host, shooter, FIRE, 1);

    expect(ofType(events, 'shotFired')[0]).toMatchObject({ weapon: 'redeemer', mode: 'primary' });
    expect(warhead.state).toMatchObject({
      projectileType: 'redeemer',
      guided: false,
      health: 50,
      owner: shooter.state.id,
    });
    expect(warhead.state.velocity).toEqual({ x: 0, y: 0, z: -20 });
    expect(shooter.state.guiding).toBe(NO_ENTITY);
    expect(ofType(events, 'guidanceStarted')).toHaveLength(0);
    expect(shooter.state.ammo.redeemer).toBe(0);
    // Out of ammo: the launcher is put away for the best weapon at once.
    expect(shooter.state.pendingWeapon).toBe('assault');
  });

  it('alt fires the same warhead guided and starts guidance', async () => {
    const { host, system, shooter } = await setup();
    const { warhead, events } = fire(system, host, shooter, ALT, 1);

    expect(ofType(events, 'shotFired')[0]).toMatchObject({ weapon: 'redeemer', mode: 'alt' });
    expect(warhead.state).toMatchObject({ guided: true, health: 50 });
    expect(warhead.state.velocity).toEqual({ x: 0, y: 0, z: -20 });
    expect(shooter.state.guiding).toBe(warhead.state.id);
    expect(ofType(events, 'guidanceStarted')).toEqual([
      expect.objectContaining({ pawn: shooter.state.id, projectile: warhead.state.id }),
    ]);
    expect(guidedWarhead(system, host, shooter.state.id)).toBe(warhead);
    // Guiding: no switch yet, even though the launcher is empty.
    expect(shooter.state.pendingWeapon).toBeNull();
  });

  it('a second shot is impossible: 1 / 1 ammo', async () => {
    const { host, system, shooter } = await setup();
    fire(system, host, shooter, FIRE, 1);
    shooter.state.pendingWeapon = null;
    const events = advance(system, host, new Map([[shooter.state.id, FIRE]]), 2 * TICK_RATE);
    expect(ofType(events, 'shotFired')).toHaveLength(0);
    expect(WEAPONS.redeemer.ammo).toEqual({ start: 1, max: 1, perPickup: 1 });
    expect(WEAPONS.redeemer.weaponStay).toBe(false);
    expect(WEAPONS.redeemer.respawnSeconds).toBe(60);
  });
});

describe('guided flight', () => {
  function steerFor(
    system: WeaponSystem,
    host: TestHost,
    shooter: PawnRecord,
    cmd: InputCommand,
    from: number,
    ticks: number,
  ): { headings: { yaw: number; pitch: number }[]; next: number } {
    const headings: { yaw: number; pitch: number }[] = [];
    const commands = new Map([[shooter.state.id, cmd]]);
    for (let t = from; t < from + ticks; t++) {
      advance(system, host, commands, t);
      const rec = system.projectilesOf(shooter.state.id).find(isWarhead);
      if (!rec) break;
      headings.push(anglesFromDirection(rec.state.velocity));
    }
    return { headings, next: from + ticks };
  }

  it('flies straight at 20 m/s when the command matches its heading', async () => {
    const { host, system, shooter } = await setup();
    const { warhead } = fire(system, host, shooter, ALT, 1);
    const start = { ...warhead.state.position };
    steerFor(system, host, shooter, input({ yaw: 0, pitch: 0 }), 2, TICK_RATE);
    expect(warhead.state.velocity).toEqual({ x: 0, y: 0, z: -20 });
    expect(warhead.state.position.z).toBeCloseTo(start.z - 20, 6);
    expect(warhead.state.position.x).toBeCloseTo(start.x, 9);
  });

  it('yaw turns are clamped at 70°/s, ramp up with inertia, and settle on the command', async () => {
    const { host, system, shooter } = await setup();
    const { warhead } = fire(system, host, shooter, ALT, 1);
    const target = 90 * DEG;
    const { headings, next } = steerFor(
      system,
      host,
      shooter,
      input({ yaw: target }),
      2,
      TICK_RATE,
    );

    const maxStep = GUIDE_YAW_RATE * TICK_DT;
    let previous = 0;
    for (const h of headings) {
      const step = h.yaw - previous;
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThanOrEqual(maxStep + 1e-9);
      previous = h.yaw;
    }
    // The first tick barely moves (inertia); by 1 s the warhead has turned
    // most, but not all, of the 70° the clamp allows.
    expect(headings[0]!.yaw).toBeLessThan(maxStep / 2);
    const afterOneSecond = headings.at(-1)!.yaw;
    expect(afterOneSecond).toBeLessThan(70 * DEG);
    expect(afterOneSecond).toBeGreaterThan(70 * DEG - 2 * GUIDE_INERTIA_SECONDS * GUIDE_YAW_RATE);
    // Mid-turn the rate sits on the clamp.
    const mid = headings[30]!.yaw - headings[29]!.yaw;
    expect(mid).toBeCloseTo(maxStep, 3);

    steerFor(system, host, shooter, input({ yaw: target }), next, 2 * TICK_RATE);
    expect(anglesFromDirection(warhead.state.velocity).yaw).toBeCloseTo(target, 3);
    expect(Math.hypot(warhead.state.velocity.x, warhead.state.velocity.z)).toBeCloseTo(20, 6);
  });

  it('pitch turns are clamped at 50°/s and the speed stays 20 m/s', async () => {
    const { host, system, shooter } = await setup();
    const { warhead } = fire(system, host, shooter, ALT, 1);
    const { headings } = steerFor(system, host, shooter, input({ pitch: 80 * DEG }), 2, TICK_RATE);

    const maxStep = GUIDE_PITCH_RATE * TICK_DT;
    let previous = 0;
    for (const h of headings) {
      expect(h.pitch - previous).toBeLessThanOrEqual(maxStep + 1e-9);
      previous = h.pitch;
    }
    const afterOneSecond = headings.at(-1)!.pitch;
    expect(afterOneSecond).toBeLessThan(50 * DEG);
    expect(afterOneSecond).toBeGreaterThan(50 * DEG - 2 * GUIDE_INERTIA_SECONDS * GUIDE_PITCH_RATE);
    const v = warhead.state.velocity;
    expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(20, 6);
  });

  it('takes the short way round a yaw command on the far side of ±π', async () => {
    const { host, system, shooter } = await setup();
    fire(system, host, shooter, ALT, 1);
    const { headings } = steerFor(system, host, shooter, input({ yaw: -170 * DEG }), 2, 30);
    // Turning left (negative yaw) is 170° away; right is 190°. Left it is.
    expect(headings.at(-1)!.yaw).toBeLessThan(0);
  });

  it('a warhead whose owner gives no command flies on unchanged', async () => {
    const { host, system, shooter } = await setup();
    const { warhead } = fire(system, host, shooter, ALT, 1);
    const inputs = new Map<PawnId, InputCommand>();
    expect(steerWarheads(system, host, inputs, 2)).toBe(inputs);
    system.step(2, inputs);
    expect(warhead.state.velocity).toEqual({ x: 0, y: 0, z: -20 });
  });

  it('an unguided warhead ignores the owner view', async () => {
    const { host, system, shooter } = await setup();
    const { warhead } = fire(system, host, shooter, FIRE, 1);
    shooter.state.pendingWeapon = null;
    steerFor(system, host, shooter, input({ yaw: 1 }), 2, 30);
    expect(warhead.state.velocity).toEqual({ x: 0, y: 0, z: -20 });
  });
});

describe('while guiding', () => {
  it('a Fire press detonates early; alt does nothing; nothing fires', async () => {
    const { host, system, shooter } = await setup();
    const { warhead } = fire(system, host, shooter, ALT, 1);
    const id = warhead.state.id;

    // Hold alt for a while, then press it again: nothing happens either way.
    const flight: SimEvent[] = [];
    for (let t = 2; t < 30; t++)
      flight.push(...advance(system, host, new Map([[shooter.state.id, ALT]]), t));
    flight.push(...advance(system, host, new Map([[shooter.state.id, NONE]]), 30));
    flight.push(...advance(system, host, new Map([[shooter.state.id, ALT]]), 31));
    expect(ofType(flight, 'shotFired')).toHaveLength(0);
    expect(ofType(flight, 'explosion')).toHaveLength(0);
    expect(system.projectile(id)).toBeDefined();
    // Release, then press Fire.
    advance(system, host, new Map([[shooter.state.id, NONE]]), 32);
    const at = { ...warhead.state.position };
    const events = advance(system, host, new Map([[shooter.state.id, FIRE]]), 33);
    expect(ofType(events, 'shotFired')).toHaveLength(0);
    expect(ofType(events, 'explosion')[0]).toMatchObject({
      damageType: 'redeemer',
      radius: 50,
      instigator: shooter.state.id,
      position: at,
    });
    expect(ofType(events, 'guidanceEnded')).toEqual([
      expect.objectContaining({ pawn: shooter.state.id, projectile: id }),
    ]);
    expect(ofType(events, 'entityDestroyed')).toEqual([expect.objectContaining({ id })]);
    expect(shooter.state.guiding).toBe(NO_ENTITY);
    expect(system.projectile(id)).toBeUndefined();
  });

  it('shooting the warhead down gives a 4 m fizzle, guidanceEnded and no nuke', async () => {
    const { host, system, shooter } = await setup();
    const { warhead } = fire(system, host, shooter, ALT, 1);
    // A second of flight puts the warhead 20 m out, clear of the shooter.
    for (let t = 2; t <= TICK_RATE + 1; t++) {
      advance(system, host, new Map([[shooter.state.id, NONE]]), t);
    }
    const sniperTick = TICK_RATE + 2;
    // A sniper on the ground aims at the warhead.
    const sniper = host.addPawn({ weapon: 'sniper', feet: { x: 10, y: 0, z: 30 } }, sniperTick);
    const eye = eyePosition(sniper.state);
    const p = warhead.state.position;
    const aim = anglesFromDirection({ x: p.x - eye.x, y: p.y - eye.y, z: p.z - eye.z });
    sniper.state.yaw = aim.yaw;
    sniper.state.pitch = aim.pitch;

    const events = advance(system, host, new Map([[sniper.state.id, FIRE]]), sniperTick);
    const id = warhead.state.id;
    expect(ofType(events, 'hitscan')[0]).toMatchObject({
      pawn: sniper.state.id,
      hitPawn: NO_ENTITY,
    });
    expect(ofType(events, 'projectileDestroyed')).toEqual([
      expect.objectContaining({ id, byPawn: sniper.state.id }),
    ]);
    const [blast] = ofType(events, 'explosion');
    expect(blast).toMatchObject({ radius: FIZZLE_RADIUS, damageType: 'redeemer' });
    expect(ofType(events, 'explosion')).toHaveLength(1);
    expect(ofType(events, 'guidanceEnded')).toEqual([
      expect.objectContaining({ pawn: shooter.state.id, projectile: id }),
    ]);
    expect(shooter.state.guiding).toBe(NO_ENTITY);
    expect(shooter.state.health).toBe(100);
    expect(system.projectile(id)).toBeUndefined();
  });

  it('the shooter dying detonates the warhead in place', async () => {
    const { host, system, shooter } = await setup();
    const { warhead } = fire(system, host, shooter, ALT, 1);
    for (let t = 2; t <= 30; t++) advance(system, host, new Map([[shooter.state.id, NONE]]), t);
    const at = { ...warhead.state.position };
    // Something nearby to hurt: a bystander 10 m from the warhead.
    const victim = host.addPawn({ feet: { x: at.x + 10, y: 0, z: at.z } }, 30);
    host.movePawn(victim.state.id, { x: at.x + 10, y: at.y, z: at.z });

    host.damage(
      shooter.state.id,
      { amount: 1000, damageType: 'sniper', instigator: victim.state.id, weapon: 'sniper' },
      31,
    );
    expect(shooter.state.alive).toBe(false);
    const events = system.onPawnDied(shooter.state.id, 31);
    expect(ofType(events, 'explosion')[0]).toMatchObject({ radius: 50, position: at });
    expect(ofType(events, 'guidanceEnded')).toHaveLength(1);
    expect(ofType(events, 'damage')[0]).toMatchObject({
      target: victim.state.id,
      instigator: shooter.state.id,
      damageType: 'redeemer',
    });
    expect(system.projectile(warhead.state.id)).toBeUndefined();
  });
});

describe('blast', () => {
  /** A pawn standing `lateral` m (capsule surface) from a point at capsule height. */
  function bystander(host: TestHost, center: Vec3, lateral: number, angle = 0) {
    const r = lateral + 0.4;
    return host.addPawn({
      feet: {
        x: center.x + Math.cos(angle) * r,
        y: center.y - STANDING_CENTER_Y,
        z: center.z + Math.sin(angle) * r,
      },
    });
  }

  it('250 at the center falling off linearly to nothing at 50 m, with knockback', async () => {
    const { host, system, shooter } = await setup();
    const center = { x: 0, y: STANDING_CENTER_Y, z: -100 };
    const near = bystander(host, center, 0, 0);
    const mid = bystander(host, center, 40, Math.PI / 2);
    const far = bystander(host, center, 60, Math.PI);
    const events: SimEvent[] = [];
    const warhead = system.spawnProjectile(
      {
        owner: shooter.state.id,
        weapon: 'redeemer',
        mode: 'primary',
        def: WEAPONS.redeemer.primary,
        projectileType: 'redeemer',
        motion: 'straight',
        position: center,
        velocity: { x: 0, y: 0, z: -20 },
      },
      5,
      [],
    );
    system.detonate(warhead.state.id, 5, events);

    const damage = ofType(events, 'damage');
    expect(damage.find((d) => d.target === near.state.id)?.amount).toBe(250);
    expect(ofType(events, 'death').map((d) => d.victim)).toEqual([near.state.id]);
    const hit = damage.find((d) => d.target === mid.state.id);
    expect(hit?.amount).toBe(50);
    expect(mid.state.health).toBe(50);
    // Pushed straight away from the center at a fifth of the full momentum.
    expect(hit?.momentum.z).toBeCloseTo(20 * 0.2, 6);
    expect(mid.state.velocity.z).toBeCloseTo(4, 6);
    expect(damage.some((d) => d.target === far.state.id)).toBe(false);
    expect(far.state.health).toBe(100);
  });

  it('kills the shooter standing inside the blast', async () => {
    const { system, shooter } = await setup();
    const center = { x: 0, y: 30 + STANDING_CENTER_Y, z: 60 - 5.4 };
    const events: SimEvent[] = [];
    const warhead = system.spawnProjectile(
      {
        owner: shooter.state.id,
        weapon: 'redeemer',
        mode: 'alt',
        def: WEAPONS.redeemer.alt,
        projectileType: 'redeemer',
        motion: 'straight',
        position: center,
        velocity: { x: 0, y: 0, z: -20 },
        guided: true,
      },
      5,
      [],
    );
    system.detonate(warhead.state.id, 5, events);
    // 5 m out: 250 × 0.9, halved for own splash (§5), still over 100.
    expect(ofType(events, 'damage')[0]).toMatchObject({
      target: shooter.state.id,
      instigator: shooter.state.id,
      amount: 113,
    });
    expect(ofType(events, 'death')[0]).toMatchObject({
      victim: shooter.state.id,
      killer: shooter.state.id,
      damageType: 'redeemer',
      weapon: 'redeemer',
    });
    expect(shooter.state.alive).toBe(false);
  });
});

describe('in the world', () => {
  async function arena() {
    const world = await createWorld(
      worldOptions({
        map: flatMap({
          spawns: [{ position: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 }],
        }),
      }),
    );
    const a = world.addPlayer('a', { name: 'A', isBot: false });
    const idle = new Map<PawnId, InputCommand>([[a, NULL_INPUT]]);
    world.step(new Map([[a, { ...NULL_INPUT, buttons: Buttons.Jump }]]));
    const pawn = world.weapons.host.pawn(a)!;
    pawn.owned.push('redeemer');
    pawn.ammo.redeemer = 1;
    pawn.weapon = 'redeemer';
    pawn.pendingWeapon = null;
    for (let i = 0; i < 3 * TICK_RATE; i++) world.step(idle);
    return { world, a, pawn, idle };
  }

  it('freezes the guiding body, ignores switches and alt, and Fire detonates', async () => {
    const { world, a, pawn } = await arena();
    // Aim slightly up so the warhead clears the floor for a while.
    const launch = world.step(
      new Map([[a, { ...NULL_INPUT, pitch: 0.3, buttons: Buttons.AltFire }]]),
    );
    expect(ofType(launch, 'guidanceStarted')).toHaveLength(1);
    const warheadId = pawn.guiding;
    expect(warheadId).not.toBe(NO_ENTITY);
    const bodyAt = { ...pawn.position };
    const bodyYaw = pawn.yaw;

    // Try everything: run, jump, switch, cycle, alt fire, look around.
    const busy: InputCommand = {
      ...NULL_INPUT,
      moveX: 1,
      moveY: 1,
      yaw: 2,
      pitch: 0.5,
      weapon: 2,
      buttons: Buttons.Jump | Buttons.AltFire | Buttons.NextWeapon,
    };
    const all: SimEvent[] = [];
    for (let i = 0; i < TICK_RATE; i++) all.push(...world.step(new Map([[a, busy]])));
    expect(pawn.position.x).toBe(bodyAt.x);
    expect(pawn.position.z).toBe(bodyAt.z);
    expect(pawn.position.y).toBeCloseTo(bodyAt.y, 6);
    expect(pawn.yaw).toBe(bodyYaw);
    expect(pawn.weapon).toBe('redeemer');
    expect(pawn.pendingWeapon).toBeNull();
    expect(pawn.guiding).toBe(warheadId);
    expect(ofType(all, 'jump')).toHaveLength(0);
    expect(ofType(all, 'shotFired')).toHaveLength(0);
    expect(ofType(all, 'weaponSwitched')).toHaveLength(0);
    // Meanwhile the warhead turned toward yaw 2, within the clamp.
    const warhead = world.getEntity(warheadId) as ProjectileState;
    expect(warhead.guided).toBe(true);
    const heading = anglesFromDirection(warhead.velocity);
    expect(heading.yaw).toBeGreaterThan(50 * DEG);
    expect(heading.yaw).toBeLessThanOrEqual(70 * DEG);

    // Fire detonates it; the body is free again and the empty launcher goes away.
    const boom = world.step(new Map([[a, { ...NULL_INPUT, yaw: bodyYaw, buttons: Buttons.Fire }]]));
    expect(ofType(boom, 'explosion')[0]).toMatchObject({ damageType: 'redeemer', radius: 50 });
    expect(ofType(boom, 'guidanceEnded')).toHaveLength(1);
    expect(pawn.guiding).toBe(NO_ENTITY);
    expect(world.getEntity(warheadId)).toBeUndefined();
    const after: SimEvent[] = [];
    const run = { ...NULL_INPUT, yaw: bodyYaw, moveY: 1 };
    for (let i = 0; i < TICK_RATE; i++) after.push(...world.step(new Map([[a, run]])));
    expect(pawn.position.z).toBeLessThan(bodyAt.z - 1);
    expect(ofType(after, 'weaponSwitched')).toEqual([
      expect.objectContaining({ weapon: 'assault' }),
    ]);
    world.dispose();
  });

  it('the guiding body dying detonates the warhead and ends guidance', async () => {
    const { world, a, pawn, idle } = await arena();
    world.step(new Map([[a, { ...NULL_INPUT, pitch: 0.3, buttons: Buttons.AltFire }]]));
    world.step(idle);
    const warheadId = pawn.guiding;
    const at = { ...(world.getEntity(warheadId) as ProjectileState).position };
    world.weapons.host.damage(
      a,
      { amount: 1000, damageType: 'suicide', instigator: a, weapon: null },
      world.tick + 1,
    );
    const events = world.step(idle);
    expect(ofType(events, 'explosion')[0]).toMatchObject({ damageType: 'redeemer', radius: 50 });
    expect(ofType(events, 'explosion')[0]!.position.z).toBeCloseTo(at.z, 1);
    expect(ofType(events, 'guidanceEnded')).toEqual([
      expect.objectContaining({ pawn: a, projectile: warheadId }),
    ]);
    expect(world.getEntity(warheadId)).toBeUndefined();
    expect(pawn.guiding).toBe(NO_ENTITY);
    world.dispose();
  });

  it('announces the Redeemer to everyone when its pickup returns, 60 s after a take', async () => {
    const world = await createWorld(
      worldOptions({
        map: flatMap({
          spawns: [{ position: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 }],
          pickups: [{ type: 'weapon', weapon: 'redeemer', position: { x: 0, y: 0, z: 0 } }],
        }),
      }),
    );
    const a = world.addPlayer('a', { name: 'A', isBot: false });
    const idle = new Map<PawnId, InputCommand>([[a, NULL_INPUT]]);
    const spawned = world.step(new Map([[a, { ...NULL_INPUT, buttons: Buttons.Jump }]]));
    expect(ofType(spawned, 'announcer')).toHaveLength(0);
    let taken = ofType(spawned, 'pickupTaken');
    for (let i = 0; i < TICK_RATE && taken.length === 0; i++) {
      taken = ofType(world.step(idle), 'pickupTaken');
    }
    expect(taken).toEqual([expect.objectContaining({ pawn: a, pickupType: 'weapon' })]);
    const pickup = world.getState().entities.find((e): e is PickupState => e.kind === 'pickup')!;
    expect(pickup.available).toBe(false);
    expect(pickup.respawnAt - world.tick).toBe(60 * TICK_RATE);

    let announced: SimEvent[] = [];
    let returned: SimEvent[] = [];
    while (world.tick < pickup.respawnAt + 1 && announced.length === 0) {
      const events = world.step(idle);
      returned = ofType(events, 'pickupRespawned');
      announced = ofType(events, 'announcer');
    }
    expect(returned).toHaveLength(1);
    expect(announced).toEqual([
      expect.objectContaining({ line: 'redeemerAvailable', toPawn: NO_ENTITY, tick: world.tick }),
    ]);
    world.dispose();
  });

  it('redeemerAnnouncements ignores other pickups returning', () => {
    const pickups: PickupState[] = [
      {
        id: 7,
        kind: 'pickup',
        position: { x: 0, y: 0, z: 0 },
        placementIndex: 0,
        type: 'weapon',
        weapon: 'rocket',
        available: true,
        respawnAt: 0,
        takenBy: [],
      },
      {
        id: 8,
        kind: 'pickup',
        position: { x: 0, y: 0, z: 0 },
        placementIndex: 1,
        type: 'weapon',
        weapon: 'redeemer',
        available: true,
        respawnAt: 0,
        takenBy: [],
      },
      {
        id: 9,
        kind: 'pickup',
        position: { x: 0, y: 0, z: 0 },
        placementIndex: 2,
        type: 'healthPack',
        available: true,
        respawnAt: 0,
        takenBy: [],
      },
    ];
    const returnedAll: SimEvent[] = [
      { type: 'pickupRespawned', tick: 3, pickup: 7, pickupType: 'weapon' },
      { type: 'pickupRespawned', tick: 3, pickup: 9, pickupType: 'healthPack' },
    ];
    expect(redeemerAnnouncements(returnedAll, pickups, 3)).toEqual([]);
    expect(
      redeemerAnnouncements(
        [...returnedAll, { type: 'pickupRespawned', tick: 3, pickup: 8, pickupType: 'weapon' }],
        pickups,
        3,
      ),
    ).toEqual([{ type: 'announcer', tick: 3, line: 'redeemerAvailable', toPawn: NO_ENTITY }]);
  });
});
