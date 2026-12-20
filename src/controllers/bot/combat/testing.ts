/**
 * Fixtures for the combat tests: pawns, memories and projectiles as plain
 * state, and a virtual firing range that runs `SkilledCombat` against a
 * moving target without a world. Not used at runtime.
 */
import { WEAPONS } from '../../../data/weapons';
import { Rng } from '../../../sim/rng';
import {
  Buttons,
  NO_ENTITY,
  type EntityState,
  type MineState,
  type PawnState,
  type ProjectileState,
  type Vec3,
  type WeaponId,
  type WorldState,
} from '../../../sim/types';
import { directionFromAngles, eyePosition } from '../../../sim/weapons/core';
import type { EnemyMemory } from '../perception';
import { skillProfile } from '../skill';
import { TARGET_RADIUS } from './aim';
import { STAND_STILL, SkilledCombat } from './skilledCombat';

export function fakePawn(
  id: number,
  position: Vec3,
  overrides: Partial<PawnState> = {},
): PawnState {
  return {
    id,
    kind: 'pawn',
    position: { ...position },
    playerId: `bot:${id}`,
    alive: true,
    health: 100,
    shield: 0,
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    grounded: true,
    crouching: false,
    weapon: 'assault',
    pendingWeapon: null,
    owned: ['teleporter', 'assault'],
    ammo: { assault: 100 },
    spawnProtectedUntil: 0,
    respawnAt: 0,
    guiding: NO_ENTITY,
    disc: NO_ENTITY,
    viewingDisc: false,
    zoom: 1,
    udamageUntil: 0,
    ...overrides,
  };
}

export function fakeMemory(pawn: PawnState, tick: number, sightedAt = 0): EnemyMemory {
  return {
    pawn: pawn.id,
    position: { ...pawn.position },
    velocity: { ...pawn.velocity },
    tick,
    visible: true,
    sightedAt,
    source: 'sight',
  };
}

export function fakeProjectile(
  id: number,
  owner: number,
  position: Vec3,
  velocity: Vec3,
): ProjectileState {
  return {
    id,
    kind: 'projectile',
    position: { ...position },
    projectileType: 'rocket',
    owner,
    velocity: { ...velocity },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    health: 0,
    guided: false,
    landed: false,
    disrupted: false,
    detonateAt: 0,
  };
}

export function fakeMine(id: number, owner: number, position: Vec3, armed = true): MineState {
  return { id, kind: 'mine', position: { ...position }, owner, armed };
}

export interface RangeOptions {
  skill: number;
  weapon: WeaponId;
  /** Target start, relative to the shooter at the origin. */
  target: Vec3;
  /** Target velocity; it bounces back inside ±`sweep` m of its start on x. */
  velocity?: Vec3;
  sweep?: number;
  seconds?: number;
  seed?: number;
  /** Overrides for the shooter's state (health, zoom, ...). */
  self?: Partial<PawnState>;
  /** Extra entities the behavior observes each tick (other pawns, mines). */
  extras?: readonly EntityState[];
}

export interface RangeResult {
  ticks: number;
  fireTicks: number;
  /** Fire ticks whose view ray passes within `TARGET_RADIUS` of the target center. */
  hitTicks: number;
  /** Ticks with a move request (a settled stance counts: it is a move of zero). */
  moveTicks: number;
  /** Ticks spent settled (standing still for a precision shot, P47). */
  stillTicks: number;
  /** Ticks with the alt-fire button down (scope toggles, mine detonation). */
  altTicks: number;
  dodges: number;
  jumps: number;
  firstFireTick: number;
  /** Fire button per tick, for press patterns. */
  fire: boolean[];
  behavior: SkilledCombat;
}

/** Run one bot against a target on a virtual range; the shooter never moves. */
export function fireAtRange(o: RangeOptions): RangeResult {
  const seconds = o.seconds ?? 6;
  const ticks = Math.round(seconds * 60);
  const sweep = o.sweep ?? 6;
  const vel = o.velocity ?? { x: 0, y: 0, z: 0 };
  const self = fakePawn(
    1,
    { x: 0, y: 0.9, z: 0 },
    {
      weapon: o.weapon,
      owned: ['teleporter', 'assault', o.weapon],
      ammo: { assault: 200, rocket: 30, sniper: 40, mines: 16, redeemer: 1 },
      ...o.self,
    },
  );
  const other = fakePawn(2, { x: o.target.x, y: o.target.y, z: o.target.z });
  other.velocity = { ...vel };
  const profile = skillProfile(o.skill);
  const rng = new Rng(o.seed ?? 7);
  const behavior = new SkilledCombat();
  const result: RangeResult = {
    ticks,
    fireTicks: 0,
    hitTicks: 0,
    moveTicks: 0,
    stillTicks: 0,
    altTicks: 0,
    dodges: 0,
    jumps: 0,
    firstFireTick: -1,
    fire: [],
    behavior,
  };
  for (let tick = 1; tick <= ticks; tick++) {
    if (o.extras) {
      behavior.observe({ entities: [self, other, ...o.extras] } as unknown as WorldState);
    }
    other.position.x += other.velocity.x / 60;
    other.position.y += other.velocity.y / 60;
    other.position.z += other.velocity.z / 60;
    if (Math.abs(other.position.x - o.target.x) > sweep) other.velocity.x = -other.velocity.x;
    const out = behavior.update({
      tick,
      self,
      target: fakeMemory(other, tick, 1),
      weapons: WEAPONS,
      profile,
      rng,
      canStep: () => true,
    });
    self.yaw = out.yaw;
    self.pitch = out.pitch;
    const fire = (out.buttons & Buttons.Fire) !== 0;
    result.fire.push(fire);
    if (out.move) result.moveTicks++;
    if (out.move === STAND_STILL) result.stillTicks++;
    if (out.buttons & Buttons.AltFire) result.altTicks++;
    if (
      out.buttons &
      (Buttons.DodgeLeft | Buttons.DodgeRight | Buttons.DodgeForward | Buttons.DodgeBack)
    )
      result.dodges++;
    if (out.buttons & Buttons.Jump) result.jumps++;
    if (!fire) continue;
    result.fireTicks++;
    if (result.firstFireTick < 0) result.firstFireTick = tick;
    if (rayHits(eyePosition(self), directionFromAngles(out.yaw, out.pitch), other.position)) {
      result.hitTicks++;
    }
  }
  return result;
}

/** Whether a ray passes within `TARGET_RADIUS` of `center` ahead of the origin. */
export function rayHits(origin: Vec3, dir: Vec3, center: Vec3): boolean {
  const ox = center.x - origin.x;
  const oy = center.y - origin.y;
  const oz = center.z - origin.z;
  const t = ox * dir.x + oy * dir.y + oz * dir.z;
  if (t <= 0) return false;
  const px = origin.x + dir.x * t;
  const py = origin.y + dir.y * t;
  const pz = origin.z + dir.z * t;
  return Math.hypot(center.x - px, center.y - py, center.z - pz) <= TARGET_RADIUS;
}
