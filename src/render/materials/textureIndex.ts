/**
 * `public/maps/shared/textures/index.json`, written by the P64 packer
 * (`tools/art/textures/pack.ts`): which KTX2 files make up each shared texture
 * set, its real tile size, the default set per family and the per-family
 * detail maps. The material library reads it once per page.
 */
import { SHARED_TEXTURES_URL } from '../art/manifest';

export interface TextureSetFiles {
  /** sRGB albedo, ETC1S. */
  albedo: string;
  /** Tangent-space normal (OpenGL convention), linear. */
  normal: string;
  /** AO, roughness, metalness in R, G, B; linear. */
  orm: string;
}

export interface TextureSetEntry {
  /** Real-world size of one repeat, meters. */
  tileMeters: number;
  /** Packed edge in pixels. */
  size: number;
  families: string[];
  /** File names relative to `SHARED_TEXTURES_URL`. */
  files: TextureSetFiles;
}

export interface DetailMaps {
  /** 1 k (or 512) tiling detail normal, relative to `SHARED_TEXTURES_URL`. */
  normal: string;
  /** Tiling detail roughness, grey in R. */
  rough: string;
}

export interface TextureIndex {
  version: number;
  sets: Record<string, TextureSetEntry>;
  /** Default set per family. */
  families: Record<string, string>;
  /** Detail maps per family. */
  detail: Record<string, DetailMaps>;
}

/** Thrown by `parseTextureIndex`. */
export class TextureIndexError extends Error {
  constructor(detail: string) {
    super(`texture index: ${detail}`);
    this.name = 'TextureIndexError';
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * Validate a decoded `index.json`. Keeps only the fields the library reads;
 * throws `TextureIndexError` on a missing or malformed one.
 */
export function parseTextureIndex(json: unknown): TextureIndex {
  if (!isRecord(json)) throw new TextureIndexError('expected an object');
  if (json.version !== 1)
    throw new TextureIndexError(`unsupported version ${String(json.version)}`);
  if (!isRecord(json.sets)) throw new TextureIndexError('sets: expected an object');
  const sets: Record<string, TextureSetEntry> = {};
  for (const [name, raw] of Object.entries(json.sets)) {
    if (!isRecord(raw) || !isRecord(raw.files)) {
      throw new TextureIndexError(`sets.${name}: expected an object with files`);
    }
    const { albedo, normal, orm } = raw.files;
    if (!isString(albedo) || !isString(normal) || !isString(orm)) {
      throw new TextureIndexError(`sets.${name}.files: albedo, normal and orm are required`);
    }
    const tileMeters = raw.tileMeters;
    if (typeof tileMeters !== 'number' || !(tileMeters > 0)) {
      throw new TextureIndexError(`sets.${name}.tileMeters: expected a positive number`);
    }
    sets[name] = {
      tileMeters,
      size: typeof raw.size === 'number' ? raw.size : 0,
      families: Array.isArray(raw.families) ? raw.families.filter(isString) : [],
      files: { albedo, normal, orm },
    };
  }
  if (!isRecord(json.families)) throw new TextureIndexError('families: expected an object');
  const families: Record<string, string> = {};
  for (const [family, set] of Object.entries(json.families)) {
    if (!isString(set)) throw new TextureIndexError(`families.${family}: expected a set name`);
    if (!sets[set]) throw new TextureIndexError(`families.${family}: unknown set "${set}"`);
    families[family] = set;
  }
  const detail: Record<string, DetailMaps> = {};
  if (json.detail !== undefined) {
    if (!isRecord(json.detail)) throw new TextureIndexError('detail: expected an object');
    for (const [family, raw] of Object.entries(json.detail)) {
      if (!isRecord(raw) || !isString(raw.normal) || !isString(raw.rough)) {
        throw new TextureIndexError(`detail.${family}: expected normal and rough files`);
      }
      detail[family] = { normal: raw.normal, rough: raw.rough };
    }
  }
  return { version: 1, sets, families, detail };
}

/** Site URL of a file named in the index. */
export function sharedTextureUrl(file: string): string {
  return file.startsWith('/') ? file : SHARED_TEXTURES_URL + file;
}

/** URL of the index itself. */
export const TEXTURE_INDEX_URL = SHARED_TEXTURES_URL + 'index.json';

/**
 * Fetch and parse the index. Resolves `null` (after one `warn`) on a network
 * error, a bad status or a malformed file, so a missing index degrades to the
 * procedural fallback instead of a black map.
 */
export async function fetchTextureIndex(
  url: string = TEXTURE_INDEX_URL,
  warn: (message: string) => void = (m) => console.warn(m),
): Promise<TextureIndex | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      warn(`materials: ${url} answered ${res.status}; using placeholder materials`);
      return null;
    }
    return parseTextureIndex(await res.json());
  } catch (err) {
    warn(
      `materials: ${url} failed (${err instanceof Error ? err.message : String(err)}); using placeholder materials`,
    );
    return null;
  }
}
