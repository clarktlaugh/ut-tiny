/**
 * `ArtMaterialLibrary`: `MaterialId` → realistic PBR material (P65,
 * docs/ART.md section 12). Resolves an id to a `MaterialDef` by exact id, then
 * family; loads the shared KTX2 set and the family's detail maps through a
 * `TextureSource`; caches one material per id and one texture per file; and
 * falls back to a procedural material (flat placeholder colour plus a noise
 * detail normal) when a texture is missing or fails, so a map never renders
 * black. `dispose()` releases every material and texture it created.
 *
 * `get(id)` is synchronous and returns a usable material at once, in its
 * fallback look; the textures are patched in when they arrive. `load(key)` and
 * `ready()` await that. The grey-box `MaterialLibrary`
 * (`src/render/scene/materials.ts`) stays as the no-art fallback beside this.
 *
 * P81 adds two things: a `decal-*` id (docs/ART.md section 4) becomes a
 * `createDecalMaterial` textured from the bundle's decal index instead of a
 * shared set, and `get(id, 'probe')` hands out a second instance of any id
 * for the probe-lit detail files (one material cannot be both lightmapped and
 * probe-lit; see `src/render/art/detail.ts`).
 */
import type { Texture } from 'three';
import type { MaterialId } from '../../sim/types';
import { DECAL_FAMILY, type ResolvedDecal } from '../art/decals';
import type { ArtMaterialRef } from '../art/manifest';
import { applyPbrTextures, createPbrMaterial, type PbrMaterial } from './createPbrMaterial';
import { applyDecalTexture, createDecalMaterial } from './decalMaterial';
import { detailLayerOf } from './detailShader';
import type { TextureKind, TextureSource } from './ktx2';
import {
  detailFamily,
  resolveMaterialDef,
  type MaterialDef,
  type MaterialPhysics,
} from './materialDef';

/**
 * Which lighting a material instance is for. `static` is the lightmapped one
 * `applyStaticLighting` extends in place; `probe` is a second instance of the
 * same definition for the probe-lit detail files (P81), since one material
 * cannot carry both extensions. Decal slots only ever come in `probe`.
 */
export type MaterialVariant = 'static' | 'probe';

/** `id` for the static variant, `id@probe` for the probe-lit one. */
export type MaterialKey = string;

const VARIANT_SEPARATOR = '@';

/** The library key of a material instance. */
export function materialKey(id: MaterialId, variant: MaterialVariant = 'static'): MaterialKey {
  return variant === 'static' ? id : `${id}${VARIANT_SEPARATOR}${variant}`;
}

/** Split a key back into id and variant. */
export function parseMaterialKey(key: MaterialKey): { id: MaterialId; variant: MaterialVariant } {
  const at = key.indexOf(VARIANT_SEPARATOR);
  if (at === -1) return { id: key, variant: 'static' };
  return { id: key.slice(0, at), variant: key.slice(at + 1) === 'probe' ? 'probe' : 'static' };
}
import { neutralRoughness, noiseDetailNormal } from './procedural';
import { sharedTextureUrl, type TextureIndex } from './textureIndex';

export interface ArtMaterialLibraryOptions {
  textures: TextureSource;
  /** Parsed `index.json`, or `null` to run entirely on the fallback. */
  index: TextureIndex | null;
  /** `MapDef.scale` (default 40). */
  scale?: number;
  /** The manifest's `materials` map: texture set and tiling per id. */
  refs?: Readonly<Record<MaterialId, ArtMaterialRef>>;
  /** Exact-id physics overrides on top of the built-in table. */
  overrides?: Readonly<Record<MaterialId, Partial<MaterialPhysics>>>;
  /** The bundle's decal index by slot (`ArtBundle.decals.byMaterial`); `decal-*` ids need it. */
  decals?: ReadonlyMap<MaterialId, ResolvedDecal> | null;
  /** Receives one line per failed texture (default `console.warn`). */
  warn?: (message: string) => void;
}

interface Entry {
  def: MaterialDef;
  variant: MaterialVariant;
  material: PbrMaterial;
  /** True while the macro set is not on the material. */
  fallback: boolean;
  /** True while the detail maps are the procedural ones. */
  detailFallback: boolean;
  done: Promise<PbrMaterial>;
}

export class ArtMaterialLibrary {
  private readonly entries = new Map<MaterialId, Entry>();
  /** One load per URL; shared by every id of a family. */
  private readonly textureLoads = new Map<string, Promise<Texture>>();
  /** Every texture that finished loading, for disposal. */
  private readonly loaded = new Set<Texture>();
  private readonly warnings = new Set<string>();
  private readonly noise = noiseDetailNormal();
  private readonly neutral = neutralRoughness();
  private readonly warn: (message: string) => void;
  private detailOn = true;
  private disposed = false;

  constructor(private readonly options: ArtMaterialLibraryOptions) {
    this.warn = options.warn ?? ((m) => console.warn(m));
  }

  /** The definition an id resolves to (exact id, then family, then placeholder). */
  resolve(id: MaterialId): MaterialDef {
    return resolveMaterialDef(id, {
      index: this.options.index,
      scale: this.options.scale,
      ref: this.options.refs?.[id],
      overrides: this.options.overrides,
    });
  }

  /**
   * The material for an id, created on first use; textures follow
   * asynchronously. `variant` picks the static (lightmapped) instance or the
   * probe-lit one for a detail file; a `decal-*` id is always a decal material.
   */
  get(id: MaterialId, variant: MaterialVariant = 'static'): PbrMaterial {
    return this.entry(materialKey(id, variant)).material;
  }

  /** The material once its textures have loaded or fallen back. Never rejects. */
  load(key: MaterialKey): Promise<PbrMaterial> {
    return this.entry(key).done;
  }

  /** Resolves when every material requested so far has settled. */
  async ready(): Promise<void> {
    await Promise.all([...this.entries.values()].map((e) => e.done));
  }

  /** Keys requested so far (`id`, or `id@probe` for a probe-lit variant). */
  get ids(): MaterialKey[] {
    return [...this.entries.keys()];
  }

  /** True when the id is a decal slot (its texture comes from the decal index). */
  isDecal(id: MaterialId): boolean {
    return id.split('-', 1)[0] === DECAL_FAMILY;
  }

  /** Distinct materials created. */
  get size(): number {
    return this.entries.size;
  }

  /** Textures this library owns (loaded files plus the two procedural ones). */
  get textureCount(): number {
    return this.loaded.size + 2;
  }

  /** True when the key renders the procedural fallback (no macro set; a decal without its texture). */
  isFallback(key: MaterialKey): boolean {
    return this.entries.get(key)?.fallback ?? true;
  }

  /** True when the key still uses the noise detail instead of the family's maps. */
  isDetailFallback(key: MaterialKey): boolean {
    return this.entries.get(key)?.detailFallback ?? true;
  }

  get detailEnabled(): boolean {
    return this.detailOn;
  }

  /** Turn the detail layer on or off for every material, now and later. */
  setDetailEnabled(on: boolean): void {
    this.detailOn = on;
    for (const e of this.entries.values()) detailLayerOf(e.material)?.setEnabled(on);
  }

  /** Release every material and texture; the library is unusable afterwards. */
  dispose(): void {
    this.disposed = true;
    for (const e of this.entries.values()) e.material.dispose();
    this.entries.clear();
    for (const t of this.loaded) t.dispose();
    this.loaded.clear();
    this.textureLoads.clear();
    this.noise.dispose();
    this.neutral.dispose();
    this.options.textures.dispose();
  }

  // ---------------------------------------------------------------------------

  private entry(key: MaterialKey): Entry {
    let e = this.entries.get(key);
    if (e) return e;
    if (this.disposed) throw new Error('ArtMaterialLibrary is disposed');
    const { id, variant } = parseMaterialKey(key);
    const def = this.resolve(id);
    const decal = this.isDecal(id);
    const material = decal
      ? createDecalMaterial(def, this.options.decals?.get(id) ?? null, {
          detailNormal: this.noise,
          detailRough: this.neutral,
          scale: this.options.scale,
        })
      : createPbrMaterial(def, { detailNormal: this.noise, detailRough: this.neutral });
    detailLayerOf(material)?.setEnabled(this.detailOn);
    const created: Entry = {
      def,
      variant,
      material,
      fallback: true,
      detailFallback: true,
      done: Promise.resolve(material),
    };
    created.done = (decal ? this.fillDecal(created) : this.fill(created)).then(() => material);
    this.entries.set(key, created);
    e = created;
    return e;
  }

  /**
   * Load a decal's own texture, and for a paper decal (P89) its family's paper
   * detail maps; without an index entry the material stays hidden.
   */
  private async fillDecal(e: Entry): Promise<void> {
    const { def } = e;
    const decal = this.options.decals?.get(def.id);
    if (!decal) {
      this.warnOnce(`materials: ${def.id}: not in the decal index; hidden`);
      return;
    }
    const detail = detailLayerOf(e.material) ? this.detailJob(e) : null;
    const own = this.texture(decal.url, 'decal').then(
      (texture) => {
        if (this.disposed) return;
        applyDecalTexture(e.material, texture);
        e.fallback = false;
        e.detailFallback = false;
      },
      (err: unknown) => {
        this.warnOnce(
          `materials: ${def.id}: decal "${decal.file}" failed (${message(err)}); hidden`,
        );
      },
    );
    await Promise.all([own, detail]);
  }

  /** Load the macro set and the detail maps for an entry; failures keep the fallback. */
  private async fill(e: Entry): Promise<void> {
    const index = this.options.index;
    const { def } = e;
    const jobs: Promise<void>[] = [];

    const set = def.set && index ? index.sets[def.set] : undefined;
    if (def.set && !set) {
      this.warnOnce(
        `materials: ${def.id}: texture set "${def.set}" is not in the index; placeholder`,
      );
    } else if (set) {
      jobs.push(
        Promise.all([
          this.texture(sharedTextureUrl(set.files.albedo), 'srgb'),
          this.texture(sharedTextureUrl(set.files.normal), 'normal'),
          this.texture(sharedTextureUrl(set.files.orm), 'linear'),
        ]).then(
          ([albedo, normal, orm]) => {
            if (this.disposed) return;
            applyPbrTextures(e.material, def, {
              albedo,
              normal,
              orm,
              detailNormal: this.noise,
              detailRough: this.neutral,
            });
            e.fallback = false;
          },
          (err: unknown) => {
            this.warnOnce(
              `materials: ${def.id}: set "${def.set}" failed (${message(err)}); placeholder`,
            );
          },
        ),
      );
    }

    const detail = this.detailJob(e);
    if (detail) jobs.push(detail);
    await Promise.all(jobs);
  }

  /** Load the entry's detail maps onto its layer; null when the index has none for it. */
  private detailJob(e: Entry): Promise<void> | null {
    const index = this.options.index;
    const { def } = e;
    const detail = def.detailSet && index ? index.detail[detailFamily(def.detailSet)] : undefined;
    if (!detail) return null;
    return Promise.all([
      this.texture(sharedTextureUrl(detail.normal), 'normal'),
      this.texture(sharedTextureUrl(detail.rough), 'linear'),
    ]).then(
      ([normal, rough]) => {
        if (this.disposed) return;
        detailLayerOf(e.material)?.setMaps(normal, rough);
        e.detailFallback = false;
      },
      (err: unknown) => {
        this.warnOnce(
          `materials: ${def.id}: detail "${def.detailSet}" failed (${message(err)}); noise detail`,
        );
      },
    );
  }

  /** Load a texture once per URL; a failed load is not cached, so a later id retries. */
  private texture(url: string, kind: TextureKind): Promise<Texture> {
    let load = this.textureLoads.get(url);
    if (!load) {
      load = this.options.textures.load(url, kind).then(
        (tex) => {
          if (this.disposed) {
            tex.dispose();
            throw new Error('library disposed');
          }
          this.loaded.add(tex);
          return tex;
        },
        (err: unknown) => {
          this.textureLoads.delete(url);
          throw err;
        },
      );
      this.textureLoads.set(url, load);
    }
    return load;
  }

  private warnOnce(line: string): void {
    if (this.warnings.has(line)) return;
    this.warnings.add(line);
    this.warn(line);
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
