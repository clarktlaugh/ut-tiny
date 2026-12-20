/**
 * Utility goal selection (docs/DESIGN.md §9). Every candidate goal gets a
 * score; the controller re-evaluates them every 0.25 s and keeps the current
 * goal unless another beats it by a margin (hysteresis).
 *
 * | Goal          | Scored by                                                   |
 * |---------------|-------------------------------------------------------------|
 * | Attack        | visible enemy, own health/weapon strength vs theirs         |
 * | Hunt          | recent memory of an enemy, not visible                      |
 * | Get weapon    | lack of a good weapon, distance; upgrades; urgent unarmed   |
 * | Get health    | health deficit, distance                                    |
 * | Get shield    | shield deficit, distance                                    |
 * | Get ammo      | low ammo on the preferred weapon; urgent unarmed            |
 * | Camp Redeemer | Redeemer about to respawn, skill ≥ Adept                    |
 * | Roam          | default: high-value pickups weighted by distance and visits |
 * | Retreat       | low health and a stronger enemy                             |
 * | Lay mines     | mines in hand, a valuable pickup's approach not yet mined   |
 *
 * P47: `layMines` sends a Skilled or better bot carrying mines to the
 * approach of a valuable pickup it has not mined yet (the chokepoints of this
 * map are the shelves, rims and alcoves the pickups sit in), preferring spots
 * near a fresh hint of an enemy; `CombatBotController` throws the mines once
 * it stands there. The goal disappears by itself once one of the bot's own
 * mines lies within `MINE_SPACING` of the spot.
 *
 * P56: "armed" means holding ammo for a weapon that deals damage
 * (`combatWeapon`). An unarmed bot neither attacks nor hunts, and its weapon
 * and ammo goals jump above everything else (`REARM_SCORE`).
 *
 * P35: hunting also runs on the perception hint (last seen or heard, up to
 * `HUNT_SECONDS` old) after the short memory has faded, scoring higher just
 * after a sighting; roaming prefers pickups near the hint so bots drift
 * toward the fight instead of away from it.
 */
import type { WeaponTable } from '../../sim/inventory';
import { ammoOf, hasAmmo, owns } from '../../sim/inventory';
import {
  PAWN_STATS,
  TICK_RATE,
  type EntityId,
  type MineState,
  type PawnId,
  type PawnState,
  type PickupState,
  type Tick,
  type Vec3,
  type WeaponId,
  type WorldState,
} from '../../sim/types';
import { DEFAULT_MAX_MINES } from '../../sim/weapons/mines';
import { distance, travelDistance } from './math';
import type { EnemyHint, EnemyMemory } from './perception';
import type { SkillProfile } from './skill';
import type { BotSenses } from './types';

export type GoalKind =
  | 'attack'
  | 'hunt'
  | 'getWeapon'
  | 'getHealth'
  | 'getShield'
  | 'getAmmo'
  | 'campRedeemer'
  | 'roam'
  | 'retreat'
  | 'layMines';

export interface BotGoal {
  kind: GoalKind;
  score: number;
  /** Enemy pawn for attack / hunt / retreat. */
  enemy?: PawnId;
  /** Pickup entity for pickup goals and roaming. */
  pickup?: EntityId;
  /** Feet-level destination, or null when the goal has nowhere to go. */
  position: Vec3 | null;
}

/** Multipliers per goal kind; zero disables a goal. */
export type GoalWeights = Record<GoalKind, number>;

export const DEFAULT_GOAL_WEIGHTS: Readonly<GoalWeights> = Object.freeze({
  attack: 1,
  hunt: 0.6,
  getWeapon: 0.9,
  getHealth: 1,
  getShield: 0.9,
  getAmmo: 0.7,
  campRedeemer: 0.8,
  roam: 0.6,
  retreat: 1,
  layMines: 0.8,
});

/** Score bonus for keeping the current goal. */
export const GOAL_HYSTERESIS = 0.12;
/** A pickup visited this recently is worth less (seconds). */
export const VISIT_MEMORY_SECONDS = 25;
/** Distance at which a pickup's score halves, m. */
export const PICKUP_HALF_DISTANCE = 25;
/** Redeemer camping starts this many seconds before it returns. */
export const CAMP_SECONDS = 15;
/** A hint this old or younger can still be hunted, s. */
export const HUNT_SECONDS = 12;
/** Hunt bonus while a sighting is this recent, s. */
export const RECENT_SIGHTING_SECONDS = 5;
export const RECENT_SIGHTING_BONUS = 0.15;
/** How strongly a fresh hint pulls roaming toward pickups near it. */
export const ROAM_PULL = 3;
/** Distance from the hint at which the roam pull halves, m. */
export const ROAM_PULL_DISTANCE = 20;
/** Hints older than this no longer pull roaming, s. */
export const ROAM_PULL_SECONDS = 30;

/** Mine laying (P47): skill level from which bots lay mines at chokepoints. */
export const MINE_SKILL = 3;
/** A spot with one of the bot's own mines this close is mined already, m. */
export const MINE_SPACING = 8;
/** A hint of an enemy this close to a spot makes it worth mining first, m. */
export const MINE_HINT_DISTANCE = 30;
/** Spots far from any fresh hint keep this fraction of their value. */
export const MINE_COLD_FACTOR = 0.7;
/** How much a pickup's approach is worth mining, 0..1, by pickup type. */
export const MINE_SPOT_VALUE: Readonly<Partial<Record<PickupState['type'], number>>> =
  Object.freeze({
    superShield: 1,
    udamage: 1,
    shieldPack: 0.7,
    healthPack: 0.6,
    weapon: 0.5,
  });

export type PickupCategory = 'weapon' | 'health' | 'shield' | 'ammo' | 'power';

export interface PickupOption {
  pickup: PickupState;
  category: PickupCategory;
  /** How much the bot wants it, 0..1, before distance. */
  value: number;
  /** Travel estimate, m. */
  distance: number;
  /** `value` scaled by distance and recent visits. */
  score: number;
}

export interface GoalContext {
  tick: Tick;
  self: Readonly<PawnState>;
  state: Readonly<WorldState>;
  senses: BotSenses;
  weapons: WeaponTable;
  profile: SkillProfile;
  /** Enemy to consider, from perception. */
  target: EnemyMemory | null;
  /** 0..1 confidence in `target`. */
  targetConfidence: number;
  /** Longer-lived last seen or heard position of an enemy, from perception. */
  hint?: Readonly<EnemyHint> | null;
  /** Tick each pickup entity was last taken by this bot. */
  visited: ReadonlyMap<EntityId, Tick>;
  /** Pickups and enemies to ignore for now (unreachable, failed). */
  isBlacklisted: (key: EntityId | string) => boolean;
  /** Cheap reachability test for a destination (`PathFollower.canReach`). */
  canReach?: (position: Readonly<Vec3>) => boolean;
  weights?: Partial<GoalWeights>;
  /** Ground speed for respawn-timing estimates, m/s. */
  groundSpeed?: number;
}

export const WEAPON_PRIORITY_MAX = 9;

/**
 * P56: an unarmed bot's weapon and ammo goals score at least this (plus a
 * little for the pickup's own rating), above roaming (≤ 0.6) and retreating
 * (0.8), so it breaks off to rearm.
 */
export const REARM_SCORE = 0.85;

/**
 * P56: a weapon pickup better than anything the bot can fire scores this much
 * more (halved at `PICKUP_HALF_DISTANCE`), so a bot with only its spawn gun
 * grabs a nearby upgrade even with an enemy in view. With the wider
 * perception bots meet far more often, and without it they spent whole lives
 * fighting with the assault rifle (the P21 smoke run's pickups fell from 11
 * to 5 in 60 s).
 */
export const UPGRADE_BONUS = 0.6;
/** Below this health the bot heals first: no upgrade bonus (the retreat threshold). */
export const UPGRADE_MIN_HEALTH = 40;

/** Whether a weapon can hurt anyone (the translocator cannot). */
export function dealsDamage(weapon: WeaponId, weapons: WeaponTable): boolean {
  const def = weapons[weapon];
  return def.primary.damage > 0 || def.alt.damage > 0;
}

/**
 * The best owned weapon with ammo that can hurt someone, or null. P56: the
 * translocator never runs dry, so `bestWeapon` falls back to it once the
 * real guns are empty; a bot that took that for a weapon kept attacking and
 * ended up hugging its equally empty enemy for the rest of the match.
 */
export function combatWeapon(pawn: Readonly<PawnState>, weapons: WeaponTable): WeaponId | null {
  let best: WeaponId | null = null;
  for (const id of pawn.owned) {
    if (!dealsDamage(id, weapons) || !hasAmmo(pawn, id, weapons)) continue;
    if (best === null || weapons[id].priority > weapons[best].priority) best = id;
  }
  return best;
}

/** A weapon pickup the bot lacks that outranks `armedWith` (its `combatWeapon`). */
export function isUpgrade(
  self: Readonly<PawnState>,
  armedWith: WeaponId | null,
  p: Readonly<PickupState>,
  weapons: WeaponTable,
): boolean {
  if (p.type !== 'weapon' || !p.weapon || owns(self, p.weapon)) return false;
  if (!dealsDamage(p.weapon, weapons)) return false;
  return armedWith === null || weapons[p.weapon].priority > weapons[armedWith].priority;
}

/** Health + shield + a weapon term, for comparing two pawns. */
export function strength(pawn: Readonly<PawnState>, weapons: WeaponTable): number {
  const best = combatWeapon(pawn, weapons);
  const w = best ? weapons[best].priority : 0;
  return pawn.health + pawn.shield + 12 * w;
}

function categoryOf(p: Readonly<PickupState>): PickupCategory {
  switch (p.type) {
    case 'weapon':
      return 'weapon';
    case 'ammo':
      return 'ammo';
    case 'healthVial':
    case 'healthPack':
      return 'health';
    case 'shieldPack':
    case 'superShield':
      return 'shield';
    case 'udamage':
      return 'power';
  }
}

/** Intrinsic value of a pickup for `self`, 0..1, ignoring distance and availability. */
export function pickupValue(
  self: Readonly<PawnState>,
  p: Readonly<PickupState>,
  weapons: WeaponTable,
): number {
  const health = Math.min(self.health, 100) / 100;
  switch (p.type) {
    case 'healthPack':
      return Math.max(0, 1 - health);
    case 'healthVial':
      return 0.15 + 0.25 * (1 - health);
    case 'shieldPack':
      return 0.7 * (1 - self.shield / PAWN_STATS.shieldMax);
    case 'superShield':
      return 1 - self.shield / PAWN_STATS.shieldMax;
    case 'udamage':
      return 1;
    case 'weapon': {
      if (!p.weapon) return 0;
      const def = weapons[p.weapon];
      const best = combatWeapon(self, weapons);
      if (best === null && dealsDamage(p.weapon, weapons)) return 1;
      const bestPriority = best ? weapons[best].priority : 0;
      if (!owns(self, p.weapon)) {
        const gain = def.priority > bestPriority ? 1 : 0.3;
        return gain * (def.priority / WEAPON_PRIORITY_MAX);
      }
      return def.ammo ? 0.3 * (1 - ammoOf(self, p.weapon, weapons) / def.ammo.max) : 0;
    }
    case 'ammo': {
      if (!p.weapon) return 0;
      const def = weapons[p.weapon];
      if (!def.ammo) return 0;
      if (!owns(self, p.weapon)) return 0.1;
      const best = combatWeapon(self, weapons);
      if (best === null) return 1;
      const need = 1 - ammoOf(self, p.weapon, weapons) / def.ammo.max;
      return need * (best === p.weapon ? 0.7 : 0.5);
    }
  }
}

/** Every pickup the bot could want, best first. */
export function ratePickups(ctx: GoalContext): PickupOption[] {
  const { self, tick } = ctx;
  const speed = ctx.groundSpeed ?? 8.8;
  const out: PickupOption[] = [];
  for (const e of ctx.state.entities) {
    if (e.kind !== 'pickup') continue;
    if (ctx.isBlacklisted(e.id)) continue;
    if (ctx.canReach && !ctx.canReach(e.position)) continue;
    const asAvailable = e.available ? e : { ...e, available: true };
    if (!ctx.senses.canTake(self, asAvailable)) continue;
    let value = pickupValue(self, e, ctx.weapons);
    if (value <= 0) continue;
    const dist = travelDistance(self.position, e.position);
    if (!e.available) {
      if (!ctx.profile.pickupTiming) continue;
      const wait = (e.respawnAt - tick) / TICK_RATE;
      if (wait > dist / speed + 3) continue;
      value *= 0.7;
    }
    const visitedAt = ctx.visited.get(e.id);
    let visitFactor = 1;
    if (visitedAt !== undefined) {
      const age = (tick - visitedAt) / TICK_RATE;
      if (age < VISIT_MEMORY_SECONDS) visitFactor = 0.25 + (0.75 * age) / VISIT_MEMORY_SECONDS;
    }
    const score = (value * visitFactor) / (1 + dist / PICKUP_HALF_DISTANCE);
    out.push({ pickup: e, category: categoryOf(e), value, distance: dist, score });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

function feetGoal(p: Readonly<PickupState>): Vec3 {
  return { x: p.position.x, y: p.position.y, z: p.position.z };
}

/**
 * All candidate goals with positive scores, best first. `current` keeps the
 * pickup being pursued among the candidates even when another pickup of its
 * category now rates higher, so hysteresis has something to hold on to.
 */
export function scoreGoals(ctx: GoalContext, current: Readonly<BotGoal> | null = null): BotGoal[] {
  const w: GoalWeights = { ...DEFAULT_GOAL_WEIGHTS, ...ctx.weights };
  const goals: BotGoal[] = [];
  const options = ratePickups(ctx);
  const best = (category: PickupCategory): PickupOption | undefined =>
    options.find((o) => o.category === category);

  const target = ctx.target;
  const hint = ctx.hint ?? null;
  const hintAge = hint ? (ctx.tick - hint.tick) / TICK_RATE : Infinity;
  const enemyBlocked = target ? ctx.isBlacklisted(`enemy:${target.pawn}`) : true;
  const usable = combatWeapon(ctx.self, ctx.weapons) !== null;
  let advantage = 0.5;
  if (target && !enemyBlocked) {
    const enemy = ctx.state.entities.find((e) => e.id === target.pawn);
    if (enemy?.kind === 'pawn') {
      const mine = strength(ctx.self, ctx.weapons);
      const theirs = strength(enemy, ctx.weapons);
      advantage = Math.min(1, Math.max(0, 0.5 + (mine - theirs) / 200));
    }
    if (target.visible && usable) {
      goals.push({
        kind: 'attack',
        score: w.attack * (0.55 + 0.35 * advantage),
        enemy: target.pawn,
        position: target.position,
      });
    } else if (!target.visible && ctx.targetConfidence > 0 && usable) {
      const recent = hint?.pawn === target.pawn && hintAge < RECENT_SIGHTING_SECONDS;
      goals.push({
        kind: 'hunt',
        score:
          w.hunt *
          (0.4 +
            0.5 * ctx.targetConfidence +
            (recent && hint?.source === 'sight' ? RECENT_SIGHTING_BONUS : 0)),
        enemy: target.pawn,
        position: target.position,
      });
    }
    if (target.visible && ctx.self.health < 40 && advantage < 0.35) {
      const safe = best('health') ?? best('shield');
      if (safe) {
        goals.push({
          kind: 'retreat',
          score: w.retreat * 0.8,
          enemy: target.pawn,
          pickup: safe.pickup.id,
          position: feetGoal(safe.pickup),
        });
      }
    }
  }

  // Hunt the hint once the short memory is gone (or names someone else).
  const hunting = goals.some((g) => g.kind === 'hunt' || g.kind === 'attack');
  if (
    !hunting &&
    usable &&
    hint &&
    !hint.searched &&
    hintAge < HUNT_SECONDS &&
    !ctx.isBlacklisted(`enemy:${hint.pawn}`)
  ) {
    const fresh = 1 - hintAge / HUNT_SECONDS;
    const recent = hint.source === 'sight' && hintAge < RECENT_SIGHTING_SECONDS;
    goals.push({
      kind: 'hunt',
      score: w.hunt * (0.35 + 0.5 * fresh + (recent ? RECENT_SIGHTING_BONUS : 0)),
      enemy: hint.pawn,
      position: { ...hint.position },
    });
  }

  const held = (kind: GoalKind, except: EntityId | undefined): PickupOption | undefined => {
    if (current?.kind !== kind || current.pickup === undefined || current.pickup === except) {
      return undefined;
    }
    return options.find((x) => x.pickup.id === current.pickup);
  };
  const armedWith = combatWeapon(ctx.self, ctx.weapons);
  const upgradeBonus = (o: PickupOption): number =>
    ctx.self.health >= UPGRADE_MIN_HEALTH && isUpgrade(ctx.self, armedWith, o.pickup, ctx.weapons)
      ? UPGRADE_BONUS / (1 + o.distance / PICKUP_HALF_DISTANCE)
      : 0;
  const pickupGoal = (kind: GoalKind, category: PickupCategory, weight: number): void => {
    if (weight <= 0) return;
    const rearm = !usable && (kind === 'getWeapon' || kind === 'getAmmo');
    for (const o of [best(category), held(kind, best(category)?.pickup.id)]) {
      if (!o) continue;
      goals.push({
        kind,
        score: rearm
          ? Math.max(weight * o.score, REARM_SCORE + 0.1 * o.score)
          : weight * o.score + upgradeBonus(o),
        pickup: o.pickup.id,
        position: feetGoal(o.pickup),
      });
    }
  };
  pickupGoal('getWeapon', 'weapon', w.getWeapon);
  pickupGoal('getHealth', 'health', w.getHealth);
  pickupGoal('getShield', 'shield', w.getShield);
  pickupGoal('getAmmo', 'ammo', w.getAmmo);

  if (ctx.profile.level >= 4 && w.campRedeemer > 0) {
    for (const e of ctx.state.entities) {
      if (e.kind !== 'pickup' || e.type !== 'weapon' || e.weapon !== 'redeemer') continue;
      if (e.available || ctx.isBlacklisted(e.id)) continue;
      const wait = (e.respawnAt - ctx.tick) / TICK_RATE;
      if (wait > CAMP_SECONDS) continue;
      goals.push({
        kind: 'campRedeemer',
        score: w.campRedeemer * 0.75,
        pickup: e.id,
        position: feetGoal(e),
      });
    }
  }

  if (w.layMines > 0) {
    const spots = mineSpots(ctx);
    const top = spots[0];
    // Keep the spot being walked to among the candidates, so hysteresis holds it.
    const at = current?.kind === 'layMines' ? current.position : null;
    const kept = at ? spots.find((s) => s !== top && distance(s.position, at) < 0.5) : undefined;
    for (const s of [top, kept]) {
      if (!s) continue;
      goals.push({ kind: 'layMines', score: w.layMines * s.score, position: s.position });
    }
  }

  const roamTo = roamTarget(options, hint, hintAge);
  if (w.roam > 0) {
    goals.push({
      kind: 'roam',
      score: w.roam * (0.4 + 0.6 * (roamTo?.score ?? 0)),
      pickup: roamTo?.pickup.id,
      position: roamTo ? feetGoal(roamTo.pickup) : null,
    });
    const kept = held('roam', roamTo?.pickup.id);
    if (kept) {
      goals.push({
        kind: 'roam',
        score: w.roam * (0.4 + 0.6 * kept.score),
        pickup: kept.pickup.id,
        position: feetGoal(kept.pickup),
      });
    }
  }

  goals.sort((a, b) => b.score - a.score);
  return goals;
}

/**
 * The pickup to roam to: the best-rated one, each weighted up by how close it
 * lies to a fresh hint of an enemy.
 */
export function roamTarget(
  options: readonly PickupOption[],
  hint: Readonly<EnemyHint> | null,
  hintAge: number,
): PickupOption | undefined {
  if (!hint || hintAge >= ROAM_PULL_SECONDS) return options[0];
  const fresh = 1 - hintAge / ROAM_PULL_SECONDS;
  let best: PickupOption | undefined;
  let bestKey = -Infinity;
  for (const o of options) {
    const d = travelDistance(o.pickup.position, hint.position);
    const key = o.score * (1 + (ROAM_PULL * fresh) / (1 + d / ROAM_PULL_DISTANCE));
    if (key > bestKey) {
      bestKey = key;
      best = o;
    }
  }
  return best;
}

/** A place worth mining, before distance. */
export interface MineSpot {
  pickup: PickupState;
  position: Vec3;
  /** Worth, 0..1, after the hint factor. */
  value: number;
  /** Travel estimate, m. */
  distance: number;
  score: number;
}

/** The bot's own live mines in the snapshot. */
export function ownMines(self: Readonly<PawnState>, state: Readonly<WorldState>): MineState[] {
  const out: MineState[] = [];
  for (const e of state.entities) if (e.kind === 'mine' && e.owner === self.id) out.push(e);
  return out;
}

/** Whether the bot can and should lay mines at all right now. */
export function canLayMines(ctx: GoalContext): boolean {
  const { self } = ctx;
  if (ctx.profile.level < MINE_SKILL) return false;
  if (!owns(self, 'mines') || !hasAmmo(self, 'mines', ctx.weapons)) return false;
  if (ctx.target?.visible) return false;
  const max = ctx.weapons.mines.primary.maxDeployed ?? DEFAULT_MAX_MINES;
  return ownMines(self, ctx.state).length < max;
}

/**
 * Pickup approaches worth mining, best first: valuable pickups the bot can
 * reach and has not mined yet, nearer ones and ones near a fresh enemy hint
 * first. Empty when `canLayMines` is false.
 */
export function mineSpots(ctx: GoalContext): MineSpot[] {
  if (!canLayMines(ctx)) return [];
  const { self } = ctx;
  const mines = ownMines(self, ctx.state);
  const hint = ctx.hint ?? null;
  const hintFresh = hint !== null && (ctx.tick - hint.tick) / TICK_RATE < ROAM_PULL_SECONDS;
  const out: MineSpot[] = [];
  for (const e of ctx.state.entities) {
    if (e.kind !== 'pickup') continue;
    const base = MINE_SPOT_VALUE[e.type];
    if (base === undefined) continue;
    if (ctx.isBlacklisted(e.id)) continue;
    if (ctx.canReach && !ctx.canReach(e.position)) continue;
    if (mines.some((m) => distance(m.position, e.position) < MINE_SPACING)) continue;
    const warm =
      hintFresh && hint && travelDistance(hint.position, e.position) < MINE_HINT_DISTANCE;
    const value = base * (warm ? 1 : MINE_COLD_FACTOR);
    const dist = travelDistance(self.position, e.position);
    const score = value / (1 + dist / PICKUP_HALF_DISTANCE);
    out.push({ pickup: e, position: feetGoal(e), value, distance: dist, score });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

/** True when two goals are the same thing (kind and target; the spot for `layMines`). */
export function sameGoal(a: Readonly<BotGoal> | null, b: Readonly<BotGoal> | null): boolean {
  if (!a || !b) return false;
  if (a.kind !== b.kind || a.enemy !== b.enemy || a.pickup !== b.pickup) return false;
  if (a.kind === 'layMines') {
    return a.position !== null && b.position !== null && distance(a.position, b.position) < 0.5;
  }
  return true;
}

/** Pick the best goal, favouring `current` by `hysteresis`. */
export function chooseGoal(
  ctx: GoalContext,
  current: Readonly<BotGoal> | null,
  hysteresis = GOAL_HYSTERESIS,
): BotGoal | null {
  const goals = scoreGoals(ctx, current);
  let best: BotGoal | null = null;
  let bestScore = -Infinity;
  for (const g of goals) {
    const s = g.score + (sameGoal(g, current) ? hysteresis : 0);
    if (s > bestScore) {
      bestScore = s;
      best = g;
    }
  }
  return best;
}
