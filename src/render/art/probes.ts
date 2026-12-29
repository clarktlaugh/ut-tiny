/**
 * Light probes for dynamic objects (docs/DESIGN.md §8.3 "Realistic look
 * pipeline", docs/ART.md section 8): the baked SH9 grid (`probes.bin`,
 * P70) sampled trilinearly at a world position, and the small material
 * extension that lights a `MeshStandardMaterial` from a per-object probe.
 *
 * Why per object: three.js has one scene-level `LightProbe`, uploaded once
 * per material, so pawns at the two ends of the room would share one
 * irradiance. `ProbeLighting.attach(object)` gives the meshes under an object
 * their own clones of their materials with a `uniform vec3 utSh[ 9 ]`, and
 * `update(object, position)` refreshes it each frame from the grid. The
 * scene-level `LightProbe` (`ProbeLighting.probe`) stays as the cheap
 * fallback for everything else (FX, gibs, decals) and follows the local pawn.
 *
 * Coefficients are three.js `SphericalHarmonics3` order (radiance SH), game
 * axes, exactly as `probes.py` writes them; `getLightProbeIrradiance` in
 * `lights_pars_begin` turns them into irradiance for a world normal.
 */
import {
  LightProbe,
  Mesh,
  type Material,
  type MeshStandardMaterial,
  type Object3D,
  SphericalHarmonics3,
  Vector3,
  type IUniform,
} from 'three';
import type { Box3, Vec3 } from '../../sim/types';
import type { HookableShader } from '../materials/detailShader';
import { SUN_APERTURE_EDIT, SUN_APERTURE_MARKER, SUN_PARS, bindSunUniforms } from './sunAperture';
import { PROBE_FLOATS, probeByteLength, type ArtProbeGrid, type GridDims } from './manifest';

/** A decoded probe grid: `dims` probes of `PROBE_FLOATS` coefficients in manifest order. */
export interface ProbeGrid {
  readonly bounds: Box3;
  readonly dims: GridDims;
  /** `dims.x × dims.y × dims.z × 27` little-endian float32, probe `(ix, iy, iz)` at `probeIndex`. */
  readonly data: Float32Array;
}

/** Thrown by `parseProbes` for a file of the wrong length. */
export class ProbeDataError extends Error {
  constructor(detail: string) {
    super(`probes: ${detail}`);
    this.name = 'ProbeDataError';
  }
}

/** Storage index of probe `(ix, iy, iz)` (`docs/ART.md` section 7). */
export function probeIndex(ix: number, iy: number, iz: number, dims: GridDims): number {
  return (iz * dims.y + iy) * dims.x + ix;
}

/** World position of probe `(ix, iy, iz)`: `min` on an axis with one cell. */
export function probePosition(
  ix: number,
  iy: number,
  iz: number,
  grid: Pick<ProbeGrid, 'bounds' | 'dims'>,
): Vec3 {
  const { min, max } = grid.bounds;
  const { dims } = grid;
  const at = (i: number, n: number, lo: number, hi: number): number =>
    n <= 1 ? lo : lo + (i / (n - 1)) * (hi - lo);
  return {
    x: at(ix, dims.x, min.x, max.x),
    y: at(iy, dims.y, min.y, max.y),
    z: at(iz, dims.z, min.z, max.z),
  };
}

/**
 * Decode `probes.bin` for a manifest grid. The byte length must match the
 * dims exactly, so a truncated download never lights the room from garbage.
 */
export function parseProbes(
  buffer: ArrayBuffer,
  def: Pick<ArtProbeGrid, 'bounds' | 'dims'>,
): ProbeGrid {
  const expected = probeByteLength(def.dims);
  if (buffer.byteLength !== expected) {
    throw new ProbeDataError(
      `expected ${expected} bytes (${def.dims.x}×${def.dims.y}×${def.dims.z} probes), got ${buffer.byteLength}`,
    );
  }
  // The file is little-endian; so is every platform three.js runs on, but read it properly anyway.
  const count = expected / 4;
  const data = new Float32Array(count);
  const view = new DataView(buffer);
  for (let i = 0; i < count; i++) data[i] = view.getFloat32(i * 4, true);
  for (let i = 0; i < count; i++) {
    if (!Number.isFinite(data[i])) throw new ProbeDataError(`coefficient ${i} is not finite`);
  }
  return {
    bounds: { min: { ...def.bounds.min }, max: { ...def.bounds.max } },
    dims: def.dims,
    data,
  };
}

/** Fractional grid coordinate of a world position on one axis, clamped to the grid. */
function gridCoord(v: number, lo: number, hi: number, n: number): number {
  if (n <= 1 || hi <= lo) return 0;
  const t = (v - lo) / (hi - lo);
  return Math.min(n - 1, Math.max(0, t * (n - 1)));
}

/**
 * Trilinear sample of the grid at a world position (clamped to the bounds)
 * into `out` (27 floats, `SphericalHarmonics3.fromArray` order).
 */
export function sampleProbes(
  grid: ProbeGrid,
  position: Readonly<Vec3>,
  out: Float32Array = new Float32Array(PROBE_FLOATS),
): Float32Array {
  const { dims, bounds, data } = grid;
  const gx = gridCoord(position.x, bounds.min.x, bounds.max.x, dims.x);
  const gy = gridCoord(position.y, bounds.min.y, bounds.max.y, dims.y);
  const gz = gridCoord(position.z, bounds.min.z, bounds.max.z, dims.z);
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const z0 = Math.floor(gz);
  const x1 = Math.min(dims.x - 1, x0 + 1);
  const y1 = Math.min(dims.y - 1, y0 + 1);
  const z1 = Math.min(dims.z - 1, z0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;
  const fz = gz - z0;
  out.fill(0);
  const corner = (ix: number, iy: number, iz: number, w: number): void => {
    if (w === 0) return;
    const base = probeIndex(ix, iy, iz, dims) * PROBE_FLOATS;
    for (let k = 0; k < PROBE_FLOATS; k++) out[k] = out[k]! + data[base + k]! * w;
  };
  corner(x0, y0, z0, (1 - fx) * (1 - fy) * (1 - fz));
  corner(x1, y0, z0, fx * (1 - fy) * (1 - fz));
  corner(x0, y1, z0, (1 - fx) * fy * (1 - fz));
  corner(x1, y1, z0, fx * fy * (1 - fz));
  corner(x0, y0, z1, (1 - fx) * (1 - fy) * fz);
  corner(x1, y0, z1, fx * (1 - fy) * fz);
  corner(x0, y1, z1, (1 - fx) * fy * fz);
  corner(x1, y1, z1, fx * fy * fz);
  return out;
}

/** Ambient (band 0) irradiance of a coefficient set, linear RGB: what a probe "is lit to". */
export function probeAmbient(coeffs: Float32Array): { r: number; g: number; b: number } {
  // E(n) = Σ Â_l L_lm Y_lm(n); the constant term is π × Y00 × L00 with Y00 = 0.282095.
  const k = Math.PI * 0.282095;
  return { r: coeffs[0]! * k, g: coeffs[1]! * k, b: coeffs[2]! * k };
}

// ---------------------------------------------------------------------------
// Material extension
// ---------------------------------------------------------------------------

/** Chunk the probe extension replaces; a missing one means three.js renamed it. */
export const PROBE_HOOK_CHUNKS = ['lights_pars_begin', 'lights_fragment_begin'] as const;

/** Uniforms a probe-lit material carries. */
export interface ProbeUniforms {
  /** Radiance SH9, `SphericalHarmonics3` order. */
  utSh: IUniform<Vector3[]>;
  /** 1 to add the probe irradiance, 0 to leave the material as three.js lights it. */
  utShOn: IUniform<number>;
}

/** `Material.userData` key of the probe extension's uniforms. */
const USER_DATA_KEY = 'utProbeLit';
/** Bump when the GLSL changes so three.js does not reuse a stale program. */
const CACHE_KEY = 'ut-probes-2';

/** Uniform declarations of the per-object probe, appended after `lights_pars_begin`. */
export const PROBE_PARS = /* glsl */ `
// ut-tiny per-object light probe (P72)
uniform vec3 utSh[ 9 ];
uniform float utShOn;
`;

/**
 * The scene-level probe block in `lights_fragment_begin`; the per-object
 * probe takes its place so an object is never lit by both.
 */
const SCENE_PROBE_BLOCK =
  /#if defined\( USE_LIGHT_PROBES \)\s*irradiance \+= getLightProbeIrradiance\( lightProbe, geometryNormal \);\s*#endif/;

/** Replace the scene probe block of the stock chunk with the per-object one. */
export function probeLitLightsChunk(chunk: string): string {
  if (!SCENE_PROBE_BLOCK.test(chunk)) {
    throw new Error('probes: lights_fragment_begin has no USE_LIGHT_PROBES block to replace');
  }
  return chunk.replace(SCENE_PROBE_BLOCK, PROBE_IRRADIANCE_LINE);
}

/** Patch a compiled shader (the `onBeforeCompile` argument) for per-object SH. */
export function applyProbeHooks(
  shader: HookableShader,
  uniforms: ProbeUniforms,
  chunks: Readonly<Record<string, string>>,
): void {
  const stock = chunks[PROBE_HOOK_CHUNKS[1]];
  if (!stock) throw new Error(`probes: three.js has no ${PROBE_HOOK_CHUNKS[1]} chunk`);
  shader.uniforms.utSh = uniforms.utSh;
  shader.uniforms.utShOn = uniforms.utShOn;
  bindSunUniforms(shader.uniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>${PROBE_PARS}${SUN_PARS}`)
    .replace('#include <lights_fragment_begin>', probeLitLightsChunk(sunMaskedChunk(stock)));
}

/**
 * The stock `lights_fragment_begin` with the directional term masked by the
 * sun aperture (P160): a pawn outside the window's beam gets no sun.
 */
export function sunMaskedChunk(chunk: string): string {
  const n = chunk.split(SUN_APERTURE_MARKER).length - 1;
  if (n !== 1) throw new Error(`probes: sun aperture marker found ${n} times, expected 1`);
  return chunk.replace(SUN_APERTURE_EDIT.find, SUN_APERTURE_EDIT.replace);
}

/** Fresh zeroed probe uniforms. */
export function createProbeUniforms(): ProbeUniforms {
  const sh: Vector3[] = [];
  for (let i = 0; i < 9; i++) sh.push(new Vector3());
  return { utSh: { value: sh }, utShOn: { value: 1 } };
}

/** Copy 27 coefficients into the uniform vectors. */
export function setProbeUniforms(uniforms: ProbeUniforms, coeffs: Float32Array): void {
  const sh = uniforms.utSh.value;
  for (let i = 0; i < 9; i++) {
    sh[i]!.set(coeffs[i * 3]!, coeffs[i * 3 + 1]!, coeffs[i * 3 + 2]!);
  }
}

/** The probe uniforms of a material extended by `attachProbeLighting`, if any. */
export function probeUniformsOf(material: Material): ProbeUniforms | undefined {
  return (material.userData as Record<string, ProbeUniforms | undefined>)[USER_DATA_KEY];
}

/**
 * Give a material its probe uniforms (found again by `probeUniformsOf`)
 * without hooking its shader: for an extension that writes its own
 * `lights_fragment_begin` (the detail files, `detail.ts`). Idempotent.
 */
export function installProbeUniforms(material: Material): ProbeUniforms {
  const existing = probeUniformsOf(material);
  if (existing) return existing;
  const uniforms = createProbeUniforms();
  (material.userData as Record<string, unknown>)[USER_DATA_KEY] = uniforms;
  return uniforms;
}

/** The per-object probe term that replaces the scene probe block. */
export const PROBE_IRRADIANCE_LINE =
  'irradiance += utShOn * getLightProbeIrradiance( utSh, geometryNormal );';

/**
 * Extend a `MeshStandardMaterial` (or physical) in place with the per-object
 * SH uniform, chaining any `onBeforeCompile` already on it (P65's detail
 * layer). Idempotent.
 */
export function attachProbeLighting(
  material: MeshStandardMaterial,
  chunks: Readonly<Record<string, string>>,
): ProbeUniforms {
  const existing = probeUniformsOf(material);
  if (existing) return existing;
  const uniforms = installProbeUniforms(material);
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    applyProbeHooks(shader as unknown as HookableShader, uniforms, chunks);
  };
  material.customProgramCacheKey = () => `${previousKey()}|${CACHE_KEY}`;
  material.needsUpdate = true;
  return uniforms;
}

/** Materials cloned for one attached object. */
interface Attachment {
  /** Original material → its probe-lit clone (shared by every mesh of the object using it). */
  readonly clones: Map<Material, MeshStandardMaterial>;
  readonly uniforms: ProbeUniforms[];
}

const scratch = new Float32Array(PROBE_FLOATS);

function isStandard(material: Material): material is MeshStandardMaterial {
  return (material as MeshStandardMaterial).isMeshStandardMaterial === true;
}

/**
 * Probe lighting for a scene: the grid, the fallback `LightProbe`, and the
 * per-object attachments. One per `SceneView` while art is on.
 */
export class ProbeLighting {
  /** Scene-level fallback probe (add it to the scene); `setAnchor` moves it. */
  readonly probe = new LightProbe(new SphericalHarmonics3(), 1);
  private readonly attachments = new Map<Object3D, Attachment>();
  private disposed = false;

  constructor(
    readonly grid: ProbeGrid,
    /** `ShaderChunk` from three (injected so tests can pass the real one). */
    private readonly chunks: Readonly<Record<string, string>>,
  ) {
    this.probe.name = 'art:probe';
  }

  /** Number of objects currently attached. */
  get size(): number {
    return this.attachments.size;
  }

  /** Point the fallback probe at a world position (the local pawn). */
  setAnchor(position: Readonly<Vec3>): void {
    sampleProbes(this.grid, position, scratch);
    this.probe.sh.fromArray(scratch);
  }

  /** True when `object` has probe-lit materials. */
  isAttached(object: Object3D): boolean {
    return this.attachments.has(object);
  }

  /**
   * Give every standard-material mesh under `object` a probe-lit clone of
   * its material. Safe to call again: meshes added since (a weapon switch)
   * get clones, meshes already converted are left alone.
   */
  attach(object: Object3D): void {
    if (this.disposed) return;
    let attachment = this.attachments.get(object);
    if (!attachment) {
      attachment = { clones: new Map(), uniforms: [] };
      this.attachments.set(object, attachment);
    }
    const { clones, uniforms } = attachment;
    object.traverse((child) => {
      if (!(child instanceof Mesh) || Array.isArray(child.material)) return;
      const material = child.material as Material;
      if (probeUniformsOf(material)) return; // already one of ours (or extended by the caller)
      if (!isStandard(material)) return;
      let clone = clones.get(material);
      if (!clone) {
        clone = material.clone();
        clone.name = material.name ? `${material.name}:probe` : 'probe-lit';
        uniforms.push(attachProbeLighting(clone, this.chunks));
        clones.set(material, clone);
      }
      child.material = clone;
    });
  }

  /** Refresh an attached object's SH from the grid at `position` (its own position by default). */
  update(object: Object3D, position: Readonly<Vec3> = object.position): void {
    const attachment = this.attachments.get(object);
    if (!attachment) return;
    sampleProbes(this.grid, position, scratch);
    for (const u of attachment.uniforms) setProbeUniforms(u, scratch);
  }

  /** The uniforms of an attached object's first probe-lit material (tests, debugging). */
  uniformsOf(object: Object3D): readonly ProbeUniforms[] {
    return this.attachments.get(object)?.uniforms ?? [];
  }

  /** Restore the original materials of an object and dispose the clones. */
  detach(object: Object3D): void {
    const attachment = this.attachments.get(object);
    if (!attachment) return;
    this.attachments.delete(object);
    const originals = new Map<Material, Material>();
    for (const [original, clone] of attachment.clones) originals.set(clone, original);
    object.traverse((child) => {
      if (!(child instanceof Mesh) || Array.isArray(child.material)) return;
      const original = originals.get(child.material as Material);
      if (original) child.material = original;
    });
    for (const clone of attachment.clones.values()) clone.dispose();
  }

  /** Detach everything; the instance is unusable afterwards. */
  dispose(): void {
    if (this.disposed) return;
    for (const object of [...this.attachments.keys()]) this.detach(object);
    this.probe.removeFromParent();
    this.disposed = true;
  }
}
