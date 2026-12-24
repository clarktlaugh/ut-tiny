/**
 * Macro + detail layering (docs/DESIGN.md §8.3, §15 "Textures look blurry up
 * close at 40×"): a `MeshStandardMaterial` / `MeshPhysicalMaterial` extension
 * that adds a second, tiling detail normal and roughness layer through
 * `onBeforeCompile`, blended in by a distance fade (full strength within
 * `DETAIL_FADE.near` meters, gone by `DETAIL_FADE.far`) and a per-material
 * strength. The same hook remaps the ORM roughness and metalness channels into
 * the material's `[min, max]` ranges.
 *
 * Only named three.js chunks are replaced (`#include <...>` tokens), so the
 * hooks survive three.js updates to the rest of `meshphysical_frag`; the test
 * checks that each chunk still exists and that the hooked source compiles.
 *
 * UV convention: UV0 is in repeats of the macro set (docs/ART.md section 3);
 * the detail layer samples `vUv × utDetailRepeats`, where `utDetailRepeats`
 * is the macro tiling divided by the detail tiling, both in game meters
 * (`utDetailAspect` scales V for a decal, whose UV0 spans a non-square quad).
 *
 * P89: at 0.5 m the baked lightmap and the probe light the surface without
 * reading the shading normal, so a detail normal alone only shows in the
 * bulb's highlight and the reflections. Two things carry it further: the
 * detail roughness map also darkens the albedo where it is rough
 * (`utDetailAlbedo`: dust, cracks, fibres), and on a clearcoated material
 * (enamel, porcelain) the detail normal perturbs the coat too, which is where
 * orange peel and glaze crackle live.
 */
import type { IUniform, Material, MeshStandardMaterial, Texture } from 'three';
import { ShaderChunk, Vector2, Vector3 } from 'three';

/** Distance fade of the detail layer, game meters. */
export const DETAIL_FADE = { near: 5, far: 60 } as const;

/** Chunks the extension replaces; a missing one means three.js renamed it. */
export const DETAIL_HOOK_CHUNKS = [
  'normalmap_pars_fragment',
  'map_fragment',
  'roughnessmap_fragment',
  'metalnessmap_fragment',
  'normal_fragment_maps',
  'clearcoat_normal_fragment_maps',
] as const;

/** Uniforms shared between the material and its compiled program. */
export interface DetailUniforms {
  utDetailNormalMap: IUniform<Texture>;
  utDetailRoughMap: IUniform<Texture>;
  /** Detail repeats per unit of UV0. */
  utDetailRepeats: IUniform<number>;
  /** Normal strength at full fade. */
  utDetailStrength: IUniform<number>;
  /** Roughness swing (± half of this) at full fade. */
  utDetailRoughness: IUniform<number>;
  /** Albedo swing at full fade: rough texels darker by up to this fraction, smooth ones lighter. */
  utDetailAlbedo: IUniform<number>;
  /** V repeats per U repeat (1 except on decals). */
  utDetailAspect: IUniform<number>;
  /** 1 on, 0 off (the demo's toggle). */
  utDetailOn: IUniform<number>;
  /** `(near, far)` of the fade. */
  utDetailFade: IUniform<Vector2>;
  utRoughnessRange: IUniform<Vector2>;
  utMetalnessRange: IUniform<Vector2>;
  /** 1 when the macro normal map is two-channel (`toktx --normal_mode`: RGB = X, A = Y). */
  utMacroNormalPacked: IUniform<number>;
  /** 1 when the detail normal map is two-channel. */
  utDetailNormalPacked: IUniform<number>;
  /** Linear tint color (`MaterialDef.tint`). */
  utTint: IUniform<Vector3>;
  /** 1 to recolor (luminance × gain × tint), 0 to leave the albedo (the tint is in `color`). */
  utRecolor: IUniform<number>;
  utTintGain: IUniform<number>;
}

/** `Texture.userData` flag the KTX2 source sets on a two-channel normal map. */
export const PACKED_NORMAL_FLAG = 'packedNormal';

/** True when a texture is flagged as a two-channel (X, Y) normal map. */
export function isPackedNormal(texture: Texture | null | undefined): boolean {
  return texture?.userData[PACKED_NORMAL_FLAG] === true;
}

export interface DetailLayerInit {
  detailNormal: Texture;
  detailRough: Texture;
  repeats: number;
  strength: number;
  roughness: number;
  /** `MaterialDef.detailAlbedo` (default 0). */
  albedo?: number;
  /** V repeats per U repeat (default 1). */
  aspect?: number;
  roughnessRange: readonly [number, number];
  metalnessRange: readonly [number, number];
  /** Linear RGB tint. */
  tint: Vector3;
  recolor: boolean;
  tintGain: number;
}

/** Handle to a material's detail layer. */
export interface DetailLayer {
  readonly uniforms: DetailUniforms;
  readonly enabled: boolean;
  setEnabled(on: boolean): void;
  /** Swap the detail maps (the library does this when the KTX2 files arrive). */
  setMaps(normal: Texture, rough: Texture): void;
  /** Tell the shader how to read the macro normal map (`isPackedNormal`). */
  setMacroNormalPacked(packed: boolean): void;
  setRanges(roughness: readonly [number, number], metalness: readonly [number, number]): void;
}

/** The shader object `onBeforeCompile` receives, reduced to what the hooks touch. */
export interface HookableShader {
  vertexShader: string;
  fragmentShader: string;
  uniforms: Record<string, IUniform>;
}

const USER_DATA_KEY = 'utDetailLayer';
/** Bump when the GLSL changes so three.js does not reuse a stale program. */
const CACHE_KEY = 'ut-detail-5';

const PARS = /* glsl */ `
// ut-tiny detail layer (P65)
uniform sampler2D utDetailNormalMap;
uniform sampler2D utDetailRoughMap;
uniform float utDetailRepeats;
uniform float utDetailStrength;
uniform float utDetailRoughness;
uniform float utDetailAlbedo;
uniform float utDetailAspect;
uniform float utDetailOn;
uniform vec2 utDetailFade;
uniform vec2 utRoughnessRange;
uniform vec2 utMetalnessRange;
uniform float utMacroNormalPacked;
uniform float utDetailNormalPacked;
uniform vec3 utTint;
uniform float utRecolor;
uniform float utTintGain;
// The weighted tangent-space detail normal, set by the normal hook for the clearcoat hook.
vec3 utDetailN = vec3( 0.0, 0.0, 1.0 );

// A normal map texel as a tangent-space vector. Packed maps (toktx --normal_mode,
// every ETC1S or UASTC normal under /maps/shared/textures/) store X in RGB and Y in A
// and leave Z to be rebuilt; the noise fallback is a plain RGB map.
vec3 utUnpackNormal( vec4 texel, float packed ) {
	vec3 full = texel.xyz * 2.0 - 1.0;
	vec2 xy = texel.ra * 2.0 - 1.0;
	// ETC1S leaves a few texels with |xy| near 1; a floor on z keeps them from going black.
	vec3 two = vec3( xy, max( sqrt( saturate( 1.0 - dot( xy, xy ) ) ), 0.2 ) );
	return mix( full, two, packed );
}

float utDetailFadeWeight() {
	float d = length( vViewPosition );
	return utDetailOn * ( 1.0 - smoothstep( utDetailFade.x, utDetailFade.y, d ) );
}

vec2 utDetailUv() {
	return vUv * vec2( utDetailRepeats, utDetailRepeats * utDetailAspect );
}

// Tangent frame from screen-space derivatives (same construction as three's
// getTangentFrame), for the detail UVs; works with or without vertex tangents
// and with or without a macro normal map.
mat3 utDetailFrame( vec3 eye_pos, vec3 surf_norm, vec2 uv ) {
	vec3 q0 = dFdx( eye_pos.xyz );
	vec3 q1 = dFdy( eye_pos.xyz );
	vec2 st0 = dFdx( uv.st );
	vec2 st1 = dFdy( uv.st );
	vec3 N = surf_norm;
	vec3 q1perp = cross( q1, N );
	vec3 q0perp = cross( N, q0 );
	vec3 T = q1perp * st0.x + q0perp * st1.x;
	vec3 B = q1perp * st0.y + q0perp * st1.y;
	float det = max( dot( T, T ), dot( B, B ) );
	float scale = ( det == 0.0 ) ? 0.0 : inversesqrt( det );
	return mat3( T * scale, B * scale, N );
}
`;

const RECOLOR = /* glsl */ `
#ifdef USE_MAP
{
	float utLuma = luminance( diffuseColor.rgb );
	diffuseColor.rgb = mix( diffuseColor.rgb, min( vec3( 1.0 ), utLuma * utTintGain * utTint ), utRecolor );
}
#endif
`;

const ROUGHNESS_DETAIL = /* glsl */ `
{
	float utFade = utDetailFadeWeight();
	float utDr = texture2D( utDetailRoughMap, utDetailUv() ).r - 0.5;
	roughnessFactor = clamp( roughnessFactor + utDr * utDetailRoughness * utFade, 0.02, 1.0 );
	diffuseColor.rgb *= max( 0.0, 1.0 - 2.0 * utDr * utDetailAlbedo * utFade );
}
`;

const NORMAL_DETAIL = /* glsl */ `
{
	float utW = utDetailStrength * utDetailFadeWeight();
	vec2 utUv = utDetailUv();
	vec3 utN = utUnpackNormal( texture2D( utDetailNormalMap, utUv ), utDetailNormalPacked );
	utN.xy *= utW;
	utDetailN = utN;
	mat3 utTbn = utDetailFrame( - vViewPosition, normal, utUv );
	#ifdef DOUBLE_SIDED
		utTbn[0] *= faceDirection;
		utTbn[1] *= faceDirection;
	#endif
	normal = normalize( utTbn * normalize( utN ) );
}
`;

const CLEARCOAT_DETAIL = /* glsl */ `
#ifdef USE_CLEARCOAT
{
	mat3 utTbnC = utDetailFrame( - vViewPosition, clearcoatNormal, utDetailUv() );
	#ifdef DOUBLE_SIDED
		utTbnC[0] *= faceDirection;
		utTbnC[1] *= faceDirection;
	#endif
	clearcoatNormal = normalize( utTbnC * normalize( utDetailN ) );
}
#endif
`;

/** The line in `normal_fragment_maps` that reads the macro normal map; the test checks it. */
export const MACRO_NORMAL_SAMPLE =
  'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;';

function chunk(name: (typeof DETAIL_HOOK_CHUNKS)[number]): string {
  const src = (ShaderChunk as Record<string, string | undefined>)[name];
  if (src === undefined) throw new Error(`three.js has no shader chunk "${name}"`);
  return src;
}

function replaceInclude(source: string, name: string, replacement: string): string {
  const token = `#include <${name}>`;
  if (!source.includes(token)) throw new Error(`fragment shader has no ${token}`);
  return source.replace(token, replacement);
}

/**
 * Rewrite a shader's fragment source with the detail hooks and register the
 * layer's uniforms. Pure string work on the `#include` tokens; exported so the
 * test can run it on `ShaderLib.physical` without a renderer.
 */
export function applyDetailHooks(shader: HookableShader, uniforms: DetailUniforms): void {
  let frag = shader.fragmentShader;
  frag = replaceInclude(frag, 'normalmap_pars_fragment', chunk('normalmap_pars_fragment') + PARS);
  frag = replaceInclude(frag, 'map_fragment', chunk('map_fragment') + RECOLOR);
  frag = replaceInclude(
    frag,
    'roughnessmap_fragment',
    chunk('roughnessmap_fragment').replace(
      'roughnessFactor *= texelRoughness.g;',
      'roughnessFactor = mix( utRoughnessRange.x, utRoughnessRange.y, texelRoughness.g );',
    ) + ROUGHNESS_DETAIL,
  );
  frag = replaceInclude(
    frag,
    'metalnessmap_fragment',
    chunk('metalnessmap_fragment').replace(
      'metalnessFactor *= texelMetalness.b;',
      'metalnessFactor = mix( utMetalnessRange.x, utMetalnessRange.y, texelMetalness.b );',
    ),
  );
  frag = replaceInclude(
    frag,
    'normal_fragment_maps',
    chunk('normal_fragment_maps').replace(
      MACRO_NORMAL_SAMPLE,
      'vec3 mapN = utUnpackNormal( texture2D( normalMap, vNormalMapUv ), utMacroNormalPacked );',
    ) + NORMAL_DETAIL,
  );
  frag = replaceInclude(
    frag,
    'clearcoat_normal_fragment_maps',
    chunk('clearcoat_normal_fragment_maps') + CLEARCOAT_DETAIL,
  );
  shader.fragmentShader = frag;
  for (const [name, uniform] of Object.entries(uniforms)) shader.uniforms[name] = uniform;
}

/**
 * Attach the detail layer to a standard or physical material. Sets
 * `onBeforeCompile`, `customProgramCacheKey` and the `USE_UV` define (so
 * `vUv` exists even on a texture-less fallback). Returns the layer handle,
 * also reachable later through `detailLayerOf(material)`.
 */
export function attachDetailLayer(
  material: MeshStandardMaterial,
  init: DetailLayerInit,
): DetailLayer {
  const uniforms: DetailUniforms = {
    utDetailNormalMap: { value: init.detailNormal },
    utDetailRoughMap: { value: init.detailRough },
    utDetailRepeats: { value: init.repeats },
    utDetailStrength: { value: init.strength },
    utDetailRoughness: { value: init.roughness },
    utDetailAlbedo: { value: init.albedo ?? 0 },
    utDetailAspect: { value: init.aspect ?? 1 },
    utDetailOn: { value: 1 },
    utDetailFade: { value: new Vector2(DETAIL_FADE.near, DETAIL_FADE.far) },
    utRoughnessRange: { value: new Vector2(init.roughnessRange[0], init.roughnessRange[1]) },
    utMetalnessRange: { value: new Vector2(init.metalnessRange[0], init.metalnessRange[1]) },
    utMacroNormalPacked: { value: 0 },
    utDetailNormalPacked: { value: isPackedNormal(init.detailNormal) ? 1 : 0 },
    utTint: { value: init.tint.clone() },
    utRecolor: { value: init.recolor ? 1 : 0 },
    utTintGain: { value: init.tintGain },
  };
  const layer: DetailLayer = {
    uniforms,
    get enabled() {
      return uniforms.utDetailOn.value > 0;
    },
    setEnabled(on) {
      uniforms.utDetailOn.value = on ? 1 : 0;
    },
    setMaps(normal, rough) {
      uniforms.utDetailNormalMap.value = normal;
      uniforms.utDetailRoughMap.value = rough;
      uniforms.utDetailNormalPacked.value = isPackedNormal(normal) ? 1 : 0;
    },
    setMacroNormalPacked(packed) {
      uniforms.utMacroNormalPacked.value = packed ? 1 : 0;
    },
    setRanges(roughness, metalness) {
      uniforms.utRoughnessRange.value.set(roughness[0], roughness[1]);
      uniforms.utMetalnessRange.value.set(metalness[0], metalness[1]);
    },
  };
  material.defines = { ...material.defines, USE_UV: '' };
  material.onBeforeCompile = (shader) => applyDetailHooks(shader, uniforms);
  material.customProgramCacheKey = () => CACHE_KEY;
  material.userData[USER_DATA_KEY] = layer;
  return layer;
}

/** The detail layer attached to a material, if any. */
export function detailLayerOf(material: Material): DetailLayer | undefined {
  const layer: unknown = material.userData[USER_DATA_KEY];
  return layer && typeof layer === 'object' && 'uniforms' in layer
    ? (layer as DetailLayer)
    : undefined;
}
