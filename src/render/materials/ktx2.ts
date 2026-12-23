/**
 * KTX2 textures for the material library. `Ktx2TextureSource` wraps three's
 * `KTX2Loader` with the Basis transcoder served from `/basis/` (copied from
 * `three/examples/jsm/libs/basis/` into `public/basis/`), picks the GPU
 * format from the renderer (`detectSupport`; SwiftShader in CI has no ETC1S
 * or ASTC and falls back to RGBA8) and sets the sampling the art needs:
 * repeat wrapping (clamped for decals), trilinear mips, anisotropy, sRGB for
 * albedo and decals only.
 *
 * `TextureSource` is the seam the tests use: a fake source hands the library
 * `DataTexture`s or rejects to prove the fallback, without WebGL.
 */
import {
  ClampToEdgeWrapping,
  RepeatWrapping,
  SRGBColorSpace,
  NoColorSpace,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { PACKED_NORMAL_FLAG } from './detailShader';

/** Where the Basis transcoder (`basis_transcoder.js`, `.wasm`) is served from. */
export const BASIS_TRANSCODER_URL = '/basis/';

/**
 * How a texture's bytes are to be read: `srgb` for albedo, `normal` for a
 * tangent-space normal map (packed or not, see `isPackedNormalKtx2`), `linear`
 * for everything else, `decal` for a decal's sRGB RGBA (P81): clamped instead
 * of repeated, since the quad spans the texture exactly once.
 */
export type TextureKind = 'srgb' | 'linear' | 'normal' | 'decal';

const KTX2_IDENTIFIER = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

/** The KTX2 key/value pairs of a file (`KTXwriterScParams` and friends). */
export function ktx2KeyValues(buffer: ArrayBuffer): Map<string, string> {
  const out = new Map<string, string>();
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 80 || KTX2_IDENTIFIER.some((b, i) => bytes[i] !== b)) return out;
  const view = new DataView(buffer);
  const kvdOffset = view.getUint32(56, true);
  const kvdLength = view.getUint32(60, true);
  const end = Math.min(bytes.length, kvdOffset + kvdLength);
  const decoder = new TextDecoder();
  let p = kvdOffset;
  while (p + 4 <= end) {
    const length = view.getUint32(p, true);
    const entry = bytes.subarray(p + 4, Math.min(end, p + 4 + length));
    const zero = entry.indexOf(0);
    if (zero > 0) {
      const value = entry.subarray(zero + 1);
      const valueEnd = value.indexOf(0);
      out.set(
        decoder.decode(entry.subarray(0, zero)),
        decoder.decode(valueEnd === -1 ? value : value.subarray(0, valueEnd)),
      );
    }
    p += 4 + length + ((4 - (length % 4)) % 4);
  }
  return out;
}

/**
 * True when toktx wrote the file with `--normal_mode`, which stores a normal
 * map as two channels (RGB = X, A = Y) and leaves Z to the shader. Every
 * normal under `/maps/shared/textures/` is packed this way (P64); the shader
 * reads the flag per texture so an unpacked map still works.
 */
export function isPackedNormalKtx2(buffer: ArrayBuffer): boolean {
  const params = ktx2KeyValues(buffer).get('KTXwriterScParams') ?? '';
  return /(^|\s)--normal_mode(\s|$)/.test(params);
}

export interface TextureSource {
  /** Load one texture; rejects on a network, format or decode error. */
  load(url: string, kind: TextureKind): Promise<Texture>;
  /** Release workers and caches; loaded textures stay owned by the caller. */
  dispose(): void;
}

export interface Ktx2TextureSourceOptions {
  /** Transcoder directory; default `BASIS_TRANSCODER_URL`. */
  transcoderPath?: string;
  /** `renderer.capabilities.getMaxAnisotropy()` by default. */
  anisotropy?: number;
  /** Transcoding workers (default 2; phones have few cores to spare). */
  workerLimit?: number;
  /**
   * Transcode to RGBA8 whatever the GPU supports (a debugging aid; the demo's
   * `?uncompressed=1`). Costs memory, never quality.
   */
  forceUncompressed?: boolean;
}

/** Apply the art sampling settings to a loaded texture. */
export function configureArtTexture(texture: Texture, kind: TextureKind, anisotropy: number): void {
  const wrap = kind === 'decal' ? ClampToEdgeWrapping : RepeatWrapping;
  texture.wrapS = wrap;
  texture.wrapT = wrap;
  texture.anisotropy = anisotropy;
  texture.colorSpace = kind === 'srgb' || kind === 'decal' ? SRGBColorSpace : NoColorSpace;
  texture.needsUpdate = true;
}

function toError(err: unknown, url: string): Error {
  if (err instanceof Error) return err;
  const detail =
    typeof err === 'object' && err !== null && 'message' in err ? String(err.message) : String(err);
  return new Error(`${url}: ${detail}`);
}

export class Ktx2TextureSource implements TextureSource {
  private readonly loader: KTX2Loader;
  private readonly anisotropy: number;

  constructor(renderer: WebGLRenderer, options: Ktx2TextureSourceOptions = {}) {
    this.loader = new KTX2Loader()
      .setTranscoderPath(options.transcoderPath ?? BASIS_TRANSCODER_URL)
      .setWorkerLimit(options.workerLimit ?? 2)
      .detectSupport(renderer);
    if (options.forceUncompressed) {
      const config = this.loader.workerConfig as unknown as Record<string, boolean> | null;
      if (config) for (const key of Object.keys(config)) config[key] = false;
    }
    this.anisotropy = options.anisotropy ?? renderer.capabilities.getMaxAnisotropy();
  }

  async load(url: string, kind: TextureKind): Promise<Texture> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const buffer = await res.arrayBuffer();
    // Read the metadata before parse(): the loader transfers the buffer to a worker.
    const packed = kind === 'normal' && isPackedNormalKtx2(buffer);
    const texture = await this.parse(buffer, url);
    configureArtTexture(texture, kind, this.anisotropy);
    if (packed) texture.userData[PACKED_NORMAL_FLAG] = true;
    return texture;
  }

  /**
   * Transcode a KTX2 file already in memory, leaving the texture as the
   * loader made it (the art bundle's lightmap atlas and environment set
   * their own wrapping and color space). `label` names the file in errors.
   */
  parse(buffer: ArrayBuffer, label = 'ktx2'): Promise<Texture> {
    return new Promise<Texture>((resolve, reject) => {
      this.loader.parse(buffer, resolve, (err: unknown) => reject(toError(err, label)));
    });
  }

  dispose(): void {
    this.loader.dispose();
  }
}
