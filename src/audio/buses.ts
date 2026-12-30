/**
 * Mixer buses (docs/DESIGN.md §8.4).
 *
 * - `world`: positional sounds from other pawns and the environment.
 * - `local`: the local player's own weapon, footsteps, pain and pickups,
 *   played non-positionally so they sit in the middle of the mix.
 * - `ui`: hit confirmation and menu sounds.
 * - `announcer`: announcer lines.
 * - `music`: map ambience beds and music.
 *
 * The user's `VolumeSettings` (src/app/settings.ts) map onto them:
 * `sfx` scales world, local and ui; `music` and `announcer` scale their own
 * bus; `master` scales everything.
 */
import type { VolumeSettings } from '../app/settings';

export const BUSES = ['world', 'local', 'ui', 'announcer', 'music'] as const;
export type Bus = (typeof BUSES)[number];

/** Fixed trim per bus, applied under the user's volume so the mix is balanced by default. */
export const BUS_TRIM: Readonly<Record<Bus, number>> = {
  world: 1,
  local: 0.8,
  ui: 0.7,
  announcer: 1,
  music: 0.6,
};

/** Linear gains for each bus (excluding master) from the user's volume settings. */
export function busGains(volume: Readonly<VolumeSettings>): Record<Bus, number> {
  const sfx = clamp01(volume.sfx);
  return {
    world: BUS_TRIM.world * sfx,
    local: BUS_TRIM.local * sfx,
    ui: BUS_TRIM.ui * sfx,
    announcer: BUS_TRIM.announcer * clamp01(volume.announcer),
    music: BUS_TRIM.music * clamp01(volume.music),
  };
}

export function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/**
 * Buses that feed the room reverb (P73): the sfx buses that sound inside the
 * room (`world`, `local`) and the ambience bed (`music`). UI and announcer
 * stay dry.
 */
export const REVERB_BUSES: readonly Bus[] = ['world', 'local', 'music'];

/** A room reverb: the impulse to synthesize and how much of it to mix in. */
export interface ReverbPreset {
  /** Seconds for the tail to fall 60 dB. */
  decay: number;
  /** Gap before the tail, seconds. */
  preDelay: number;
  /** Low-pass cutoff of the tail, Hz. */
  damping: number;
  /** Linear gain of the wet (reverb) return. */
  wet: number;
}

/**
 * Reverb presets keyed by `AmbienceDef.reverb`. `none` (and any unknown key)
 * turns the reverb off.
 */
export const REVERB_PRESETS: Readonly<Record<string, ReverbPreset | null>> = {
  none: null,
  // A bare laundry room: hard walls, short bright tail.
  'small-room': { decay: 0.8, preDelay: 0.008, damping: 4500, wet: 1.2 },
  // The Kid's Bedroom (P106): a bigger room than the laundry, but carpet, a bed,
  // curtains of books and toys soak it up: a later, shorter, darker, drier tail.
  'medium-room': { decay: 0.55, preDelay: 0.014, damping: 2800, wet: 0.8 },
  // The Kitchen (P115): a room the laundry's size, but floor tiles, a tiled
  // backsplash, granite, steel and glass, with little soft to soak it up: the
  // longest, brightest tail of the three, its first reflection a touch earlier.
  'tiled-room': { decay: 1.1, preDelay: 0.007, damping: 6500, wet: 1.3 },
  // The Home Theater (P123): wall-to-wall carpet, a deep couch, a bean bag,
  // cushions, blankets and heavy curtains, a room built to kill reflections:
  // the shortest, darkest, driest tail of the four, its first reflection late.
  'soft-room': { decay: 0.4, preDelay: 0.016, damping: 2200, wet: 0.6 },
};

/** The preset for a key, or null for none / unknown. */
export function reverbPreset(key: string): ReverbPreset | null {
  return Object.hasOwn(REVERB_PRESETS, key) ? (REVERB_PRESETS[key] ?? null) : null;
}
