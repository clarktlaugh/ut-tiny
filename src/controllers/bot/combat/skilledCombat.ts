/**
 * Skilled combat behavior (docs/DESIGN.md §9 "Combat"): the `CombatBehavior`
 * P21 left a seam for. Per tick, given the enemy the controller wants fought:
 *
 * 1. **Weapon**: `chooseWeapon` picks from the range × weapon table with an
 *    ammo bias; switches are rate-limited and never interrupt a rocket load.
 * 2. **Aim**: `aimPoint` leads projectiles by travel time and puts rockets at
 *    a grounded target's feet; `AimTracker` turns the view there over time
 *    with skill-sized wander instead of snapping.
 * 3. **Fire**: after the skill's reaction delay, within the weapon's range
 *    band, and only once the aim error is inside the skill's tolerance of the
 *    target's angular size. Hitscan holds the button (assault in bursts at
 *    range to keep the spread heat down); rockets tap, or hold to load a salvo
 *    at long range, since the launcher fires on release.
 * 4. **Move**: strafe across the line of fire, flipping on a random timer and
 *    when the mesh runs out; hold the weapon's preferred ring by adding a
 *    radial component; dodge on flips and away from incoming projectiles; hop
 *    now and then. Beyond the ring the move is null so the path follower
 *    closes in around obstacles.
 *
 * All randomness comes from the controller's `Rng`, so matches replay.
 */
import { ammoOf, hasAmmo } from '../../../sim/inventory';
import {
  Buttons,
  TICK_RATE,
  type EntityId,
  type PawnState,
  type ProjectileState,
  type Tick,
  type Vec3,
  type WorldState,
} from '../../../sim/types';
import { eyePosition, loadMaxOf, loadTicks, rateTicks } from '../../../sim/weapons/core';
import { dodgeButton } from '../botController';
import type { CombatBehavior, CombatContext, CombatOutput } from '../combat';
import { distance, horizontalDirection, normalizeHorizontal } from '../math';
import { AimTracker, TARGET_RADIUS, aimPoint } from './aim';
import { incomingThreat, type Threat } from './evade';
import { WEAPON_RANGES, combatTuning, type CombatTuning } from './tuning';
import { chooseWeapon } from './weaponChoice';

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

export interface CombatDebug {
  dist: number;
  error: number;
  tolerance: number;
  wantFire: boolean;
  loading: boolean;
  threat: Threat | null;
}

interface ThreatRecord {
  noticed: Tick;
  dodge: boolean;
}

export class SkilledCombat implements CombatBehavior {
  readonly tracker = new AimTracker();
  private tuning: CombatTuning | null = null;
  private projectiles: readonly ProjectileState[] = [];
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
  private debug: CombatDebug | null = null;

  /** Last tick's numbers, for tests and overlays. */
  get lastDebug(): Readonly<CombatDebug> | null {
    return this.debug;
  }

  /**
   * The snapshot the controller is about to act on; `CombatContext` has no
   * world state, and the projectiles in it are what dodging reacts to.
   * `CombatBotController` calls this before every `produce`.
   */
  observe(state: Readonly<WorldState>): void {
    const list: ProjectileState[] = [];
    for (const e of state.entities) if (e.kind === 'projectile') list.push(e);
    this.projectiles = list;
    if (this.threats.size > 0) {
      const present = new Set(list.map((p) => p.id));
      for (const id of this.threats.keys()) if (!present.has(id)) this.threats.delete(id);
    }
  }

  reset(): void {
    this.tracker.reset();
    this.pressUntil = -1;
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
    const range = held ? WEAPON_RANGES[held] : null;
    const loading = this.pressUntil >= tick;

    // 1. Weapon.
    let weapon = 0;
    if (!loading && self.pendingWeapon === null && tick >= this.nextSwitchTick) {
      const wanted = chooseWeapon(self, dist, weapons);
      if (wanted && wanted !== held) {
        weapon = weapons[wanted].slot;
        this.nextSwitchTick = tick + Math.round(SWITCH_INTERVAL * TICK_RATE);
      }
    }

    // 2. Aim.
    const targetGrounded = Math.abs(target.velocity.y) < GROUNDED_VERTICAL_SPEED;
    const point =
      visible && def
        ? aimPoint({
            eye,
            position: target.position,
            velocity: target.velocity,
            grounded: targetGrounded,
            mode: def,
            tuning,
          })
        : target.position;
    const track = this.tracker.update(self.yaw, self.pitch, { eye, point, tuning, rng });

    // 3. Fire.
    let buttons = 0;
    const reacted = tick - target.sightedAt >= Math.round(ctx.profile.reactionSeconds * TICK_RATE);
    const armed = held !== null && self.pendingWeapon === null && hasAmmo(self, held, weapons);
    const inRange = range !== null && dist <= range.engage && dist > range.safe;
    const splash = def?.splashRadius ?? 0;
    const tolerance =
      splash > 0
        ? Math.atan2(Math.max(TARGET_RADIUS, splash * SPLASH_TOLERANCE), Math.max(dist, 0.1))
        : track.targetAngle;
    const onTarget = track.error <= Math.max(tuning.fireTolerance * tolerance, tuning.fireSlack);
    const wantFire = visible && reacted && armed && inRange && onTarget && def !== null;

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
    } else {
      this.burstStart = tick;
    }

    // 4. Move.
    let move: Vec3 | null = null;
    const threat = this.threatFor(tick, self, tuning, rng);
    if (visible && self.grounded && range) {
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

    this.debug = { dist, error: track.error, tolerance, wantFire, loading, threat };
    return { yaw: track.yaw, pitch: track.pitch, buttons, move, weapon };
  }

  private tuningFor(level: number): CombatTuning {
    if (!this.tuning || this.tuning.level !== level) this.tuning = combatTuning(level);
    return this.tuning;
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
