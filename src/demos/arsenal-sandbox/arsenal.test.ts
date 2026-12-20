/**
 * P49 acceptance, headless: every weapon's primary and alt fire work from the
 * player's commands with no exceptions, and the What-to-check items happen in
 * the sim: a scoped sniper headshot on a dummy, mines arming and going off
 * under a strafer, a translocator throw, disc cam, teleport and telefrag, a
 * guided Redeemer that steers and detonates early, a warhead shot down, and
 * the sparring bot reaching for the M4 weapons on its own.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../nav';
import { DISC_HOLD_SECONDS } from '../../sim/weapons/translocator';
import { eyePosition, headshotHeight } from '../../sim/weapons/core';
import {
  Buttons,
  NULL_INPUT,
  TICK_RATE,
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
import { PLAYER_START, flatDistance, yawToward } from '../combat-sandbox/dummies';
import { setupArsenal, type Arsenal } from './arsenal';
import { ARSENAL_POSTS, ARSENAL_RULES, ARSENAL_WEAPONS, weaponSlot } from './config';

interface Rig {
  world: SimWorld;
  arsenal: Arsenal;
  player: PawnId;
  controllers: Controller[];
  cmd: (tick: number) => InputCommand;
  seq: number;
}

async function makeRig(withBot: boolean): Promise<Rig> {
  const world = await createWorld(worldOptions({ rules: ARSENAL_RULES, seed: 49 }));
  const player = world.addPlayer('local', { name: 'Player', isBot: false });
  const controllers: Controller[] = [];
  const arsenal = setupArsenal(world, {
    localPawn: player,
    addController: (c) => controllers.push(c),
    ...(withBot ? { nav: new NavMesh(bakeNavMesh(LAUNDRY_ROOM)) } : {}),
  });
  return { world, arsenal, player, controllers, cmd: () => ({ ...NULL_INPUT }), seq: 0 };
}

function run(rig: Rig, ticks: number): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const state = rig.world.getState();
    const inputs = new Map<PawnId, InputCommand>();
    for (const c of rig.controllers) inputs.set(c.pawnId, c.produce(rig.world.tick + 1, state));
    inputs.set(rig.player, { ...rig.cmd(rig.world.tick + 1), seq: ++rig.seq });
    const events = rig.world.step(inputs);
    rig.arsenal.tick(events, rig.world.getState());
    all.push(...events);
  }
  return all;
}

function pawnOf(rig: Rig, id: PawnId): PawnState {
  const e = rig.world.getEntity(id);
  if (e?.kind !== 'pawn') throw new Error(`no pawn ${id}`);
  return e;
}

/** Yaw and pitch from the player's eyes to `target`. */
function anglesTo(rig: Rig, target: Readonly<Vec3>): { yaw: number; pitch: number } {
  const eye = eyePosition(pawnOf(rig, rig.player));
  return {
    yaw: yawToward(eye, target),
    pitch: Math.atan2(target.y - eye.y, flatDistance(eye, target)),
  };
}

function aimAt(rig: Rig, target: Readonly<Vec3>, buttons = 0, weapon = 0): InputCommand {
  return { ...NULL_INPUT, ...anglesTo(rig, target), buttons, weapon };
}

/** Select `weapon` and wait until it is in hand. */
function equip(rig: Rig, weapon: WeaponId, look: () => InputCommand): void {
  rig.cmd = () => ({ ...look(), weapon: weaponSlot(weapon) });
  run(rig, 2);
  rig.cmd = look;
  for (let i = 0; i < 120 && pawnOf(rig, rig.player).weapon !== weapon; i++) run(rig, 1);
  run(rig, 10);
  expect(pawnOf(rig, rig.player).weapon).toBe(weapon);
}

/**
 * Hold `bit` (looking with `look`) until `done` sees the result, then let go.
 * The previous weapon's refire time carries across a switch, so the first
 * ticks of a press can be swallowed. Returns every event seen.
 */
function pressUntil(
  rig: Rig,
  look: () => InputCommand,
  bit: number,
  done: (e: SimEvent) => boolean,
  maxTicks = 3 * TICK_RATE,
): SimEvent[] {
  const all: SimEvent[] = [];
  let hit = false;
  rig.cmd = () => ({ ...look(), buttons: hit ? 0 : bit });
  for (let i = 0; i < maxTicks && !hit; i++) {
    const events = run(rig, 1);
    all.push(...events);
    hit = events.some(done);
  }
  all.push(...run(rig, 2));
  rig.cmd = look;
  return all;
}

/** A point across the open floor in front of the start, at chest height. */
const AHEAD: Vec3 = { x: PLAYER_START.position.x + 30, y: 1.2, z: PLAYER_START.position.z };

describe('arsenal sandbox, scripted player', () => {
  let rig: Rig;

  beforeAll(async () => {
    rig = await makeRig(false);
    run(rig, 120);
  });

  afterAll(() => {
    rig.arsenal.dispose();
    rig.world.dispose();
  });

  it('starts the player at the start with all eight weapons and full ammo', () => {
    const me = pawnOf(rig, rig.player);
    expect(me.alive).toBe(true);
    expect(flatDistance(me.position, PLAYER_START.position)).toBeLessThan(1);
    for (const w of ARSENAL_WEAPONS) {
      expect(me.owned).toContain(w);
      const ammo = rig.world.options.weapons[w].ammo;
      if (ammo) expect(me.ammo[w], w).toBe(ammo.max);
    }
    expect(rig.arsenal.dummies).toHaveLength(ARSENAL_POSTS.length);
    expect(rig.arsenal.bot).toBeNull();
  });

  it('scopes the sniper rifle and takes a dummy down with a headshot', () => {
    const dummy = rig.arsenal.dummies.find((d) => d.post.name === 'Sniper post')!;
    const head = (): Vec3 => {
      const s = pawnOf(rig, dummy.pawn);
      return { ...s.position, y: headshotHeight(s) + 0.12 };
    };
    expect(flatDistance(pawnOf(rig, rig.player).position, head())).toBeGreaterThan(50);
    equip(rig, 'sniper', () => aimAt(rig, head()));
    // Hold alt: snaps to 2× and keeps zooming in.
    rig.cmd = () => aimAt(rig, head(), Buttons.AltFire);
    run(rig, 40);
    rig.cmd = () => aimAt(rig, head());
    run(rig, 5);
    expect(pawnOf(rig, rig.player).zoom).toBeGreaterThan(2);
    const deathsBefore = dummy.deaths;
    const events = pressUntil(
      rig,
      () => aimAt(rig, head()),
      Buttons.Fire,
      (e) => e.type === 'hitscan',
    );
    events.push(...run(rig, 5));
    const hit = events.find((e) => e.type === 'hitscan' && e.pawn === rig.player);
    expect(hit).toMatchObject({ weapon: 'sniper', hitPawn: dummy.pawn, headshot: true });
    expect(events.some((e) => e.type === 'death' && e.victim === dummy.pawn)).toBe(true);
    expect(dummy.deaths).toBe(deathsBefore + 1);
    expect(rig.arsenal.stats.headshots).toBeGreaterThanOrEqual(1);
    // A second alt press drops the scope.
    let n = 0;
    rig.cmd = () => ({
      ...NULL_INPUT,
      yaw: PLAYER_START.yaw,
      buttons: n++ < 2 ? Buttons.AltFire : 0,
    });
    run(rig, 10);
    expect(pawnOf(rig, rig.player).zoom).toBe(1);
    rig.arsenal.refill();
  });

  it('lays a mine in a strafer lane; it arms and goes off under the strafer', () => {
    const strafer = rig.arsenal.dummies.find((d) => d.post.name === 'Slow strafer')!;
    // Stand beside the lane (x = 16, z −2..12) and lob a mine into its middle.
    rig.arsenal.teleporter.request(rig.player, {
      position: { x: 8, y: 0, z: 5 },
      yaw: -Math.PI / 2,
      pitch: 0,
    });
    const spot: Vec3 = { x: 15, y: 0, z: 5 };
    run(rig, 10);
    equip(rig, 'mines', () => aimAt(rig, spot));
    const thrown = pressUntil(
      rig,
      () => aimAt(rig, spot),
      Buttons.Fire,
      (e) => e.type === 'shotFired',
    );
    expect(thrown.some((e) => e.type === 'shotFired' && e.weapon === 'mines')).toBe(true);
    rig.cmd = () => ({ ...NULL_INPUT, yaw: -Math.PI / 2 });
    const mineOf = (): { armed: boolean; position: Vec3 } | undefined => {
      const m = rig.world.getState().entities.find((e) => e.kind === 'mine');
      return m?.kind === 'mine' ? m : undefined;
    };
    let armedSeen = false;
    let blast: SimEvent | undefined;
    for (let i = 0; i < 20 * TICK_RATE && !blast; i++) {
      const events = run(rig, 1);
      if (mineOf()?.armed) armedSeen = true;
      blast = events.find((e) => e.type === 'explosion' && e.damageType === 'mine');
    }
    expect(armedSeen).toBe(true);
    expect(blast).toBeDefined();
    expect(rig.arsenal.stats.mineBlasts).toBe(1);
    // The strafer set it off: the blast is in its lane, next to it.
    if (blast?.type === 'explosion') {
      expect(Math.abs(blast.position.x - 16)).toBeLessThan(6);
      expect(flatDistance(blast.position, pawnOf(rig, strafer.pawn).position)).toBeLessThan(6);
    }
  });

  it('alt fire detonates the deployed mines on command', () => {
    const spot: Vec3 = { x: 12, y: 0, z: -6 };
    pressUntil(
      rig,
      () => aimAt(rig, spot),
      Buttons.Fire,
      (e) => e.type === 'shotFired',
    );
    run(rig, 20);
    expect(rig.world.getState().entities.some((e) => e.kind === 'mine')).toBe(true);
    const blast = (e: SimEvent): boolean => e.type === 'explosion' && e.damageType === 'mine';
    const events = pressUntil(rig, () => aimAt(rig, spot), Buttons.AltFire, blast);
    expect(events.some(blast)).toBe(true);
    expect(events.filter(blast).length).toBe(1);
    expect(rig.world.getState().entities.some((e) => e.kind === 'mine')).toBe(false);
    rig.arsenal.refill();
  });

  it('throws the translocator, scouts from the disc cam, teleports and telefrags', () => {
    rig.arsenal.teleporter.request(rig.player, PLAYER_START);
    run(rig, 10);
    const spot: Vec3 = { x: PLAYER_START.position.x + 12, y: 0, z: PLAYER_START.position.z };
    equip(rig, 'teleporter', () => aimAt(rig, spot));
    pressUntil(
      rig,
      () => aimAt(rig, spot),
      Buttons.Fire,
      (e) => e.type === 'shotFired',
    );
    const me = (): PawnState => pawnOf(rig, rig.player);
    expect(me().disc).not.toBe(0);
    // Let it come to rest.
    rig.cmd = () => aimAt(rig, spot);
    run(rig, 3 * TICK_RATE);
    const disc = rig.world.getEntity(me().disc);
    expect(disc?.kind).toBe('projectile');
    if (disc?.kind !== 'projectile') return;
    expect(disc.landed).toBe(true);
    // Hold fire: the disc cam.
    rig.cmd = () => aimAt(rig, spot, Buttons.Fire);
    run(rig, Math.ceil(DISC_HOLD_SECONDS * TICK_RATE) + 5);
    expect(me().viewingDisc).toBe(true);
    // Stand a dummy on the disc, then teleport onto it from the cam.
    const victim = rig.arsenal.dummies.find((d) => d.post.name === 'Near post')!;
    rig.arsenal.teleporter.request(victim.pawn, {
      position: { ...disc.position, y: 0 },
      yaw: 0,
      pitch: 0,
    });
    run(rig, 3);
    rig.cmd = () => aimAt(rig, spot, Buttons.Fire | Buttons.AltFire);
    const events = run(rig, 3);
    rig.cmd = () => ({ ...NULL_INPUT, yaw: PLAYER_START.yaw });
    run(rig, 5);
    const tp = events.find((e) => e.type === 'teleport' && e.pawn === rig.player);
    expect(tp).toBeDefined();
    if (tp?.type !== 'teleport') return;
    expect(tp.telefragged).toBe(victim.pawn);
    expect(flatDistance(me().position, disc.position)).toBeLessThan(1.5);
    expect(
      events.some(
        (e) => e.type === 'death' && e.victim === victim.pawn && e.damageType === 'telefrag',
      ),
    ).toBe(true);
    expect(rig.arsenal.stats.teleports).toBeGreaterThanOrEqual(1);
    expect(rig.arsenal.stats.telefrags).toBe(1);
    expect(me().alive).toBe(true);
  });

  it('flies a guided Redeemer, steers it and detonates it early', () => {
    rig.arsenal.teleporter.request(rig.player, PLAYER_START);
    rig.arsenal.refill();
    run(rig, 10);
    const ahead = (): InputCommand => aimAt(rig, { ...AHEAD, y: 4 });
    equip(rig, 'redeemer', ahead);
    const launch = pressUntil(rig, ahead, Buttons.AltFire, (e) => e.type === 'guidanceStarted');
    expect(launch.some((e) => e.type === 'guidanceStarted' && e.pawn === rig.player)).toBe(true);
    expect(pawnOf(rig, rig.player).guiding).not.toBe(0);
    const warhead = (): { position: Vec3; velocity: Vec3 } => {
      const w = rig.world.getEntity(pawnOf(rig, rig.player).guiding);
      if (w?.kind !== 'projectile') throw new Error('no warhead');
      return w;
    };
    const startYaw = PLAYER_START.yaw;
    const heading = (): number => Math.atan2(-warhead().velocity.x, -warhead().velocity.z);
    const h0 = heading();
    // Steer left (positive yaw turns toward −Z from +X).
    rig.cmd = () => ({ ...NULL_INPUT, yaw: startYaw + 0.8, pitch: 0.05 });
    run(rig, TICK_RATE);
    const turned = heading() - h0;
    expect(turned).toBeGreaterThan(0.3);
    const flown = flatDistance(warhead().position, PLAYER_START.position);
    expect(flown).toBeGreaterThan(10);
    // Fire in flight: the warhead blows up where it is.
    const at = warhead().position;
    let n = 0;
    rig.cmd = () => ({ ...NULL_INPUT, yaw: startYaw + 0.8, buttons: n++ < 2 ? Buttons.Fire : 0 });
    const events = run(rig, 4);
    const blast = events.find((e) => e.type === 'explosion' && e.damageType === 'redeemer');
    expect(blast).toBeDefined();
    if (blast?.type === 'explosion') expect(flatDistance(blast.position, at)).toBeLessThan(2);
    expect(events.some((e) => e.type === 'guidanceEnded')).toBe(true);
    expect(rig.arsenal.stats.guidedFlights).toBe(1);
    expect(rig.arsenal.stats.guidedBlasts).toBe(1);
    rig.cmd = () => ({ ...NULL_INPUT, yaw: startYaw });
    run(rig, 3 * TICK_RATE);
  });

  it('shoots down a warhead in flight', () => {
    rig.arsenal.teleporter.request(rig.player, PLAYER_START);
    run(rig, 3 * TICK_RATE);
    rig.arsenal.giveAll();
    rig.arsenal.refill();
    const far: Vec3 = { x: 60, y: 6, z: PLAYER_START.position.z };
    equip(rig, 'redeemer', () => aimAt(rig, far));
    pressUntil(
      rig,
      () => aimAt(rig, far),
      Buttons.Fire,
      (e) => e.type === 'shotFired',
    );
    const warheadPos = (): Vec3 | null => {
      const w = rig.world
        .getState()
        .entities.find((e) => e.kind === 'projectile' && e.projectileType === 'redeemer');
      return w ? w.position : null;
    };
    expect(warheadPos()).not.toBeNull();
    // Switch to the shock rifle and track the warhead until it is gone.
    const track = (buttons: number): InputCommand => aimAt(rig, warheadPos() ?? far, buttons);
    rig.cmd = () => ({ ...track(0), weapon: weaponSlot('shock') });
    run(rig, 2);
    rig.cmd = () => track(0);
    run(rig, 25);
    let destroyed: SimEvent | undefined;
    for (let i = 0; i < 120 && !destroyed && warheadPos(); i++) {
      const events = run(rig, 1);
      rig.cmd = () => track(i % 2 === 0 ? Buttons.Fire : 0);
      destroyed = events.find((e) => e.type === 'projectileDestroyed');
    }
    expect(destroyed).toMatchObject({ byPawn: rig.player });
    expect(rig.arsenal.stats.shootDowns).toBeGreaterThanOrEqual(1);
    rig.cmd = () => ({ ...NULL_INPUT, yaw: PLAYER_START.yaw });
    run(rig, 30);
  });

  /** What each mode must produce besides "no exception". */
  const proof: Record<WeaponId, Record<'primary' | 'alt', string>> = {
    teleporter: { primary: 'disc thrown', alt: 'teleport' },
    assault: { primary: 'shot', alt: 'shot' },
    mines: { primary: 'shot', alt: 'mine blast' },
    rocket: { primary: 'shot', alt: 'shot' },
    sniper: { primary: 'shot', alt: 'zoom' },
    shock: { primary: 'shot', alt: 'shot' },
    shockScoped: { primary: 'shot', alt: 'zoom' },
    redeemer: { primary: 'shot', alt: 'guided' },
  };
  const modes = ARSENAL_WEAPONS.flatMap((w) =>
    (['primary', 'alt'] as const).map((m) => [w, m, proof[w][m]] as const),
  );

  it.each(modes)('%s %s fire works (%s)', (weapon, mode, expected) => {
    // Respawn if a blast got us, then stock up as the buttons would.
    rig.cmd = () => ({ ...NULL_INPUT, yaw: PLAYER_START.yaw });
    for (let i = 0; i < 5 * TICK_RATE && !pawnOf(rig, rig.player).alive; i++) run(rig, 1);
    rig.arsenal.teleporter.request(rig.player, PLAYER_START);
    run(rig, 5);
    rig.arsenal.giveAll();
    rig.arsenal.refill();
    const target = weapon === 'redeemer' ? { x: 60, y: 6, z: PLAYER_START.position.z } : AHEAD;
    equip(rig, weapon, () => aimAt(rig, target));
    const bit = mode === 'primary' ? Buttons.Fire : Buttons.AltFire;
    let n = 0;
    const hold = weapon === 'sniper' || weapon === 'shockScoped' || weapon === 'rocket' ? 20 : 2;
    rig.cmd = () => aimAt(rig, target, n++ < hold ? bit : 0);
    const events = run(rig, 40);
    const me = pawnOf(rig, rig.player);
    const mine = (e: SimEvent): boolean => 'pawn' in e && e.pawn === rig.player;
    switch (expected) {
      case 'shot':
        expect(events.some((e) => e.type === 'shotFired' && mine(e) && e.weapon === weapon)).toBe(
          true,
        );
        break;
      case 'disc thrown':
        expect(me.disc).not.toBe(0);
        break;
      case 'teleport':
        expect(events.some((e) => e.type === 'teleport' && mine(e))).toBe(true);
        break;
      case 'mine blast':
        expect(events.some((e) => e.type === 'explosion' && e.damageType === 'mine')).toBe(true);
        break;
      case 'zoom':
        expect(me.zoom).toBeGreaterThan(1);
        break;
      case 'guided':
        expect(events.some((e) => e.type === 'guidanceStarted' && mine(e))).toBe(true);
        break;
      default:
        throw new Error(expected);
    }
    // Let projectiles land, warheads blow up and scopes drop before the next mode.
    n = 0;
    const unzoom = me.zoom > 1 ? Buttons.AltFire : 0;
    rig.cmd = () => ({ ...NULL_INPUT, yaw: PLAYER_START.yaw, buttons: n++ < 2 ? unzoom : 0 });
    run(rig, weapon === 'redeemer' ? 6 * TICK_RATE : TICK_RATE);
  });
});

describe('arsenal sandbox, sparring bot', () => {
  let rig: Rig;

  beforeAll(async () => {
    rig = await makeRig(true);
  });

  afterAll(() => {
    rig.arsenal.dispose();
    rig.world.dispose();
  });

  const botShots = (): Map<WeaponId, number> =>
    new Map(rig.arsenal.stats.shots.get(rig.arsenal.bot!.pawn) ?? []);

  it('joins with the full arsenal and fights with it', () => {
    const bot = rig.arsenal.bot!;
    expect(rig.arsenal.botMode).toBe('all');
    run(rig, 2);
    const s = pawnOf(rig, bot.pawn);
    for (const w of ARSENAL_WEAPONS) expect(s.owned, w).toContain(w);
    // The player stands still at the start; the bot hunts it and the dummies.
    rig.cmd = () => ({ ...NULL_INPUT, yaw: PLAYER_START.yaw });
    run(rig, 60 * TICK_RATE);
    const total = [...botShots().values()].reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThan(0);
    expect(rig.arsenal.dummies.reduce((a, d) => a + d.deaths, 0)).toBeGreaterThan(0);
  });

  // Each focused loadout: the bot fires that M4 weapon on its own (P47 tactics).
  it.each(['sniper', 'shockScoped', 'mines', 'redeemer'] as const)(
    'uses the %s when that is its loadout',
    (mode) => {
      const bot = rig.arsenal.bot!;
      rig.arsenal.setBotMode(mode);
      const before = botShots().get(mode) ?? 0;
      rig.cmd = () => ({ ...NULL_INPUT, yaw: PLAYER_START.yaw });
      let fired = false;
      for (let i = 0; i < 120 && !fired; i++) {
        run(rig, TICK_RATE);
        fired = (botShots().get(mode) ?? 0) > before;
      }
      expect(pawnOf(rig, bot.pawn).owned).toContain(mode);
      expect(fired, `${mode}: ${JSON.stringify(Object.fromEntries(botShots()))}`).toBe(true);
    },
  );

  it('throws the translocator to escape when it is hurt and losing (XLOC loadout)', () => {
    const bot = rig.arsenal.bot!;
    rig.arsenal.setBotMode('teleporter');
    rig.cmd = () => ({ ...NULL_INPUT, yaw: PLAYER_START.yaw });
    run(rig, 5 * TICK_RATE);
    const live = (): PawnState => rig.world.weapons.host.pawn(bot.pawn)!;
    let escaped = false;
    // Up to three minutes. Whenever the bot comes within 45 m of the player,
    // it is wounded to 30 hp (standing in for your hits): low and outgunned,
    // it retreats, and a Skilled bot throws the disc away and teleports.
    for (let i = 0; i < 180 * TICK_RATE && !escaped; i++) {
      const b = live();
      const me = pawnOf(rig, rig.player);
      if (b.alive && me.alive && b.health >= 40 && flatDistance(b.position, me.position) < 45) {
        b.health = 30;
      }
      rig.cmd = () => aimAt(rig, pawnOf(rig, bot.pawn).position);
      const events = run(rig, 1);
      escaped = events.some((e) => e.type === 'teleport' && e.pawn === bot.pawn);
    }
    expect(escaped).toBe(true);
  }, 60_000);

  it('holds still and holds fire while off', () => {
    const bot = rig.arsenal.bot!;
    rig.cmd = () => ({ ...NULL_INPUT, yaw: PLAYER_START.yaw });
    rig.arsenal.setBotMode('off');
    run(rig, 30);
    const total = (): number => [...botShots().values()].reduce((a, b) => a + b, 0);
    const before = pawnOf(rig, bot.pawn).position;
    const shots = total();
    run(rig, 3 * TICK_RATE);
    expect(total()).toBe(shots);
    if (pawnOf(rig, bot.pawn).alive) {
      expect(flatDistance(pawnOf(rig, bot.pawn).position, before)).toBeLessThan(1);
    }
    rig.arsenal.setBotMode('all');
    run(rig, 2);
    expect(pawnOf(rig, bot.pawn).owned.length).toBe(ARSENAL_WEAPONS.length);
  });
});
