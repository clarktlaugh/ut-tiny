/**
 * Weapon buttons for the touch overlay (P32): one big tap target per sandbox
 * weapon, replacing the HUD's weapon bar on touch devices. A tap selects the
 * weapon the same way the 1–8 keys do, by pressing the key bound to its slot
 * on the player controller's input (the touch controller reads that input
 * too), so the switch goes through the normal command path. The button of
 * the weapon in hand is highlighted.
 */
import type { PlayerController } from '../../controllers/player/playerController';
import type { Bindings } from '../../controllers/player/bindings';
import type { PawnState, WeaponId } from '../../sim/types';
import { weaponSlot } from './config';

export interface WeaponButtonSpec {
  readonly weapon: WeaponId;
  readonly label: string;
}

export const WEAPON_BUTTONS: readonly WeaponButtonSpec[] = Object.freeze([
  { weapon: 'assault', label: 'RIFLE' },
  { weapon: 'rocket', label: 'ROCKET' },
  { weapon: 'shock', label: 'SHOCK' },
]);

/** The key code bound to a weapon's slot, or null when the slot is unbound. */
export function slotCode(bindings: Readonly<Bindings>, weapon: WeaponId): string | null {
  const action = `weapon${weaponSlot(weapon)}` as keyof Bindings;
  return bindings[action]?.[0] ?? null;
}

export interface WeaponButtons {
  readonly root: HTMLElement;
  /** Highlight the weapon in hand (or being switched to). */
  update(pawn: Readonly<PawnState> | undefined): void;
  /** Select a weapon as if its button was tapped. Returns false if its slot has no key. */
  select(weapon: WeaponId): boolean;
  dispose(): void;
}

export function mountWeaponButtons(options: {
  parent: HTMLElement;
  player: PlayerController;
  bindings: () => Readonly<Bindings>;
  now?: () => number;
}): WeaponButtons {
  const now = options.now ?? (() => performance.now());
  const root = document.createElement('div');
  root.className = 'cs-weapons';
  const buttons = new Map<WeaponId, HTMLButtonElement>();

  const select = (weapon: WeaponId): boolean => {
    const code = slotCode(options.bindings(), weapon);
    if (!code) return false;
    options.player.input.impulse(code, now());
    return true;
  };

  for (const spec of WEAPON_BUTTONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cs-weapon';
    b.dataset.weapon = spec.weapon;
    const slot = document.createElement('small');
    slot.textContent = String(weaponSlot(spec.weapon));
    b.append(slot, document.createTextNode(spec.label));
    // Keep the touch surface underneath from turning the tap into a look drag.
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      select(spec.weapon);
    });
    b.addEventListener('click', (e) => {
      // Keyboard activation (pointer taps were handled on pointerdown).
      if (e.detail === 0) select(spec.weapon);
    });
    buttons.set(spec.weapon, b);
    root.append(b);
  }
  options.parent.append(root);

  let shown: WeaponId | null | undefined;
  return {
    root,
    select,
    update(pawn) {
      const current = pawn?.alive ? (pawn.pendingWeapon ?? pawn.weapon) : null;
      if (current === shown) return;
      shown = current;
      for (const [weapon, b] of buttons) b.classList.toggle('cs-active', weapon === current);
    },
    dispose() {
      root.remove();
    },
  };
}
