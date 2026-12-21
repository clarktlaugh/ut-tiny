/**
 * Render quality for demos (docs/DESIGN.md §8.3, §12): the same three presets
 * as the game's settings (`low | medium | high`, table in
 * `src/render/post/presets.ts`). Touch devices get low, desktops high;
 * `?quality=low|medium|high` overrides the choice.
 */
import {
  POST_PRESETS,
  parseQualityPreset,
  type PostPreset,
  type QualityPreset,
} from '../../render/post';

export type QualityLevel = QualityPreset;

export interface Quality extends PostPreset {
  readonly level: QualityLevel;
  /** MSAA for demos that draw straight to the canvas (the client's post chain does its own AA). */
  readonly antialias: boolean;
}

function quality(preset: PostPreset): Quality {
  return { ...preset, antialias: preset.level !== 'low' };
}

export const QUALITY: Readonly<Record<QualityLevel, Quality>> = Object.freeze({
  low: quality(POST_PRESETS.low),
  medium: quality(POST_PRESETS.medium),
  high: quality(POST_PRESETS.high),
});

export interface QualityEnv {
  /** Primary pointer is coarse (a phone or tablet). */
  readonly touch: boolean;
  /** Value of the `quality` query parameter, if any. */
  readonly override?: string | null;
}

export function chooseQuality(env: QualityEnv): Quality {
  const forced = parseQualityPreset(env.override);
  if (forced) return QUALITY[forced];
  return env.touch ? QUALITY.low : QUALITY.high;
}

/** Pixel ratio to hand the renderer: `min(dpr, cap) × scale`, never below 0.5. */
export function pixelRatioFor(quality: Quality, devicePixelRatio: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const scale = Math.min(1, Math.max(0, quality.renderScale));
  return Math.max(0.5, Math.min(dpr, quality.maxPixelRatio) * scale);
}

/** The part of `SettingsStore` the shell writes the chosen preset to. */
export interface QualityStore {
  get(): { readonly quality: QualityPreset };
  update(patch: { quality: QualityPreset }): unknown;
}

/**
 * Write the shell's preset into a settings store (which persists it), so a
 * client built on that store draws with the same preset. Returns true if the
 * stored value changed.
 */
export function persistQuality(store: QualityStore, quality: Quality): boolean {
  if (store.get().quality === quality.level) return false;
  store.update({ quality: quality.level });
  return true;
}
