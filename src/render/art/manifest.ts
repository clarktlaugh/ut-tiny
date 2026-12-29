/**
 * Art bundle manifest (`art.json`): the shared description of a map's
 * realistic art that the Blender bake scripts (Python, P70) write, the packer
 * (Node) fills in, and the renderer (TypeScript, P72) loads. The handbook is
 * `docs/ART.md`; the design is docs/DESIGN.md §8.3 "Realistic look pipeline".
 *
 * Small and boring on purpose: plain JSON, no three.js, no DOM, so this file
 * runs in vitest, in the packer and in the browser alike. The bundle is a
 * render-only layer; collision and the nav bake stay on `MapDef.brushes`.
 *
 * File URLs inside the manifest are relative to the manifest's own URL unless
 * they start with `/` (see `resolveArtUrl`). Shared textures live under
 * `/maps/shared/textures/` and are referenced by set name, not by file.
 */
import type { Box3, MaterialId, Vec3 } from '../../sim/types';

/** The only manifest version this parser accepts. */
export const ART_MANIFEST_VERSION = 1;

/** Site-root directory of the texture sets shared by every map. */
export const SHARED_TEXTURES_URL = '/maps/shared/textures/';

/**
 * Name of the second UV set that carries lightmap coordinates. Blender exports
 * it as `TEXCOORD_1`, which three.js reads as `uv1`, the `lightMap` channel.
 */
export const LIGHTMAP_UV_SET = 'Lightmap';

/** Floats per probe in `probes.bin`: 9 SH coefficients × RGB. */
export const PROBE_FLOATS = 27;

/** Bytes per probe in `probes.bin` (float32). */
export const PROBE_BYTES = PROBE_FLOATS * 4;

/**
 * Material families (`docs/ART.md`). A `MaterialId` is `family-variant`; the
 * family selects the texture set and the physical model, the variant tells
 * materials of one family apart (`enamel-washer`, `enamel-door`). This list is
 * the one `src/render/scene/materials.ts` colors; the two are kept equal by a
 * test. Adding a family is a contracts change.
 *
 * `decal` (P81) is the one family without a shared texture set: a `decal-*`
 * slot is a projected label, print or wear quad whose texture and roughness
 * come from the map's decal index (`ArtManifest.decals`, `decals/index.json`).
 *
 * `emissive` (P95) is unlit and self-illuminated: screens, LED strips, neon,
 * the pilot light. The renderer may animate an `emissive-screen` slot (the
 * theater's screen loop, §7.2). `mirror` reflects the environment map in M6;
 * a planar reflection is an M7 high-preset option (§7.4, §7.6).
 */
export const MATERIAL_FAMILIES = [
  'floor',
  'tile',
  'concrete',
  'wall',
  'drywall',
  'ceiling',
  'enamel',
  'metal',
  'chrome',
  'steel',
  'wood',
  'plastic',
  'fabric',
  'cardboard',
  'rubber',
  'glass',
  'water',
  'porcelain',
  'paper',
  'decal',
  // M6 (P95): the families the seven §7 rooms add. Texture sets arrive with each
  // map's textures packet; until then a family resolves to the procedural fallback.
  'carpet',
  'leather',
  'foam',
  'felt',
  'stone',
  'laminate',
  'emissive',
  'mirror',
  'food',
] as const;

export type MaterialFamily = (typeof MATERIAL_FAMILIES)[number];

/**
 * Budgets from `docs/ART.md` and docs/DESIGN.md §12, for the packer and the
 * budget tests. Bytes are decimal megabytes, counts are per map.
 */
export const ART_BUDGET = {
  /** Committed bundle per map (`public/maps/<map>/` without the `props/` and `room/` sources). */
  bundleBytes: 40_000_000,
  /**
   * Everything under `public/maps/shared/`. Raised from 8 MB to 24 MB by P95
   * (`docs/ART.md` §6, §10): the seven M6 maps' CC0 sets share this one
   * directory with the laundry room's 7.2 MB.
   */
  sharedTextureBytes: 24_000_000,
  /** Static draw calls with the bundle on. */
  drawCalls: 300,
  /** Static triangles on the low preset. */
  trianglesLow: 400_000,
  /** Static triangles on the high preset. */
  trianglesHigh: 1_000_000,
  /** Lightmap atlas edge in pixels: this by default, `lightmapAtlasMax` only if the bundle fits. */
  lightmapAtlas: 2048,
  lightmapAtlasMax: 4096,
} as const;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** One GLB of static geometry. Material slot names are `MaterialId`s. */
export interface ArtSceneFile {
  /** `scene.glb`, meshopt-compressed, relative to the manifest. */
  file: string;
  /**
   * Index into `lightmaps` of the atlas every mesh in this file samples through
   * its `Lightmap` UV set. A file without one has no baked lighting and is lit
   * from the probes like a dynamic object.
   */
  lightmap?: number;
}

/**
 * How lightmap texels are stored. `rgbm16`: 8-bit RGBM with `range` 16
 * (`rgb * a * range`), which survives UASTC compression. `hdr`: a float or
 * half-float KTX2 read as-is.
 */
export type LightmapEncoding = 'rgbm16' | 'hdr';

/** One lightmap atlas. */
export interface ArtLightmap {
  /** KTX2 file, relative to the manifest. */
  file: string;
  encoding: LightmapEncoding;
  /** Decode multiplier for `rgbm16` (16). Absent for `hdr`. */
  range?: number;
  /** Atlas edge in pixels (square). */
  size: number;
}

/** Integer grid dimensions. */
export interface GridDims {
  x: number;
  y: number;
  z: number;
}

/**
 * Regular grid of SH9 light probes. `file` holds `dims.x × dims.y × dims.z`
 * probes of 27 float32 (little-endian): 9 coefficients, each RGB, in the
 * order three.js `SphericalHarmonics3.fromArray` reads. Probe `(ix, iy, iz)`
 * sits at `bounds.min + (ix, iy, iz) / (dims - 1) × (bounds.max - bounds.min)`
 * (at `bounds.min` on an axis with one cell) and is stored at index
 * `(iz × dims.y + iy) × dims.x + ix`.
 */
export interface ArtProbeGrid {
  /** `probes.bin`, relative to the manifest. */
  file: string;
  /** World-space (game meters) extent of the grid. */
  bounds: Box3;
  dims: GridDims;
  /** Length of `file` in bytes; must equal `probeByteLength(dims)`. */
  bytes: number;
}

/** Prefiltered reflection environment, a cubemap KTX2 ready for `PMREMGenerator`. */
export interface ArtEnvironment {
  /** `env.ktx2`, relative to the manifest. */
  file: string;
}

/**
 * The map's decal index (P74's `decals/index.json`, schema in
 * `src/render/art/decals.ts`): which KTX2 and roughness each `decal-*` slot
 * of the scene files uses. The decal quads themselves are an ordinary
 * `scene` file without a lightmap (`decals/decals.glb`), lit by the probes.
 */
export interface ArtDecalsRef {
  /** `decals/index.json`, relative to the manifest. */
  index: string;
}

/**
 * Which shared textures a `MaterialId` uses. Physical parameters (roughness
 * range, clearcoat, sheen, transmission) come from the material library by
 * family and id, not from the manifest.
 */
export interface ArtMaterialRef {
  /** Texture set directory name under `SHARED_TEXTURES_URL`. */
  set: string;
  /** Game meters per repeat of the macro set (real tile size × `MapDef.scale`). */
  tiling: number;
  /** Tiling detail normal/roughness set, if the material has one. */
  detail?: ArtDetailRef;
}

export interface ArtDetailRef {
  /** Detail set name under `SHARED_TEXTURES_URL` (`detail/<family>`). */
  set: string;
  /** Game meters per repeat of the detail maps. */
  tiling: number;
}

/** Numbers the packer measured, for the budget tests. */
export interface ArtBudgetReport {
  /** Total bytes of every file the manifest references, plus the manifest. */
  bytes: number;
  /** Triangles across all `scene` files. */
  triangles: number;
  /** Meshes across all `scene` files (one draw call each). */
  drawCalls: number;
}

/** One end of the window sky's vertical gradient (P165). */
export interface ArtSkyStop {
  /** Colour temperature in kelvin. */
  kelvin: number;
  /** Radiance in the bake's units (W/m²/sr; the output pass applies the exposure). */
  radiance: number;
}

/**
 * What the window glass shows (P165): a sky that runs from `horizon` (looking
 * level) to `zenith` (looking up), written by the packer per map. Absent: the
 * flat P88 sky card (`skyCardColor`), as the laundry has.
 */
export interface ArtSky {
  horizon: ArtSkyStop;
  zenith: ArtSkyStop;
}

/** A parsed, validated `art.json`. */
export interface ArtManifest {
  version: typeof ART_MANIFEST_VERSION;
  /** `MapDef.name` of the map this bundle dresses. */
  map: string;
  /** One or more static-geometry GLBs. */
  scene: ArtSceneFile[];
  /** Lightmap atlases; may be empty before the first bake. */
  lightmaps: ArtLightmap[];
  probes: ArtProbeGrid;
  environment: ArtEnvironment;
  /**
   * The decal index, when a scene file carries `decal-*` slots. Absent for a
   * bundle without decals; a `decal-*` slot then renders nothing.
   */
  decals?: ArtDecalsRef;
  /** Per-map exposure applied before ACES tonemapping. */
  exposure: number;
  /**
   * Texture sets per material id used by the scene. `decal-*` ids are not
   * listed here: their textures come from the decal index, not a shared set.
   */
  materials: Record<MaterialId, ArtMaterialRef>;
  /** Hide the placeholder brush meshes once the bundle is up. Always true in M5. */
  hideBrushes: boolean;
  budget: ArtBudgetReport;
  /** The window's sky (P165); absent for the flat sky card. */
  sky?: ArtSky;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** `family-variant`: lowercase letters and digits, hyphen separated, family first. */
const MATERIAL_ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;

/** The family of a material id: the part before the first `-`. */
export function materialFamily(id: MaterialId): string {
  return id.split('-', 1)[0] ?? '';
}

/** True for a well-formed `family-variant` id whose family is known. */
export function isMaterialId(id: string): boolean {
  return (
    MATERIAL_ID_RE.test(id) && (MATERIAL_FAMILIES as readonly string[]).includes(materialFamily(id))
  );
}

/** Expected length of `probes.bin` for a grid. */
export function probeByteLength(dims: GridDims): number {
  return dims.x * dims.y * dims.z * PROBE_BYTES;
}

/**
 * URL of a file named in a manifest fetched from `manifestUrl`: root-relative
 * names (`/maps/shared/...`) are returned as they are, others are resolved
 * against the manifest's directory.
 */
export function resolveArtUrl(manifestUrl: string, file: string): string {
  if (file.startsWith('/')) return file;
  const slash = manifestUrl.lastIndexOf('/');
  const dir = slash === -1 ? '' : manifestUrl.slice(0, slash + 1);
  return dir + file;
}

/** Thrown by `parseArtManifest`; `path` names the offending field. */
export class ArtManifestError extends Error {
  constructor(
    readonly path: string,
    detail: string,
  ) {
    super(`art manifest: ${path}: ${detail}`);
    this.name = 'ArtManifestError';
  }
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

const fail = (path: string, detail: string): never => {
  throw new ArtManifestError(path, detail);
};

const describe = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'an array' : typeof v === 'string' ? `"${v}"` : typeof v;

function obj(v: unknown, path: string): Json {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    return fail(path, `expected an object, got ${describe(v)}`);
  }
  return v as Json;
}

function arr(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) return fail(path, `expected an array, got ${describe(v)}`);
  return v;
}

function str(v: unknown, path: string): string {
  if (typeof v !== 'string' || v.length === 0) {
    return fail(path, `expected a non-empty string, got ${describe(v)}`);
  }
  return v;
}

function num(v: unknown, path: string, opts: { min?: number; integer?: boolean } = {}): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    return fail(path, `expected a number, got ${describe(v)}`);
  }
  if (opts.integer && !Number.isInteger(v)) return fail(path, `expected an integer, got ${v}`);
  if (opts.min !== undefined && v < opts.min)
    return fail(path, `expected >= ${opts.min}, got ${v}`);
  return v;
}

function positive(v: unknown, path: string): number {
  const n = num(v, path);
  if (n <= 0) return fail(path, `expected > 0, got ${n}`);
  return n;
}

function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') return fail(path, `expected a boolean, got ${describe(v)}`);
  return v;
}

function vec3(v: unknown, path: string): Vec3 {
  const o = obj(v, path);
  return { x: num(o.x, `${path}.x`), y: num(o.y, `${path}.y`), z: num(o.z, `${path}.z`) };
}

function box3(v: unknown, path: string): Box3 {
  const o = obj(v, path);
  const min = vec3(o.min, `${path}.min`);
  const max = vec3(o.max, `${path}.max`);
  for (const axis of ['x', 'y', 'z'] as const) {
    if (!(min[axis] < max[axis])) {
      return fail(`${path}.max.${axis}`, `expected > min.${axis} (${min[axis]}), got ${max[axis]}`);
    }
  }
  return { min, max };
}

function sceneFile(v: unknown, path: string, lightmapCount: number): ArtSceneFile {
  const o = obj(v, path);
  const out: ArtSceneFile = { file: str(o.file, `${path}.file`) };
  if (o.lightmap !== undefined) {
    const index = num(o.lightmap, `${path}.lightmap`, { integer: true, min: 0 });
    if (index >= lightmapCount) {
      return fail(`${path}.lightmap`, `index ${index} but only ${lightmapCount} lightmap(s)`);
    }
    out.lightmap = index;
  }
  return out;
}

function lightmap(v: unknown, path: string): ArtLightmap {
  const o = obj(v, path);
  const encoding = o.encoding;
  if (encoding !== 'rgbm16' && encoding !== 'hdr') {
    return fail(`${path}.encoding`, `expected "rgbm16" or "hdr", got ${describe(encoding)}`);
  }
  const out: ArtLightmap = {
    file: str(o.file, `${path}.file`),
    encoding,
    size: num(o.size, `${path}.size`, { integer: true, min: 1 }),
  };
  if (encoding === 'rgbm16') out.range = positive(o.range, `${path}.range`);
  return out;
}

function probes(v: unknown, path: string): ArtProbeGrid {
  const o = obj(v, path);
  const d = obj(o.dims, `${path}.dims`);
  const dims: GridDims = {
    x: num(d.x, `${path}.dims.x`, { integer: true, min: 1 }),
    y: num(d.y, `${path}.dims.y`, { integer: true, min: 1 }),
    z: num(d.z, `${path}.dims.z`, { integer: true, min: 1 }),
  };
  const bytes = num(o.bytes, `${path}.bytes`, { integer: true, min: 0 });
  const expected = probeByteLength(dims);
  if (bytes !== expected) {
    return fail(
      `${path}.bytes`,
      `expected ${expected} (${dims.x}×${dims.y}×${dims.z} probes × ${PROBE_BYTES} bytes), got ${bytes}`,
    );
  }
  return {
    file: str(o.file, `${path}.file`),
    bounds: box3(o.bounds, `${path}.bounds`),
    dims,
    bytes,
  };
}

function materialRef(v: unknown, path: string): ArtMaterialRef {
  const o = obj(v, path);
  const out: ArtMaterialRef = {
    set: str(o.set, `${path}.set`),
    tiling: positive(o.tiling, `${path}.tiling`),
  };
  if (o.detail !== undefined) {
    const d = obj(o.detail, `${path}.detail`);
    out.detail = {
      set: str(d.set, `${path}.detail.set`),
      tiling: positive(d.tiling, `${path}.detail.tiling`),
    };
  }
  return out;
}

function materials(v: unknown, path: string): Record<MaterialId, ArtMaterialRef> {
  const o = obj(v, path);
  const out: Record<MaterialId, ArtMaterialRef> = {};
  for (const [id, ref] of Object.entries(o)) {
    if (!isMaterialId(id)) {
      return fail(
        `${path}["${id}"]`,
        `expected a "family-variant" id with a known family (${MATERIAL_FAMILIES.join(', ')})`,
      );
    }
    out[id] = materialRef(ref, `${path}["${id}"]`);
  }
  return out;
}

function skyStop(v: unknown, path: string): ArtSkyStop {
  const o = obj(v, path);
  return {
    kelvin: positive(o.kelvin, `${path}.kelvin`),
    radiance: positive(o.radiance, `${path}.radiance`),
  };
}

function sky(v: unknown, path: string): ArtSky {
  const o = obj(v, path);
  return {
    horizon: skyStop(o.horizon, `${path}.horizon`),
    zenith: skyStop(o.zenith, `${path}.zenith`),
  };
}

function budget(v: unknown, path: string): ArtBudgetReport {
  const o = obj(v, path);
  const count = (key: keyof ArtBudgetReport): number =>
    num(o[key], `${path}.${key}`, { integer: true, min: 0 });
  return { bytes: count('bytes'), triangles: count('triangles'), drawCalls: count('drawCalls') };
}

/**
 * Validate a decoded `art.json` and return a fresh `ArtManifest` holding only
 * the known fields. Throws `ArtManifestError` naming the first bad field.
 * Unknown keys anywhere are ignored, so a newer writer does not break an
 * older reader as long as the version matches.
 */
export function parseArtManifest(json: unknown): ArtManifest {
  const o = obj(json, 'manifest');
  if (o.version !== ART_MANIFEST_VERSION) {
    return fail('version', `expected ${ART_MANIFEST_VERSION}, got ${describe(o.version)}`);
  }
  const map = str(o.map, 'map');
  const lightmaps = arr(o.lightmaps, 'lightmaps').map((l, i) => lightmap(l, `lightmaps[${i}]`));
  const sceneList = arr(o.scene, 'scene');
  if (sceneList.length === 0) return fail('scene', 'expected at least one GLB');
  const scene = sceneList.map((s, i) => sceneFile(s, `scene[${i}]`, lightmaps.length));
  const environment: ArtEnvironment = {
    file: str(obj(o.environment, 'environment').file, 'environment.file'),
  };
  const decals: ArtDecalsRef | undefined =
    o.decals === undefined
      ? undefined
      : { index: str(obj(o.decals, 'decals').index, 'decals.index') };
  return {
    version: ART_MANIFEST_VERSION,
    map,
    scene,
    lightmaps,
    probes: probes(o.probes, 'probes'),
    environment,
    ...(decals ? { decals } : {}),
    exposure: positive(o.exposure, 'exposure'),
    materials: materials(o.materials, 'materials'),
    hideBrushes: bool(o.hideBrushes, 'hideBrushes'),
    budget: budget(o.budget, 'budget'),
    ...(o.sky === undefined ? {} : { sky: sky(o.sky, 'sky') }),
  };
}
