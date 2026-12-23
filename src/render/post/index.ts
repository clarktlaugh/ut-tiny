/**
 * Post-processing and quality presets (docs/DESIGN.md §8.3, §11, §12): the
 * preset table every renderer reads and the `EffectComposer` chain the client
 * draws the world through.
 */
export {
  DEFAULT_EXPOSURE,
  POST_PASS_NAMES,
  POST_PRESETS,
  QUALITY_PRESETS,
  parseQualityPreset,
  postPreset,
  presetPasses,
  type AaMode,
  type AoMode,
  type PostPassName,
  type PostPreset,
  type QualityPreset,
} from './presets';
export {
  BLOOM_PARAMS,
  ExposedBloomPass,
  GTAO_PARAMS,
  PostChain,
  activePost,
  skipsAO,
  type OverlayDraw,
  type PostChainOptions,
  type PostPipeline,
} from './postChain';
export { ExposedHighPassShader, bloomSource, type BloomFilterParams } from './bloomShader';
export { GradeShader } from './gradeShader';
export { applyShadowPreset, type ShadowMapOwner } from './shadows';
