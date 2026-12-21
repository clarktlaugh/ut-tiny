/**
 * Quality presets (docs/DESIGN.md §8.3 "Quality presets", §11, §12): the one
 * table the client, the post chain and the demo shell read.
 *
 * - low (phones): no shadows, no AO, bloom, FXAA, render scale 0.75.
 * - medium: 1 k shadows, GTAO at half resolution, bloom, SMAA.
 * - high: 2 k shadows, GTAO at full resolution, bloom, SMAA, and the
 *   picture-in-picture body view drawn through its own small chain.
 *
 * Every preset ends with ACES filmic tonemapping (the output pass) and a mild
 * vignette and film grain.
 */
import { QUALITY_PRESETS, type QualityPreset } from '../../app/settings';

export { QUALITY_PRESETS, type QualityPreset };

/** Ambient occlusion: off, or GTAO at half or full drawing resolution. */
export type AoMode = 'off' | 'half' | 'full';
/** Post antialiasing (the canvas has no MSAA when the chain runs). */
export type AaMode = 'fxaa' | 'smaa';

export interface PostPreset {
  readonly level: QualityPreset;
  /** Multiplies the capped device pixel ratio (at most 1). */
  readonly renderScale: number;
  /** Device pixel ratio is capped at this before `renderScale` applies. */
  readonly maxPixelRatio: number;
  readonly shadows: boolean;
  /** Shadow map edge in texels for shadow-casting lights; 0 when shadows are off. */
  readonly shadowMapSize: number;
  readonly ao: AoMode;
  readonly bloom: boolean;
  readonly aa: AaMode;
  /** Draw the picture-in-picture body view through post (else straight to the canvas). */
  readonly pipThroughPost: boolean;
}

export const POST_PRESETS: Readonly<Record<QualityPreset, PostPreset>> = Object.freeze({
  low: {
    level: 'low',
    renderScale: 0.75,
    maxPixelRatio: 2,
    shadows: false,
    shadowMapSize: 0,
    ao: 'off',
    bloom: true,
    aa: 'fxaa',
    pipThroughPost: false,
  },
  medium: {
    level: 'medium',
    renderScale: 1,
    maxPixelRatio: 2,
    shadows: true,
    shadowMapSize: 1024,
    ao: 'half',
    bloom: true,
    aa: 'smaa',
    pipThroughPost: false,
  },
  high: {
    level: 'high',
    renderScale: 1,
    maxPixelRatio: 2,
    shadows: true,
    shadowMapSize: 2048,
    ao: 'full',
    bloom: true,
    aa: 'smaa',
    pipThroughPost: true,
  },
});

/** Names of the chain's passes, in drawing order. */
export const POST_PASS_NAMES = [
  'render',
  'gtao',
  'viewmodel',
  'bloom',
  'output',
  'fxaa',
  'smaa',
  'grade',
] as const;
export type PostPassName = (typeof POST_PASS_NAMES)[number];

/** Passes a preset turns on, in drawing order (`viewmodel` draws the weapon over the world). */
export function presetPasses(preset: Readonly<PostPreset>): PostPassName[] {
  return POST_PASS_NAMES.filter((name) => {
    switch (name) {
      case 'gtao':
        return preset.ao !== 'off';
      case 'bloom':
        return preset.bloom;
      case 'fxaa':
        return preset.aa === 'fxaa';
      case 'smaa':
        return preset.aa === 'smaa';
      default:
        return true;
    }
  });
}

/** `low`, `medium` or `high` for a string, else null. */
export function parseQualityPreset(value: string | null | undefined): QualityPreset | null {
  return (QUALITY_PRESETS as readonly string[]).includes(value ?? '')
    ? (value as QualityPreset)
    : null;
}

/** The preset for a level, falling back to medium for junk. */
export function postPreset(level: string | null | undefined): PostPreset {
  return POST_PRESETS[parseQualityPreset(level) ?? 'medium'];
}

/**
 * Default ACES exposure until the map's art manifest supplies one (P72). The
 * placeholder lights were tuned for no tonemapping; ACES darkens mid-tones, so
 * this lifts them back to about the old brightness.
 */
export const DEFAULT_EXPOSURE = 1.1;
