/**
 * Bot perception with memory (docs/DESIGN.md §9).
 *
 * - Vision: a cone plus a line-of-sight check to each live enemy, run at
 *   10 Hz on a tick offset so bots do not all raycast together.
 * - Hearing: weapon fire, footsteps, jump pads and landings within the
 *   hearing radius leave a "noise" memory. Sessions pass events through
 *   `hear`; because `Controller.produce` only sees state, newly fired enemy
 *   projectiles in the snapshot count as noise too.
 * - Memory: last-known position and velocity per enemy; confidence decays to
 *   0 over `memorySeconds` after the last sighting or sound.
 * - Hints (P35): a longer-lived "where was it last" per enemy that outlives
 *   the memory window, own deaths and hunt arrivals, so goal selection can
 *   keep hunting and pull roaming toward the fight. Being hit, a death, a
 *   respawn or a pickup taken within earshot also leave hints; gunfire and
 *   pads carry farther than footsteps.
 */
import { NO_ENTITY, TICK_RATE } from '../../sim/types';
import type {
  EntityId,
  PawnId,
  PawnState,
  SimEvent,
  Tick,
  Vec3,
  WorldState,
} from '../../sim/types';
import { directionFromAngles, eyePosition } from '../../sim/weapons/core';
import { copy, distance } from './math';
import type { SkillProfile } from './skill';
import type { BotSenses } from './types';

export interface EnemyMemory {
  pawn: PawnId;
  /** Last known capsule center. */
  position: Vec3;
  velocity: Vec3;
  /** Tick of the last sighting or sound. */
  tick: Tick;
  /** Seen on the latest vision pass. */
  visible: boolean;
  /** Tick the current unbroken sighting began; for reaction delay. */
  sightedAt: Tick;
  source: 'sight' | 'sound';
}

/** Where an enemy was last seen or heard, kept for `HINT_SECONDS`. */
export interface EnemyHint {
  pawn: PawnId;
  position: Vec3;
  velocity: Vec3;
  tick: Tick;
  source: 'sight' | 'sound';
  /** A hunt reached this spot and found nobody. */
  searched: boolean;
}

export interface PerceptionOptions {
  pawnId: PawnId;
  senses: BotSenses;
  profile: SkillProfile;
  /** Ticks between vision passes (default 6: 10 Hz). */
  interval?: number;
  /** Offset of this bot's vision ticks within the interval. */
  phase?: number;
}

/** Footsteps carry this fraction of the hearing radius. */
const FOOTSTEP_RANGE = 0.6;
/** Gunfire carries this multiple of the hearing radius. */
export const GUNFIRE_RANGE = 2;
/** Jump pads, landings, dodges, pickups and respawns carry this multiple. */
export const CUE_RANGE = 1.5;
/** Seconds a hint is kept after the last sighting or sound. */
export const HINT_SECONDS = 30;

export class Perception {
  readonly pawnId: PawnId;
  private readonly senses: BotSenses;
  private readonly profile: SkillProfile;
  private readonly interval: number;
  private readonly phase: number;
  private readonly memories = new Map<PawnId, EnemyMemory>();
  private readonly hints = new Map<PawnId, EnemyHint>();
  /** Projectiles already treated as noise. */
  private readonly knownProjectiles = new Set<EntityId>();

  constructor(options: PerceptionOptions) {
    this.pawnId = options.pawnId;
    this.senses = options.senses;
    this.profile = options.profile;
    this.interval = Math.max(1, options.interval ?? 6);
    this.phase = options.phase ?? 0;
  }

  /** Every memory, visible ones first, then by recency. */
  all(): EnemyMemory[] {
    return [...this.memories.values()].sort(
      (a, b) => Number(b.visible) - Number(a.visible) || b.tick - a.tick,
    );
  }

  get(pawn: PawnId): EnemyMemory | undefined {
    return this.memories.get(pawn);
  }

  /** 1 while visible, fading to 0 over the memory window. */
  confidence(m: Readonly<EnemyMemory>, tick: Tick): number {
    if (m.visible) return 1;
    const life = this.profile.memorySeconds * TICK_RATE;
    return Math.max(0, 1 - (tick - m.tick) / life);
  }

  /** The enemy to act on: the nearest visible one, else the most confident memory. */
  target(tick: Tick, self: Readonly<PawnState>): EnemyMemory | null {
    let best: EnemyMemory | null = null;
    let bestKey = -Infinity;
    for (const m of this.memories.values()) {
      const c = this.confidence(m, tick);
      if (c <= 0) continue;
      const key = (m.visible ? 1000 : 0) + c * 100 - distance(self.position, m.position) / 100;
      if (key > bestKey) {
        bestKey = key;
        best = m;
      }
    }
    return best;
  }

  forget(pawn: PawnId): void {
    this.memories.delete(pawn);
  }

  /** A hunt reached the spot: drop the memory and mark the hint searched. */
  searched(pawn: PawnId): void {
    this.memories.delete(pawn);
    const h = this.hints.get(pawn);
    if (h) h.searched = true;
  }

  /** Own death: short-term memory goes, hints stay (the killer is still around there). */
  clear(): void {
    this.memories.clear();
    this.knownProjectiles.clear();
  }

  /** The freshest hint no older than `HINT_SECONDS`, searched ones included. */
  hint(tick: Tick): EnemyHint | null {
    let best: EnemyHint | null = null;
    for (const h of this.hints.values()) {
      if (tick - h.tick > HINT_SECONDS * TICK_RATE) continue;
      if (!best || h.tick > best.tick) best = h;
    }
    return best;
  }

  /** The hint for one enemy, if it is still fresh. */
  hintFor(pawn: PawnId, tick: Tick): EnemyHint | null {
    const h = this.hints.get(pawn);
    return h && tick - h.tick <= HINT_SECONDS * TICK_RATE ? h : null;
  }

  /** Seconds since `h` was last updated. */
  static age(h: Readonly<EnemyHint>, tick: Tick): number {
    return (tick - h.tick) / TICK_RATE;
  }

  /** One tick: forget the dead, run vision when due, listen for new projectiles, decay. */
  update(tick: Tick, self: Readonly<PawnState>, state: Readonly<WorldState>): void {
    const enemies = new Map<PawnId, PawnState>();
    for (const e of state.entities) {
      if (e.kind === 'pawn' && e.id !== self.id && e.alive) enemies.set(e.id, e);
    }
    for (const id of this.memories.keys()) if (!enemies.has(id)) this.memories.delete(id);
    for (const id of this.hints.keys()) if (!enemies.has(id)) this.hints.delete(id);

    if ((tick + this.phase) % this.interval === 0) this.look(tick, self, enemies);
    this.listenToProjectiles(tick, self, state, enemies);

    for (const [id, m] of this.memories) {
      if (m.visible) this.setHint(m.pawn, m.position, m.velocity, m.tick, 'sight');
      if (this.confidence(m, tick) <= 0) this.memories.delete(id);
    }
    for (const [id, h] of this.hints) {
      if (tick - h.tick > HINT_SECONDS * TICK_RATE) this.hints.delete(id);
    }
  }

  /** Noise from this tick's events (optional; sessions that have the events call it). */
  hear(
    tick: Tick,
    self: Readonly<PawnState>,
    events: readonly SimEvent[],
    state: Readonly<WorldState>,
  ): void {
    const range = this.profile.hearingRange;
    for (const ev of events) {
      // Being hit or killed tells where the shooter is, whatever the range.
      if (ev.type === 'damage' && ev.target === self.id && ev.instigator !== self.id) {
        const other = this.findPawn(state, ev.instigator);
        if (other?.alive) {
          if (self.alive) this.noise(tick, other);
          else this.setHint(other.id, other.position, other.velocity, tick, 'sound');
        }
        continue;
      }
      if (ev.type === 'death' && ev.victim === self.id && ev.killer !== self.id) {
        const other = this.findPawn(state, ev.killer);
        if (other?.alive) this.setHint(other.id, other.position, other.velocity, tick, 'sound');
        continue;
      }
      if (!self.alive) continue;
      let pawn: PawnId;
      let at: Vec3 | undefined;
      let reach = range * CUE_RANGE;
      switch (ev.type) {
        case 'shotFired':
          pawn = ev.pawn;
          at = ev.origin;
          reach = range * GUNFIRE_RANGE;
          break;
        case 'footstep':
          pawn = ev.pawn;
          at = ev.position;
          reach = range * FOOTSTEP_RANGE;
          break;
        case 'respawn':
          pawn = ev.pawn;
          at = ev.pose.position;
          break;
        case 'jumpPad':
        case 'land':
        case 'dodge':
        case 'pickupTaken':
          pawn = ev.pawn;
          break;
        default:
          continue;
      }
      if (pawn === NO_ENTITY || pawn === self.id) continue;
      const other = this.findPawn(state, pawn);
      if (!other?.alive) continue;
      const where = at ?? other.position;
      if (distance(self.position, where) > reach) continue;
      this.noise(tick, other);
    }
  }

  private look(tick: Tick, self: Readonly<PawnState>, enemies: Map<PawnId, PawnState>): void {
    const eye = eyePosition(self);
    const view = directionFromAngles(self.yaw, self.pitch);
    const cosHalf = Math.cos(this.profile.visionCone / 2);
    for (const p of enemies.values()) {
      const seen = this.canSee(eye, view, cosHalf, p);
      const m = this.memories.get(p.id);
      if (seen) {
        if (m) {
          m.position = copy(p.position);
          m.velocity = copy(p.velocity);
          m.tick = tick;
          if (!m.visible) m.sightedAt = tick;
          m.visible = true;
          m.source = 'sight';
        } else {
          this.memories.set(p.id, {
            pawn: p.id,
            position: copy(p.position),
            velocity: copy(p.velocity),
            tick,
            visible: true,
            sightedAt: tick,
            source: 'sight',
          });
        }
      } else if (m) {
        m.visible = false;
      }
    }
  }

  private canSee(
    eye: Readonly<Vec3>,
    view: Readonly<Vec3>,
    cosHalf: number,
    p: Readonly<PawnState>,
  ): boolean {
    const d = { x: p.position.x - eye.x, y: p.position.y - eye.y, z: p.position.z - eye.z };
    const dist = Math.hypot(d.x, d.y, d.z);
    if (dist > this.profile.visionRange) return false;
    if (dist > 1e-3) {
      const dot = (d.x * view.x + d.y * view.y + d.z * view.z) / dist;
      if (dot < cosHalf) return false;
    }
    return this.senses.canSee(eye, p.position);
  }

  private listenToProjectiles(
    tick: Tick,
    self: Readonly<PawnState>,
    state: Readonly<WorldState>,
    enemies: Map<PawnId, PawnState>,
  ): void {
    const present = new Set<EntityId>();
    for (const e of state.entities) {
      if (e.kind !== 'projectile') continue;
      present.add(e.id);
      if (this.knownProjectiles.has(e.id)) continue;
      this.knownProjectiles.add(e.id);
      const owner = enemies.get(e.owner);
      if (!owner) continue;
      if (distance(self.position, e.position) > this.profile.hearingRange) continue;
      this.noise(tick, owner);
    }
    for (const id of this.knownProjectiles) if (!present.has(id)) this.knownProjectiles.delete(id);
  }

  private setHint(
    pawn: PawnId,
    position: Readonly<Vec3>,
    velocity: Readonly<Vec3>,
    tick: Tick,
    source: EnemyHint['source'],
  ): void {
    const h = this.hints.get(pawn);
    if (h && h.tick > tick) return;
    this.hints.set(pawn, {
      pawn,
      position: copy(position),
      velocity: copy(velocity),
      tick,
      source,
      searched: false,
    });
  }

  /** Record a sound from `other` at its current position without marking it visible. */
  private noise(tick: Tick, other: Readonly<PawnState>): void {
    const m = this.memories.get(other.id);
    if (m?.visible) return;
    this.setHint(other.id, other.position, other.velocity, tick, 'sound');
    if (m) {
      m.position = copy(other.position);
      m.velocity = copy(other.velocity);
      m.tick = tick;
      m.source = 'sound';
    } else {
      this.memories.set(other.id, {
        pawn: other.id,
        position: copy(other.position),
        velocity: copy(other.velocity),
        tick,
        visible: false,
        sightedAt: tick,
        source: 'sound',
      });
    }
  }

  private findPawn(state: Readonly<WorldState>, id: PawnId): PawnState | undefined {
    const e = state.entities.find((x) => x.id === id);
    return e?.kind === 'pawn' ? e : undefined;
  }
}
