/**
 * P32 acceptance, headless: the dummies hold their posts and strafe, take
 * damage, die and respawn at their post; the player always has the three M2
 * weapons, and primary and alt fire of each one fires.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Buttons,
  NULL_INPUT,
  type Controller,
  type InputCommand,
  type PawnId,
  type PawnState,
  type SimEvent,
  type Vec3,
  type WeaponId,
} from '../../sim/types';
import { createWorld, type SimWorld } from '../../sim/world';
import { worldOptions } from '../../sim/world/testing';
import { DUMMY_POSTS, HOME_RADIUS, PLAYER_START, flatDistance, steer, yawToward } from './dummies';
import { SANDBOX_WEAPONS, setupSandbox, type Sandbox } from './sandbox';
import { SANDBOX_RULES, weaponSlot } from './config';

let world: SimWorld;
let sandbox: Sandbox;
let player: PawnId;
const controllers: Controller[] = [];
let playerCmd: (tick: number) => InputCommand = () => ({ ...NULL_INPUT });
let seq = 0;

function pawnState(id: PawnId): PawnState {
  const e = world.getEntity(id);
  if (e?.kind !== 'pawn') throw new Error(`no pawn ${id}`);
  return e;
}

function run(ticks: number): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const state = world.getState();
    const inputs = new Map<PawnId, InputCommand>();
    for (const c of controllers) inputs.set(c.pawnId, c.produce(world.tick + 1, state));
    inputs.set(player, { ...playerCmd(world.tick + 1), seq: ++seq });
    const events = world.step(inputs);
    sandbox.tick(events, world.getState());
    all.push(...events);
  }
  return all;
}

/** A command that looks from the player's eyes at `target` (a capsule center). */
function aimAt(target: Readonly<Vec3>, buttons = 0, weapon = 0): InputCommand {
  const me = pawnState(player).position;
  const eye = { x: me.x, y: me.y + 0.7, z: me.z };
  const yaw = yawToward(eye, target);
  const pitch = Math.atan2(target.y - eye.y, flatDistance(eye, target));
  return { ...NULL_INPUT, yaw, pitch, buttons, weapon };
}

beforeAll(async () => {
  world = await createWorld(worldOptions({ rules: SANDBOX_RULES, seed: 32 }));
  player = world.addPlayer('local', { name: 'Player', isBot: false });
  sandbox = setupSandbox(world, { localPawn: player, addController: (c) => controllers.push(c) });
  run(150);
});

afterAll(() => {
  sandbox.dispose();
  world.dispose();
});

describe('steer', () => {
  it('maps a world direction onto the stick for any yaw', () => {
    // Facing +X (yaw −π/2): moving +X is forward, +Z is to the right.
    const f = steer({ x: 0, y: 0, z: 0 }, -Math.PI / 2, { x: 5, y: 0, z: 0 }, 1);
    expect(f.moveY).toBeCloseTo(1);
    expect(f.moveX).toBeCloseTo(0);
    const r = steer({ x: 0, y: 0, z: 0 }, -Math.PI / 2, { x: 0, y: 0, z: 5 }, 1);
    expect(r.moveX).toBeCloseTo(1);
    expect(r.moveY).toBeCloseTo(0);
    expect(steer({ x: 1, y: 0, z: 1 }, 0, { x: 1, y: 0, z: 1 }, 1)).toEqual({ moveX: 0, moveY: 0 });
  });
});

describe('combat sandbox', () => {
  it('starts the player at the start with all three weapons and full ammo', () => {
    const me = pawnState(player);
    expect(me.alive).toBe(true);
    expect(flatDistance(me.position, PLAYER_START.position)).toBeLessThan(1);
    for (const w of SANDBOX_WEAPONS) expect(me.owned).toContain(w);
    expect(me.ammo.assault).toBe(world.options.weapons.assault.ammo?.max);
    expect(me.ammo.rocket).toBe(world.options.weapons.rocket.ammo?.max);
  });

  it('puts every dummy at its post, standing on the surface', () => {
    for (const d of sandbox.dummies) {
      const s = pawnState(d.pawn);
      expect(s.alive, d.post.name).toBe(true);
      const home = d.post.points[0]!;
      const near = d.post.points.some((p) => flatDistance(s.position, p) < 16);
      expect(near, `${d.post.name} at ${JSON.stringify(s.position)}`).toBe(true);
      // Capsule center a little above the feet: standing on the floor or the washer top.
      expect(s.position.y - home.y, d.post.name).toBeGreaterThan(0.3);
      expect(s.position.y - home.y, d.post.name).toBeLessThan(2);
    }
  });

  it('strafers reach both ends of their run; stationary dummies stay home', () => {
    const reached = new Map<PawnId, Set<number>>();
    for (let i = 0; i < 600; i++) {
      run(1);
      for (const d of sandbox.dummies) {
        const s = pawnState(d.pawn);
        d.post.points.forEach((p, k) => {
          if (flatDistance(s.position, p) < 1.2) {
            const set = reached.get(d.pawn) ?? new Set<number>();
            set.add(k);
            reached.set(d.pawn, set);
          }
        });
      }
    }
    for (const d of sandbox.dummies) {
      expect(reached.get(d.pawn)?.size ?? 0, d.post.name).toBe(d.post.points.length);
      if (d.post.kind === 'stationary') {
        expect(flatDistance(pawnState(d.pawn).position, d.post.points[0]!)).toBeLessThan(
          HOME_RADIUS,
        );
      }
    }
  });

  it('a shock beam kills a dummy, which respawns back at its post', () => {
    const near = sandbox.dummies.find((d) => d.post.name === 'Near post')!;
    playerCmd = () => aimAt(pawnState(near.pawn).position, 0, weaponSlot('shock'));
    run(60);
    expect(pawnState(player).weapon).toBe('shock');
    let fired = 0;
    playerCmd = () => aimAt(pawnState(near.pawn).position, fired++ < 3 ? Buttons.Fire : 0);
    const events = run(10);
    const death = events.find((e) => e.type === 'death' && e.victim === near.pawn);
    expect(death).toMatchObject({ killer: player, weapon: 'shock' });
    expect(pawnState(near.pawn).alive).toBe(false);
    playerCmd = () => ({ ...NULL_INPUT, yaw: PLAYER_START.yaw });
    const later = run(200);
    expect(later.some((e) => e.type === 'respawn' && e.pawn === near.pawn)).toBe(true);
    const s = pawnState(near.pawn);
    expect(s.alive).toBe(true);
    expect(flatDistance(s.position, near.post.points[0]!)).toBeLessThan(HOME_RADIUS);
    expect(near.deaths).toBeGreaterThanOrEqual(1);
    expect(sandbox.kills).toBeGreaterThanOrEqual(1);
  });

  it('the assault rifle damages a dummy without killing it at once', () => {
    const near = sandbox.dummies.find((d) => d.post.name === 'Near post')!;
    playerCmd = () => aimAt(pawnState(near.pawn).position, 0, weaponSlot('assault'));
    run(60);
    expect(pawnState(player).weapon).toBe('assault');
    playerCmd = () => aimAt(pawnState(near.pawn).position, Buttons.Fire);
    const events = run(12);
    playerCmd = () => ({ ...NULL_INPUT });
    const hits = events.filter((e) => e.type === 'damage' && e.target === near.pawn);
    expect(hits.length).toBeGreaterThan(0);
    expect(pawnState(near.pawn).health).toBeLessThan(100);
  });

  const modes: [WeaponId, 'primary' | 'alt'][] = SANDBOX_WEAPONS.flatMap((w) => [
    [w, 'primary'] as [WeaponId, 'primary'],
    [w, 'alt'] as [WeaponId, 'alt'],
  ]);

  it.each(modes)('%s %s fire shoots', (weapon, mode) => {
    const target = { ...PLAYER_START.position, x: PLAYER_START.position.x + 30, y: 1 };
    playerCmd = () => aimAt(target, 0, weaponSlot(weapon));
    run(90);
    expect(pawnState(player).weapon).toBe(weapon);
    const bit = mode === 'primary' ? Buttons.Fire : Buttons.AltFire;
    let n = 0;
    // Hold for a moment (rockets load while held) and release.
    playerCmd = () => aimAt(target, n++ < 20 ? bit : 0);
    const events = run(80);
    playerCmd = () => ({ ...NULL_INPUT });
    expect(
      events.some((e) => e.type === 'shotFired' && e.pawn === player && e.weapon === weapon),
      `${weapon} ${mode}`,
    ).toBe(true);
    // Still stocked afterwards.
    const ammo = world.options.weapons[weapon].ammo;
    if (ammo) expect(pawnState(player).ammo[weapon]).toBe(ammo.max);
  });

  it('places every post on the map', () => {
    expect(sandbox.dummies).toHaveLength(DUMMY_POSTS.length);
  });
});
