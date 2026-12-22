/**
 * Bot controller (docs/DESIGN.md §8.2, §9): just another `Controller`. It
 * reads the previous tick's `WorldState`, perceives enemies, picks a goal by
 * utility, follows navmesh paths through `InputCommand`s, and lets the combat
 * behavior aim and fire. It never touches the sim directly, so bots cannot
 * cheat and a multiplayer host can run them like any other controller.
 *
 * Per tick:
 *  1. Dead: press Fire (on alternate ticks, so each press is an edge) once
 *     the respawn delay is over.
 *  2. Perception update (vision at 10 Hz, projectile noise); events the
 *     session passes to `observe` add hearing.
 *  3. Decision every `DECISION_INTERVAL` ticks, or at once when the current
 *     goal became invalid (pickup gone, enemy lost or dead, path failed).
 *  4. Path following toward the goal position; combat aim and fire when a
 *     target is visible, combat movement when attacking at close range.
 *  5. Compose the command: axes relative to the chosen yaw, buttons, slot.
 *
 * P35: hunts follow the perception hint after the short memory fades, and
 * outside combat the view sweeps side to side around the path (leaning
 * toward the latest hint) so the 120° cone covers more of the room.
 *
 * P48: Skilled and better bots use the translocator (`TranslocatorUse`): the
 * path follower may route through `translocate` links while the bot carries
 * it, and a retreating bot under a stronger enemy's eyes throws the disc
 * away and teleports out. Camping (a pickup goal reached before the pickup
 * is back, the Redeemer above all) paces around the spot instead of standing
 * still, and a pickup that appears under a waiting bot is stepped onto.
 *
 * P82: pickups are rated by route length. Each decision builds one
 * `RouteCostField` from the bot's feet, lazily, over the links the follower
 * may plan through right now (`routeLinkFilter`), and passes it to the goals
 * as `GoalContext.routeDistance`.
 *
 * Determinism: all randomness is a seeded `Rng` per bot.
 */
import { WEAPONS } from '../../data/weapons';
import type { NavMesh } from '../../nav';
import type { WeaponTable } from '../../sim/inventory';
import { owns } from '../../sim/inventory';
import {
  DEFAULT_MOVEMENT,
  fallDamage,
  forwardVector,
  rightVector,
  type MovementConfig,
} from '../../sim/movement';
import { Rng } from '../../sim/rng';
import {
  Buttons,
  NULL_INPUT,
  TICK_RATE,
  type Controller,
  type EntityId,
  type InputCommand,
  type MapDef,
  type PawnId,
  type PawnState,
  type PickupState,
  type SimEvent,
  type Tick,
  type Vec3,
  type WorldState,
} from '../../sim/types';
import { wrapAngle } from '../../sim/weapons/core';
import { BasicCombat, type CombatBehavior, type CombatOutput } from './combat';
import {
  CAMP_SECONDS,
  HUNT_SECONDS,
  chooseGoal,
  type BotGoal,
  type GoalContext,
  type GoalWeights,
} from './goals';
import { padHazards } from './hazards';
import {
  RouteCostField,
  copy,
  horizontalDirection,
  horizontalDistance,
  type RouteLinkFilter,
} from './math';
import { PathFollower, feetOf, type FollowStep } from './pathFollower';
import { Perception, type EnemyMemory } from './perception';
import type { RoutePlanner } from './routeGraph';
import { skillProfile, type SkillProfile } from './skill';
import {
  ESCAPE_COOLDOWN,
  TRANSLOCATOR_SKILL,
  TranslocatorUse,
  type TranslocateRequest,
} from './translocate';
import type { BotSenses } from './types';

export interface BotOptions {
  pawnId: PawnId;
  nav: NavMesh;
  senses: BotSenses;
  /** Skill 0–7 (§9); default Average (2). */
  skill?: number;
  /** Seed for this bot's `Rng`; defaults to the pawn id. */
  seed?: number;
  weapons?: WeaponTable;
  /** Combat behavior; P22 replaces the default. */
  combat?: CombatBehavior;
  weights?: Partial<GoalWeights>;
  movement?: Readonly<MovementConfig>;
  /** Route planner shared by the bots on a mesh; defaults to `routeGraphFor(nav)`. */
  planner?: RoutePlanner;
  /** The map, for its jump pads: bots walk around pads they are not using. */
  map?: Readonly<Pick<MapDef, 'jumpPads'>>;
}

/** Ticks between goal re-evaluations (§9: 0.25 s). */
export const DECISION_INTERVAL = 15;
/** Seconds an unreachable or failed goal target is ignored. */
export const BLACKLIST_SECONDS = 20;
/** Fastest the bot turns its view when following a path, rad/s. */
export const PATH_TURN_RATE = 8;
/** Within this distance of a pickup, its disappearance counts as our visit, m. */
export const VISIT_RADIUS = 2;
/** Ticks at an available pickup (stepping onto it) that is still there before giving it up. */
export const ARRIVAL_GRACE = 90;
/** View sweep while walking: half-angle, rad, and seconds per full side-to-side cycle. */
export const SWEEP_AMPLITUDE = 0.9;
export const SWEEP_PERIOD = 2.4;
/** The sweep leans at most this far toward a hint younger than `SWEEP_HINT_SECONDS`, rad. */
export const SWEEP_HINT_LEAN = 1.2;
export const SWEEP_HINT_SECONDS = 15;
/** Turn rate while standing with nowhere to look, rad/s. */
export const SCAN_RATE = 2.5;
/**
 * Escaping a walking region with no route back to the main floor (the shelf,
 * the hose ribs): the walk to the edge may take its length at ground speed
 * plus this many seconds; a landing must leave at least this much health.
 */
export const ESCAPE_SLACK_SECONDS = 4;
export const ESCAPE_HEALTH_MARGIN = 1;
/**
 * P82: after a region offered no escape landing, wait this long before the
 * next search there. The search scans a third of the mesh (about 0.35 s on
 * the laundry room), and a bot stuck in the washer drum, which has no exit,
 * repeated it every decision.
 */
export const ESCAPE_RETRY_SECONDS = 10;
/** Waiting at a pickup that is still away, the bot paces within this of it, m. */
export const CAMP_RADIUS = 2.5;
/** Pace speed as a fraction of ground speed, and seconds per leg. */
export const CAMP_PACE = 0.45;
export const CAMP_LEG_MIN = 0.5;
export const CAMP_LEG_MAX = 0.9;
/** An available pickup farther than this from the bot's center is stepped onto, m. */
export const PICKUP_STEP_DISTANCE = 0.4;

interface Escape {
  /** Where to land, below and outside the region. */
  to: Vec3;
  /** The region's own node at the edge above it: walk there first. */
  edge: Vec3;
  region: number;
  until: Tick;
  /** Reached the edge; now stepping off. */
  over: boolean;
}

/** An escape landing must lie within this horizontal distance of the edge node, m. */
export const ESCAPE_EDGE_REACH = 4;
/** Off the mesh, the nearest node within this distance is the way back on, m. */
export const ESCAPE_UNSTICK_REACH = 8;
/** Region id for "not on the mesh". */
const OFF_MESH = -1;

/** Largest walking region per mesh: the main floor. */
const mainRegions = new WeakMap<object, { region: number; point: Vec3 }>();

function mainRegionOf(nav: NavMesh): { region: number; point: Vec3 } | null {
  const cached = mainRegions.get(nav.data);
  if (cached) return cached;
  const { region } = nav.data;
  const counts = new Map<number, number>();
  for (let i = 0; i < nav.nodeCount; i++) counts.set(region[i]!, (counts.get(region[i]!) ?? 0) + 1);
  let best = -1;
  let bestCount = 0;
  for (const [r, c] of counts) {
    if (c > bestCount) {
      best = r;
      bestCount = c;
    }
  }
  if (best < 0) return null;
  let node = 0;
  while (region[node] !== best) node++;
  const out = { region: best, point: nav.position(node) };
  mainRegions.set(nav.data, out);
  return out;
}

/**
 * P82: the links a route estimate may use right now, the same ones the path
 * follower plans through: the profile's kinds, `translocate` only at
 * `TRANSLOCATOR_SKILL` while the bot owns the translocator, and none of the
 * `blocked` link indices.
 */
export function routeLinkFilter(
  profile: Readonly<SkillProfile>,
  self: Readonly<PawnState>,
  blocked: Iterable<number>,
): RouteLinkFilter {
  const out = new Set(blocked);
  const disc = profile.level >= TRANSLOCATOR_SKILL && owns(self, 'teleporter');
  return (index, kind) =>
    !out.has(index) && (kind === 'translocate' ? disc : profile.allowedLinks.has(kind));
}

export class BotController implements Controller {
  readonly pawnId: PawnId;
  readonly profile: SkillProfile;
  readonly perception: Perception;
  readonly follower: PathFollower;
  readonly combat: CombatBehavior;
  readonly rng: Rng;
  private readonly nav: NavMesh;
  private readonly senses: BotSenses;
  private readonly weapons: WeaponTable;
  private readonly weights: Partial<GoalWeights> | undefined;
  private readonly groundSpeed: number;
  private readonly movement: Readonly<MovementConfig>;
  private seq = 0;
  private yaw = 0;
  private pitch = 0;
  private wasAlive = false;
  private goal: BotGoal | null = null;
  private nextDecisionTick = 0;
  private arrivedTick = -1;
  private readonly visited = new Map<EntityId, Tick>();
  private readonly blacklist = new Map<EntityId | string, Tick>();
  private lastCombat: CombatOutput | null = null;
  /** Phase offset of the view sweep, so bots do not sweep in step. */
  private readonly sweepPhase: number;
  private escape: Escape | null = null;
  /** Translocator throws and teleports (P48). */
  readonly translocator: TranslocatorUse;
  /** The escape in progress, kept stable while the helper runs. */
  private escaping: { heading: Vec3; threat: Vec3 } | null = null;
  private escapeReadyTick = 0;
  /** A region that offered no escape landing, and when to search it again (P82). */
  private noEscape: { region: number; until: Tick } | null = null;
  /** Pacing while camping. */
  private paceDir: Vec3 | null = null;
  private paceFlipTick = 0;

  constructor(options: BotOptions) {
    this.pawnId = options.pawnId;
    this.nav = options.nav;
    this.senses = options.senses;
    this.profile = skillProfile(options.skill);
    this.rng = new Rng(options.seed ?? options.pawnId * 7919 + 17);
    this.weapons = options.weapons ?? WEAPONS;
    this.weights = options.weights;
    this.groundSpeed = options.movement?.groundSpeed ?? 8.8;
    this.movement = options.movement ?? DEFAULT_MOVEMENT;
    this.perception = new Perception({
      pawnId: this.pawnId,
      senses: this.senses,
      profile: this.profile,
      phase: this.pawnId % 6,
    });
    this.follower = new PathFollower(this.nav, {
      allowedLinks: this.profile.allowedLinks,
      hazards: options.map ? padHazards(options.map) : [],
      ...(options.movement ? { movement: options.movement } : {}),
      ...(options.planner ? { planner: options.planner } : {}),
    });
    this.combat = options.combat ?? new BasicCombat();
    this.sweepPhase = this.rng.nextRange(0, 2 * Math.PI);
    this.translocator = new TranslocatorUse({
      nav: this.nav,
      senses: this.senses,
      weapons: this.weapons,
    });
  }

  /** The goal being pursued, for tests and debug overlays. */
  get currentGoal(): Readonly<BotGoal> | null {
    return this.goal;
  }

  /** Pickup entities this bot has taken, with the tick of the last visit. */
  get visits(): ReadonlyMap<EntityId, Tick> {
    return this.visited;
  }

  /**
   * Hearing and bookkeeping from the tick's events. Optional: a session that
   * has the events calls it after each step with the new state.
   */
  observe(events: readonly SimEvent[], state: Readonly<WorldState>): void {
    const self = this.findSelf(state);
    if (!self) return;
    for (const ev of events) {
      if (ev.type === 'pickupTaken' && ev.pawn === this.pawnId)
        this.visited.set(ev.pickup, ev.tick);
    }
    this.perception.hear(state.tick, self, events, state);
  }

  produce(tick: Tick, state: Readonly<WorldState>): InputCommand {
    this.seq++;
    const self = this.findSelf(state);
    if (!self) return { ...NULL_INPUT, seq: this.seq };
    if (!self.alive) return this.dead(tick, self);
    if (!this.wasAlive) this.onRespawn(self);
    this.wasAlive = true;

    this.perception.update(tick, self, state);
    const target = this.perception.target(tick, self);
    const confidence = target ? this.perception.confidence(target, tick) : 0;
    this.follower.setLinkAllowed(
      'translocate',
      this.profile.level >= TRANSLOCATOR_SKILL && owns(self, 'teleporter'),
    );

    // Decisions wait for the ground: mid-air the mesh is out of reach, so
    // every pickup would look unreachable and a pad flight would lose its goal.
    const due = tick >= this.nextDecisionTick || !this.goalValid(tick, state, target);
    if (due && (self.grounded || !this.goal)) {
      this.decide(tick, self, state, target, confidence);
    }
    this.noteVisit(tick, self, state);

    // Combat: aim and fire whenever a target is known; move only when attacking.
    let combat: CombatOutput | null = null;
    if (target && (target.visible || this.goal?.kind === 'hunt')) {
      combat = this.combat.update({
        tick,
        self,
        target,
        weapons: this.weapons,
        profile: this.profile,
        rng: this.rng,
        canStep: (dir) => this.canStep(self, dir),
      });
    }
    this.lastCombat = combat;
    const fighting = combat?.move !== null && combat !== null && this.goal?.kind === 'attack';

    // Navigation. A bot stranded off the main floor walks off the edge.
    const escape = fighting || combat ? null : this.updateEscape(tick, self);
    const destination = this.destination(target);
    if (escape) {
      if (escape.over) this.follower.clear();
      else this.follower.setGoal(escape.edge);
    } else if (destination && !fighting) this.follower.setGoal(destination);
    else if (!destination) this.follower.clear();
    const step = fighting
      ? null
      : escape
        ? this.escapeStep(tick, self, escape)
        : this.follower.update(tick, self, this.rng);
    if (step?.status === 'unreachable' && self.grounded) {
      this.blacklistGoal(tick);
      this.nextDecisionTick = tick;
    } else if (step?.status === 'arrived') {
      // Waiting for a pickup that is away: the arrival clock starts once it is back.
      const p = this.goalPickup(state);
      if (this.arrivedTick < 0 || (p !== null && !p.available)) this.arrivedTick = tick;
      this.nextDecisionTick = tick;
      if (this.goal?.kind === 'hunt') this.perception.searched(this.goal.enemy ?? 0);
      // Standing at an available pickup that is still there after stepping
      // onto it: it is out of reach from here.
      if (p?.available && tick - this.arrivedTick >= ARRIVAL_GRACE) this.blacklistGoal(tick);
    } else {
      this.arrivedTick = -1;
    }
    // At a pickup goal: step onto a pickup that is there, pace around one that is not.
    const hold =
      step?.status === 'arrived' && !fighting && !escape
        ? this.holdAtPickup(tick, self, state)
        : null;

    // View.
    if (combat) {
      this.yaw = combat.yaw;
      this.pitch = combat.pitch;
    } else if (step?.lookAt) {
      this.turnToward(self, step.lookAt, this.sweepOffset(tick, self, step.lookAt));
    } else if (!fighting) {
      this.scan(tick, self);
    }

    // Movement axes relative to the yaw this command carries.
    const move = fighting
      ? combat?.move
        ? this.follower.steer(self, combat.move)
        : null
      : (hold ?? step?.move ?? null);
    let moveX = 0;
    let moveY = 0;
    if (move) {
      const f = forwardVector(this.yaw);
      const r = rightVector(this.yaw);
      moveY = move.x * f.x + move.z * f.z;
      moveX = move.x * r.x + move.z * r.z;
    }

    let buttons = combat?.buttons ?? 0;
    if (step?.jump) buttons |= Buttons.Jump;
    if (step?.dodge) buttons |= dodgeButton(step.dodge, this.yaw);

    const cmd: InputCommand = {
      seq: this.seq,
      moveX,
      moveY,
      yaw: this.yaw,
      pitch: this.pitch,
      buttons,
      weapon: combat?.weapon ?? 0,
    };
    return this.translocate(tick, self, state, step, target, cmd, move);
  }

  // -- Translocator -------------------------------------------------------------

  /**
   * Let the translocator helper take the command over when the follower
   * stands at a `translocate` link or the bot wants out of a losing fight.
   */
  private translocate(
    tick: Tick,
    self: Readonly<PawnState>,
    state: Readonly<WorldState>,
    step: FollowStep | null,
    target: EnemyMemory | null,
    cmd: InputCommand,
    move: Readonly<Vec3> | null,
  ): InputCommand {
    let request: TranslocateRequest | null = null;
    if (step?.translocate) {
      request = { mode: 'link', target: step.translocate };
      this.escaping = null;
    } else if (this.translocator.mode !== 'link') {
      const escaping = this.wantsEscape(tick, self, target);
      if (escaping) request = { mode: 'escape', target: escaping.heading, threat: escaping.threat };
    }
    if (!request) {
      if (this.translocator.active) this.translocator.reset();
      return cmd;
    }
    let out = this.translocator.update(tick, self, state, request, cmd);
    this.yaw = out.yaw;
    this.pitch = out.pitch;
    // The axes were relative to the view the helper just turned: re-project.
    if (move && out.yaw !== cmd.yaw && (out.moveX !== 0 || out.moveY !== 0)) {
      const f = forwardVector(out.yaw);
      const r = rightVector(out.yaw);
      out = {
        ...out,
        moveY: move.x * f.x + move.z * f.z,
        moveX: move.x * r.x + move.z * r.z,
      };
    }
    const status = this.translocator.status;
    if (request.mode === 'link') {
      if (status === 'failed') this.follower.abandonLink();
    } else if (status === 'teleported' || status === 'failed') {
      this.escaping = null;
      this.escapeReadyTick = tick + Math.round(ESCAPE_COOLDOWN * TICK_RATE);
      if (status === 'teleported') {
        this.follower.reset();
        this.nextDecisionTick = tick;
      }
    }
    return out;
  }

  /**
   * The escape to run, if any: a Skilled or better bot with the translocator
   * that is retreating from a visible enemy, until the helper is done with
   * the one it started.
   */
  private wantsEscape(
    tick: Tick,
    self: Readonly<PawnState>,
    target: EnemyMemory | null,
  ): { heading: Vec3; threat: Vec3 } | null {
    if (this.escaping) {
      if (target) this.escaping.threat = copy(target.position);
      return this.escaping;
    }
    if (this.profile.level < TRANSLOCATOR_SKILL || !TranslocatorUse.canUse(self)) return null;
    if (this.goal?.kind !== 'retreat' || !target?.visible) return null;
    if (tick < this.escapeReadyTick || !self.grounded) return null;
    this.escaping = {
      heading: this.goal.position ? copy(this.goal.position) : copy(self.position),
      threat: copy(target.position),
    };
    return this.escaping;
  }

  /** Debug: whether a translocator escape is in progress. */
  get isEscaping(): boolean {
    return this.escaping !== null;
  }

  // -- Waiting at pickups ---------------------------------------------------------

  private goalPickup(state: Readonly<WorldState>): PickupState | null {
    const id = this.goal?.pickup;
    if (id === undefined) return null;
    const p = state.entities.find((e) => e.id === id);
    return p?.kind === 'pickup' ? p : null;
  }

  /**
   * Move for a bot that has arrived at its pickup goal: onto the pickup when
   * it is there (arrival tolerance is wider than the trigger), else pacing
   * within `CAMP_RADIUS` of the spot so a camper is not a sitting duck (and
   * not "stuck" to anyone watching).
   */
  private holdAtPickup(
    tick: Tick,
    self: Readonly<PawnState>,
    state: Readonly<WorldState>,
  ): Vec3 | null {
    const p = this.goalPickup(state);
    if (!p) return null;
    const toward = horizontalDirection(self.position, p.position);
    const d = horizontalDistance(self.position, p.position);
    if (p.available) return d > PICKUP_STEP_DISTANCE ? toward : null;
    if (d > CAMP_RADIUS) return toward;
    if (!this.paceDir || tick >= this.paceFlipTick) {
      const prev = this.paceDir;
      const f = forwardVector(this.rng.nextRange(0, 2 * Math.PI));
      let dir: Vec3 | null = prev ? { x: -prev.x, y: 0, z: -prev.z } : { x: f.x, y: 0, z: f.z };
      if (dir && !this.canStep(self, dir)) dir = { x: -dir.x, y: 0, z: -dir.z };
      if (dir && !this.canStep(self, dir)) dir = null;
      this.paceDir = dir;
      this.paceFlipTick =
        tick + Math.round(this.rng.nextRange(CAMP_LEG_MIN, CAMP_LEG_MAX) * TICK_RATE);
    }
    const dir = this.paceDir;
    if (!dir) return null;
    if (!this.canStep(self, dir)) {
      this.paceDir = { x: -dir.x, y: 0, z: -dir.z };
      this.paceFlipTick = tick + Math.round(CAMP_LEG_MIN * TICK_RATE);
      return null;
    }
    return { x: dir.x * CAMP_PACE, y: 0, z: dir.z * CAMP_PACE };
  }

  // -- Lifecycle ----------------------------------------------------------------

  private dead(tick: Tick, self: Readonly<PawnState>): InputCommand {
    if (this.wasAlive) {
      this.wasAlive = false;
      this.follower.clear();
      this.perception.clear();
      this.combat.reset();
      this.translocator.reset();
      this.escaping = null;
      this.goal = null;
    }
    const fire = tick >= self.respawnAt && tick % 2 === 0 ? Buttons.Fire : 0;
    return { ...NULL_INPUT, seq: this.seq, yaw: this.yaw, pitch: 0, buttons: fire };
  }

  private onRespawn(self: Readonly<PawnState>): void {
    this.escape = null;
    this.yaw = self.yaw;
    this.pitch = self.pitch;
    this.follower.reset();
    this.goal = null;
    this.nextDecisionTick = 0;
  }

  // -- Decisions ----------------------------------------------------------------

  private goalContext(
    tick: Tick,
    self: Readonly<PawnState>,
    state: Readonly<WorldState>,
    target: EnemyMemory | null,
    confidence: number,
  ): GoalContext {
    return {
      tick,
      self,
      state,
      senses: this.senses,
      weapons: this.weapons,
      profile: this.profile,
      target,
      targetConfidence: confidence,
      hint: this.perception.hint(tick),
      visited: this.visited,
      isBlacklisted: (key) => this.isBlacklisted(key, tick),
      canReach: (position) => this.follower.canReach(feetOf(self), position, tick),
      routeDistance: this.routeEstimate(tick, self),
      groundSpeed: this.groundSpeed,
      ...(this.weights ? { weights: this.weights } : {}),
    };
  }

  /**
   * P82: route-length estimate from the bot's feet, m (Infinity off the mesh
   * or out of reach). The field is built on the first query, once per call.
   */
  routeEstimate(tick: Tick, self: Readonly<PawnState>): (position: Readonly<Vec3>) => number {
    let field: RouteCostField | null = null;
    return (position) => {
      field ??= new RouteCostField(
        this.nav,
        feetOf(self),
        routeLinkFilter(this.profile, self, this.follower.blocked(tick)),
      );
      return field.to(position);
    };
  }

  private decide(
    tick: Tick,
    self: Readonly<PawnState>,
    state: Readonly<WorldState>,
    target: EnemyMemory | null,
    confidence: number,
  ): void {
    this.nextDecisionTick = tick + DECISION_INTERVAL;
    let goal = chooseGoal(this.goalContext(tick, self, state, target, confidence), this.goal);
    if (goal && goal.position === null && goal.kind === 'roam') {
      goal = { ...goal, position: this.wanderPoint(self) };
    }
    if (!goal) goal = { kind: 'roam', score: 0, position: this.wanderPoint(self) };
    if (!this.sameTarget(goal)) this.combat.reset();
    this.goal = goal;
  }

  private sameTarget(goal: Readonly<BotGoal>): boolean {
    return this.goal?.enemy === goal.enemy && this.goal?.pickup === goal.pickup;
  }

  /** Still worth pursuing? */
  private goalValid(tick: Tick, state: Readonly<WorldState>, target: EnemyMemory | null): boolean {
    const g = this.goal;
    if (!g) return false;
    if (g.pickup !== undefined) {
      const p = state.entities.find((e) => e.id === g.pickup);
      if (p?.kind !== 'pickup') return false;
      const wait = (p.respawnAt - tick) / TICK_RATE;
      const window = g.kind === 'campRedeemer' ? CAMP_SECONDS : 10;
      if (!p.available && !(this.profile.pickupTiming && wait < window)) return false;
      if (this.isBlacklisted(p.id, tick)) return false;
    }
    if (g.kind === 'hunt' && g.enemy !== undefined) {
      if (target && target.pawn === g.enemy) return !target.visible;
      const h = this.perception.hintFor(g.enemy, tick);
      return h !== null && !h.searched && (tick - h.tick) / TICK_RATE < HUNT_SECONDS;
    }
    if (g.enemy !== undefined && g.kind !== 'retreat') {
      if (!target || target.pawn !== g.enemy) return false;
      if (g.kind === 'attack' && !target.visible) return false;
    }
    return true;
  }

  /** Feet-level point the follower should head for under the current goal. */
  private destination(target: EnemyMemory | null): Vec3 | null {
    const g = this.goal;
    if (!g) return null;
    if ((g.kind === 'attack' || g.kind === 'hunt') && target && target.pawn === g.enemy)
      return feetOf({ position: target.position });
    if (g.kind === 'hunt' && g.position) return feetOf({ position: g.position });
    return g.position;
  }

  private blacklistGoal(tick: Tick): void {
    const g = this.goal;
    if (!g) return;
    const until = tick + BLACKLIST_SECONDS * TICK_RATE;
    if (g.pickup !== undefined) this.blacklist.set(g.pickup, until);
    else if (g.enemy !== undefined) this.blacklist.set(`enemy:${g.enemy}`, until);
    this.follower.clear();
    this.goal = null;
  }

  private isBlacklisted(key: EntityId | string, tick: Tick): boolean {
    const until = this.blacklist.get(key);
    if (until === undefined) return false;
    if (until <= tick) {
      this.blacklist.delete(key);
      return false;
    }
    return true;
  }

  /** A pickup we were heading for vanished right under us: count it as visited. */
  private noteVisit(tick: Tick, self: Readonly<PawnState>, state: Readonly<WorldState>): void {
    const g = this.goal;
    if (g?.pickup === undefined) return;
    const p = state.entities.find((e) => e.id === g.pickup) as PickupState | undefined;
    if (!p || p.available) return;
    if (horizontalDistance(self.position, p.position) <= VISIT_RADIUS) this.visited.set(p.id, tick);
  }

  /**
   * Somewhere to go when there is nothing to want: a random node of the
   * walking region the bot stands in (reachable without links, so a bot in a
   * trap keeps moving and fighting instead of freezing).
   */
  private wanderPoint(self: Readonly<PawnState>): Vec3 | null {
    const n = this.nav.nodeCount;
    if (n === 0) return null;
    const here = this.nav.nearest(feetOf(self));
    const region = here >= 0 ? this.nav.data.region[here] : undefined;
    let fallback: Vec3 | null = null;
    for (let i = 0; i < 24; i++) {
      const node = this.rng.nextInt(n);
      if (region !== undefined && this.nav.data.region[node] !== region) continue;
      const p = this.nav.position(node);
      if (this.follower.inHazard(p)) continue;
      if (horizontalDistance(p, self.position) > 8) return p;
      fallback ??= p;
    }
    return fallback ?? copy(self.position);
  }

  // -- Escaping dead-end regions --------------------------------------------------

  /**
   * The escape to follow this tick, if any. Only a bot with nothing better to
   * do (roaming without a pickup) and no route to the main floor escapes; the
   * escape ends once it lands in another region or times out.
   */
  private updateEscape(tick: Tick, self: Readonly<PawnState>): Escape | null {
    const e = this.escape;
    if (e) {
      if (!self.grounded) return e;
      const here = this.nav.nearest(feetOf(self));
      const region = here >= 0 ? this.nav.data.region[here]! : OFF_MESH;
      if (region !== e.region) {
        this.escape = null;
        this.nextDecisionTick = tick;
        return null;
      }
      if (tick < e.until) return e;
      this.escape = null;
    }
    const g = this.goal;
    if (!self.grounded || !g || g.kind !== 'roam' || g.pickup !== undefined) return null;
    if (tick % DECISION_INTERVAL !== 0) return null;
    const main = mainRegionOf(this.nav);
    if (!main) return null;
    const feet = feetOf(self);
    if (this.follower.canReach(feet, main.point, tick)) return null;
    const here = this.nav.nearest(feet);
    const region = here >= 0 ? this.nav.data.region[here]! : OFF_MESH;
    const n = this.noEscape;
    if (n && n.region === region && tick < n.until) return null;
    this.escape = this.pickEscape(tick, self, feet);
    if (!this.escape && region !== OFF_MESH) {
      this.noEscape = { region, until: tick + Math.round(ESCAPE_RETRY_SECONDS * TICK_RATE) };
    }
    return this.escape;
  }

  /**
   * The cheapest landing below and just outside this region: a short walk to
   * the edge, little fall damage, a bit of chance. Landings the fall would
   * kill us at only count when there is nothing else (stranded for the rest
   * of the match is worse than a suicide).
   */
  private pickEscape(tick: Tick, self: Readonly<PawnState>, feet: Readonly<Vec3>): Escape | null {
    const here = this.nav.nearest(feet);
    if (here < 0) {
      // Wedged somewhere the mesh does not reach (a rib edge): step onto the nearest node.
      // Prefer somewhere below: a node above the feet may be a wall we cannot climb.
      const below = { x: feet.x, y: feet.y - ESCAPE_UNSTICK_REACH, z: feet.z };
      let near = this.nav.nearest(below, ESCAPE_UNSTICK_REACH, ESCAPE_UNSTICK_REACH);
      if (near < 0) near = this.nav.nearest(feet, ESCAPE_UNSTICK_REACH, ESCAPE_UNSTICK_REACH);
      if (near < 0) return null;
      const to = this.nav.position(near);
      const until = tick + Math.round(ESCAPE_SLACK_SECONDS * TICK_RATE);
      return { to, edge: copy(feet), region: OFF_MESH, until, over: true };
    }
    const { region } = this.nav.data;
    const own = region[here]!;
    let best: Escape | null = null;
    let bestCost = Infinity;
    let bestWalk = 0;
    const budget = self.health + self.shield - ESCAPE_HEALTH_MARGIN;
    const g = this.movement.gravity;
    const n = this.nav.nodeCount;
    const stride = 3;
    for (let i = this.rng.nextInt(stride); i < n; i += stride) {
      if (region[i] === own) continue;
      const p = this.nav.position(i);
      const drop = feet.y - p.y;
      if (drop < 1) continue;
      const damage = fallDamage(Math.sqrt(2 * g * drop), this.movement);
      const lethal = damage > budget ? 1000 : 0;
      // The edge of our region above the landing; right under our floor does not count.
      const edgeNode = this.nav.nearest({ x: p.x, y: feet.y, z: p.z }, ESCAPE_EDGE_REACH, 3);
      if (edgeNode < 0 || region[edgeNode] !== own) continue;
      const edge = this.nav.position(edgeNode);
      if (horizontalDistance(edge, p) < 1.5) continue;
      if (this.follower.inHazard(p) || this.follower.inHazard(edge)) continue;
      const walk = horizontalDistance(edge, feet);
      const cost = walk + 0.5 * drop + damage + lethal + this.rng.nextFloat() * 4;
      if (cost < bestCost) {
        bestCost = cost;
        bestWalk = walk;
        best = { to: p, edge, region: own, until: 0, over: false };
      }
    }
    if (!best) return null;
    const seconds = (1.5 * bestWalk) / this.groundSpeed + ESCAPE_SLACK_SECONDS;
    best.until = tick + Math.round(seconds * TICK_RATE);
    return best;
  }

  /** Path to the edge node, then walk straight out past it toward the landing. */
  private escapeStep(tick: Tick, self: Readonly<PawnState>, e: Escape): FollowStep {
    if (!e.over) {
      const step = this.follower.update(tick, self, this.rng);
      const near = horizontalDistance(self.position, e.edge) < 1;
      if (!near && step.status === 'unreachable') {
        this.escape = null;
        return step;
      }
      if (!near && step.status !== 'arrived') return step;
      e.over = true;
      this.follower.clear();
    }
    // Step off just fast enough to carry over the gap during the fall: at a
    // full run the bot sails past small ledges into worse drops.
    if (!self.grounded)
      return { move: null, lookAt: e.to, status: 'moving', jump: false, dodge: null };
    const dx = e.to.x - self.position.x;
    const dz = e.to.z - self.position.z;
    const len = Math.hypot(dx, dz);
    const fall = Math.sqrt((2 * Math.max(0.5, e.edge.y - e.to.y)) / this.movement.gravity);
    const scale = Math.min(1, Math.max(0.15, len / Math.max(fall, 0.1) / this.groundSpeed));
    const move = len > 1e-3 ? { x: (dx / len) * scale, y: 0, z: (dz / len) * scale } : null;
    return { move, lookAt: e.to, status: 'moving', jump: false, dodge: null };
  }

  /** Debug: where the bot is escaping to, if it is stranded. */
  get escapeTarget(): Readonly<Vec3> | null {
    return this.escape?.to ?? null;
  }

  // -- Helpers ------------------------------------------------------------------

  private findSelf(state: Readonly<WorldState>): PawnState | undefined {
    const e = state.entities.find((x) => x.id === this.pawnId);
    return e?.kind === 'pawn' ? e : undefined;
  }

  private canStep(self: Readonly<PawnState>, dir: Readonly<Vec3>): boolean {
    return this.follower.canStep(self, dir);
  }

  /**
   * Yaw offset from the path direction toward `lookAt`: a side-to-side sweep,
   * leaning toward the latest hint of an enemy while it is fresh.
   */
  private sweepOffset(tick: Tick, self: Readonly<PawnState>, lookAt: Readonly<Vec3>): number {
    const t = tick / TICK_RATE;
    let offset = SWEEP_AMPLITUDE * Math.sin((2 * Math.PI * t) / SWEEP_PERIOD + this.sweepPhase);
    const hint = this.perception.hint(tick);
    if (hint && (tick - hint.tick) / TICK_RATE < SWEEP_HINT_SECONDS) {
      const pathYaw = yawToward(self.position, lookAt);
      const hintYaw = yawToward(self.position, hint.position);
      if (pathYaw !== null && hintYaw !== null) {
        const lean = wrapAngle(hintYaw - pathYaw);
        offset += Math.max(-SWEEP_HINT_LEAN, Math.min(SWEEP_HINT_LEAN, lean));
      }
    }
    return offset;
  }

  /** Nowhere to look along a path: turn slowly toward a fresh hint, else keep turning. */
  private scan(tick: Tick, self: Readonly<PawnState>): void {
    const hint = this.perception.hint(tick);
    const hintYaw =
      hint && (tick - hint.tick) / TICK_RATE < SWEEP_HINT_SECONDS
        ? yawToward(self.position, hint.position)
        : null;
    if (hintYaw !== null && Math.abs(wrapAngle(hintYaw - this.yaw)) > 0.2) {
      const max = SCAN_RATE / TICK_RATE;
      this.yaw = wrapAngle(this.yaw + Math.max(-max, Math.min(max, wrapAngle(hintYaw - this.yaw))));
    } else {
      this.yaw = wrapAngle(this.yaw + SCAN_RATE / TICK_RATE);
    }
    this.pitch += (0 - this.pitch) * 0.2;
  }

  private turnToward(self: Readonly<PawnState>, point: Readonly<Vec3>, offset = 0): void {
    const base = yawToward(self.position, point);
    if (base === null) return;
    const wanted = base + offset;
    const delta = wrapAngle(wanted - this.yaw);
    const max = PATH_TURN_RATE / TICK_RATE;
    this.yaw = wrapAngle(this.yaw + Math.max(-max, Math.min(max, delta)));
    this.pitch += (0 - this.pitch) * 0.2;
  }

  /** Debug: the last combat output, if any. */
  get lastCombatOutput(): Readonly<CombatOutput> | null {
    return this.lastCombat;
  }
}

/** Yaw that looks from `from` toward `to` horizontally (0 looks down −z), or null when on top. */
export function yawToward(from: Readonly<Vec3>, to: Readonly<Vec3>): number | null {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  if (Math.hypot(dx, dz) < 1e-3) return null;
  return Math.atan2(-dx, -dz);
}

/** Dodge bit whose direction (relative to `yaw`) best matches `dir`. */
export function dodgeButton(dir: Readonly<Vec3>, yaw: number): number {
  const f = forwardVector(yaw);
  const r = rightVector(yaw);
  const fwd = dir.x * f.x + dir.z * f.z;
  const right = dir.x * r.x + dir.z * r.z;
  if (Math.abs(fwd) >= Math.abs(right)) return fwd >= 0 ? Buttons.DodgeForward : Buttons.DodgeBack;
  return right >= 0 ? Buttons.DodgeRight : Buttons.DodgeLeft;
}
