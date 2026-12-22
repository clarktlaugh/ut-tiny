/**
 * `BotController` with `SkilledCombat` wired in. The combat seam only sees
 * the enemy being fought, so this subclass hands the behavior each tick's
 * snapshot first; that is what lets it dodge projectiles, tell clusters
 * apart and set off its mines. It also honours a settled stance (P47: the
 * behavior's zero move means "stand still", which the base class would
 * steer into a brake), runs the `MineLayer` at a `layMines` goal, and
 * carries a sensible weapon while nobody is around (not while the
 * translocator helper has the disc out, P48). Sessions build bots with
 * `createCombatBot` (see the README).
 */
import { WEAPONS } from '../../../data/weapons';
import type { WeaponTable } from '../../../sim/inventory';
import type { InputCommand, PawnState, Tick, WorldState } from '../../../sim/types';
import { BotController, type BotOptions } from '../botController';
import { MineLayer } from './mineLayer';
import { SkilledCombat } from './skilledCombat';
import { combatTuning } from './tuning';
import { chooseWeapon } from './weaponChoice';

/** Distance the idle weapon is chosen for, m: a mid-range opener. */
export const IDLE_DISTANCE = 20;

export interface CombatBotOptions extends Omit<BotOptions, 'combat'> {
  /** The behavior to drive; a fresh `SkilledCombat` by default. */
  combat?: SkilledCombat;
}

export class CombatBotController extends BotController {
  readonly skilled: SkilledCombat;
  readonly layer = new MineLayer();
  private readonly table: WeaponTable;

  constructor(options: CombatBotOptions) {
    const skilled = options.combat ?? new SkilledCombat();
    super({ ...options, combat: skilled });
    this.skilled = skilled;
    this.table = options.weapons ?? WEAPONS;
    skilled.attachGoal(() => this.currentGoal?.kind);
  }

  override produce(tick: Tick, state: Readonly<WorldState>): InputCommand {
    this.skilled.observe(state);
    let cmd = super.produce(tick, state);
    const self = state.entities.find((e) => e.id === this.pawnId);
    if (self?.kind !== 'pawn' || !self.alive) {
      this.layer.reset();
      return cmd;
    }
    const combat = this.lastCombatOutput;
    if (combat && this.skilled.lastDebug?.settled) cmd = { ...cmd, moveX: 0, moveY: 0 };
    cmd = this.layer.update(
      tick,
      self,
      this.currentGoal,
      cmd,
      this.table,
      combatTuning(this.profile.level),
      combat !== null,
    );
    if (
      cmd.weapon === 0 &&
      !combat &&
      !this.layer.active &&
      !this.translocator.active &&
      self.pendingWeapon === null
    ) {
      // No enemy in mind: carry the weapon worth opening with, not whatever
      // was picked up last (the inventory auto-switches to the Redeemer).
      const slot = idleWeaponSlot(self, this.table, this.profile.level);
      if (slot) return { ...cmd, weapon: slot };
    }
    return cmd;
  }
}

/**
 * Slot to request while nobody is around, or 0 to keep the held weapon.
 * `level` is the bot's skill (precision weapons count less below Skilled, P82).
 */
export function idleWeaponSlot(
  self: Readonly<PawnState>,
  weapons: WeaponTable,
  level?: number,
): number {
  const wanted = chooseWeapon(
    self,
    IDLE_DISTANCE,
    weapons,
    undefined,
    level === undefined ? {} : { level },
  );
  return wanted && wanted !== self.weapon ? weapons[wanted].slot : 0;
}

/** A bot that fights with the P22 behavior; same options as `BotController`. */
export function createCombatBot(options: CombatBotOptions): CombatBotController {
  return new CombatBotController(options);
}
