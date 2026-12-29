/**
 * Lightmapped static materials (docs/DESIGN.md §8.3 "Realistic look
 * pipeline", docs/ART.md sections 7, 8 and 14): the mixed-lighting rule in
 * shader form, in one place.
 *
 * A static material comes from P65's `ArtMaterialLibrary` by slot name and is
 * extended so that
 *
 * - **direct light from every light except the map's real-time one is
 *   zero**: the atlas already holds the other lights' direct terms and all
 *   indirect light, so the hooked `lights_fragment_begin` drops the spot,
 *   sun, rect-area, hemisphere and ambient terms and the scene light probe,
 *   and keeps the point-light loop (the laundry's bulb, plus any transient
 *   FX flash) and the directional loop (the bedroom's sun through the
 *   blinds, P160), each masked by the sun aperture (`sunAperture.ts`). With
 *   the art on, `MapView` hides every map light but the real-time one, so a
 *   loop that is kept only ever sees that light;
 * - `lightMap` is the atlas through the `Lightmap` UV set (`uv1`, texture
 *   channel 1), decoded from RGBM by the manifest `range` in
 *   `lights_fragment_maps`, with the diffuse IBL term removed (the lightmap
 *   is the diffuse term; the environment map is for reflections only);
 * - `envMap` is the prefiltered room environment.
 *
 * Only named three.js chunks are replaced, and every marker must be found
 * exactly once, so a three.js rename fails loudly in the tests rather than
 * silently lighting the room twice.
 */
import {
  BufferAttribute,
  Color,
  Mesh,
  type Material,
  type MeshStandardMaterial,
  type Object3D,
  type PointLight,
  type Texture,
  type IUniform,
  Vector2,
  Vector3,
} from 'three';
import type { LightDef, MaterialId } from '../../sim/types';
import type { HookableShader } from '../materials/detailShader';
import { kelvinToColor } from '../scene/materials';
import type { ArtLightmap, ArtSky } from './manifest';
import { SUN_APERTURE_EDIT, SUN_PARS, bindSunUniforms } from './sunAperture';

/** Chunks the static extension replaces; a missing one means three.js renamed it. */
export const STATIC_HOOK_CHUNKS = [
  'lightmap_pars_fragment',
  'lights_fragment_begin',
  'lights_fragment_maps',
] as const;

/** Uniforms a lightmapped static material carries. */
export interface StaticLightingUniforms {
  /** RGBM decode multiplier (`ArtLightmap.range`); 1 for an HDR atlas. */
  utLightmapRange: IUniform<number>;
  /** 1 to decode RGBM (`rgb × a × range`), 0 to read the texel as it is. */
  utLightmapRgbm: IUniform<number>;
}

/** `Material.userData` key of the static extension's uniforms. */
const USER_DATA_KEY = 'utStaticLit';
/** Bump when the GLSL changes so three.js does not reuse a stale program. */
const CACHE_KEY = 'ut-static-2';

/** Luminous efficacy Cycles assumes for a white light (lm per W), as `lib/lighting.py`. */
export const LUMENS_PER_WATT = 683;

/**
 * The laundry room bulb (§7.1, `docs/art/laundry/README.md`): 1600 lm at
 * 2700 K. The default when the caller does not know the map's bulb; P75 can
 * carry a per-map figure into `MapDef` or the manifest.
 */
export const DEFAULT_BULB_LUMENS = 1600;

/** Material slot of the bulb's glass globe, which glows instead of being lit. */
export const BULB_SLOT: MaterialId = 'glass-bulb';

/**
 * Emissive radiance of the globe relative to the exposure's reference white:
 * at `GLOBE_GLOW / exposure` the ACES curve puts it just past white, a warm
 * clipped highlight like the stills.
 */
export const GLOBE_GLOW = 4;

/** Prefix of the lit-panel slots (the `emissive` family: LED strips, lamps, screens). */
export const PANEL_PREFIX = 'emissive-';

/**
 * Radiance (W/m²/sr, the bake's units) each lit panel shows, as the Cycles
 * stills draw it for camera rays (`rooms/kitchen_scene.py` `EMISSIVE_RADIANCE`,
 * P113). The panels light nothing: the bake's lights carry the light, and the
 * atlas has no light from them. A slot not listed glows at `DEFAULT_PANEL_GLOW`,
 * the placeholder emission strength of `lib/materials.py` the bedroom's stills
 * use for the laptop screen and the night-light.
 */
export const PANEL_GLOW: Readonly<Record<string, number>> = {
  'emissive-dome': 2.5,
  'emissive-led': 8,
  'emissive-hoodlight': 6,
  'emissive-fridgelamp': 6,
  'emissive-clock': 0.5,
};
export const DEFAULT_PANEL_GLOW = 2;

/**
 * The sky the window glass shows: the bake's camera-only sky card
 * (`rooms/laundry_scene.py`, `SKY_CARD_RADIANCE` 4 W/m²/sr at 6500 K); the
 * world behind it is near black. The art scene has no sky geometry, so the
 * renderer paints this as the clear color (`skyCardColor`). P75 can move it
 * into the manifest.
 */
export const SKY_CARD_RADIANCE = 4;
export const SKY_CARD_KELVIN = 6500;

/**
 * The sky card as the scene's clear color, in linear light (P88). The art
 * renderer always draws through the post chain, whose output pass applies
 * the exposure, ACES and sRGB to the whole buffer, the clear color included,
 * so the clear is the card's radiance itself: a texel 4 × 19 = 76 times the
 * room's white, which tonemaps to white like the glass in the stills. (Up to
 * P88 this was the tonemapped display color, which the output pass then
 * tonemapped a second time: still white, but the bloom pass saw it as a
 * buffer value of 1.) `exposure` no longer changes the color: it only blacks
 * the card out at 0, and is kept so callers need not change.
 */
export function skyCardColor(
  exposure: number,
  radiance = SKY_CARD_RADIANCE,
  kelvin = SKY_CARD_KELVIN,
): Color {
  return kelvinToColor(kelvin).multiplyScalar(exposure > 0 ? radiance : 0);
}

// ---------------------------------------------------------------------------
// The window sky (P165)
// ---------------------------------------------------------------------------

/** Material slot of the window panes, which show the sky behind them. */
export const WINDOW_SLOT: MaterialId = 'glass-window';

/**
 * Where the gradient runs, as the world-space height of the unit view
 * direction through the glass: at `SKY_LOW` and below the pane shows the
 * horizon stop, at `SKY_HIGH` and above the zenith stop. From a standing eye
 * a window spans about −0.2 to +0.5, so the top of the pane is the bright
 * band and the bottom the paler horizon.
 */
export const SKY_LOW = -0.15;
export const SKY_HIGH = 0.45;

/** The two stops of a sky note as linear colours (luminance × radiance). */
export function skyStops(sky: ArtSky): { horizon: Color; zenith: Color } {
  const stop = (s: ArtSky['horizon']): Color => {
    const c = kelvinToColor(s.kelvin);
    return c.multiplyScalar(s.radiance / Math.max(1e-6, luminance(c)));
  };
  return { horizon: stop(sky.horizon), zenith: stop(sky.zenith) };
}

/** CPU reference of the pane's gradient: the sky seen along a unit view direction of height `dirY`. */
export function skyAt(sky: ArtSky, dirY: number): Color {
  const { horizon, zenith } = skyStops(sky);
  const x = Math.min(1, Math.max(0, (dirY - SKY_LOW) / (SKY_HIGH - SKY_LOW)));
  return horizon.lerp(zenith, x * x * (3 - 2 * x));
}

/**
 * The art scene's clear colour: with a sky note (P165), its horizon stop,
 * which the window glass turns into the gradient (`applySkyPane`); without
 * one, the flat P88 card, unchanged. Black at exposure 0, as `skyCardColor`.
 */
export function artSkyBackground(sky: ArtSky | undefined, exposure: number): Color {
  if (!sky) return skyCardColor(exposure);
  return exposure > 0 ? skyStops(sky).horizon : new Color(0);
}

/** Uniforms of the window pane's sky hook. */
export interface SkyPaneUniforms {
  utSkyHorizon: IUniform<Color>;
  utSkyZenith: IUniform<Color>;
  /** The clear colour behind the glass (`artSkyBackground`), which the hook replaces. */
  utSkyClear: IUniform<Color>;
}

const SKY_USER_DATA_KEY = 'utSkyPane';
const SKY_CACHE_KEY = 'ut-sky-1';

/**
 * Fragment code after `opaque_fragment`. The glass is alpha blended over the
 * clear colour B: `out = c·a + B·(1 − a)`. Adding `(sky − B)(1 − a)/a` to c
 * makes that `c·a + sky·(1 − a)`, the glass over the sky along this pixel's
 * view direction, with no sky geometry and no extra draw call. The view
 * direction comes from `vViewPosition` turned into world space by the
 * transpose of the view matrix's rotation.
 */
export const SKY_PANE_GLSL = /* glsl */ `
	{ // ut-tiny: window sky (P165)
		vec3 utSkyDir = normalize( ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz );
		vec3 utSky = mix( utSkyHorizon, utSkyZenith, smoothstep( ${SKY_LOW.toFixed(3)}, ${SKY_HIGH.toFixed(3)}, utSkyDir.y ) );
		float utSkyA = clamp( gl_FragColor.a, 0.02, 1.0 );
		gl_FragColor.rgb += ( utSky - utSkyClear ) * ( 1.0 - utSkyA ) / utSkyA;
	}
`;

/** Patch a compiled shader so the glass shows the sky gradient behind it. */
export function applySkyPaneHooks(shader: HookableShader, uniforms: SkyPaneUniforms): void {
  const marker = '#include <opaque_fragment>';
  const n = shader.fragmentShader.split(marker).length - 1;
  if (n !== 1)
    throw new Error(`lightmapped: sky pane: opaque_fragment found ${n} times, expected 1`);
  shader.uniforms.utSkyHorizon = uniforms.utSkyHorizon;
  shader.uniforms.utSkyZenith = uniforms.utSkyZenith;
  shader.uniforms.utSkyClear = uniforms.utSkyClear;
  shader.fragmentShader = shader.fragmentShader
    .replace(
      'void main() {',
      'uniform vec3 utSkyHorizon;\nuniform vec3 utSkyZenith;\nuniform vec3 utSkyClear;\nvoid main() {',
    )
    .replace(marker, `${marker}${SKY_PANE_GLSL}`);
}

/** The sky-pane uniforms of an extended material, if any. */
export function skyPaneUniformsOf(material: Material): SkyPaneUniforms | undefined {
  return (material.userData as Record<string, SkyPaneUniforms | undefined>)[SKY_USER_DATA_KEY];
}

/**
 * Make the window glass show `sky` behind it (P165), chained after the
 * static-lighting hook. Idempotent; calling again updates the colours.
 */
export function applySkyPane(material: MeshStandardMaterial, sky: ArtSky): SkyPaneUniforms {
  const { horizon, zenith } = skyStops(sky);
  let uniforms = skyPaneUniformsOf(material);
  if (!uniforms) {
    uniforms = {
      utSkyHorizon: { value: new Color() },
      utSkyZenith: { value: new Color() },
      utSkyClear: { value: new Color() },
    };
    (material.userData as Record<string, unknown>)[SKY_USER_DATA_KEY] = uniforms;
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey.bind(material);
    const captured = uniforms;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      applySkyPaneHooks(shader as unknown as HookableShader, captured);
    };
    material.customProgramCacheKey = () => `${previousKey()}|${SKY_CACHE_KEY}`;
  }
  uniforms.utSkyHorizon.value.copy(horizon);
  uniforms.utSkyZenith.value.copy(zenith);
  uniforms.utSkyClear.value.copy(horizon);
  material.needsUpdate = true;
  return uniforms;
}

/** three.js' ACES filmic approximation (Stephen Hill's fit), on a linear color in place. */
export function acesFilmic(color: Color): Color {
  // ACESInputMat (sRGB → ACEScg-ish), RRT+ODT fit, ACESOutputMat; `/ 0.6` as in three.
  const r = color.r / 0.6;
  const g = color.g / 0.6;
  const b = color.b / 0.6;
  const x = 0.59719 * r + 0.35458 * g + 0.04823 * b;
  const y = 0.076 * r + 0.90834 * g + 0.01566 * b;
  const z = 0.0284 * r + 0.13383 * g + 0.83777 * b;
  const fit = (v: number): number =>
    (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const fx = fit(x);
  const fy = fit(y);
  const fz = fit(z);
  color.r = 1.60475 * fx - 0.53108 * fy - 0.07367 * fz;
  color.g = -0.10208 * fx + 1.10813 * fy - 0.00605 * fz;
  color.b = -0.00327 * fx - 0.07276 * fy + 1.07602 * fz;
  color.r = Math.min(1, Math.max(0, color.r));
  color.g = Math.min(1, Math.max(0, color.g));
  color.b = Math.min(1, Math.max(0, color.b));
  return color;
}

// ---------------------------------------------------------------------------
// RGBM
// ---------------------------------------------------------------------------

/** CPU reference of the shader decode: `rgb × a × range`, linear light. */
export function decodeRgbm(
  r: number,
  g: number,
  b: number,
  a: number,
  range: number,
): [number, number, number] {
  const m = a * range;
  return [r * m, g * m, b * m];
}

/** Decode parameters for an atlas: `range` and whether the texel is RGBM. */
export function lightmapDecode(lightmap: Pick<ArtLightmap, 'encoding' | 'range'>): {
  range: number;
  rgbm: boolean;
} {
  if (lightmap.encoding === 'rgbm16') return { range: lightmap.range ?? 16, rgbm: true };
  return { range: 1, rgbm: false };
}

// ---------------------------------------------------------------------------
// Shader hooks
// ---------------------------------------------------------------------------

const PARS = /* glsl */ `
// ut-tiny lightmapped static (P72): RGBM decode of the atlas
uniform float utLightmapRange;
uniform float utLightmapRgbm;
`;

/** One textual edit of a stock chunk; `find` must occur exactly once. */
interface Edit {
  readonly find: string | RegExp;
  readonly replace: string;
  readonly what: string;
}

/**
 * Edits to `lights_fragment_begin`: every direct term but the point and
 * directional lights goes (the one real-time light is one of those, P160),
 * and the directional term passes the sun aperture.
 */
export const DIRECT_LIGHT_EDITS: readonly Edit[] = [
  SUN_APERTURE_EDIT,
  {
    what: 'spot lights',
    find: '#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )',
    replace: '#if 0 // ut-tiny: spot light is baked',
  },
  {
    what: 'sun lights',
    find: '#if ( NUM_SUN_LIGHTS > 0 ) && defined( RE_Direct )',
    replace: '#if 0 // ut-tiny: sun light is baked',
  },
  {
    what: 'rect area lights',
    find: '#if ( NUM_RECT_AREA_LIGHTS > 0 ) && defined( RE_Direct_RectArea )',
    replace: '#if 0 // ut-tiny: area light is baked',
  },
  {
    what: 'hemisphere lights',
    find: '#if ( NUM_HEMI_LIGHTS > 0 )',
    replace: '#if 0 // ut-tiny: hemisphere light is baked',
  },
  {
    what: 'ambient light',
    find: 'vec3 irradiance = getAmbientLightIrradiance( ambientLightColor );',
    replace: 'vec3 irradiance = vec3( 0.0 ); // ut-tiny: ambient light is baked',
  },
  {
    what: 'scene light probe',
    find: /#if defined\( USE_LIGHT_PROBES \)\s*irradiance \+= getLightProbeIrradiance\( lightProbe, geometryNormal \);\s*#endif/,
    replace: '// ut-tiny: the scene probe lights dynamic objects only',
  },
  {
    what: 'light probe grid',
    find: '#ifdef USE_LIGHT_PROBES_GRID',
    replace: '#if 0 // ut-tiny: probe grid is for dynamic objects',
  },
];

/** Edits to `lights_fragment_maps`: RGBM decode in, diffuse IBL out. */
export const LIGHTMAP_EDITS: readonly Edit[] = [
  {
    what: 'lightmap texel',
    find: 'vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;',
    replace:
      'vec3 lightMapIrradiance = lightMapTexel.rgb * mix( 1.0, lightMapTexel.a * utLightmapRange, utLightmapRgbm ) * lightMapIntensity;',
  },
  {
    what: 'diffuse IBL',
    find: 'iblIrradiance += getIBLIrradiance( geometryNormal );',
    replace: '// ut-tiny: diffuse irradiance comes from the lightmap',
  },
];

function occurrences(source: string, find: string | RegExp): number {
  if (typeof find === 'string') return source.split(find).length - 1;
  const re = new RegExp(find.source, find.flags.includes('g') ? find.flags : `${find.flags}g`);
  return (source.match(re) ?? []).length;
}

/** Apply edits to a stock chunk; throws when a marker is missing or ambiguous. */
export function editChunk(name: string, chunk: string, edits: readonly Edit[]): string {
  let out = chunk;
  for (const edit of edits) {
    const n = occurrences(out, edit.find);
    if (n !== 1) {
      throw new Error(`lightmapped: ${name}: ${edit.what} marker found ${n} times, expected 1`);
    }
    out = out.replace(edit.find, edit.replace);
  }
  return out;
}

/** Patch a compiled shader (the `onBeforeCompile` argument) for a lightmapped static. */
export function applyStaticLightingHooks(
  shader: HookableShader,
  uniforms: StaticLightingUniforms,
  chunks: Readonly<Record<string, string>>,
): void {
  const begin = chunks.lights_fragment_begin;
  const maps = chunks.lights_fragment_maps;
  if (!begin || !maps) throw new Error('lightmapped: three.js is missing a lights chunk');
  shader.uniforms.utLightmapRange = uniforms.utLightmapRange;
  shader.uniforms.utLightmapRgbm = uniforms.utLightmapRgbm;
  bindSunUniforms(shader.uniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <lightmap_pars_fragment>',
      `#include <lightmap_pars_fragment>${PARS}${SUN_PARS}`,
    )
    .replace(
      '#include <lights_fragment_begin>',
      editChunk('lights_fragment_begin', begin, DIRECT_LIGHT_EDITS),
    )
    .replace(
      '#include <lights_fragment_maps>',
      editChunk('lights_fragment_maps', maps, LIGHTMAP_EDITS),
    );
}

/** The static-lighting uniforms of an extended material, if any. */
export function staticUniformsOf(material: Material): StaticLightingUniforms | undefined {
  return (material.userData as Record<string, StaticLightingUniforms | undefined>)[USER_DATA_KEY];
}

export interface StaticLightingOptions {
  /** The atlas, or none for a scene file without baked lighting. */
  lightMap?: Texture | null;
  /** Decode of the atlas (`lightmapDecode`). */
  decode?: { range: number; rgbm: boolean };
  /** Prefiltered environment for reflections. */
  envMap?: Texture | null;
}

/**
 * Turn a library material into a lightmapped static in place: atlas on
 * channel 1, environment map, masked direct light, with P65's detail layer
 * hook chained ahead of ours. Idempotent; calling again updates the maps.
 */
export function applyStaticLighting(
  material: MeshStandardMaterial,
  options: StaticLightingOptions,
  chunks: Readonly<Record<string, string>>,
): StaticLightingUniforms {
  const decode = options.decode ?? { range: 1, rgbm: false };
  let uniforms = staticUniformsOf(material);
  if (!uniforms) {
    uniforms = {
      utLightmapRange: { value: decode.range },
      utLightmapRgbm: { value: decode.rgbm ? 1 : 0 },
    };
    (material.userData as Record<string, unknown>)[USER_DATA_KEY] = uniforms;
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey.bind(material);
    const captured = uniforms;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      applyStaticLightingHooks(shader as unknown as HookableShader, captured, chunks);
    };
    material.customProgramCacheKey = () => `${previousKey()}|${CACHE_KEY}`;
  }
  uniforms.utLightmapRange.value = decode.range;
  uniforms.utLightmapRgbm.value = decode.rgbm ? 1 : 0;
  const lightMap = options.lightMap ?? null;
  if (lightMap) lightMap.channel = 1;
  material.lightMap = lightMap;
  material.lightMapIntensity = 1;
  material.envMap = options.envMap ?? null;
  material.envMapIntensity = 1;
  material.needsUpdate = true;
  return uniforms;
}

/** Make the bulb's globe glow (`BULB_SLOT`): warm emissive that clips at the map exposure. */
export function applyGlobeGlow(
  material: MeshStandardMaterial,
  exposure: number,
  temperatureK = 2700,
): void {
  material.emissive = kelvinToColor(temperatureK);
  material.emissiveIntensity = GLOBE_GLOW / Math.max(1e-3, exposure);
  material.needsUpdate = true;
}

/**
 * Make a lit panel (`PANEL_PREFIX` slot) glow (P115): its albedo (the tint is
 * the colour of the light, the map the diffuser's grain) as emissive at the
 * slot's `PANEL_GLOW` radiance. The renderer's exposure is the map exposure, so
 * the lamps clip to white as they do in the stills.
 */
export function applyPanelGlow(material: MeshStandardMaterial, slot: MaterialId): void {
  material.emissive.copy(material.color);
  material.emissiveMap = material.map;
  material.emissiveIntensity = Object.hasOwn(PANEL_GLOW, slot)
    ? PANEL_GLOW[slot]!
    : DEFAULT_PANEL_GLOW;
  material.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Lit screens (P166)
// ---------------------------------------------------------------------------

/**
 * Slots that show a picture rather than a diffuser's glow: the laptop screen, and the
 * Home Theater's TV on the same slot. Their set (`screen-desktop`) is a generated
 * desktop; `applyArtScene` fits each screen mesh's UV0 to its face (`fitScreenUv`) and
 * lights it with `applyScreenGlow`.
 */
export const SCREEN_SLOTS: readonly MaterialId[] = ['emissive-screen'];

export function isScreenSlot(slot: MaterialId): boolean {
  return SCREEN_SLOTS.includes(slot);
}

/**
 * Radiance (W/m²/sr) of a screen texel of albedo 1. The bake lights the room with the
 * laptop as a 40 lm 6500 K source next to the 1100 lm drum, so the panel reads as lit,
 * not as the brightest thing in the room: the desktop's window paper (`SCREEN_PAPER`, the
 * brightest texel) at the bedroom's exposure 32 is 0.83 × 0.04 × 32 = 1.07 exposed, which
 * ACES puts at about 0.89 on the display, under the clip and under the bloom threshold.
 * It was the panels' `DEFAULT_PANEL_GLOW` 2, 50 times this: every texel clipped to white.
 */
export const SCREEN_GLOW = 0.04;

/** Brightest texel of the generated desktop, sRGB (`tools/art/textures/pack.ts`). */
export const SCREEN_PAPER = 0.92;

/**
 * Diffuse albedo of the screen's glass, as a fraction of the picture: 0. A panel is near
 * black when off, and the atlas lights the screen face with the bake's own laptop source
 * (a 40 lm light on the face itself), which on the picture as an albedo washed it to white.
 * The room still shows in the glass through the environment reflection.
 */
export const SCREEN_GLASS_ALBEDO = 0;

/**
 * Panel pixels across the screen. The desktop is drawn at 1 k, one texel per panel pixel,
 * so the grid lines up with the picture: at the laptop's 0.23 m (real) width that is a
 * 0.22 mm pitch, a real laptop panel's, which Macro at 0.5 m (game) resolves.
 */
export const SCREEN_PIXELS: readonly [number, number] = [1024, 1024];

/**
 * The panel's pixel structure: the black matrix between pixels takes `gap` of each cell
 * (both ways, and between the three subpixel stripes), and the stripes tint by `stripe`
 * (0 is a plain grid, 1 pure R, G, B columns). The mask is normalised to a mean of 1 and
 * fades to 1 between `fade[0]` and `fade[1]` panel pixels per screen pixel, so from across
 * the room it averages out without moiré and the screen keeps its brightness.
 */
export const SCREEN_MASK = { gap: 0.2, stripe: 0.5, fade: [0.3, 0.9] as const } as const;

/** Mean of the mask before normalisation: the lit fraction of a cell. */
export function screenMaskMean(gap = SCREEN_MASK.gap): number {
  return (1 - gap) * (1 - gap);
}

/**
 * CPU reference of the shader's mask at a point `(fx, fy)` in 0..1 of one panel pixel,
 * at full strength (no distance fade): linear RGB multipliers.
 */
export function screenMaskAt(fx: number, fy: number): [number, number, number] {
  const g = SCREEN_MASK.gap * 0.5;
  const sub = (fx * 3) % 1;
  const lit = fy >= g && fy <= 1 - g && sub >= g && sub <= 1 - g ? 1 : 0;
  const col = Math.min(2, Math.floor(fx * 3));
  const s = SCREEN_MASK.stripe;
  const mean = screenMaskMean();
  return [0, 1, 2].map((c) => (lit * (1 - s + s * (c === col ? 3 : 0))) / mean) as [
    number,
    number,
    number,
  ];
}

/** Uniforms of a screen material. */
export interface ScreenUniforms {
  utScreenPixels: IUniform<Vector2>;
  /** 1 to draw the pixel grid, 0 for the flat picture. */
  utScreenMask: IUniform<number>;
  /** `SCREEN_GLOW`. */
  utScreenGlow: IUniform<number>;
  /** `SCREEN_GLASS_ALBEDO`. */
  utScreenGlass: IUniform<number>;
}

const SCREEN_USER_DATA_KEY = 'utScreen';
const SCREEN_CACHE_KEY = 'ut-screen-2';

/** After `color_fragment`: the picture is the diffuse colour so far; the glass takes over. */
const SCREEN_PICTURE_GLSL = /* glsl */ `
	vec3 utPicture = diffuseColor.rgb;
	diffuseColor.rgb *= utScreenGlass;
`;

const SCREEN_GLSL = /* glsl */ `
	// ut-tiny: lit screen (P166)
	totalEmissiveRadiance = utPicture * utScreenGlow;
	#ifdef USE_MAP
	if ( utScreenMask > 0.5 ) {
		vec2 utCell = vMapUv * utScreenPixels;
		vec2 utFw = fwidth( utCell );
		float utFade = 1.0 - smoothstep( ${SCREEN_MASK.fade[0].toFixed(3)}, ${SCREEN_MASK.fade[1].toFixed(3)}, max( utFw.x, utFw.y ) );
		vec2 utF = fract( utCell );
		float utSub = fract( utF.x * 3.0 );
		float utG = ${(SCREEN_MASK.gap * 0.5).toFixed(3)};
		float utLit = step( utG, utF.y ) * step( utF.y, 1.0 - utG ) * step( utG, utSub ) * step( utSub, 1.0 - utG );
		float utCol = floor( utF.x * 3.0 );
		vec3 utStripe = vec3( equal( vec3( utCol ), vec3( 0.0, 1.0, 2.0 ) ) ) * 3.0;
		vec3 utMask = utLit * mix( vec3( 1.0 ), utStripe, ${SCREEN_MASK.stripe.toFixed(3)} ) / ${screenMaskMean().toFixed(4)};
		totalEmissiveRadiance *= mix( vec3( 1.0 ), utMask, utFade );
	}
	#endif
`;

/**
 * Patch a compiled shader as a lit screen: the picture (the albedo map × colour, read after
 * `color_fragment`) becomes the emission at `utScreenGlow` with the pixel grid, and the
 * diffuse term keeps `utScreenGlass` of it. Reading the picture in the shader keeps the
 * hook right whenever the textures arrive (they load after `applyArtScene`, and
 * `applyPbrTextures` resets the colour to the tint).
 */
export function applyScreenHooks(shader: HookableShader, uniforms: ScreenUniforms): void {
  for (const marker of ['#include <color_fragment>', '#include <emissivemap_fragment>']) {
    const n = shader.fragmentShader.split(marker).length - 1;
    if (n !== 1)
      throw new Error(`lightmapped: screen: ${marker.slice(10, -1)} found ${n} times, expected 1`);
  }
  shader.uniforms.utScreenPixels = uniforms.utScreenPixels;
  shader.uniforms.utScreenMask = uniforms.utScreenMask;
  shader.uniforms.utScreenGlow = uniforms.utScreenGlow;
  shader.uniforms.utScreenGlass = uniforms.utScreenGlass;
  shader.fragmentShader = shader.fragmentShader
    .replace(
      'void main() {',
      'uniform vec2 utScreenPixels;\nuniform float utScreenMask;\nuniform float utScreenGlow;\nuniform float utScreenGlass;\nvoid main() {',
    )
    .replace('#include <color_fragment>', `#include <color_fragment>${SCREEN_PICTURE_GLSL}`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>${SCREEN_GLSL}`);
}

/** The screen uniforms of an extended material, if any. */
export function screenUniformsOf(material: Material): ScreenUniforms | undefined {
  return (material.userData as Record<string, ScreenUniforms | undefined>)[SCREEN_USER_DATA_KEY];
}

/**
 * Light a screen (`SCREEN_SLOTS`): the picture (the albedo map) as emission at
 * `SCREEN_GLOW` over black glass, with the panel's pixel grid (`applyScreenHooks`).
 * Chained after the static-lighting hook; idempotent.
 */
export function applyScreenGlow(material: MeshStandardMaterial): ScreenUniforms {
  let uniforms = screenUniformsOf(material);
  if (!uniforms) {
    uniforms = {
      utScreenPixels: { value: new Vector2(SCREEN_PIXELS[0], SCREEN_PIXELS[1]) },
      utScreenMask: { value: 1 },
      utScreenGlow: { value: SCREEN_GLOW },
      utScreenGlass: { value: SCREEN_GLASS_ALBEDO },
    };
    (material.userData as Record<string, unknown>)[SCREEN_USER_DATA_KEY] = uniforms;
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey.bind(material);
    const captured = uniforms;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      applyScreenHooks(shader as unknown as HookableShader, captured);
    };
    material.customProgramCacheKey = () => `${previousKey()}|${SCREEN_CACHE_KEY}`;
  }
  material.needsUpdate = true;
  return uniforms;
}

/**
 * Rewrite a screen mesh's UV0 so the picture spans its face once, upright: `u` runs
 * along the face's right, `v` from its top (0, glTF's convention) to its bottom (1).
 * Up is the world's +Y projected onto the face (the laptop's 42° screen: up the slope),
 * or −Z for a face-up screen. The bake's UV0 is a box projection in real meters, which
 * crops and foreshortens a picture on a tilted face. Returns false for a mesh without
 * a face.
 */
export function fitScreenUv(mesh: Mesh): boolean {
  const geometry = mesh.geometry;
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count < 3) return false;
  mesh.updateMatrixWorld(true);
  const m = mesh.matrixWorld;
  const world: Vector3[] = [];
  for (let i = 0; i < pos.count; i++)
    world.push(new Vector3().fromBufferAttribute(pos, i).applyMatrix4(m));
  const index = geometry.getIndex();
  const [a, b, c] = [0, 1, 2].map((k) => world[index ? index.getX(k) : k]!);
  const normal = new Vector3().subVectors(b!, a!).cross(new Vector3().subVectors(c!, a!));
  if (normal.lengthSq() < 1e-12) return false;
  normal.normalize();
  const up = new Vector3(0, 1, 0);
  up.addScaledVector(normal, -up.dot(normal));
  if (up.lengthSq() < 0.01) up.set(0, 0, -1).addScaledVector(normal, normal.z);
  up.normalize();
  const right = new Vector3().crossVectors(up, normal).normalize();
  const us = world.map((p) => p.dot(right));
  const vs = world.map((p) => p.dot(up));
  const [u0, u1] = [Math.min(...us), Math.max(...us)];
  const [v0, v1] = [Math.min(...vs), Math.max(...vs)];
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (us[i]! - u0) / Math.max(1e-6, u1 - u0);
    uv[i * 2 + 1] = (v1 - vs[i]!) / Math.max(1e-6, v1 - v0);
  }
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  return true;
}

// ---------------------------------------------------------------------------
// Scene meshes
// ---------------------------------------------------------------------------

export interface ArtSceneOptions {
  /** Library material for a slot name (`MaterialId`); the GLB's own material is disposed. */
  materialFor: (slot: MaterialId) => MeshStandardMaterial;
  /** Lighting applied to every distinct library material of the file. */
  lighting: StaticLightingOptions;
  /** Map exposure, for the globe glow. */
  exposure: number;
  /** The manifest's sky note (P165): the window glass shows it. Absent: the flat card. */
  sky?: ArtSky;
  chunks: Readonly<Record<string, string>>;
}

/**
 * Slots GTAO's normal pass leaves out (`userData.noAO`, P92): lit panels are
 * light sources, and glass (windows, shelves, the pot lid; opaque since P86)
 * passes the ambient light, so neither should darken what is behind or under
 * it.
 */
export function skipsAmbientOcclusion(slot: MaterialId): boolean {
  return slot.startsWith(PANEL_PREFIX) || slot.startsWith('glass-');
}

/**
 * A static mesh with less surface than this (game m²; 40 is a 16 cm square
 * at the maps' 40× scale) stays out of GTAO's normal pass too: knobs, rivets,
 * magnets, labels and stems are too small to occlude at AO scale, and each is
 * a draw. P115: the Kitchen's `table` stop was 304 draws on high (§12: 300),
 * 96 of them the normal pass, a third of those slots under this area.
 */
export const AO_MIN_AREA = 40;

/** World-space surface area of a mesh's triangles (game m²). */
export function meshArea(mesh: Mesh): number {
  const geometry = mesh.geometry;
  const pos = geometry.getAttribute('position');
  if (!pos) return 0;
  const index = geometry.getIndex();
  const n = index ? index.count : pos.count;
  const m = mesh.matrixWorld;
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  let area = 0;
  for (let t = 0; t + 2 < n; t += 3) {
    const i = index ? index.getX(t) : t;
    const j = index ? index.getX(t + 1) : t + 1;
    const k = index ? index.getX(t + 2) : t + 2;
    a.fromBufferAttribute(pos, i).applyMatrix4(m);
    b.fromBufferAttribute(pos, j).applyMatrix4(m).sub(a);
    c.fromBufferAttribute(pos, k).applyMatrix4(m).sub(a);
    area += 0.5 * b.cross(c).length();
  }
  return area;
}

/** What `applyArtScene` did, for tests and the overlay. */
export interface ArtSceneReport {
  meshes: number;
  /** Distinct library materials in use. */
  materials: number;
  /** Slot names in the file, sorted. */
  slots: MaterialId[];
}

/**
 * Prepare a loaded scene file: every mesh gets its library material by slot
 * name, receives shadows and casts none at run time (the bulb's shadow on
 * statics is real-time, statics on statics are baked), and the loaded GLB
 * materials are released.
 */
export function applyArtScene(root: Object3D, options: ArtSceneOptions): ArtSceneReport {
  const prepared = new Set<MeshStandardMaterial>();
  const slots = new Set<MaterialId>();
  const loaded = new Set<Material>();
  let meshes = 0;
  root.updateMatrixWorld(true);
  root.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    meshes++;
    const own = child.material as Material | Material[];
    const slot: MaterialId = Array.isArray(own) ? (own[0]?.name ?? '') : own.name;
    for (const m of Array.isArray(own) ? own : [own]) loaded.add(m);
    slots.add(slot);
    const material = options.materialFor(slot);
    if (!prepared.has(material)) {
      applyStaticLighting(material, options.lighting, options.chunks);
      if (slot === BULB_SLOT) applyGlobeGlow(material, options.exposure);
      else if (isScreenSlot(slot)) applyScreenGlow(material);
      else if (slot.startsWith(PANEL_PREFIX)) applyPanelGlow(material, slot);
      if (slot === WINDOW_SLOT && options.sky) applySkyPane(material, options.sky);
      prepared.add(material);
    }
    if (isScreenSlot(slot)) fitScreenUv(child);
    child.material = material;
    child.castShadow = false;
    child.receiveShadow = true;
    child.userData = {
      ...child.userData,
      art: { slot },
      ...(skipsAmbientOcclusion(slot) || meshArea(child) < AO_MIN_AREA ? { noAO: true } : {}),
    };
    child.matrixAutoUpdate = false;
  });
  for (const m of loaded) m.dispose();
  return { meshes, materials: prepared.size, slots: [...slots].sort() };
}

// ---------------------------------------------------------------------------
// The real-time bulb
// ---------------------------------------------------------------------------

/** Rec. 709 luminance of a linear color. */
export function luminance(c: Color): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/**
 * Physical point-light intensity in the bake's units for a bulb of `lumens`
 * in a world scaled by `scale` (game meters per real meter).
 *
 * Cycles lights a point of `P` watts with radiant intensity `P / 4π` W/sr, so
 * a surface at real distance `d` receives `P / (4π d²)`; three.js with decay
 * 2 gives `intensity / d_game²` with `d_game = scale × d`, hence the `scale²`.
 * The bake normalizes the bulb color to luminance 1 (`lib/lighting.py`), so
 * the intensity is divided by the luminance of the three.js color.
 */
export function bulbIntensity(lumens: number, scale: number, color: Color): number {
  const watts = lumens / LUMENS_PER_WATT;
  const radiantIntensity = watts / (4 * Math.PI);
  return (radiantIntensity * scale * scale) / Math.max(1e-3, luminance(color));
}

/** Saved placeholder settings of a light, so art can be turned off again. */
export interface BulbSnapshot {
  intensity: number;
  decay: number;
  distance: number;
  bias: number;
  normalBias: number;
}

export function snapshotBulb(light: PointLight): BulbSnapshot {
  return {
    intensity: light.intensity,
    decay: light.decay,
    distance: light.distance,
    bias: light.shadow.bias,
    normalBias: light.shadow.normalBias,
  };
}

export function restoreBulb(light: PointLight, snapshot: BulbSnapshot): void {
  light.intensity = snapshot.intensity;
  light.decay = snapshot.decay;
  light.distance = snapshot.distance;
  light.shadow.bias = snapshot.bias;
  light.shadow.normalBias = snapshot.normalBias;
}

/**
 * Drive a map's bulb in the bake's units: inverse-square falloff, the
 * physical intensity, and a shadow bias for lightmapped walls (acne shows
 * much more on a lit atlas than on flat placeholder grey).
 */
export function configureArtBulb(
  light: PointLight,
  def: Pick<LightDef, 'temperatureK'>,
  scale: number,
  lumens = DEFAULT_BULB_LUMENS,
): void {
  light.color = kelvinToColor(def.temperatureK);
  light.decay = 2;
  light.distance = 0;
  light.intensity = bulbIntensity(lumens, scale, light.color);
  light.shadow.bias = -0.004;
  // Game meters: 0.25 m is 6 mm of real surface.
  light.shadow.normalBias = 0.25;
}
