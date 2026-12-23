/**
 * Realistic PBR materials with macro + detail layering (P65, docs/ART.md
 * section 12). The grey-box placeholder library stays in
 * `src/render/scene/materials.ts`.
 */
export {
  DEFAULT_ART_SCALE,
  FAMILY_PHYSICS,
  MATERIAL_OVERRIDES,
  detailFamily,
  detailRepeats,
  knownFamily,
  needsPhysical,
  rangeMid,
  resolveMaterialDef,
  tilingFor,
  type MaterialDef,
  type MaterialPhysics,
  type Range,
  type ResolveOptions,
} from './materialDef';
export {
  DETAIL_FADE,
  DETAIL_HOOK_CHUNKS,
  MACRO_NORMAL_SAMPLE,
  PACKED_NORMAL_FLAG,
  applyDetailHooks,
  isPackedNormal,
  attachDetailLayer,
  detailLayerOf,
  type DetailLayer,
  type DetailUniforms,
  type HookableShader,
} from './detailShader';
export {
  applyPbrTextures,
  createPbrMaterial,
  hasMacroSet,
  pbrDetailLayer,
  type PbrMaterial,
  type PbrTextures,
} from './createPbrMaterial';
export { neutralRoughness, noiseDetailNormal } from './procedural';
export {
  BASIS_TRANSCODER_URL,
  Ktx2TextureSource,
  configureArtTexture,
  isPackedNormalKtx2,
  ktx2KeyValues,
  type Ktx2TextureSourceOptions,
  type TextureKind,
  type TextureSource,
} from './ktx2';
export {
  TEXTURE_INDEX_URL,
  TextureIndexError,
  fetchTextureIndex,
  parseTextureIndex,
  sharedTextureUrl,
  type DetailMaps,
  type TextureIndex,
  type TextureSetEntry,
  type TextureSetFiles,
} from './textureIndex';
export {
  ArtMaterialLibrary,
  materialKey,
  parseMaterialKey,
  type ArtMaterialLibraryOptions,
  type MaterialKey,
  type MaterialVariant,
} from './artMaterialLibrary';
export {
  DECAL_USER_DATA_KEY,
  PAPER_DECAL_DETAIL,
  decalHasDetail,
  applyDecalTexture,
  createDecalMaterial,
  isDecalMaterial,
} from './decalMaterial';
