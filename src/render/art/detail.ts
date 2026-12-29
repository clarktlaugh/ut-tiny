/**
 * Detail files (P81, docs/ART.md section 7 "Loading semantics" rule 6): a
 * scene file without a lightmap, which in the laundry room is P74's
 * `decals/decals.glb` (23 projected label, print and wear quads) and
 * `decals/scatter.glb` (five `EXT_mesh_gpu_instancing` nodes, 325 pieces of
 * lint, dust, socks, clothespins and detergent granules). The bake drops both
 * from the atlas (`bake/common.py`), so they own no lightmap texels and are lit
 * from the probe grid instead, like dynamic objects, but without a material
 * per object: the scatter is one draw call per kind, and 23 decal materials
 * would be 23 programs' worth of uniform uploads for a few quads.
 *
 * So the probe is split in two. The material's `utSh[ 9 ]` uniform carries
 * the SH9 sampled at the centroid of everything that uses the material in
 * the file, and a `utProbeL0` vertex attribute (per instance for an
 * `InstancedMesh`, per vertex otherwise) carries the band-0 term sampled at
 * that vertex or instance, which replaces `utSh[ 0 ]` in the shader. Band 0
 * is the ambient magnitude and colour, the term that differs between the
 * lint under the table and the lint by the window; bands 1 to 8 are the
 * directional shape, close enough across one material's spread.
 *
 * Everything else follows the statics (`lightmapped.ts`): direct light from
 * every light but the point lights is masked (the bulb and FX flashes stay
 * real-time), the diffuse IBL term goes (the probe is the diffuse term, the
 * environment map is for reflections), shadows are received and never cast.
 */
import {
  BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  Vector3,
  type Material,
  type MeshStandardMaterial,
  type Object3D,
  type Texture,
} from 'three';
import type { MaterialId } from '../../sim/types';
import type { HookableShader } from '../materials/detailShader';
import { DIRECT_LIGHT_EDITS, LIGHTMAP_EDITS, editChunk } from './lightmapped';
import { PROBE_FLOATS } from './manifest';
import { SUN_PARS, bindSunUniforms } from './sunAperture';
import {
  PROBE_IRRADIANCE_LINE,
  PROBE_PARS,
  installProbeUniforms,
  probeLitLightsChunk,
  probeUniformsOf,
  sampleProbes,
  setProbeUniforms,
  type ProbeGrid,
  type ProbeUniforms,
} from './probes';

/** Geometry attribute holding the per-vertex (or per-instance) band-0 probe term, linear RGB. */
export const DETAIL_PROBE_ATTRIBUTE = 'utProbeL0';

/** Define that switches the shader from the uniform's band 0 to the attribute's. */
export const DETAIL_LOCAL_DEFINE = 'UT_PROBE_LOCAL';

/** Chunks the detail extension touches; a missing one means three.js renamed it. */
export const DETAIL_HOOK_CHUNKS = ['lights_fragment_begin', 'lights_fragment_maps'] as const;

/** `Material.userData` key marking a detail-lit material. */
const USER_DATA_KEY = 'utDetailLit';
/** Bump when the GLSL changes so three.js does not reuse a stale program. */
const CACHE_KEY = 'ut-detail-lit-2';

/** The static edits that still apply when the scene probe block is ours. */
export const DETAIL_DIRECT_LIGHT_EDITS = DIRECT_LIGHT_EDITS.filter(
  (e) => e.what !== 'scene light probe',
);

/** Only the diffuse IBL edit: a detail file has no lightmap to decode. */
export const DETAIL_MAPS_EDITS = LIGHTMAP_EDITS.filter((e) => e.what === 'diffuse IBL');

const VERTEX_PARS = /* glsl */ `
// ut-tiny detail file (P81): band-0 probe term per vertex or instance
#ifdef ${DETAIL_LOCAL_DEFINE}
attribute vec3 ${DETAIL_PROBE_ATTRIBUTE};
varying vec3 vUtProbeL0;
#endif
`;

const VERTEX_MAIN = /* glsl */ `
#ifdef ${DETAIL_LOCAL_DEFINE}
vUtProbeL0 = ${DETAIL_PROBE_ATTRIBUTE};
#endif
`;

const FRAGMENT_PARS = /* glsl */ `
#ifdef ${DETAIL_LOCAL_DEFINE}
varying vec3 vUtProbeL0;
#endif
`;

/** Replaces `PROBE_IRRADIANCE_LINE`: the uniform SH with band 0 swapped for the local one. */
export const DETAIL_IRRADIANCE_BLOCK = /* glsl */ `{
		vec3 utShLocal[ 9 ];
		for ( int i = 0; i < 9; i ++ ) utShLocal[ i ] = utSh[ i ];
		#ifdef ${DETAIL_LOCAL_DEFINE}
			utShLocal[ 0 ] = vUtProbeL0;
		#endif
		irradiance += utShOn * getLightProbeIrradiance( utShLocal, geometryNormal );
	}`;

/** The `lights_fragment_begin` of a detail material, from the stock chunk. */
export function detailLightsChunk(stock: string): string {
  const masked = editChunk('lights_fragment_begin', stock, DETAIL_DIRECT_LIGHT_EDITS);
  const probeLit = probeLitLightsChunk(masked);
  if (!probeLit.includes(PROBE_IRRADIANCE_LINE)) {
    throw new Error('detail: probe irradiance line missing from lights_fragment_begin');
  }
  return probeLit.replace(PROBE_IRRADIANCE_LINE, DETAIL_IRRADIANCE_BLOCK);
}

function replaceOnce(source: string, token: string, replacement: string, where: string): string {
  const n = source.split(token).length - 1;
  if (n !== 1) throw new Error(`detail: ${where} has ${token} ${n} times, expected 1`);
  return source.replace(token, replacement);
}

/** Patch a compiled shader (the `onBeforeCompile` argument) for a detail material. */
export function applyDetailLightingHooks(
  shader: HookableShader,
  uniforms: ProbeUniforms,
  chunks: Readonly<Record<string, string>>,
): void {
  const begin = chunks.lights_fragment_begin;
  const maps = chunks.lights_fragment_maps;
  if (!begin || !maps) throw new Error('detail: three.js is missing a lights chunk');
  shader.uniforms.utSh = uniforms.utSh;
  shader.uniforms.utShOn = uniforms.utShOn;
  bindSunUniforms(shader.uniforms);
  let vert = shader.vertexShader;
  vert = replaceOnce(vert, '#include <common>', `#include <common>${VERTEX_PARS}`, 'vertex');
  vert = replaceOnce(
    vert,
    '#include <begin_vertex>',
    `#include <begin_vertex>${VERTEX_MAIN}`,
    'vertex',
  );
  shader.vertexShader = vert;
  let frag = shader.fragmentShader;
  frag = replaceOnce(
    frag,
    '#include <lights_pars_begin>',
    `#include <lights_pars_begin>${PROBE_PARS}${FRAGMENT_PARS}${SUN_PARS}`,
    'fragment',
  );
  frag = replaceOnce(
    frag,
    '#include <lights_fragment_begin>',
    detailLightsChunk(begin),
    'fragment',
  );
  frag = replaceOnce(
    frag,
    '#include <lights_fragment_maps>',
    editChunk('lights_fragment_maps', maps, DETAIL_MAPS_EDITS),
    'fragment',
  );
  shader.fragmentShader = frag;
}

/** True for a material extended by `applyDetailLighting`. */
export function isDetailLit(material: Material): boolean {
  return (material.userData as Record<string, unknown>)[USER_DATA_KEY] === true;
}

export interface DetailLightingOptions {
  /** Prefiltered environment for reflections. */
  envMap?: Texture | null;
  /** Read band 0 from the `utProbeL0` attribute (default true). */
  local?: boolean;
}

/**
 * Turn a library material into a detail-lit one in place: probe uniforms
 * (found by `probeUniformsOf`, so it counts as probe-lit), the hooks above
 * chained after P65's detail layer, the environment map. Idempotent; calling
 * again updates the map and the define.
 */
export function applyDetailLighting(
  material: MeshStandardMaterial,
  options: DetailLightingOptions,
  chunks: Readonly<Record<string, string>>,
): ProbeUniforms {
  const uniforms = installProbeUniforms(material);
  const data = material.userData as Record<string, unknown>;
  if (data[USER_DATA_KEY] !== true) {
    data[USER_DATA_KEY] = true;
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey.bind(material);
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      applyDetailLightingHooks(shader as unknown as HookableShader, uniforms, chunks);
    };
    material.customProgramCacheKey = () =>
      `${previousKey()}|${CACHE_KEY}${material.defines?.[DETAIL_LOCAL_DEFINE] !== undefined ? '+local' : ''}`;
  }
  const defines = { ...material.defines };
  if (options.local ?? true) defines[DETAIL_LOCAL_DEFINE] = '';
  else delete defines[DETAIL_LOCAL_DEFINE];
  material.defines = defines;
  material.envMap = options.envMap ?? null;
  material.envMapIntensity = 1;
  material.needsUpdate = true;
  return uniforms;
}

// ---------------------------------------------------------------------------
// Scene meshes
// ---------------------------------------------------------------------------

export interface DetailSceneOptions {
  /** Probe-lit library material for a slot name (`library.get(slot, 'probe')`). */
  materialFor: (slot: MaterialId) => MeshStandardMaterial;
  /** The bundle's probe grid. */
  grid: ProbeGrid;
  /** Prefiltered environment for reflections. */
  envMap?: Texture | null;
  chunks: Readonly<Record<string, string>>;
}

/** What `applyDetailScene` did, for tests and the overlay. */
export interface DetailSceneReport {
  /** Meshes in the file (instanced ones count once). */
  meshes: number;
  /** `InstancedMesh`es among them. */
  instanced: number;
  /** Instances across the instanced meshes. */
  instances: number;
  /** Distinct library materials in use. */
  materials: number;
  /** Slot names in the file, sorted. */
  slots: MaterialId[];
}

const scratch = new Float32Array(PROBE_FLOATS);
const point = new Vector3();
const matrix = new Matrix4();

/** Sample band 0 at a world position into `out[offset..offset+3)`. */
function sampleBand0(grid: ProbeGrid, position: Vector3, out: Float32Array, offset: number): void {
  sampleProbes(grid, position, scratch);
  out[offset] = scratch[0]!;
  out[offset + 1] = scratch[1]!;
  out[offset + 2] = scratch[2]!;
}

/**
 * Per-instance band-0 attribute for an instanced mesh, sampled at each
 * instance's origin in world space; adds the positions into `sum`. Returns
 * the instance count.
 */
export function sampleInstancedProbes(mesh: InstancedMesh, grid: ProbeGrid, sum: Vector3): number {
  const count = mesh.count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    mesh.getMatrixAt(i, matrix);
    point.setFromMatrixPosition(matrix).applyMatrix4(mesh.matrixWorld);
    sum.add(point);
    sampleBand0(grid, point, data, i * 3);
  }
  mesh.geometry.setAttribute(DETAIL_PROBE_ATTRIBUTE, new InstancedBufferAttribute(data, 3));
  return count;
}

/**
 * Per-vertex band-0 attribute for a plain mesh, sampled at each vertex in
 * world space; adds the positions into `sum`. Returns the vertex count.
 */
export function sampleVertexProbes(mesh: Mesh, grid: ProbeGrid, sum: Vector3): number {
  const positions = mesh.geometry.getAttribute('position');
  if (!positions) return 0;
  const count = positions.count;
  const data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
    sum.add(point);
    sampleBand0(grid, point, data, i * 3);
  }
  mesh.geometry.setAttribute(DETAIL_PROBE_ATTRIBUTE, new BufferAttribute(data, 3));
  return count;
}

/**
 * Prepare a loaded detail file: every mesh gets the probe-lit library
 * material of its slot, its band-0 attribute, receives shadows and casts
 * none, and each material's SH9 uniform is sampled at the centroid of the
 * vertices or instances that use it. The loaded GLB materials are released.
 */
export function applyDetailScene(root: Object3D, options: DetailSceneOptions): DetailSceneReport {
  const prepared = new Map<
    MeshStandardMaterial,
    { uniforms: ProbeUniforms; sum: Vector3; n: number }
  >();
  const slots = new Set<MaterialId>();
  const loaded = new Set<Material>();
  let meshes = 0;
  let instanced = 0;
  let instances = 0;
  root.updateMatrixWorld(true);
  root.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    meshes++;
    const own = child.material as Material | Material[];
    const slot: MaterialId = Array.isArray(own) ? (own[0]?.name ?? '') : own.name;
    for (const m of Array.isArray(own) ? own : [own]) loaded.add(m);
    slots.add(slot);
    const material = options.materialFor(slot);
    let entry = prepared.get(material);
    if (!entry) {
      const uniforms = applyDetailLighting(
        material,
        { envMap: options.envMap ?? null, local: true },
        options.chunks,
      );
      entry = { uniforms, sum: new Vector3(), n: 0 };
      prepared.set(material, entry);
    }
    if (child instanceof InstancedMesh) {
      instanced++;
      const n = sampleInstancedProbes(child, options.grid, entry.sum);
      instances += n;
      entry.n += n;
    } else {
      entry.n += sampleVertexProbes(child, options.grid, entry.sum);
    }
    child.material = material;
    child.castShadow = false;
    child.receiveShadow = true;
    child.userData = { ...child.userData, art: { slot, detail: true } };
    child.matrixAutoUpdate = false;
  });
  for (const [, entry] of prepared) {
    const centre = entry.n > 0 ? entry.sum.clone().divideScalar(entry.n) : entry.sum;
    sampleProbes(options.grid, centre, scratch);
    setProbeUniforms(entry.uniforms, scratch);
  }
  for (const m of loaded) if (!prepared.has(m as MeshStandardMaterial)) m.dispose();
  return { meshes, instanced, instances, materials: prepared.size, slots: [...slots].sort() };
}

/** The detail material's probe uniforms, if any (an alias that reads better at call sites). */
export function detailUniformsOf(material: Material): ProbeUniforms | undefined {
  return isDetailLit(material) ? probeUniformsOf(material) : undefined;
}
