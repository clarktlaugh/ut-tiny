/**
 * Procedural textures for the material library's fallback: a tiling noise
 * detail normal so a material whose KTX2 set is missing or failed still shows
 * surface structure at 0.5 m, and a neutral roughness texel for materials
 * that have no detail roughness map. Both are `DataTexture`s built on the CPU
 * (no WebGL needed, so vitest can build them).
 */
import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from 'three';

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Periodic value noise: `cells` lattice points per edge, bilinear, tiles on `n`. */
function periodicNoise(n: number, cells: number, seed: number): Float32Array {
  const rand = rng(seed);
  const lattice = new Float32Array(cells * cells);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rand() * 2 - 1;
  const out = new Float32Array(n * n);
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  for (let y = 0; y < n; y++) {
    const fy = (y / n) * cells;
    const y0 = Math.floor(fy);
    const ty = smooth(fy - y0);
    const y1 = (y0 + 1) % cells;
    for (let x = 0; x < n; x++) {
      const fx = (x / n) * cells;
      const x0 = Math.floor(fx);
      const tx = smooth(fx - x0);
      const x1 = (x0 + 1) % cells;
      const a = lattice[y0 * cells + x0]!;
      const b = lattice[y0 * cells + x1]!;
      const c = lattice[y1 * cells + x0]!;
      const d = lattice[y1 * cells + x1]!;
      out[y * n + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
  }
  return out;
}

/**
 * A tiling tangent-space normal map (OpenGL +Y convention) from two octaves
 * of value noise: fine grain over soft bumps. `size` pixels square, RGBA8.
 */
export function noiseDetailNormal(size = 128, seed = 65, strength = 2.5): DataTexture {
  const n = size;
  const coarse = periodicNoise(n, 8, seed);
  const fine = periodicNoise(n, 32, seed + 1);
  const h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = coarse[i]! * 0.6 + fine[i]! * 0.4;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = h[y * n + ((x + 1) % n)]! - h[y * n + ((x - 1 + n) % n)]!;
      const dy = h[((y + 1) % n) * n + x]! - h[((y - 1 + n) % n) * n + x]!;
      let nx = -dx * strength;
      let ny = dy * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const o = (y * n + x) * 4;
      data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new DataTexture(data, n, n, RGBAFormat, UnsignedByteType);
  tex.name = 'ut-noise-detail-normal';
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/** A 1 × 1 mid-grey texture: a detail roughness map that changes nothing. */
export function neutralRoughness(): DataTexture {
  const tex = new DataTexture(
    new Uint8Array([128, 128, 128, 255]),
    1,
    1,
    RGBAFormat,
    UnsignedByteType,
  );
  tex.name = 'ut-neutral-roughness';
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
