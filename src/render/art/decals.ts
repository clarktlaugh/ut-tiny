/**
 * The decal index (P74's `public/maps/<map>/decals/index.json`, written by
 * `tools/art/decals/build.ts`; placement hints documented at the top of
 * `tools/art/decals/spec.ts`): the material table of the `decal-*` slots.
 * Each entry names the slot (`material`), the KTX2 next to the index
 * (`file`: sRGB ETC1S RGBA, straight alpha, colour bled under the transparent
 * texels), the roughness of the printed or worn surface, its real size and,
 * for a label or print on paper, `substrate: "paper"` (P89).
 *
 * `parseDecalIndex` keeps only what the renderer reads and fails on the first
 * bad field (`DecalIndexError`); `resolveDecals` turns the file names into
 * URLs and keys the entries by slot for the material library. No three.js
 * here, so it runs in the packer and in vitest.
 */
import type { MaterialId } from '../../sim/types';
import { isMaterialId, materialFamily, resolveArtUrl } from './manifest';

/** The only index version this parser accepts. */
export const DECAL_INDEX_VERSION = 1;

/** The family of every decal slot. */
export const DECAL_FAMILY = 'decal';

/** Polygon offset of a decal material over its surface (`preview-page.ts` is the reference). */
export const DECAL_POLYGON_OFFSET = { factor: -1, units: -4 } as const;

/** One decal of the index. */
export interface DecalEntry {
  /** `label-detergent`, `wear-scuffs`, ... */
  name: string;
  /** Slot name, `decal-<name>`. */
  material: MaterialId;
  /** KTX2 file name, relative to the index. */
  file: string;
  kind: 'label' | 'print' | 'wear';
  /** Roughness of the decal's surface, 0..1. */
  roughness: number;
  /** Size on the prop, real meters. */
  size: { w: number; h: number };
  /** Texture size in pixels. */
  pixels: { w: number; h: number };
  /** What the print is on (P89): `paper` puts the paper detail layer under it. */
  substrate?: 'paper';
  /** File size, when the generator recorded it. */
  bytes?: number;
}

/** A parsed, validated `index.json`. */
export interface DecalIndex {
  version: typeof DECAL_INDEX_VERSION;
  /** `MapDef.name` the decals belong to. */
  map: string;
  decals: DecalEntry[];
}

/** One decal as the material library wants it: a URL and a roughness per slot. */
export interface ResolvedDecal extends DecalEntry {
  /** Site URL of the KTX2. */
  url: string;
}

/** The decals of a bundle, keyed by slot. */
export interface ArtDecalSet {
  /** URL the index was fetched from. */
  readonly indexUrl: string;
  readonly index: DecalIndex;
  readonly byMaterial: ReadonlyMap<MaterialId, ResolvedDecal>;
}

/** Thrown by `parseDecalIndex`; `path` names the offending field. */
export class DecalIndexError extends Error {
  constructor(
    readonly path: string,
    detail: string,
  ) {
    super(`decal index: ${path}: ${detail}`);
    this.name = 'DecalIndexError';
  }
}

type Json = Record<string, unknown>;

const fail = (path: string, detail: string): never => {
  throw new DecalIndexError(path, detail);
};

const describe = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'an array' : typeof v === 'string' ? `"${v}"` : typeof v;

function obj(v: unknown, path: string): Json {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    return fail(path, `expected an object, got ${describe(v)}`);
  }
  return v as Json;
}

function str(v: unknown, path: string): string {
  if (typeof v !== 'string' || v.length === 0) {
    return fail(path, `expected a non-empty string, got ${describe(v)}`);
  }
  return v;
}

function positive(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
    return fail(path, `expected a number > 0, got ${describe(v)}`);
  }
  return v;
}

function dims(v: unknown, path: string): { w: number; h: number } {
  const o = obj(v, path);
  return { w: positive(o.w, `${path}.w`), h: positive(o.h, `${path}.h`) };
}

/** True for a `decal-*` slot name. */
export function isDecalId(id: string): boolean {
  return isMaterialId(id) && materialFamily(id) === DECAL_FAMILY;
}

function entry(v: unknown, path: string): DecalEntry {
  const o = obj(v, path);
  const name = str(o.name, `${path}.name`);
  const material = str(o.material, `${path}.material`);
  if (!isDecalId(material)) {
    return fail(`${path}.material`, `expected a "${DECAL_FAMILY}-<name>" slot, got "${material}"`);
  }
  const kind = o.kind;
  if (kind !== 'label' && kind !== 'print' && kind !== 'wear') {
    return fail(`${path}.kind`, `expected "label", "print" or "wear", got ${describe(kind)}`);
  }
  const roughness = o.roughness;
  if (typeof roughness !== 'number' || !(roughness >= 0 && roughness <= 1)) {
    return fail(`${path}.roughness`, `expected a number in 0..1, got ${describe(roughness)}`);
  }
  const out: DecalEntry = {
    name,
    material,
    file: str(o.file, `${path}.file`),
    kind,
    roughness,
    size: dims(o.size, `${path}.size`),
    pixels: dims(o.pixels, `${path}.pixels`),
  };
  if (o.substrate !== undefined) {
    if (o.substrate !== 'paper') {
      return fail(`${path}.substrate`, `expected "paper", got ${describe(o.substrate)}`);
    }
    out.substrate = 'paper';
  }
  if (typeof o.bytes === 'number' && Number.isInteger(o.bytes) && o.bytes >= 0) out.bytes = o.bytes;
  return out;
}

/**
 * Validate a decoded `index.json`. Unknown keys (the generator's notes, the
 * placement hints) are ignored; two entries for one slot are an error, since
 * the slot could carry only one texture.
 */
export function parseDecalIndex(json: unknown): DecalIndex {
  const o = obj(json, 'index');
  if (o.version !== DECAL_INDEX_VERSION) {
    return fail('version', `expected ${DECAL_INDEX_VERSION}, got ${describe(o.version)}`);
  }
  const map = str(o.map, 'map');
  if (!Array.isArray(o.decals))
    return fail('decals', `expected an array, got ${describe(o.decals)}`);
  const decals = o.decals.map((d, i) => entry(d, `decals[${i}]`));
  const seen = new Set<string>();
  decals.forEach((d, i) => {
    if (seen.has(d.material)) return fail(`decals[${i}].material`, `"${d.material}" listed twice`);
    seen.add(d.material);
  });
  return { version: DECAL_INDEX_VERSION, map, decals };
}

/** Key the index by slot, with each file resolved against the index's URL. */
export function resolveDecals(indexUrl: string, index: DecalIndex): ArtDecalSet {
  const byMaterial = new Map<MaterialId, ResolvedDecal>();
  for (const d of index.decals) {
    byMaterial.set(d.material, { ...d, url: resolveArtUrl(indexUrl, d.file) });
  }
  return { indexUrl, index, byMaterial };
}
