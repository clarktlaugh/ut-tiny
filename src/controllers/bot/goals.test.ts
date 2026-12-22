import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../data/weapons';
import {
  NO_ENTITY,
  TICK_RATE,
  type EntityState,
  type MineState,
  type PawnState,
  type PickupState,
  type Vec3,
  type WorldState,
} from '../../sim/types';
import {
  AT_FEET_DISTANCE,
  AT_FEET_SCORE,
  HUNT_SECONDS,
  MINE_SKILL,
  MINE_SPACING,
  REARM_SCORE,
  REDEEMER_NEAR_DISTANCE,
  UPGRADE_BONUS,
  canLayMines,
  chooseGoal,
  combatWeapon,
  isUpgrade,
  mineSpots,
  pickupPriority,
  pickupValue,
  ratePickups,
  sameGoal,
  scoreGoals,
  type GoalContext,
} from './goals';
import { RouteCostField, walkDistance, type RouteCostMesh } from './math';
import type { EnemyHint, EnemyMemory } from './perception';
import { skillProfile } from './skill';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

function pawn(id: number, position: Vec3, extra: Partial<PawnState> = {}): PawnState {
  return {
    id,
    kind: 'pawn',
    playerId: `p${id}`,
    alive: true,
    health: 100,
    shield: 0,
    position,
    velocity: v(0, 0, 0),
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
    ...extra,
  };
}

function pickup(
  id: number,
  type: PickupState['type'],
  position: Vec3,
  extra: Partial<PickupState> = {},
): PickupState {
  return {
    id,
    kind: 'pickup',
    placementIndex: id,
    type,
    position,
    available: true,
    respawnAt: 0,
    takenBy: [],
    ...extra,
  };
}

function ctx(
  self: PawnState,
  entities: EntityState[],
  extra: Partial<GoalContext> = {},
): GoalContext {
  const state: WorldState = {
    tick: 600,
    time: 10,
    rngState: 0,
    entities: [self, ...entities],
    match: { phase: 'playing', fragLimit: 0, timeLimit: 0, elapsed: 10, scores: [], winner: null },
  };
  return {
    tick: 600,
    self,
    state,
    senses: {
      canSee: () => true,
      canTake: (p, pk) => {
        if (!pk.available) return false;
        if (pk.type === 'healthPack') return p.health < 100;
        if (pk.type === 'weapon' && pk.weapon) return !p.owned.includes(pk.weapon);
        return true;
      },
    },
    weapons: WEAPONS,
    profile: skillProfile(2),
    target: null,
    targetConfidence: 0,
    visited: new Map(),
    isBlacklisted: () => false,
    ...extra,
  };
}

describe('pickup valuation', () => {
  const me = pawn(1, v(0, 0.9, 0));

  it('values health by deficit and a better weapon by its priority', () => {
    expect(pickupValue(me, pickup(2, 'healthPack', v(5, 1, 0)), WEAPONS)).toBe(0);
    expect(
      pickupValue({ ...me, health: 40 }, pickup(2, 'healthPack', v(5, 1, 0)), WEAPONS),
    ).toBeCloseTo(0.6);
    const rocket = pickup(3, 'weapon', v(5, 1, 0), { weapon: 'rocket' });
    const shock = pickup(4, 'weapon', v(5, 1, 0), { weapon: 'shock' });
    expect(pickupValue(me, shock, WEAPONS)).toBeGreaterThan(pickupValue(me, rocket, WEAPONS));
    expect(
      pickupValue({ ...me, owned: ['assault', 'rocket'] }, rocket, WEAPONS),
    ).toBeLessThanOrEqual(0.3);
  });

  it('discounts far and recently visited pickups and skips what cannot be taken', () => {
    const near = pickup(2, 'shieldPack', v(5, 1, 0));
    const far = pickup(3, 'shieldPack', v(60, 1, 0));
    const full = pickup(4, 'healthPack', v(2, 1, 0));
    const c = ctx(me, [near, far, full]);
    const rated = ratePickups(c);
    expect(rated.map((o) => o.pickup.id)).toEqual([2, 3]);
    const visited = ratePickups({ ...c, visited: new Map([[2, 600 - TICK_RATE]]) });
    expect(visited[0]!.pickup.id).toBe(3);
  });

  it('plans around a respawn timer only with pickup timing skill', () => {
    const soon = pickup(2, 'shieldPack', v(5, 1, 0), { available: false, respawnAt: 600 + 60 });
    expect(ratePickups(ctx(me, [soon]))).toHaveLength(0);
    expect(ratePickups(ctx(me, [soon], { profile: skillProfile(5) }))).toHaveLength(1);
  });

  it('skips unreachable pickups when a reachability test is given', () => {
    const p = pickup(2, 'shieldPack', v(5, 1, 0));
    expect(ratePickups(ctx(me, [p], { canReach: () => false }))).toHaveLength(0);
  });
});

describe('goal selection', () => {
  const me = pawn(1, v(0, 0.9, 0));
  const memory = (visible: boolean): EnemyMemory => ({
    pawn: 2,
    position: v(0, 0.9, -15),
    velocity: v(0, 0, 0),
    tick: 600,
    visible,
    sightedAt: 500,
    source: 'sight',
  });

  it('heads for the best pickup when nothing else matters', () => {
    const g = chooseGoal(ctx(me, [pickup(2, 'shieldPack', v(5, 1, 0))]), null);
    expect(['roam', 'getShield']).toContain(g?.kind);
    expect(g?.pickup).toBe(2);
    const vial = pickup(3, 'healthVial', v(5, 1, 0));
    const roam = chooseGoal(ctx({ ...me, shield: 150 }, [vial]), null);
    expect(roam?.kind).toBe('roam');
    expect(roam?.pickup).toBe(3);
  });

  it('wants health when hurt and a weapon when it only has the spawn loadout', () => {
    const hurt = { ...me, health: 10 };
    const pack = pickup(2, 'healthPack', v(10, 1, 0));
    const shock = pickup(3, 'weapon', v(10, 1, 0), { weapon: 'shock' });
    expect(chooseGoal(ctx(hurt, [pack, shock]), null)?.kind).toBe('getHealth');
    expect(chooseGoal(ctx(me, [pack, shock]), null)?.kind).toBe('getWeapon');
  });

  it('attacks a visible enemy, hunts a remembered one, retreats when hurt and weaker', () => {
    const enemy = pawn(2, v(0, 0.9, -15), {
      shield: 150,
      owned: ['assault', 'shock'],
      ammo: { shock: 20 },
    });
    const pack = pickup(3, 'healthPack', v(10, 1, 0));
    const attack = chooseGoal(
      ctx(me, [enemy, pack], { target: memory(true), targetConfidence: 1 }),
      null,
    );
    expect(attack?.kind).toBe('attack');
    const hunt = chooseGoal(
      ctx(me, [enemy, pack], { target: memory(false), targetConfidence: 0.8 }),
      null,
    );
    expect(hunt?.kind).toBe('hunt');
    const hurt = { ...me, health: 25 };
    const retreat = chooseGoal(
      ctx(hurt, [enemy, pack], { target: memory(true), targetConfidence: 1 }),
      null,
    );
    expect(retreat?.kind).toBe('retreat');
    expect(retreat?.pickup).toBe(3);
  });

  it('breaks off to rearm when every weapon with damage is out of ammo (P56)', () => {
    // The translocator never runs dry but cannot hurt anyone: an empty
    // assault rifle leaves the bot unarmed, so it neither attacks nor hunts.
    const empty = { ...me, weapon: 'teleporter' as const, ammo: { assault: 0 } };
    expect(combatWeapon(me, WEAPONS)).toBe('assault');
    expect(combatWeapon(empty, WEAPONS)).toBeNull();
    const enemy = pawn(2, v(0, 0.9, -15));
    const ammo = pickup(3, 'ammo', v(40, 1, 0), { weapon: 'assault' });
    const rocket = pickup(4, 'weapon', v(-45, 1, 0), { weapon: 'rocket' });
    const vial = pickup(5, 'healthVial', v(3, 1, 0));
    const seen = { target: memory(true), targetConfidence: 1 };
    // Armed, the same scene is a fight.
    expect(chooseGoal(ctx(me, [enemy, ammo, vial], seen), null)?.kind).toBe('attack');

    const goals = scoreGoals(ctx(empty, [enemy, ammo, vial], seen));
    expect(goals.map((g) => g.kind)).not.toContain('attack');
    expect(goals[0]?.kind).toBe('getAmmo');
    expect(goals[0]?.pickup).toBe(3);
    expect(goals[0]!.score).toBeGreaterThanOrEqual(REARM_SCORE);
    // Even against a hurt enemy, while the bot itself is hurt, and while
    // keeping an attack goal it had a moment ago.
    const was = { kind: 'attack' as const, score: 1, enemy: 2, position: enemy.position };
    const hurt = { ...empty, health: 30 };
    const rearm = chooseGoal(ctx(hurt, [enemy, ammo, vial], seen), was);
    expect(rearm?.kind).toBe('getAmmo');
    // A weapon pickup does as well as ammo; no hunting while unarmed either.
    const weaponGoal = chooseGoal(
      ctx(empty, [enemy, rocket, vial], { target: memory(false), targetConfidence: 0.8 }),
      null,
    );
    expect(weaponGoal?.kind).toBe('getWeapon');
    expect(weaponGoal?.pickup).toBe(4);
    // Not the translocator pickup, though: it would not make the bot armed.
    const disc = pickup(6, 'weapon', v(5, 1, 0), { weapon: 'teleporter' });
    const bare = { ...empty, owned: ['assault' as const] };
    expect(pickupValue(bare, disc, WEAPONS)).toBeLessThan(REARM_SCORE);
  });

  it('grabs a nearby weapon upgrade even with an enemy in view (P56)', () => {
    const enemy = pawn(2, v(0, 0.9, -15));
    const shock = pickup(3, 'weapon', v(6, 1, 0), { weapon: 'shock' });
    const seen = { target: memory(true), targetConfidence: 1 };
    expect(isUpgrade(me, 'assault', shock, WEAPONS)).toBe(true);
    expect(
      isUpgrade(me, 'rocket', pickup(4, 'weapon', v(6, 1, 0), { weapon: 'mines' }), WEAPONS),
    ).toBe(false);
    expect(
      isUpgrade(me, null, pickup(5, 'weapon', v(6, 1, 0), { weapon: 'teleporter' }), WEAPONS),
    ).toBe(false);
    expect(chooseGoal(ctx(me, [enemy, shock], seen), null)?.kind).toBe('getWeapon');
    // Far away it is not worth leaving the fight for.
    const far = pickup(3, 'weapon', v(90, 1, 0), { weapon: 'shock' });
    expect(chooseGoal(ctx(me, [enemy, far], seen), null)?.kind).toBe('attack');
    // Already carrying something better: no bonus.
    const armed = { ...me, owned: [...me.owned, 'shockScoped' as const] };
    const goal = scoreGoals(ctx(armed, [enemy, shock], seen)).find((g) => g.kind === 'getWeapon');
    expect(goal?.score ?? 0).toBeLessThan(UPGRADE_BONUS / 2);
  });

  it('camps the Redeemer only at Adept and above', () => {
    const redeemer = pickup(2, 'weapon', v(10, 1, 0), {
      weapon: 'redeemer',
      available: false,
      respawnAt: 600 + 5 * TICK_RATE,
    });
    const kinds = (skill: number): string[] =>
      scoreGoals(ctx(me, [redeemer], { profile: skillProfile(skill) })).map((g) => g.kind);
    expect(kinds(2)).not.toContain('campRedeemer');
    expect(kinds(4)).toContain('campRedeemer');
  });

  it('keeps the current goal unless another clearly beats it', () => {
    const a = pickup(2, 'shieldPack', v(8, 1, 0));
    const b = pickup(3, 'shieldPack', v(9, 1, 0));
    const c = ctx(me, [a, b]);
    const first = chooseGoal(c, null);
    expect(first?.pickup).toBe(2);
    const current = { ...first!, pickup: 3, position: b.position };
    expect(chooseGoal(c, current)?.pickup).toBe(3);
    expect(chooseGoal(c, current, 0)?.pickup).toBe(2);
  });

  it('respects zero weights', () => {
    const enemy = pawn(2, v(0, 0.9, -15));
    const g = chooseGoal(
      ctx(me, [enemy], { target: memory(true), targetConfidence: 1, weights: { attack: 0 } }),
      null,
    );
    expect(g?.kind).not.toBe('attack');
  });

  const hintAt = (ageSeconds: number, extra: Partial<EnemyHint> = {}): EnemyHint => ({
    pawn: 2,
    position: v(-40, 0.9, 0),
    velocity: v(0, 0, 0),
    tick: 600 - Math.round(ageSeconds * TICK_RATE),
    source: 'sight',
    searched: false,
    ...extra,
  });

  it('hunts a hint after the memory faded, harder right after a sighting', () => {
    const enemy = pawn(2, v(-40, 0.9, 0));
    const vial = pickup(3, 'healthVial', v(5, 1, 0));
    const hunt = (h: EnemyHint): number | undefined =>
      scoreGoals(ctx(me, [enemy, vial], { hint: h })).find((g) => g.kind === 'hunt')?.score;
    const fresh = hunt(hintAt(1));
    const old = hunt(hintAt(8));
    expect(chooseGoal(ctx(me, [enemy, vial], { hint: hintAt(1) }), null)?.kind).toBe('hunt');
    expect(fresh).toBeGreaterThan(old!);
    expect(hunt(hintAt(8, { source: 'sound' }))).toBeCloseTo(old!, 5);
    expect(hunt(hintAt(1, { source: 'sound' }))).toBeLessThan(fresh!);
    expect(hunt(hintAt(HUNT_SECONDS + 1))).toBeUndefined();
    expect(hunt(hintAt(1, { searched: true }))).toBeUndefined();
    const goal = chooseGoal(ctx(me, [enemy, vial], { hint: hintAt(1) }), null);
    expect(goal?.enemy).toBe(2);
    expect(goal?.position).toEqual(v(-40, 0.9, 0));
  });

  it('roams toward pickups near a fresh hint', () => {
    const toward = pickup(3, 'healthVial', v(-30, 1, 0));
    const away = pickup(4, 'healthVial', v(20, 1, 0));
    const roam = (h: EnemyHint | null) =>
      scoreGoals(ctx({ ...me, shield: 150 }, [toward, away], { hint: h })).find(
        (g) => g.kind === 'roam',
      )?.pickup;
    expect(roam(null)).toBe(4);
    expect(roam(hintAt(20, { searched: true }))).toBe(3);
    expect(roam(hintAt(40))).toBe(4);
  });
});

describe('mine laying goal (P47)', () => {
  const miner = pawn(1, v(0, 0.9, 0), {
    owned: ['teleporter', 'assault', 'mines'],
    ammo: { assault: 100, mines: 8 },
  });
  const mine = (id: number, position: Vec3, owner = 1, armed = true): MineState => ({
    id,
    kind: 'mine',
    position,
    owner,
    armed,
  });
  const shield = pickup(2, 'superShield', v(20, 1, 0));
  const vial = pickup(3, 'healthVial', v(-5, 1, 0));
  const skilled = { profile: skillProfile(MINE_SKILL) };

  it('wants to mine a valuable pickup from Skilled, with mines and ammo, nobody in sight', () => {
    expect(canLayMines(ctx(miner, [shield], skilled))).toBe(true);
    expect(canLayMines(ctx(miner, [shield], { profile: skillProfile(MINE_SKILL - 1) }))).toBe(
      false,
    );
    const unarmed = { ...miner, owned: ['teleporter', 'assault'] as const };
    expect(canLayMines(ctx({ ...unarmed, owned: [...unarmed.owned] }, [shield], skilled))).toBe(
      false,
    );
    expect(canLayMines(ctx({ ...miner, ammo: { mines: 0 } }, [shield], skilled))).toBe(false);
    const seen: EnemyMemory = {
      pawn: 2,
      position: v(0, 0.9, -15),
      velocity: v(0, 0, 0),
      tick: 600,
      visible: true,
      sightedAt: 500,
      source: 'sight',
    };
    expect(
      canLayMines(ctx(miner, [shield], { ...skilled, target: seen, targetConfidence: 1 })),
    ).toBe(false);
    // Four live mines out: nothing more to lay.
    const four = [1, 2, 3, 4].map((i) => mine(10 + i, v(40 + i, 0, 40)));
    expect(canLayMines(ctx(miner, [shield, ...four], skilled))).toBe(false);
    expect(mineSpots(ctx(miner, [shield, ...four], skilled))).toHaveLength(0);
  });

  it('rates pickup approaches by value and distance, skipping mined and unreachable ones', () => {
    const pack = pickup(4, 'healthPack', v(10, 1, 0));
    const spots = mineSpots(ctx(miner, [shield, vial, pack], skilled));
    // Vials are not worth a mine; the super shield is worth the extra walk over the pack.
    expect(spots.map((s) => s.pickup.id)).toEqual([2, 4]);
    expect(spots[0]!.position).toEqual(shield.position);
    expect(spots[0]!.value).toBeGreaterThan(spots[1]!.value);
    // Of two alike, the nearer comes first.
    const nearPack = pickup(6, 'healthPack', v(3, 1, 0));
    expect(mineSpots(ctx(miner, [pack, nearPack], skilled)).map((s) => s.pickup.id)).toEqual([
      6, 4,
    ]);
    const mined = mineSpots(
      ctx(miner, [shield, pack, mine(20, v(10 - (MINE_SPACING - 1), 0, 0))], skilled),
    );
    expect(mined.map((s) => s.pickup.id)).toEqual([2]);
    const theirs = mineSpots(ctx(miner, [shield, pack, mine(20, v(10, 0, 0), 2)], skilled));
    expect(theirs.map((s) => s.pickup.id)).toEqual([2, 4]);
    expect(mineSpots(ctx(miner, [shield, pack], { ...skilled, canReach: () => false }))).toEqual(
      [],
    );
  });

  it('prefers a spot near a fresh hint of an enemy', () => {
    const far = pickup(4, 'healthPack', v(15, 1, 0));
    const near = pickup(5, 'healthPack', v(-25, 1, 0));
    const hint: EnemyHint = {
      pawn: 2,
      position: v(-30, 0.9, 0),
      velocity: v(0, 0, 0),
      tick: 600 - 2 * TICK_RATE,
      source: 'sight',
      searched: true,
    };
    const cold = mineSpots(ctx(miner, [far, near], skilled));
    expect(cold[0]!.pickup.id).toBe(4);
    const warm = mineSpots(ctx(miner, [far, near], { ...skilled, hint }));
    expect(warm[0]!.pickup.id).toBe(5);
  });

  it('becomes the goal when it outscores roaming, and holds its spot', () => {
    // Full health and shield: nothing to pick up, so roaming only has its floor.
    const pack = pickup(4, 'healthPack', v(10, 1, 0));
    const nearShield = pickup(5, 'superShield', v(15, 1, 0));
    const c = ctx({ ...miner, shield: 150 }, [pack, nearShield], skilled);
    const goal = chooseGoal(c, null);
    expect(goal?.kind).toBe('layMines');
    expect(goal?.position).toEqual(nearShield.position);
    expect(goal?.pickup).toBeUndefined();
    const elsewhere = { ...goal!, position: pack.position };
    expect(sameGoal(goal!, elsewhere)).toBe(false);
    expect(sameGoal(goal!, { ...goal! })).toBe(true);
    // The spot being walked to stays a candidate even when another now rates higher.
    const kinds = scoreGoals(c, elsewhere).filter((g) => g.kind === 'layMines');
    expect(kinds.map((g) => g.position)).toContainEqual(pack.position);
    expect(chooseGoal(c, elsewhere)?.position).toEqual(pack.position);
    // Never for a Novice, never with a zero weight.
    expect(chooseGoal(ctx(miner, [pack], { profile: skillProfile(0) }), null)?.kind).not.toBe(
      'layMines',
    );
    expect(
      chooseGoal(ctx(miner, [pack], { ...skilled, weights: { layMines: 0 } }), null)?.kind,
    ).not.toBe('layMines');
  });
});

describe('route-length estimate (P78)', () => {
  // Two walking regions: the floor (y 0) and a ledge (y 20) reached only by a
  // pad from the floor's far end; a drop link comes back down.
  const nodes: Vec3[] = [v(0, 0, 0), v(40, 0, 0), v(40, 20, 10), v(0, 20, 10), v(10, 0, 0)];
  const mesh: RouteCostMesh = {
    data: {
      region: [0, 0, 1, 1, 0],
      links: [
        { index: 0, kind: 'pad', from: 1, to: 2, cost: 30 },
        { index: 1, kind: 'drop', from: 3, to: 4, cost: 25 },
      ],
    },
    nearest: (p) => {
      let best = -1;
      let bestD = Infinity;
      nodes.forEach((n, i) => {
        const d = Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z);
        if (d < bestD && d < 3) {
          bestD = d;
          best = i;
        }
      });
      return best;
    },
    position: (i) => ({ ...nodes[i]! }),
  };

  it('walks inside a region and goes through the links between regions', () => {
    const field = new RouteCostField(mesh, v(0, 0, 0));
    expect(field.to(v(10, 0, 0))).toBeCloseTo(10);
    // Floor to the pad (40), the pad (30), then along the ledge (40).
    expect(field.to(v(0, 20, 10))).toBeCloseTo(40 + 30 + 40);
    expect(field.to(v(0, 20, 10))).toBeGreaterThan(walkDistance(v(0, 0, 0), v(0, 20, 10)));
    // Off the mesh.
    expect(field.to(v(100, 0, 100))).toBe(Infinity);
  });

  it('only uses the links the filter allows', () => {
    const noPads = new RouteCostField(mesh, v(0, 0, 0), (_i, kind) => kind !== 'pad');
    expect(noPads.to(v(0, 20, 10))).toBe(Infinity);
    const down = new RouteCostField(mesh, v(0, 20, 10), (_i, kind) => kind !== 'pad');
    expect(down.to(v(0, 0, 0))).toBeCloseTo(25 + 10);
  });
});

describe('route scoring, pickups at the feet and precision weapons (P78)', () => {
  const me = pawn(1, v(0, 0.9, 0));

  it('rates pickups by the route estimate when the context has one', () => {
    const near = pickup(2, 'shieldPack', v(5, 1, 0));
    const ledge = pickup(3, 'shieldPack', v(8, 1, 0));
    const route = (p: Readonly<Vec3>): number => (p.x === 8 ? 120 : p.x);
    const rated = ratePickups(ctx(me, [near, ledge], { routeDistance: route }));
    expect(rated.map((o) => [o.pickup.id, o.distance])).toEqual([
      [2, 5],
      [3, 120],
    ]);
    const blocked = ratePickups(ctx(me, [near, ledge], { routeDistance: () => Infinity }));
    expect(blocked).toHaveLength(0);
  });

  it('a wanted pickup at the feet beats roaming toward a better one', () => {
    const vial = pickup(2, 'healthVial', v(1, 1, 0));
    const udamage = pickup(3, 'udamage', v(20, 1, 0));
    const c = ctx({ ...me, health: 90 }, [vial, udamage]);
    const goals = scoreGoals(c);
    const roam = goals.find((g) => g.kind === 'roam');
    const take = goals.find((g) => g.kind === 'getHealth' && g.pickup === 2);
    expect(roam?.pickup).toBe(3);
    expect(take?.score).toBeGreaterThanOrEqual(AT_FEET_SCORE);
    expect(take!.score).toBeGreaterThan(roam!.score);
    expect(chooseGoal(c, null)?.pickup).toBe(2);
    // A step beyond the feet it is an ordinary pickup again.
    const away = pickup(2, 'healthVial', v(AT_FEET_DISTANCE + 2, 1, 0));
    expect(chooseGoal(ctx({ ...me, health: 90 }, [away, udamage]), null)?.kind).toBe('roam');
  });

  it('a little-wanted weapon at the feet still beats roaming', () => {
    // Armed with the shock, the mines rate 0.1: far below roaming to the
    // damage amplifier, but they are right here.
    const armed = { ...me, owned: [...me.owned, 'shock' as const], ammo: { shock: 20 } };
    const mines = pickup(2, 'weapon', v(1, 1, 0), { weapon: 'mines' });
    const udamage = pickup(3, 'udamage', v(15, 1, 0));
    const goal = chooseGoal(ctx(armed, [mines, udamage]), null);
    expect(goal?.kind).toBe('getWeapon');
    expect(goal?.pickup).toBe(2);
  });

  it('a camping-skill bot values the Redeemer close by like one at its feet', () => {
    // With getWeapon weighted down, only the floor can lift the Redeemer.
    const redeemer = pickup(2, 'weapon', v(REDEEMER_NEAR_DISTANCE - 2, 1, 0), {
      weapon: 'redeemer',
    });
    const score = (skill: number): number =>
      scoreGoals(
        ctx(me, [redeemer], { profile: skillProfile(skill), weights: { getWeapon: 0.1 } }),
      ).find((g) => g.kind === 'getWeapon')?.score ?? 0;
    expect(score(4)).toBeGreaterThanOrEqual(AT_FEET_SCORE);
    expect(score(3)).toBeLessThan(AT_FEET_SCORE);
    const respawning = { ...redeemer, available: false, respawnAt: 600 + TICK_RATE };
    const camp = scoreGoals(
      ctx(me, [respawning], { profile: skillProfile(4), weights: { getWeapon: 0.1 } }),
    ).find((g) => g.kind === 'getWeapon');
    expect(camp?.score ?? 0).toBeLessThan(AT_FEET_SCORE);
  });

  it('rates precision weapons lower below the M4 tactics level', () => {
    expect(pickupPriority('shockScoped', WEAPONS)).toBe(WEAPONS.shockScoped.priority);
    expect(pickupPriority('shockScoped', WEAPONS, 0)).toBeLessThan(WEAPONS.shock.priority);
    expect(pickupPriority('sniper', WEAPONS, 2)).toBeLessThan(WEAPONS.sniper.priority);
    expect(pickupPriority('shockScoped', WEAPONS, 3)).toBe(WEAPONS.shockScoped.priority);
    expect(pickupPriority('rocket', WEAPONS, 0)).toBe(WEAPONS.rocket.priority);
    const scoped = pickup(2, 'weapon', v(5, 1, 0), { weapon: 'shockScoped' });
    const shock = pickup(3, 'weapon', v(5, 1, 0), { weapon: 'shock' });
    expect(pickupValue(me, scoped, WEAPONS, 0)).toBeLessThan(pickupValue(me, shock, WEAPONS, 0));
    expect(pickupValue(me, scoped, WEAPONS, 4)).toBeGreaterThan(pickupValue(me, shock, WEAPONS, 4));
    const withShock = { ...me, owned: [...me.owned, 'shock' as const], ammo: { shock: 20 } };
    expect(isUpgrade(withShock, 'shock', scoped, WEAPONS, 0)).toBe(false);
    expect(isUpgrade(withShock, 'shock', scoped, WEAPONS, 4)).toBe(true);
  });
});
