/**
 * Sounds that come from state changes rather than events (P44, docs/DESIGN.md
 * §5, §8.4). The sim emits no event for these, so the tracker compares each
 * tick's `WorldState` with what it saw last time:
 *
 * - **Mine arm beep**: a mine's `armed` going false → true, positional at the
 *   mine (its owner hears it in the world too, so they can tell which one).
 * - **Scope**: the local pawn's `zoom` going from 1 to > 1 (`zoomIn`) and back
 *   (`zoomOut`). The scope alts are `action` modes with no `shotFired`.
 * - **Disc recall**: a translocator disc removed without its owner teleporting
 *   in the same batch plays `discRecall` by the owner (local bus for the local
 *   pawn). A teleport has its own sounds.
 *
 * First sight of an entity never plays anything (joining mid-match, or the
 * first tick after `reset`). Pure apart from its memory; DOM-free.
 */
import {
  NO_ENTITY,
  type EntityId,
  type PawnId,
  type SimEvent,
  type WorldState,
} from '../sim/types';
import { seededCue, type SoundCue } from './eventSounds';

export class StateSoundTracker {
  private readonly mines = new Map<EntityId, boolean>();
  /** Live discs and their owners. */
  private readonly discs = new Map<EntityId, PawnId>();
  private localZoomed: boolean | null = null;
  private localPawn: PawnId = NO_ENTITY;
  private readonly seen = new Set<EntityId>();

  /** Forget everything (map change, new match). */
  reset(): void {
    this.mines.clear();
    this.discs.clear();
    this.localZoomed = null;
    this.localPawn = NO_ENTITY;
  }

  /**
   * Cues for one tick: `events` are the tick's events (for teleports and
   * removals), `state` the resulting state. Appends to `out` and returns it.
   */
  cues(
    events: readonly SimEvent[],
    state: Readonly<WorldState>,
    localPawn: PawnId,
    out: SoundCue[] = [],
  ): SoundCue[] {
    const tick = state.tick;
    if (localPawn !== this.localPawn) {
      this.localPawn = localPawn;
      this.localZoomed = null;
    }

    // Discs removed this batch: recalled unless the owner teleported to them.
    for (const e of events) {
      if (e.type !== 'entityDestroyed') continue;
      const owner = this.discs.get(e.id);
      if (owner === undefined) continue;
      this.discs.delete(e.id);
      const teleported = events.some((t) => t.type === 'teleport' && t.pawn === owner);
      if (teleported) continue;
      if (owner === localPawn && localPawn !== NO_ENTITY) {
        out.push(seededCue('discRecall', 'local', undefined, 1, tick, owner));
      } else {
        const body = state.entities.find((p) => p.id === owner);
        if (body) out.push(seededCue('discRecall', 'world', body.position, 1, tick, owner));
      }
    }

    this.seen.clear();
    for (const ent of state.entities) {
      if (ent.kind === 'mine') {
        this.seen.add(ent.id);
        const was = this.mines.get(ent.id);
        if (was === false && ent.armed) {
          out.push(seededCue('mineArm', 'world', ent.position, 1, tick, ent.id));
        }
        this.mines.set(ent.id, ent.armed);
      } else if (ent.kind === 'projectile' && ent.projectileType === 'disc') {
        this.seen.add(ent.id);
        this.discs.set(ent.id, ent.owner);
      } else if (ent.kind === 'pawn' && ent.id === localPawn && localPawn !== NO_ENTITY) {
        const zoomed = ent.alive && ent.zoom > 1;
        // Dying or respawning drops the scope silently.
        if (this.localZoomed !== null && zoomed !== this.localZoomed && ent.alive) {
          out.push(seededCue(zoomed ? 'zoomIn' : 'zoomOut', 'local', undefined, 1, tick, ent.id));
        }
        this.localZoomed = zoomed;
      }
    }
    for (const id of this.mines.keys()) if (!this.seen.has(id)) this.mines.delete(id);
    // Discs gone without an entityDestroyed (state jump): forget them silently.
    for (const id of this.discs.keys()) if (!this.seen.has(id)) this.discs.delete(id);
    return out;
  }
}
