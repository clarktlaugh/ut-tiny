/**
 * On-screen controls for the arsenal sandbox (P49):
 *
 * - **Weapon bar** (touch only; the HUD's own bar shows on desktop): one tap
 *   target per weapon, 1–8. A tap selects the weapon the same way the 1–8
 *   keys do, by pressing the key bound to its slot on the player controller's
 *   input (the touch controller reads that input too), so the switch goes
 *   through the normal command path. The weapon in hand is highlighted, each
 *   button shows its ammo (the HUD's ammo box is hidden on touch), and
 *   weapons that are out of ammo or missing are dimmed.
 * - **Actions** (touch and desktop): GIVE ALL, REFILL and the bot's loadout,
 *   which cycles ALL → SNIPER → SCOPED → MINES → XLOC → NUKE → OFF.
 *
 * Every button handles `pointerdown` and stops it, so a tap never turns into
 * a look drag or a stick on the touch surface underneath.
 */
import type { Bindings } from '../../controllers/player/bindings';
import type { PlayerController } from '../../controllers/player/playerController';
import type { PawnState, WeaponId } from '../../sim/types';
import {
  ARSENAL_WEAPONS,
  BOT_MODES,
  BOT_MODE_LABELS,
  WEAPON_LABELS,
  weaponSlot,
  type BotMode,
} from './config';

/** The key code bound to a weapon's slot, or null when the slot is unbound. */
export function slotCode(bindings: Readonly<Bindings>, weapon: WeaponId): string | null {
  const action = `weapon${weaponSlot(weapon)}` as keyof Bindings;
  return bindings[action]?.[0] ?? null;
}

/** The mode after `mode` in the cycle. */
export function nextBotMode(mode: BotMode): BotMode {
  const i = BOT_MODES.indexOf(mode);
  return BOT_MODES[(i + 1) % BOT_MODES.length] ?? 'all';
}

function tapButton(label: string, className: string, onTap: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    onTap();
  });
  b.addEventListener('click', (e) => {
    // Keyboard activation (pointer taps were handled on pointerdown).
    if (e.detail === 0) onTap();
  });
  return b;
}

export interface WeaponBar {
  readonly root: HTMLElement;
  update(
    pawn: Readonly<PawnState> | undefined,
    weapons: Readonly<Record<WeaponId, { ammo: { max: number } | null }>>,
  ): void;
  /** Select a weapon as if its button was tapped. Returns false if its slot has no key. */
  select(weapon: WeaponId): boolean;
  dispose(): void;
}

export function mountWeaponBar(options: {
  parent: HTMLElement;
  player: PlayerController;
  bindings: () => Readonly<Bindings>;
  now?: () => number;
}): WeaponBar {
  const now = options.now ?? (() => performance.now());
  const root = document.createElement('div');
  root.className = 'as-weapons';
  const buttons = new Map<WeaponId, HTMLButtonElement>();
  const ammoText = new Map<WeaponId, HTMLElement>();

  const select = (weapon: WeaponId): boolean => {
    const code = slotCode(options.bindings(), weapon);
    if (!code) return false;
    options.player.input.impulse(code, now());
    return true;
  };

  for (const weapon of ARSENAL_WEAPONS) {
    const b = tapButton('', 'as-weapon', () => select(weapon));
    b.dataset.weapon = weapon;
    const top = document.createElement('small');
    const slot = document.createElement('span');
    slot.textContent = String(weaponSlot(weapon));
    const ammo = document.createElement('span');
    ammo.className = 'as-ammo';
    top.append(slot, ammo);
    b.append(top, document.createTextNode(WEAPON_LABELS[weapon]));
    buttons.set(weapon, b);
    ammoText.set(weapon, ammo);
    root.append(b);
  }
  options.parent.append(root);

  let shown = '';
  return {
    root,
    select,
    update(pawn, weapons) {
      const current = pawn?.alive ? (pawn.pendingWeapon ?? pawn.weapon) : null;
      const rows = ARSENAL_WEAPONS.map((w) => {
        const owned = pawn?.owned.includes(w) ?? false;
        const infinite = weapons[w].ammo === null;
        const count = infinite ? -1 : (pawn?.ammo[w] ?? 0);
        return {
          w,
          usable: owned && (infinite || count > 0),
          text: !owned ? '' : infinite ? '∞' : String(count),
        };
      });
      const key = `${current}|${rows.map((r) => `${r.usable ? 1 : 0}${r.text}`).join(',')}`;
      if (key === shown) return;
      shown = key;
      for (const r of rows) {
        const b = buttons.get(r.w);
        if (!b) continue;
        b.classList.toggle('as-active', r.w === current);
        b.classList.toggle('as-empty', !r.usable);
        const a = ammoText.get(r.w);
        if (a) a.textContent = r.text;
      }
    },
    dispose() {
      root.remove();
    },
  };
}

export interface ActionBar {
  readonly root: HTMLElement;
  /** Show the bot's current mode on its button. */
  setBotMode(mode: BotMode): void;
  /** Flash a button's label briefly to confirm a tap. */
  confirm(which: 'give' | 'refill'): void;
  dispose(): void;
}

export function mountActionBar(options: {
  parent: HTMLElement;
  onGiveAll: () => void;
  onRefill: () => void;
  onBotMode: () => void;
  botMode: BotMode;
  /** Bot button shown (false when the demo runs without a bot). */
  hasBot: boolean;
}): ActionBar {
  const root = document.createElement('div');
  root.className = 'as-actions';
  const give = tapButton('GIVE ALL', 'as-action', options.onGiveAll);
  const refill = tapButton('REFILL', 'as-action', options.onRefill);
  const bot = tapButton(BOT_MODE_LABELS[options.botMode], 'as-action as-bot', options.onBotMode);
  bot.hidden = !options.hasBot;
  root.append(give, refill, bot);
  options.parent.append(root);
  const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
  return {
    root,
    setBotMode(mode) {
      bot.textContent = BOT_MODE_LABELS[mode];
      bot.classList.toggle('as-off', mode === 'off');
    },
    confirm(which) {
      const b = which === 'give' ? give : refill;
      b.classList.add('as-done');
      clearTimeout(timers.get(b));
      timers.set(
        b,
        setTimeout(() => b.classList.remove('as-done'), 350),
      );
    },
    dispose() {
      for (const t of timers.values()) clearTimeout(t);
      root.remove();
    },
  };
}
