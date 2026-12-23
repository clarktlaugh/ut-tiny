/**
 * A fake `ArtAssetSource` for tests: answers the loader from memory with a
 * small manifest, a scene `Group` of boxes named by material slot (with a
 * `uv1` set), `DataTexture`s for the atlas, the environment, the shared sets
 * and the decal textures, a decal index, and a `probes.bin` generated from a
 * coefficient function, so the whole art path runs in vitest without WebGL
 * or a network. Detail files (`files`) can be instanced. URLs matching `fail`
 * reject; `notFound` ones reject with `HTTP 404`.
 */
import {
  BoxGeometry,
  DataTexture,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  type Texture,
} from 'three';
import type { Vec3 } from '../../sim/types';
import { configureArtTexture, type TextureKind } from '../materials/ktx2';
import type { ArtAssetSource, BytesCallback } from './loader';
import { PROBE_FLOATS, probeByteLength, type GridDims } from './manifest';
import { probePosition } from './probes';

/** The manifest the fake serves by default (a valid `art.json`). */
export function fakeManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const dims: GridDims = { x: 3, y: 3, z: 3 };
  return {
    version: 1,
    map: 'laundry-room',
    scene: [{ file: 'scene.glb', lightmap: 0 }],
    lightmaps: [{ file: 'lightmaps/atlas-0.ktx2', encoding: 'rgbm16', range: 2.5, size: 8 }],
    probes: {
      file: 'probes.bin',
      bounds: { min: { x: -10, y: 0, z: -10 }, max: { x: 10, y: 20, z: 10 } },
      dims,
      bytes: probeByteLength(dims),
    },
    environment: { file: 'env.ktx2' },
    exposure: 19,
    materials: {},
    hideBrushes: true,
    budget: { bytes: 4000, triangles: 24, drawCalls: 2 },
    ...overrides,
  };
}

/** 27 coefficients for a probe: ambient white that grows with height (band 0 only). */
export function heightProbe(p: Vec3): number[] {
  const out = new Array<number>(PROBE_FLOATS).fill(0);
  const ambient = 0.1 + p.y * 0.05;
  out[0] = ambient;
  out[1] = ambient;
  out[2] = ambient;
  return out;
}

/** Probe `(ix, iy, iz)` of the fake grid as a world position. */
export function fakeProbePosition(
  ix: number,
  iy: number,
  iz: number,
  manifest: Record<string, unknown> = fakeManifest(),
): Vec3 {
  const probes = manifest.probes as { bounds: { min: Vec3; max: Vec3 }; dims: GridDims };
  return probePosition(ix, iy, iz, probes);
}

/** A fake decal index (a valid `decals/index.json`) for two decal slots. */
export function fakeDecalIndex(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    map: 'laundry-room',
    decals: [
      {
        name: 'label-detergent',
        material: 'decal-label-detergent',
        file: 'label-detergent.ktx2',
        kind: 'label',
        size: { w: 0.124, h: 0.186 },
        pixels: { w: 256, h: 512 },
        roughness: 0.45,
        bytes: 15068,
      },
      {
        name: 'wear-scuffs',
        material: 'decal-wear-scuffs',
        file: 'wear-scuffs.ktx2',
        kind: 'wear',
        size: { w: 0.45, h: 0.1 },
        pixels: { w: 512, h: 128 },
        roughness: 0.7,
        bytes: 22067,
      },
    ],
    ...overrides,
  };
}

/** Slots per GLB for a scene with detail files (`decals/decals.glb`, `decals/scatter.glb`). */
export interface FakeDetailFile {
  /** Matches the GLB URL. */
  url: RegExp;
  /** One mesh per slot name. */
  slots: string[];
  /** Make every mesh an `InstancedMesh` of this many instances, spread along x. */
  instances?: number;
}

export interface FakeArtSourceOptions {
  manifest?: Record<string, unknown>;
  /** Material slot names of the scene file (default three). */
  slots?: string[];
  /** Other GLBs by URL (detail files); a GLB matching none gets `slots`. */
  files?: FakeDetailFile[];
  /** The decal index served for URLs matching `/index\.json/` (default `fakeDecalIndex()`). */
  decalIndex?: Record<string, unknown>;
  /** URLs that reject with a generic error. */
  fail?: RegExp | null;
  /** URLs that reject with `HTTP 404`. */
  notFound?: RegExp | null;
  /** Coefficients per probe position (default `heightProbe`). */
  probe?: (position: Vec3) => number[];
  /** Resolve each file after this many milliseconds (default 0: next microtask). */
  delayMs?: number;
}

export interface FakeArtSource extends ArtAssetSource {
  /** Every URL requested, in order. */
  readonly calls: string[];
  /** Textures handed out, for disposal checks. */
  readonly textures: Texture[];
  /** Scene roots handed out. */
  readonly scenes: Object3D[];
  readonly disposed: boolean;
}

function texture(name: string): DataTexture {
  const t = new DataTexture(
    new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255]),
    2,
    2,
  );
  t.name = name;
  t.needsUpdate = true;
  return t;
}

export function fakeArtSource(options: FakeArtSourceOptions = {}): FakeArtSource {
  const manifest = options.manifest ?? fakeManifest();
  const slots = options.slots ?? ['wall-back', 'enamel-washer', 'glass-bulb'];
  const probe = options.probe ?? heightProbe;
  const calls: string[] = [];
  const textures: Texture[] = [];
  const scenes: Object3D[] = [];
  let disposed = false;

  const settle = <T>(url: string, signal: AbortSignal | undefined, make: () => T): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const run = (): void => {
        if (signal?.aborted) {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }
        if (options.notFound?.test(url)) reject(new Error('HTTP 404'));
        else if (options.fail?.test(url)) reject(new Error(`fake failure for ${url}`));
        else resolve(make());
      };
      if (options.delayMs) setTimeout(run, options.delayMs);
      else queueMicrotask(run);
    });

  const probesBuffer = (): ArrayBuffer => {
    const def = manifest.probes as { bounds: { min: Vec3; max: Vec3 }; dims: GridDims };
    const { dims } = def;
    const data = new Float32Array(dims.x * dims.y * dims.z * PROBE_FLOATS);
    for (let iz = 0; iz < dims.z; iz++)
      for (let iy = 0; iy < dims.y; iy++)
        for (let ix = 0; ix < dims.x; ix++) {
          const index = (iz * dims.y + iy) * dims.x + ix;
          data.set(probe(probePosition(ix, iy, iz, def)), index * PROBE_FLOATS);
        }
    return data.buffer;
  };

  return {
    calls,
    textures,
    scenes,
    get disposed() {
      return disposed;
    },
    json(url, signal) {
      calls.push(url);
      const body = /index\.json/.test(url) ? (options.decalIndex ?? fakeDecalIndex()) : manifest;
      return settle(url, signal, () => JSON.parse(JSON.stringify(body)) as unknown);
    },
    bytes(url, signal, onBytes?: BytesCallback) {
      calls.push(url);
      return settle(url, signal, () => {
        const buffer = probesBuffer();
        onBytes?.(Math.floor(buffer.byteLength / 2));
        onBytes?.(buffer.byteLength);
        return buffer;
      });
    },
    gltf(url, signal, onBytes?: BytesCallback) {
      calls.push(url);
      return settle(url, signal, () => {
        const root = new Group();
        root.name = `fake:${url}`;
        const file = options.files?.find((f) => f.url.test(url));
        (file?.slots ?? slots).forEach((slot, i) => {
          const geometry = new BoxGeometry(2, 2, 2);
          geometry.setAttribute('uv1', geometry.getAttribute('uv')!.clone());
          const material = new MeshStandardMaterial({ name: slot });
          let mesh: Mesh;
          if (file?.instances) {
            const instanced = new InstancedMesh(geometry, material, file.instances);
            for (let k = 0; k < file.instances; k++) {
              instanced.setMatrixAt(k, new Matrix4().makeTranslation(k * 3 - 6, 1 + i, 2));
            }
            instanced.instanceMatrix.needsUpdate = true;
            mesh = instanced;
          } else {
            mesh = new Mesh(geometry, material);
            mesh.position.set(i * 4, 1, 0);
          }
          mesh.name = `mesh:${slot}`;
          root.add(mesh);
        });
        scenes.push(root);
        onBytes?.(1000);
        return root;
      });
    },
    ktx2(url, signal, onBytes?: BytesCallback) {
      calls.push(url);
      return settle(url, signal, () => {
        const t = texture(url);
        textures.push(t);
        onBytes?.(1000);
        return t;
      });
    },
    prefilter(equirect) {
      const t = texture(`pmrem:${equirect.name}`);
      textures.push(t);
      return t;
    },
    load(url: string, kind: TextureKind) {
      calls.push(url);
      return settle(url, undefined, () => {
        const t = texture(url);
        configureArtTexture(t, kind, 1);
        textures.push(t);
        return t;
      });
    },
    dispose() {
      disposed = true;
    },
  };
}
