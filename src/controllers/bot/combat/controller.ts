/**
 * `BotController` with `SkilledCombat` wired in. The combat seam only sees
 * the enemy being fought, so this subclass hands the behavior each tick's
 * snapshot first; that is what lets it dodge projectiles. Sessions build bots
 * with `createCombatBot` (see the README).
 */
import { WEAPONS } from '../../../data/weapons';
import type { WeaponTable } from '../../../sim/inventory';
import type { InputCommand, PawnState, Tick, WorldState } from '../../../sim/types';
import { BotController, type BotOptions } from '../botController';
import { SkilledCombat } from './skilledCombat';
import { chooseWeapon } from './weaponChoice';

/** Distance the idle weapon is chosen for, m: a mid-range opener. */
export const IDLE_DISTANCE = 20;

export interface CombatBotOptions extends Omit<BotOptions, 'combat'> {
  /** The behavior to drive; a fresh `SkilledCombat` by default. */
  combat?: SkilledCombat;
}

export class CombatBotController extends BotController {
  readonly skilled: SkilledCombat;
  private readonly table: WeaponTable;

  constructor(options: CombatBotOptions) {
    const skilled = options.combat ?? new SkilledCombat();
    super({ ...options, combat: skilled });
    this.skilled = skilled;
    this.table = options.weapons ?? WEAPONS;
  }

  override produce(tick: Tick, state: Readonly<WorldState>): InputCommand {
    this.skilled.observe(state);
    const cmd = super.produce(tick, state);
    if (cmd.weapon === 0 && !this.lastCombatOutput) {
      // No enemy in mind: carry the weapon worth opening with, not whatever
      // was picked up last (the inventory auto-switches to the Redeemer).
      const self = state.entities.find((e) => e.id === this.pawnId);
      if (self?.kind === 'pawn' && self.alive && self.pendingWeapon === null) {
        const slot = idleWeaponSlot(self, this.table);
        if (slot) return { ...cmd, weapon: slot };
      }
    }
    return cmd;
  }
}

/** Slot to request while nobody is around, or 0 to keep the held weapon. */
export function idleWeaponSlot(self: Readonly<PawnState>, weapons: WeaponTable): number {
  const wanted = chooseWeapon(self, IDLE_DISTANCE, weapons);
  return wanted && wanted !== self.weapon ? weapons[wanted].slot : 0;
}

/** A bot that fights with the P22 behavior; same options as `BotController`. */
export function createCombatBot(options: CombatBotOptions): CombatBotController {
  return new CombatBotController(options);
}
