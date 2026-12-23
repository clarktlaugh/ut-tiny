/**
 * Art bundle loader (docs/ART.md section 7 "Loading semantics"): fetch and
 * parse `art.json`, then the scene GLBs (`GLTFLoader` + `MeshoptDecoder`),
 * the lightmap atlases and the environment (`KTX2Loader`), `probes.bin` and
 * the decal index (P81; its KTX2s load through the material library later),
 * reporting bytes and stage to a progress callback, abortable, and failing
 * as a whole on the first error so the caller can keep the grey box.
 *
 * The browser pieces live in `WebArtAssetSource`; `loadArtBundle` only sees
 * the `ArtAssetSource` seam, so the tests drive it with a fake that hands
 * back `Group`s and `DataTexture`s (or rejects) without WebGL.
 */
import {
  EquirectangularReflectionMapping,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  ClampToEdgeWrapping,
  NoColorSpace,
  PMREMGenerator,
  type Object3D,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  Ktx2TextureSource,
  type Ktx2TextureSourceOptions,
  type TextureKind,
  type TextureSource,
} from '../materials/ktx2';
import { parseDecalIndex, resolveDecals, type ArtDecalSet } from './decals';
import { parseArtManifest, resolveArtUrl, type ArtManifest } from './manifest';
import { parseProbes, type ProbeGrid } from './probes';

/**
 * Where the loader is. `decals` is the decal index (P81), fetched with the
 * scene files; `textures` is the material library's shared sets and decal
 * textures, after the bundle.
 */
export type ArtStage =
  'manifest' | 'scene' | 'decals' | 'lightmaps' | 'environment' | 'probes' | 'textures' | 'done';

/** Stage order, for a loading bar that shows the furthest stage reached. */
export const ART_STAGES: readonly ArtStage[] = [
  'manifest',
  'scene',
  'decals',
  'lightmaps',
  'environment',
  'probes',
  'textures',
  'done',
];

export interface ArtProgress {
  readonly stage: ArtStage;
  /** Bytes of bundle files received so far. */
  readonly loadedBytes: number;
  /** Bytes the manifest says the bundle has (`budget.bytes`); 0 until the manifest is in. */
  readonly totalBytes: number;
  /** 0..1 over the whole load, the shared textures included. */
  readonly fraction: number;
}

/** Byte count callback: cumulative bytes received for one file. */
export type BytesCallback = (received: number) => void;

/** Everything the loader needs from the browser (or a test fake). */
export interface ArtAssetSource extends TextureSource {
  /** Fetch and decode JSON; rejects on a bad status. */
  json(url: string, signal?: AbortSignal): Promise<unknown>;
  /** Fetch raw bytes with progress; rejects on a bad status. */
  bytes(url: string, signal?: AbortSignal, onBytes?: BytesCallback): Promise<ArrayBuffer>;
  /** Fetch and parse a meshopt GLB into its scene root. */
  gltf(url: string, signal?: AbortSignal, onBytes?: BytesCallback): Promise<Object3D>;
  /** Fetch and parse a KTX2 texture as it is (no color space or wrap changes). */
  ktx2(url: string, signal?: AbortSignal, onBytes?: BytesCallback): Promise<Texture>;
  /** Prefilter an equirectangular environment for `envMap` (identity in tests). */
  prefilter(equirect: Texture): Texture;
}

/** Thrown by `loadArtBundle`; `stage` and `url` say where. */
export class ArtLoadError extends Error {
  constructor(
    readonly stage: ArtStage,
    readonly url: string,
    detail: string,
  ) {
    super(`art: ${stage} ${url}: ${detail}`);
    this.name = 'ArtLoadError';
  }
}

/** A loaded bundle; `dispose` releases every GPU resource it owns. */
export interface ArtBundle {
  readonly manifestUrl: string;
  readonly manifest: ArtManifest;
  /** One root per `manifest.scene` entry, in order. */
  readonly scenes: Object3D[];
  /** One texture per `manifest.lightmaps` entry, in order (channel 1, clamped). */
  readonly lightmaps: Texture[];
  /** The environment as loaded (equirectangular). */
  readonly environment: Texture;
  /** The prefiltered environment for `envMap`. */
  readonly envMap: Texture;
  readonly probes: ProbeGrid;
  /** The decal index keyed by slot (`manifest.decals`), or null for a bundle without one. */
  readonly decals: ArtDecalSet | null;
  /** Bytes received for the bundle's files. */
  readonly bytes: number;
  dispose(): void;
}

export interface LoadArtOptions {
  onProgress?: (progress: ArtProgress) => void;
  signal?: AbortSignal;
}

/** True for an abort rejection (the caller's signal), which is not a failure. */
export function isAbort(err: unknown): boolean {
  return (
    (err instanceof Error && err.name === 'AbortError') ||
    (typeof err === 'object' && err !== null && (err as { name?: string }).name === 'AbortError')
  );
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Release the geometry of every mesh under a root (materials are the library's). */
export function disposeSceneGeometry(root: Object3D): void {
  root.traverse((child) => {
    const mesh = child as { geometry?: { dispose(): void } };
    mesh.geometry?.dispose();
  });
  root.removeFromParent();
}

/**
 * Load a bundle. Rejects with `ArtLoadError` on any failure (after releasing
 * what had loaded), or with the signal's `AbortError` when aborted.
 */
export async function loadArtBundle(
  manifestUrl: string,
  source: ArtAssetSource,
  options: LoadArtOptions = {},
): Promise<ArtBundle> {
  const outer = options.signal;
  if (outer?.aborted) throw abortError();
  // One internal controller: the first failure aborts every sibling fetch.
  const controller = new AbortController();
  const { signal } = controller;
  const onOuterAbort = (): void => controller.abort(outer?.reason);
  outer?.addEventListener('abort', onOuterAbort, { once: true });

  const perFile = new Map<string, number>();
  let total = 0;
  let stage: ArtStage = 'manifest';
  const report = (): void => {
    let loaded = 0;
    for (const n of perFile.values()) loaded += n;
    const bytesFraction = total > 0 ? Math.min(1, loaded / total) : 0;
    options.onProgress?.({
      stage,
      loadedBytes: loaded,
      totalBytes: total,
      // The bundle is 90 % of the bar; the shared textures (reported by the caller) the rest.
      fraction: stage === 'done' ? 1 : Math.min(0.9, bytesFraction * 0.9),
    });
  };
  const counter =
    (url: string): BytesCallback =>
    (received) => {
      perFile.set(url, received);
      report();
    };
  const fail = (at: ArtStage, url: string, err: unknown): never => {
    if (isAbort(err) && outer?.aborted) throw err;
    throw new ArtLoadError(at, url, message(err));
  };

  const loaded: { scenes: Object3D[]; lightmaps: Texture[]; environment?: Texture } = {
    scenes: [],
    lightmaps: [],
  };
  const cleanup = (): void => {
    for (const s of loaded.scenes) disposeSceneGeometry(s);
    for (const t of loaded.lightmaps) t.dispose();
    loaded.environment?.dispose();
  };

  try {
    report();
    let manifest: ArtManifest;
    try {
      manifest = parseArtManifest(await source.json(manifestUrl, signal));
    } catch (err) {
      return fail('manifest', manifestUrl, err);
    }
    total = manifest.budget.bytes;
    stage = 'scene';
    report();

    const url = (file: string): string => resolveArtUrl(manifestUrl, file);
    const scenes = Promise.all(
      manifest.scene.map((s) =>
        source.gltf(url(s.file), signal, counter(url(s.file))).then(
          (root) => {
            loaded.scenes.push(root);
            return root;
          },
          (err: unknown) => fail('scene', url(s.file), err),
        ),
      ),
    );
    const lightmaps = Promise.all(
      manifest.lightmaps.map((l) =>
        source.ktx2(url(l.file), signal, counter(url(l.file))).then(
          (texture) => {
            loaded.lightmaps.push(texture);
            return texture;
          },
          (err: unknown) => fail('lightmaps', url(l.file), err),
        ),
      ),
    );
    const envUrl = url(manifest.environment.file);
    const environment = source.ktx2(envUrl, signal, counter(envUrl)).then(
      (texture) => {
        loaded.environment = texture;
        return texture;
      },
      (err: unknown) => fail('environment', envUrl, err),
    );
    const probesUrl = url(manifest.probes.file);
    const probes = source
      .bytes(probesUrl, signal, counter(probesUrl))
      .then((buffer) => parseProbes(buffer, manifest.probes))
      .catch((err: unknown) => fail('probes', probesUrl, err));
    const decalsUrl = manifest.decals ? url(manifest.decals.index) : null;
    const decals: Promise<ArtDecalSet | null> = decalsUrl
      ? source
          .json(decalsUrl, signal)
          .then((json) => resolveDecals(decalsUrl, parseDecalIndex(json)))
          .catch((err: unknown) => fail('decals', decalsUrl, err))
      : Promise.resolve(null);

    // Settle every fetch, failing on the first rejection but letting the siblings abort.
    const results = await Promise.allSettled([scenes, lightmaps, environment, probes, decals]);
    const firstFailure = results.find((r) => r.status === 'rejected');
    if (firstFailure && firstFailure.status === 'rejected') {
      controller.abort();
      throw firstFailure.reason;
    }
    const [sceneRoots, atlases, equirect, grid, decalSet] = (
      results as PromiseFulfilledResult<unknown>[]
    ).map((r) => r.value) as [Object3D[], Texture[], Texture, ProbeGrid, ArtDecalSet | null];

    const orderedScenes = manifest.scene.map((_, i) => sceneRoots[i]!);
    const orderedAtlases = manifest.lightmaps.map((_, i) => atlases[i]!);
    for (const atlas of orderedAtlases) {
      atlas.channel = 1;
      atlas.wrapS = ClampToEdgeWrapping;
      atlas.wrapT = ClampToEdgeWrapping;
      atlas.colorSpace = NoColorSpace;
      if (atlas.mipmaps && atlas.mipmaps.length > 1) atlas.minFilter = LinearMipmapLinearFilter;
      else atlas.minFilter = LinearFilter;
      atlas.needsUpdate = true;
    }
    equirect.mapping = EquirectangularReflectionMapping;
    equirect.colorSpace = NoColorSpace;
    equirect.needsUpdate = true;

    stage = 'textures';
    let envMap: Texture;
    try {
      envMap = source.prefilter(equirect);
    } catch (err) {
      return fail('environment', envUrl, err);
    }
    report();

    let bytes = 0;
    for (const n of perFile.values()) bytes += n;
    let disposed = false;
    return {
      manifestUrl,
      manifest,
      scenes: orderedScenes,
      lightmaps: orderedAtlases,
      environment: equirect,
      envMap,
      probes: grid,
      decals: decalSet,
      bytes,
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const s of orderedScenes) disposeSceneGeometry(s);
        for (const t of orderedAtlases) t.dispose();
        equirect.dispose();
        if (envMap !== equirect) envMap.dispose();
      },
    };
  } catch (err) {
    cleanup();
    throw err;
  } finally {
    outer?.removeEventListener('abort', onOuterAbort);
  }
}

function abortError(): Error {
  const err = new Error('art: load aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * One root for every scene of a glTF. The packer's `scene.glb` carries the
 * bake blend's scenes (the meshes under "Denoise", an empty "Scene" marked as
 * default), so `gltf.scene` alone would be empty; the renderer wants all of it.
 */
export function mergeGltfScenes(scenes: readonly Object3D[]): Group {
  const root = new Group();
  for (const scene of scenes) {
    for (const child of [...scene.children]) root.add(child);
  }
  return root;
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

/** The part of `fetch` the loader uses; injectable for tests. */
export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

/**
 * Fetch a file as bytes, reporting cumulative bytes as chunks arrive (through
 * the body stream when the platform has one). Rejects on a bad status.
 */
export async function fetchBytes(
  url: string,
  options: { signal?: AbortSignal; onBytes?: BytesCallback; fetch?: FetchLike } = {},
): Promise<ArrayBuffer> {
  const doFetch = options.fetch ?? ((u, init) => fetch(u, init));
  const res = await doFetch(url, options.signal ? { signal: options.signal } : {});
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = res.body;
  if (!body || !options.onBytes) {
    const buffer = await res.arrayBuffer();
    options.onBytes?.(buffer.byteLength);
    return buffer;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      options.onBytes(received);
    }
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out.buffer;
}

// ---------------------------------------------------------------------------
// The browser source
// ---------------------------------------------------------------------------

export interface WebArtAssetSourceOptions extends Ktx2TextureSourceOptions {
  /** `fetch` replacement (tests). */
  fetch?: FetchLike;
}

/**
 * The real thing: `GLTFLoader` with the three.js Meshopt decoder, one
 * `KTX2Loader` (through P65's `Ktx2TextureSource`, so the material library
 * and the bundle share its workers and transcoder), `PMREMGenerator` for the
 * environment. Needs a `WebGLRenderer` for `detectSupport` and the PMREM.
 */
export class WebArtAssetSource implements ArtAssetSource {
  private readonly ktx2Source: Ktx2TextureSource;
  private readonly gltfLoader: GLTFLoader;
  private pmrem: PMREMGenerator | null = null;
  private readonly targets: WebGLRenderTarget[] = [];
  private readonly doFetch: FetchLike;

  constructor(
    private readonly renderer: WebGLRenderer,
    options: WebArtAssetSourceOptions = {},
  ) {
    const { fetch: fetchFn, ...ktx2 } = options;
    this.doFetch = fetchFn ?? ((u, init) => fetch(u, init));
    this.ktx2Source = new Ktx2TextureSource(renderer, ktx2);
    this.gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  }

  load(url: string, kind: TextureKind): Promise<Texture> {
    return this.ktx2Source.load(url, kind);
  }

  async json(url: string, signal?: AbortSignal): Promise<unknown> {
    const res = await this.doFetch(url, signal ? { signal } : {});
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  bytes(url: string, signal?: AbortSignal, onBytes?: BytesCallback): Promise<ArrayBuffer> {
    return fetchBytes(url, {
      fetch: this.doFetch,
      ...(signal ? { signal } : {}),
      ...(onBytes ? { onBytes } : {}),
    });
  }

  async gltf(url: string, signal?: AbortSignal, onBytes?: BytesCallback): Promise<Object3D> {
    const buffer = await this.bytes(url, signal, onBytes);
    await MeshoptDecoder.ready;
    const dir = url.slice(0, url.lastIndexOf('/') + 1);
    const gltf = await this.gltfLoader.parseAsync(buffer, dir);
    const root = mergeGltfScenes(gltf.scenes);
    root.name = `art:${url.slice(url.lastIndexOf('/') + 1)}`;
    return root;
  }

  async ktx2(url: string, signal?: AbortSignal, onBytes?: BytesCallback): Promise<Texture> {
    const buffer = await this.bytes(url, signal, onBytes);
    return this.ktx2Source.parse(buffer);
  }

  prefilter(equirect: Texture): Texture {
    this.pmrem ??= new PMREMGenerator(this.renderer);
    const target = this.pmrem.fromEquirectangular(equirect);
    this.targets.push(target);
    return target.texture;
  }

  dispose(): void {
    this.ktx2Source.dispose();
    for (const t of this.targets) t.dispose();
    this.targets.length = 0;
    this.pmrem?.dispose();
    this.pmrem = null;
  }
}
