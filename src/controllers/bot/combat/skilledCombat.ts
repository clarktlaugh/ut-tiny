/**
 * Skilled combat behavior (docs/DESIGN.md §9 "Combat"): the `CombatBehavior`
 * P21 left a seam for. Per tick, given the enemy the controller wants fought:
 *
 * 1. **Weapon**: `chooseWeapon` picks from the range × weapon table with an
 *    ammo bias; switches are rate-limited and never interrupt a rocket load.
 *    The choice knows the situation (P47): how many enemies cluster at the
 *    target (Redeemer) and whether the bot is retreating (mines).
 * 2. **Aim**: `aimPoint` leads projectiles by travel time and puts rockets at
 *    a grounded target's feet; `AimTracker` turns the view there over time
 *    with skill-sized wander instead of snapping. Headshot weapons aim at the
 *    head while the skill's scatter at that distance allows it; a moving bot
 *    wanders more with a precision weapon.
 * 3. **Fire**: after the skill's reaction delay, within the weapon's range
 *    band, and only once the aim error is inside the skill's tolerance of the
 *    target's angular size. Hitscan holds the button (assault in bursts at
 *    range to keep the spread heat down); rockets tap, or hold to load a salvo
 *    at long range, since the launcher fires on release. Precision weapons
 *    wait up to the skill's patience for a clean (head) shot, then take the
 *    body. The Redeemer fires unguided and only at far targets or clusters
 *    beyond the shooter's own safe distance. Holding mines, alt fire sets off
 *    an armed mine the target stands on.
 * 4. **Move**: strafe across the line of fire, flipping on a random timer and
 *    when the mesh runs out; hold the weapon's preferred ring by adding a
 *    radial component; dodge on flips and away from incoming projectiles; hop
 *    now and then. Beyond the ring the move is null so the path follower
 *    closes in around obstacles. With a precision weapon beyond
 *    `SETTLE_DISTANCE`, skilled bots settle: stand still (a zero move the
 *    controller honours) and scope in for a spell, then strafe again.
 *
 * All randomness comes from the controller's `Rng`, so matches replay.
 */
import { ammoOf, hasAmmo } from '../../../sim/inventory';
import { DEFAULT_MOVEMENT } from '../../../sim/movement';
import {
  Buttons,
  TICK_RATE,
  type EntityId,
  type MineState,
  type PawnState,
  type ProjectileState,
  type Tick,
  type Vec3,
  type WorldState,
} from '../../../sim/types';
import {
  HEAD_HEIGHT,
  eyePosition,
  loadMaxOf,
  loadTicks,
  rateTicks,
} from '../../../sim/weapons/core';
import { dodgeButton } from '../botController';
import type { CombatBehavior, CombatContext, CombatOutput } from '../combat';
import type { GoalKind } from '../goals';
import { distance, horizontalDirection, normalizeHorizontal } from '../math';
import { AimTracker, HEAD_RADIUS, TARGET_RADIUS, aimPoint } from './aim';
import { incomingThreat, type Threat } from './evade';
import {
  CLUSTER_RADIUS,
  HEADSHOT_SLACK,
  SETTLE_DISTANCE,
  SETTLE_REST,
  combatTuning,
  type CombatTuning,
} from './tuning';
import { chooseWeapon, effectiveRange, redeemerShot } from './weaponChoice';

/** Beyond the ring by more than this the path follower closes in, m. */
export const CLOSE_IN_MARGIN = 10;
/** Seconds between the bot's own dodges (the sim's cooldown is 0.5). */
export const DODGE_INTERVAL = 1.2;
/** Seconds between weapon switch requests. */
export const SWITCH_INTERVAL = 1;
/** Assault bursts: ticks on, ticks off, and the distance from which they apply. */
export const BURST_ON = 18;
export const BURST_OFF = 27;
export const BURST_DISTANCE = 12;
/** A target this slow vertically counts as grounded for leading and feet aim. */
export const GROUNDED_VERTICAL_SPEED = 0.5;
/** Splash aim tolerance uses this fraction of the splash radius as the target size. */
export const SPLASH_TOLERANCE = 0.5;
/** Ticks between alt-fire presses (scope toggles, mine detonation). */
export const ALT_INTERVAL = 12;
/** Own mines are set off only when the shooter stands this far outside their blast, m. */
export const DETONATE_MARGIN = 1;

/** A zero move: stand still while the controller keeps fighting (no path following). */
export const STAND_STILL: Readonly<Vec3> = Object.freeze({ x: 0, y: 0, z: 0 });

export interface CombatDebug {
  dist: number;
  error: number;
  tolerance: number;
  wantFire: boolean;
  loading: boolean;
  threat: Threat | null;
  /** Aiming at the head this tick (P47). */
  headshot: boolean;
  /** Standing still for a precision shot this tick (P47). */
  settled: boolean;
  /** Enemies within `CLUSTER_RADIUS` of the target, the target included. */
  cluster: number;
  /** Alt fire pressed to set off a mine the target stands on. */
  detonate: boolean;
}

interface ThreatRecord {
  noticed: Tick;
  dodge: boolean;
}

export class SkilledCombat implements CombatBehavior {
  readonly tracker = new AimTracker();
  private tuning: CombatTuning | null = null;
  private projectiles: readonly ProjectileState[] = [];
  private pawns: readonly PawnState[] = [];
  private mines: readonly MineState[] = [];
  private goalSource: (() => GoalKind | undefined) | null = null;
  private readonly threats = new Map<EntityId, ThreatRecord>();
  private strafeSign = 1;
  private strafeFlipTick = 0;
  private nextDodgeTick = 0;
  private lastJumpTick = -2;
  private nextSwitchTick = 0;
  /** Last tick (inclusive) the fire button stays down for a rocket load. */
  private pressUntil = -1;
  private nextShotTick = 0;
  private burstStart = 0;
  /** Tick a clean precision shot has been awaited since, or -1. */
  private patienceStart = -1;
  /** Settle cadence: settled until, then no settle before. */
  private settleUntil = -1;
  private settleRestUntil = 0;
  private nextAltTick = 0;
  private debug: CombatDebug | null = null;

  /** Last tick's numbers, for tests and overlays. */
  get lastDebug(): Readonly<CombatDebug> | null {
    return this.debug;
  }

  /**
   * The snapshot the controller is about to act on; `CombatContext` has no
   * world state. The projectiles in it are what dodging reacts to, the pawns
   * tell clusters apart and the mines are what alt fire can set off.
   * `CombatBotController` calls this before every `produce`.
   */
  observe(state: Readonly<WorldState>): void {
    const projectiles: ProjectileState[] = [];
    const pawns: PawnState[] = [];
    const mines: MineState[] = [];
    for (const e of state.entities) {
      if (e.kind === 'projectile') projectiles.push(e);
      else if (e.kind === 'pawn' && e.alive) pawns.push(e);
      else if (e.kind === 'mine') mines.push(e);
    }
    this.projectiles = projectiles;
    this.pawns = pawns;
    this.mines = mines;
    if (this.threats.size > 0) {
      const present = new Set(projectiles.map((p) => p.id));
      for (const id of this.threats.keys()) if (!present.has(id)) this.threats.delete(id);
    }
  }

  /** Lets the behavior read the controller's current goal kind (retreat tosses mines). */
  attachGoal(source: () => GoalKind | undefined): void {
    this.goalSource = source;
  }

  reset(): void {
    this.tracker.reset();
    this.pressUntil = -1;
    this.patienceStart = -1;
    this.settleUntil = -1;
    this.debug = null;
  }

  update(ctx: CombatContext): CombatOutput {
    const { self, target, weapons, tick, rng } = ctx;
    const tuning = this.tuningFor(ctx.profile.level);
    const eye = eyePosition(self);
    const dist = distance(self.position, target.position);
    const visible = target.visible;
    const held = self.weapon;
    const def = held ? weapons[held].primary : null;
    const range = held ? effectiveRange(self, held, weapons) : null;
    const precision = range?.precision === true;
    const loading = this.pressUntil >= tick;
    const cluster = this.clusterAt(self.id, target.position);
    const retreating = this.goalSource?.() === 'retreat';

    // 1. Weapon.
    let weapon = 0;
    if (!loading && self.pendingWeapon === null && tick >= this.nextSwitchTick) {
      const wanted = chooseWeapon(self, dist, weapons, undefined, {
        cluster,
        retreating,
        level: ctx.profile.level,
      });
      if (wanted && wanted !== held) {
        weapon = weapons[wanted].slot;
        this.nextSwitchTick = tick + Math.round(SWITCH_INTERVAL * TICK_RATE);
      }
    }

    // 2. Aim.
    const targetGrounded = Math.abs(target.velocity.y) < GROUNDED_VERTICAL_SPEED;
    const headshot =
      tuning.headshots &&
      def !== null &&
      def.behavior === 'hitscan' &&
      (def.headshotMultiplier ?? 1) > 1 &&
      dist * tuning.aimNoise < HEAD_HEIGHT * HEADSHOT_SLACK;
    const point =
      visible && def
        ? aimPoint({
            eye,
            position: target.position,
            velocity: target.velocity,
            grounded: targetGrounded,
            mode: def,
            tuning,
            headshot,
          })
        : target.position;
    const ownSpeed = Math.hypot(self.velocity.x, self.velocity.z);
    const track = this.tracker.update(self.yaw, self.pitch, {
      eye,
      point,
      tuning,
      rng,
      motion: precision ? ownSpeed / DEFAULT_MOVEMENT.groundSpeed : 0,
      targetRadius: headshot ? HEAD_RADIUS : TARGET_RADIUS,
    });

    // 3. Fire.
    let buttons = 0;
    const reacted = tick - target.sightedAt >= Math.round(ctx.profile.reactionSeconds * TICK_RATE);
    const armed = held !== null && self.pendingWeapon === null && hasAmmo(self, held, weapons);
    let inRange = range !== null && dist <= range.engage && dist > range.safe;
    if (held === 'redeemer' && !redeemerShot(self, dist, weapons, cluster)) inRange = false;
    const splash = def?.splashRadius ?? 0;
    const bodyAngle = Math.atan2(TARGET_RADIUS, Math.max(dist, 0.1));
    let tolerance =
      splash > 0
        ? Math.atan2(Math.max(TARGET_RADIUS, splash * SPLASH_TOLERANCE), Math.max(dist, 0.1))
        : track.targetAngle;
    const wantShot = visible && reacted && armed && inRange && def !== null;
    // Patience: a precision weapon waits for the clean shot, then takes the body.
    if (wantShot && precision) {
      if (this.patienceStart < 0) this.patienceStart = tick;
      if (headshot && tick - this.patienceStart >= tuning.patience * TICK_RATE) {
        tolerance = bodyAngle;
      }
    } else {
      this.patienceStart = -1;
    }
    const onTarget = track.error <= Math.max(tuning.fireTolerance * tolerance, tuning.fireSlack);
    const wantFire = wantShot && onTarget;

    if (def && held && loadMaxOf(def) > 1) {
      // Rocket launcher: fires on release, so press for one tick or hold to load.
      if (loading) {
        buttons |= Buttons.Fire;
      } else if (wantFire && tick >= this.nextShotTick) {
        let loads = 1;
        const shots = ammoOf(self, held, weapons) / Math.max(1, def.ammoPerShot);
        if (tuning.loadsRockets && range && dist > range.max && shots >= 3 && rng.nextBool(0.5)) {
          loads = 2 + (rng.nextBool(0.4) ? 1 : 0);
        }
        const hold = loads > 1 ? loadTicks(def) * (loads - 1) + 2 : 1;
        this.pressUntil = tick + hold - 1;
        this.nextShotTick = tick + hold + rateTicks(def) + 1;
        buttons |= Buttons.Fire;
      }
    } else if (wantFire && def) {
      const bursty = tuning.bursts && def.behavior === 'hitscan' && def.rate <= 0.15;
      if (bursty && dist > BURST_DISTANCE) {
        if ((tick - this.burstStart) % (BURST_ON + BURST_OFF) < BURST_ON) buttons |= Buttons.Fire;
      } else {
        buttons |= Buttons.Fire;
      }
      if (precision) this.patienceStart = -1;
    } else {
      this.burstStart = tick;
    }

    // Mines in hand: set off an armed one the target stands on, from outside its blast.
    let detonate = false;
    if (held === 'mines' && visible && tick >= this.nextAltTick && splash > 0) {
      detonate = this.mines.some(
        (m) =>
          m.owner === self.id &&
          m.armed &&
          distance(m.position, target.position) <= splash &&
          distance(m.position, self.position) > splash + DETONATE_MARGIN,
      );
      if (detonate) {
        buttons |= Buttons.AltFire;
        this.nextAltTick = tick + ALT_INTERVAL;
      }
    }

    // 4. Move.
    let move: Vec3 | null = null;
    const threat = this.threatFor(tick, self, tuning, rng);
    const settled = this.settle(tick, self, tuning, precision, visible, dist, threat, rng);
    if (settled) {
      move = STAND_STILL;
    } else if (visible && self.grounded && range) {
      const closeIn = Math.min(range.engage, range.max + CLOSE_IN_MARGIN);
      if (dist <= closeIn) {
        let dodge = false;
        if (tick >= this.strafeFlipTick) {
          this.strafeSign = rng.nextBool() ? 1 : -1;
          this.strafeFlipTick =
            tick + Math.round(rng.nextRange(tuning.strafeMin, tuning.strafeMax) * TICK_RATE);
          dodge = rng.nextBool(tuning.dodgeChance);
        }
        const toward = horizontalDirection(self.position, target.position) ?? { x: 0, y: 0, z: -1 };
        const perp = { x: -toward.z, y: 0, z: toward.x };
        if (threat) {
          const side = threat.away.x * perp.x + threat.away.z * perp.z;
          if (side !== 0) this.strafeSign = side > 0 ? 1 : -1;
          this.strafeFlipTick = Math.max(this.strafeFlipTick, tick + Math.round(0.4 * TICK_RATE));
          dodge = true;
        }
        let radial = 0;
        if (dist > range.max) radial = tuning.rangeDiscipline;
        else if (dist < range.min) radial = -(0.6 + 0.4 * tuning.rangeDiscipline);
        const compose = (sign: number, r: number): Vec3 | null =>
          normalizeHorizontal({
            x: perp.x * sign + toward.x * r,
            y: 0,
            z: perp.z * sign + toward.z * r,
          });
        let dir = compose(this.strafeSign, radial);
        if (dir && !ctx.canStep(dir)) {
          this.strafeSign = -this.strafeSign;
          this.strafeFlipTick = tick + Math.round(0.5 * TICK_RATE);
          dir = compose(this.strafeSign, radial);
          if (dir && !ctx.canStep(dir)) dir = radial !== 0 ? compose(0, radial) : null;
          if (dir && !ctx.canStep(dir)) dir = null;
        }
        move = dir;
        // A projectile dodge is a reflex and skips the strafe-dodge cadence.
        if (move && dodge && (threat !== null || tick >= this.nextDodgeTick)) {
          buttons |= dodgeButton(move, track.yaw);
          this.nextDodgeTick = tick + Math.round(DODGE_INTERVAL * TICK_RATE);
        } else if (
          move &&
          tick > this.lastJumpTick + 1 &&
          rng.nextBool(tuning.jumpRate / TICK_RATE)
        ) {
          buttons |= Buttons.Jump;
          this.lastJumpTick = tick;
        }
      }
    }

    // Scope: in while settled with a scoped weapon, out as soon as the bot moves again.
    const scoped = held !== null && weapons[held].alt.zoom !== undefined;
    if (scoped && !detonate && tick >= this.nextAltTick && self.pendingWeapon === null) {
      const wantZoom = settled && tuning.settles && ownSpeed < 1;
      if (wantZoom !== self.zoom > 1) {
        buttons |= Buttons.AltFire;
        this.nextAltTick = tick + ALT_INTERVAL;
      }
    }

    this.debug = {
      dist,
      error: track.error,
      tolerance,
      wantFire,
      loading,
      threat,
      headshot,
      settled,
      cluster,
      detonate,
    };
    return { yaw: track.yaw, pitch: track.pitch, buttons, move, weapon };
  }

  private tuningFor(level: number): CombatTuning {
    if (!this.tuning || this.tuning.level !== level) this.tuning = combatTuning(level);
    return this.tuning;
  }

  /** Live enemies within `CLUSTER_RADIUS` of `at`, at least 1 (the target itself). */
  private clusterAt(selfId: EntityId, at: Readonly<Vec3>): number {
    let n = 0;
    for (const p of this.pawns) {
      if (p.id !== selfId && distance(p.position, at) <= CLUSTER_RADIUS) n++;
    }
    return Math.max(1, n);
  }

  /**
   * Whether to stand still this tick: a precision weapon, a visible target
   * beyond `SETTLE_DISTANCE`, nothing incoming, and the settle cadence (up to
   * `settleSeconds` settled, then at least `SETTLE_REST` strafing).
   */
  private settle(
    tick: Tick,
    self: Readonly<PawnState>,
    tuning: CombatTuning,
    precision: boolean,
    visible: boolean,
    dist: number,
    threat: Threat | null,
    rng: CombatContext['rng'],
  ): boolean {
    const wants =
      tuning.settles &&
      precision &&
      visible &&
      self.grounded &&
      dist > SETTLE_DISTANCE &&
      threat === null;
    if (!wants) {
      if (this.settleUntil >= tick) this.endSettle(tick);
      return false;
    }
    if (this.settleUntil >= tick) return true;
    // A settle that ran its course this tick starts the rest.
    if (this.settleUntil >= 0 && this.settleRestUntil <= this.settleUntil) this.endSettle(tick);
    if (tick < this.settleRestUntil) return false;
    const seconds = tuning.settleSeconds * rng.nextRange(0.6, 1);
    this.settleUntil = tick + Math.max(1, Math.round(seconds * TICK_RATE));
    return true;
  }

  private endSettle(tick: Tick): void {
    this.settleUntil = tick - 1;
    this.settleRestUntil = tick + Math.round(SETTLE_REST * TICK_RATE);
  }

  /** The incoming projectile to dodge now, if the skill noticed and chose to. */
  private threatFor(
    tick: Tick,
    self: Readonly<PawnState>,
    tuning: CombatTuning,
    rng: CombatContext['rng'],
  ): Threat | null {
    if (this.projectiles.length === 0 || tuning.evadeChance <= 0) return null;
    const t = incomingThreat(self.position, self.id, this.projectiles);
    if (!t) return null;
    let rec = this.threats.get(t.projectile);
    if (!rec) {
      rec = { noticed: tick, dodge: rng.nextBool(tuning.evadeChance) };
      this.threats.set(t.projectile, rec);
    }
    if (!rec.dodge) return null;
    if (tick - rec.noticed < tuning.evadeReaction * TICK_RATE) return null;
    return t;
  }
}
