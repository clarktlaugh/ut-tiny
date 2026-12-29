import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { readFileSync } from 'node:fs';
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PointLight,
  ShaderChunk,
  ShaderLib,
  SphericalHarmonics3,
  Vector2,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { HookableShader } from '../materials/detailShader';
import { createPbrMaterial, pbrDetailLayer } from '../materials/createPbrMaterial';
import { resolveMaterialDef } from '../materials/materialDef';
import { neutralRoughness, noiseDetailNormal } from '../materials/procedural';
import {
  DETAIL_HOOK_CHUNKS,
  DETAIL_LOCAL_DEFINE,
  DETAIL_PROBE_ATTRIBUTE,
  applyDetailLighting,
  applyDetailLightingHooks,
  applyDetailScene,
  detailLightsChunk,
  isDetailLit,
} from './detail';
import { fakeArtSource, fakeManifest, fakeProbePosition, heightProbe } from './fakeArtSource';
import {
  DIRECT_LIGHT_EDITS,
  LIGHTMAP_EDITS,
  STATIC_HOOK_CHUNKS,
  applyArtScene,
  applyStaticLighting,
  bulbIntensity,
  configureArtBulb,
  decodeRgbm,
  editChunk,
  lightmapDecode,
  luminance,
  restoreBulb,
  snapshotBulb,
  staticUniformsOf,
} from './lightmapped';
import {
  ArtLoadError,
  fetchBytes,
  loadArtBundle,
  mergeGltfScenes,
  type ArtProgress,
} from './loader';
import { PROBE_FLOATS, parseArtManifest, probeByteLength } from './manifest';
import {
  PROBE_HOOK_CHUNKS,
  ProbeLighting,
  applyProbeHooks,
  attachProbeLighting,
  parseProbes,
  probeAmbient,
  probeIndex,
  probeLitLightsChunk,
  probePosition,
  probeUniformsOf,
  sampleProbes,
  type ProbeGrid,
} from './probes';
import { SUN_UNIFORMS } from './sunAperture';

const ROOT = new URL('../../../', import.meta.url).pathname;

/** A grid whose coefficient k at probe (ix, iy, iz) is an affine function of the position. */
function affineGrid(): ProbeGrid {
  const bounds = { min: { x: -4, y: 2, z: -8 }, max: { x: 4, y: 12, z: 8 } };
  const dims = { x: 3, y: 2, z: 5 };
  const data = new Float32Array(dims.x * dims.y * dims.z * PROBE_FLOATS);
  for (let iz = 0; iz < dims.z; iz++)
    for (let iy = 0; iy < dims.y; iy++)
      for (let ix = 0; ix < dims.x; ix++) {
        const p = probePosition(ix, iy, iz, { bounds, dims });
        const base = probeIndex(ix, iy, iz, dims) * PROBE_FLOATS;
        for (let k = 0; k < PROBE_FLOATS; k++) {
          data[base + k] = 1 + k + 0.5 * p.x - 0.25 * p.y + 0.125 * p.z + k * p.x * 0.01;
        }
      }
  return { bounds, dims, data };
}

const affine = (k: number, p: { x: number; y: number; z: number }): number =>
  1 + k + 0.5 * p.x - 0.25 * p.y + 0.125 * p.z + k * p.x * 0.01;

const stockShader = (): HookableShader => ({
  vertexShader: ShaderLib.physical.vertexShader,
  fragmentShader: ShaderLib.physical.fragmentShader,
  uniforms: {},
});

describe('probe grid', () => {
  it('indexes and places probes as the manifest says (x fastest, min on a one-cell axis)', () => {
    const dims = { x: 8, y: 6, z: 7 };
    expect(probeIndex(0, 0, 0, dims)).toBe(0);
    expect(probeIndex(1, 0, 0, dims)).toBe(1);
    expect(probeIndex(0, 1, 0, dims)).toBe(8);
    expect(probeIndex(0, 0, 1, dims)).toBe(48);
    expect(probeIndex(7, 5, 6, dims)).toBe(8 * 6 * 7 - 1);
    const grid = { bounds: { min: { x: -56, y: 4, z: -46 }, max: { x: 56, y: 92, z: 46 } }, dims };
    expect(probePosition(0, 0, 0, grid)).toEqual({ x: -56, y: 4, z: -46 });
    expect(probePosition(7, 5, 6, grid)).toEqual({ x: 56, y: 92, z: 46 });
    expect(probePosition(1, 1, 1, grid).x).toBeCloseTo(-56 + 112 / 7);
    const flat = { ...grid, dims: { x: 1, y: 1, z: 1 } };
    expect(probePosition(0, 0, 0, flat)).toEqual({ x: -56, y: 4, z: -46 });
  });

  it('parses probes.bin and rejects a file of the wrong length or with NaN', () => {
    const def = {
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
      dims: { x: 2, y: 1, z: 1 },
    };
    const data = new Float32Array(2 * PROBE_FLOATS).map((_, i) => i * 0.5);
    const grid = parseProbes(data.buffer, def);
    expect(grid.data).toHaveLength(54);
    expect(grid.data[27]).toBe(13.5);
    expect(() => parseProbes(data.buffer.slice(0, 100), def)).toThrow(/expected 216 bytes/);
    const bad = Float32Array.from(data);
    bad[5] = NaN;
    expect(() => parseProbes(bad.buffer, def)).toThrow(/not finite/);
  });

  it('samples trilinearly: exact at probes, affine in between, clamped outside', () => {
    const grid = affineGrid();
    // At a probe.
    const p = probePosition(1, 1, 3, grid);
    const at = sampleProbes(grid, p);
    for (let k = 0; k < PROBE_FLOATS; k++) expect(at[k]).toBeCloseTo(affine(k, p), 4);
    // Between probes on all three axes: trilinear reproduces an affine field exactly.
    const q = { x: 1.3, y: 7.7, z: -2.9 };
    const between = sampleProbes(grid, q);
    for (let k = 0; k < PROBE_FLOATS; k++) expect(between[k]).toBeCloseTo(affine(k, q), 4);
    // Outside the bounds: clamped to the nearest edge.
    const far = sampleProbes(grid, { x: 100, y: -50, z: 0 });
    const edge = sampleProbes(grid, { x: 4, y: 2, z: 0 });
    for (let k = 0; k < PROBE_FLOATS; k++) expect(far[k]).toBeCloseTo(edge[k]!, 6);
    // Reuses the output buffer.
    const out = new Float32Array(PROBE_FLOATS);
    expect(sampleProbes(grid, q, out)).toBe(out);
  });

  it('agrees with SphericalHarmonics3 on the ambient term', () => {
    const coeffs = new Float32Array(PROBE_FLOATS);
    coeffs[0] = 0.5;
    coeffs[1] = 0.25;
    coeffs[2] = 0.125;
    const sh = new SphericalHarmonics3().fromArray(coeffs);
    const up = sh.getIrradianceAt(new Vector3(0, 1, 0), new Vector3());
    const ambient = probeAmbient(coeffs);
    // Band 0 alone: irradiance is the same in every direction, π × Y00 × L00.
    expect(ambient.r).toBeCloseTo(up.x, 5);
    expect(ambient.g).toBeCloseTo(up.y, 5);
    expect(ambient.b).toBeCloseTo(up.z, 5);
    expect(ambient.r).toBeCloseTo(0.5 * 0.886227, 4);
  });

  it('reads the committed laundry probes: lit everywhere, brighter on the dryer top than in the drum', () => {
    const manifest = parseArtManifest(
      JSON.parse(readFileSync(`${ROOT}public/maps/laundry/art.json`, 'utf8')),
    );
    const buffer = readFileSync(`${ROOT}public/maps/laundry/probes.bin`) as Uint8Array;
    const grid = parseProbes(
      buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer,
      manifest.probes,
    );
    expect(grid.data).toHaveLength(probeByteLength(manifest.probes.dims) / 4);
    // The dryer top (x 36..60, z −44..−20, top at y 34) under the bulb, and the drum room
    // inside the dryer (floor 6 m up, open at the front), where only the drum lamp reaches.
    const top = probeAmbient(sampleProbes(grid, { x: 48, y: 36, z: -30 }));
    const drum = probeAmbient(sampleProbes(grid, { x: 48, y: 10, z: -34 }));
    const lumaTop = 0.2126 * top.r + 0.7152 * top.g + 0.0722 * top.b;
    const lumaDrum = 0.2126 * drum.r + 0.7152 * drum.g + 0.0722 * drum.b;
    expect(lumaTop).toBeGreaterThan(0);
    expect(lumaDrum).toBeGreaterThan(0);
    expect(lumaTop).toBeGreaterThan(lumaDrum * 1.5);
  });
});

describe('probe-lit materials', () => {
  it('replaces chunks that three.js still ships and swaps the scene probe for the per-object one', () => {
    for (const name of PROBE_HOOK_CHUNKS) expect(ShaderChunk[name], name).toBeTypeOf('string');
    const chunk = probeLitLightsChunk(ShaderChunk.lights_fragment_begin);
    expect(chunk).not.toContain('getLightProbeIrradiance( lightProbe');
    expect(chunk).toContain('utShOn * getLightProbeIrradiance( utSh, geometryNormal )');
    // Point lights (the bulb) still light probe-lit objects.
    expect(chunk).toContain('NUM_POINT_LIGHTS > 0');
    expect(() => probeLitLightsChunk('nothing here')).toThrow(/USE_LIGHT_PROBES/);
  });

  it('writes the SH uniform into the physical fragment shader', () => {
    const shader = stockShader();
    const material = new MeshStandardMaterial();
    const uniforms = attachProbeLighting(material, ShaderChunk);
    applyProbeHooks(shader, uniforms, ShaderChunk);
    expect(shader.fragmentShader).toContain('uniform vec3 utSh[ 9 ];');
    expect(shader.fragmentShader).not.toContain('#include <lights_fragment_begin>');
    expect(shader.uniforms.utSh).toBe(uniforms.utSh);
    expect(uniforms.utSh.value).toHaveLength(9);
    // Idempotent, and the cache key names the extension.
    expect(attachProbeLighting(material, ShaderChunk)).toBe(uniforms);
    expect(material.customProgramCacheKey()).toContain('ut-probes');
    expect(probeUniformsOf(material)).toBe(uniforms);
  });

  it('chains after the P65 detail layer instead of replacing it', () => {
    const def = resolveMaterialDef('wood-shelf');
    const material = createPbrMaterial(def, {
      detailNormal: noiseDetailNormal(8),
      detailRough: neutralRoughness(),
    });
    attachProbeLighting(material, ShaderChunk);
    const shader = stockShader();
    material.onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).toContain('utDetailNormalMap');
    expect(shader.fragmentShader).toContain('utSh[ 9 ]');
    expect(pbrDetailLayer(material)).toBeDefined();
    expect(material.customProgramCacheKey()).toContain('ut-detail');
    expect(material.customProgramCacheKey()).toContain('ut-probes');
  });

  it('gives each attached object its own material clones, updated from its position', () => {
    const probes = new ProbeLighting(affineGrid(), ShaderChunk);
    const shared = new MeshStandardMaterial({ name: 'player' });
    const a = new Group();
    a.add(new Mesh(undefined, shared), new Mesh(undefined, shared));
    const b = new Group();
    b.add(new Mesh(undefined, shared));
    probes.attach(a);
    probes.attach(b);
    expect(probes.size).toBe(2);
    const aMat = (a.children[0] as Mesh).material as MeshStandardMaterial;
    expect(aMat).not.toBe(shared);
    expect((a.children[1] as Mesh).material).toBe(aMat); // one clone per object per original
    expect((b.children[0] as Mesh).material).not.toBe(aMat);
    expect(probeUniformsOf(shared)).toBeUndefined();

    a.position.set(1.3, 7.7, -2.9);
    b.position.set(-3, 3, 6);
    probes.update(a);
    probes.update(b);
    const ua = probes.uniformsOf(a)[0]!;
    const ub = probes.uniformsOf(b)[0]!;
    expect(ua.utSh.value[0]!.x).toBeCloseTo(affine(0, a.position), 4);
    expect(ua.utSh.value[8]!.z).toBeCloseTo(affine(26, a.position), 4);
    expect(ub.utSh.value[0]!.x).toBeCloseTo(affine(0, b.position), 4);
    expect(ua.utSh.value[0]!.x).not.toBeCloseTo(ub.utSh.value[0]!.x, 2);

    // A mesh added later (a weapon switch) is converted on the next attach.
    const late = new Mesh(undefined, shared);
    a.add(late);
    probes.attach(a);
    expect(late.material).toBe(aMat);

    // The fallback probe follows the anchor.
    probes.setAnchor({ x: 0, y: 2, z: 0 });
    expect(probes.probe.sh.coefficients[0]!.x).toBeCloseTo(affine(0, { x: 0, y: 2, z: 0 }), 4);

    const disposeSpy = vi.spyOn(aMat, 'dispose');
    probes.detach(a);
    expect((a.children[0] as Mesh).material).toBe(shared);
    expect(late.material).toBe(shared);
    expect(disposeSpy).toHaveBeenCalledOnce();
    probes.dispose();
    expect((b.children[0] as Mesh).material).toBe(shared);
    expect(probes.size).toBe(0);
  });
});

describe('detail files (P81)', () => {
  it('masks every direct term but the point and directional lights, swaps the scene probe for the local one and drops the diffuse IBL', () => {
    for (const name of DETAIL_HOOK_CHUNKS) expect(ShaderChunk[name], name).toBeTypeOf('string');
    const chunk = detailLightsChunk(ShaderChunk.lights_fragment_begin);
    expect(chunk).toContain('// ut-tiny: spot light is baked');
    expect(chunk).toContain('directLight.color *= utSunAperture( geometryPosition );'); // P160
    expect(chunk).toContain('NUM_POINT_LIGHTS > 0');
    expect(chunk).not.toContain('getLightProbeIrradiance( lightProbe');
    expect(chunk).not.toContain('getLightProbeIrradiance( utSh,');
    expect(chunk).toContain('utShLocal[ 0 ] = vUtProbeL0;');
    expect(chunk).toContain('utShOn * getLightProbeIrradiance( utShLocal, geometryNormal )');
    expect(() => detailLightsChunk('nothing here')).toThrow(/marker/);

    const shader = stockShader();
    const material = new MeshStandardMaterial();
    const uniforms = applyDetailLighting(material, { local: true }, ShaderChunk);
    applyDetailLightingHooks(shader, uniforms, ShaderChunk);
    expect(shader.vertexShader).toContain(`attribute vec3 ${DETAIL_PROBE_ATTRIBUTE};`);
    expect(shader.vertexShader).toContain(`vUtProbeL0 = ${DETAIL_PROBE_ATTRIBUTE};`);
    expect(shader.fragmentShader).toContain('uniform vec3 utSh[ 9 ];');
    expect(shader.fragmentShader).toContain('varying vec3 vUtProbeL0;');
    expect(shader.fragmentShader).not.toContain('#include <lights_fragment_begin>');
    expect(shader.fragmentShader).not.toContain('#include <lights_fragment_maps>');
    expect(shader.fragmentShader).toContain(
      '// ut-tiny: diffuse irradiance comes from the lightmap',
    );
    expect(shader.fragmentShader).not.toContain(
      'iblIrradiance += getIBLIrradiance( geometryNormal );',
    );
    // No lightmap decode: the detail file has no atlas.
    expect(shader.fragmentShader).not.toContain('utLightmapRange');
    expect(shader.uniforms.utSh).toBe(uniforms.utSh);
    expect(material.defines).toMatchObject({ [DETAIL_LOCAL_DEFINE]: '' });
    expect(material.customProgramCacheKey()).toContain('ut-detail-lit');
    expect(material.customProgramCacheKey()).toContain('+local');
    expect(isDetailLit(material)).toBe(true);
    expect(probeUniformsOf(material)).toBe(uniforms); // counts as probe-lit
    // Idempotent; `local: false` drops the define and the key suffix.
    expect(applyDetailLighting(material, { local: false }, ShaderChunk)).toBe(uniforms);
    expect(material.defines![DETAIL_LOCAL_DEFINE]).toBeUndefined();
    expect(material.customProgramCacheKey()).not.toContain('+local');
  });

  it('chains after the P65 detail layer, like the static and probe extensions', () => {
    const material = createPbrMaterial(resolveMaterialDef('fabric-lint'), {
      detailNormal: noiseDetailNormal(8),
      detailRough: neutralRoughness(),
    });
    applyDetailLighting(material, {}, ShaderChunk);
    const shader = stockShader();
    material.onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).toContain('utDetailNormalMap');
    expect(shader.fragmentShader).toContain('utShLocal');
    expect(pbrDetailLayer(material).uniforms.utTint.value.x).toBeGreaterThan(0.5); // the lint tint
    expect(material.customProgramCacheKey()).toMatch(/^ut-detail-.*ut-detail-lit/);
  });

  it('dresses a detail file: band 0 per vertex or instance in a utProbeL0 attribute, SH9 at the material centroid', () => {
    const grid = affineGrid();
    const root = new Group();
    // Two decal quads of one slot, a metre apart, and an instanced scatter of four.
    const decalMaterial = new MeshStandardMaterial({ name: 'decal-wear-scuffs' });
    const quadA = new Mesh(new BoxGeometry(1, 1, 1), decalMaterial);
    quadA.position.set(-3, 4, 0);
    const quadB = new Mesh(new BoxGeometry(1, 1, 1), decalMaterial);
    quadB.position.set(3, 4, 0);
    const lint = new InstancedMesh(
      new BoxGeometry(0.1, 0.1, 0.1),
      new MeshStandardMaterial({ name: 'fabric-lint' }),
      4,
    );
    const where = [
      [-3, 3, -6],
      [-1, 3, -2],
      [1, 3, 2],
      [3, 3, 6],
    ] as const;
    where.forEach(([x, y, z], i) => lint.setMatrixAt(i, new Matrix4().makeTranslation(x, y, z)));
    const holder = new Group();
    holder.position.set(0, 1, 0); // the instances inherit the parent's transform
    holder.add(lint);
    root.add(quadA, quadB, holder);

    const library = new Map<string, MeshStandardMaterial>();
    const env = new DataTexture(new Uint8Array(4), 1, 1);
    const report = applyDetailScene(root, {
      materialFor: (slot) => {
        let m = library.get(slot);
        if (!m) {
          m = new MeshStandardMaterial({ name: `${slot}@probe` });
          library.set(slot, m);
        }
        return m;
      },
      grid,
      envMap: env,
      chunks: ShaderChunk,
    });
    expect(report).toEqual({
      meshes: 3,
      instanced: 1,
      instances: 4,
      materials: 2,
      slots: ['decal-wear-scuffs', 'fabric-lint'],
    });
    const scuffs = library.get('decal-wear-scuffs')!;
    const lintMaterial = library.get('fabric-lint')!;
    expect(quadA.material).toBe(scuffs);
    expect(quadB.material).toBe(scuffs);
    expect(lint.material).toBe(lintMaterial);
    for (const mesh of [quadA, quadB, lint]) {
      expect(mesh.castShadow).toBe(false);
      expect(mesh.receiveShadow).toBe(true);
      expect(mesh.matrixAutoUpdate).toBe(false);
      expect(isDetailLit(mesh.material as MeshStandardMaterial)).toBe(true);
      expect((mesh.material as MeshStandardMaterial).envMap).toBe(env);
    }
    // Per instance: band 0 at each instance's world position.
    const lintAttr = lint.geometry.getAttribute(DETAIL_PROBE_ATTRIBUTE)!;
    expect((lintAttr as { isInstancedBufferAttribute?: boolean }).isInstancedBufferAttribute).toBe(
      true,
    );
    expect(lintAttr.count).toBe(4);
    where.forEach(([x, y, z], i) => {
      const p = { x, y: y + 1, z };
      expect(lintAttr.getX(i), `instance ${i} r`).toBeCloseTo(affine(0, p), 4);
      expect(lintAttr.getY(i), `instance ${i} g`).toBeCloseTo(affine(1, p), 4);
      expect(lintAttr.getZ(i), `instance ${i} b`).toBeCloseTo(affine(2, p), 4);
    });
    // The uniform SH9 is sampled at the centroid of the four instances (0, 4, 0).
    const lintSh = probeUniformsOf(lintMaterial)!.utSh.value;
    expect(lintSh[0]!.x).toBeCloseTo(affine(0, { x: 0, y: 4, z: 0 }), 4);
    expect(lintSh[8]!.z).toBeCloseTo(affine(26, { x: 0, y: 4, z: 0 }), 4);
    // Per vertex for the quads: a corner of quad A is darker (smaller x) than the same corner of B.
    const a = quadA.geometry.getAttribute(DETAIL_PROBE_ATTRIBUTE)!;
    const b = quadB.geometry.getAttribute(DETAIL_PROBE_ATTRIBUTE)!;
    expect((a as { isInstancedBufferAttribute?: boolean }).isInstancedBufferAttribute).toBeFalsy();
    expect(a.count).toBe(quadA.geometry.getAttribute('position')!.count);
    expect(a.getX(0)).toBeCloseTo(affine(0, { x: -3 + 0.5, y: 4 + 0.5, z: 0.5 }), 4);
    expect(b.getX(0)).toBeGreaterThan(a.getX(0));
    // The two quads share one material whose SH9 sits between them.
    const scuffSh = probeUniformsOf(scuffs)!.utSh.value;
    expect(scuffSh[0]!.x).toBeCloseTo(affine(0, { x: 0, y: 4, z: 0 }), 4);
    // The GLB's own materials were released.
    expect(decalMaterial.userData).toEqual({});
  });

  it('parses the committed decals.glb and scatter.glb: 23 quads with uv1, five instanced kinds, 325 instances', async () => {
    await MeshoptDecoder.ready;
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const load = async (name: string) => {
      const file = readFileSync(`${ROOT}public/maps/laundry/decals/${name}`) as Uint8Array;
      const buffer = file.buffer.slice(
        file.byteOffset,
        file.byteOffset + file.byteLength,
      ) as ArrayBuffer;
      return mergeGltfScenes((await loader.parseAsync(buffer, '/maps/laundry/decals/')).scenes);
    };
    const decals = await load('decals.glb');
    const quads: Mesh[] = [];
    decals.traverse((o) => {
      if (o instanceof Mesh) quads.push(o);
    });
    expect(quads).toHaveLength(23);
    const index = JSON.parse(
      readFileSync(`${ROOT}public/maps/laundry/decals/index.json`, 'utf8'),
    ) as { decals: { material: string }[] };
    const known = new Set(index.decals.map((d) => d.material));
    for (const quad of quads) {
      expect(quad).not.toBeInstanceOf(InstancedMesh);
      expect(quad.geometry.getAttribute('uv1'), quad.name).toBeDefined();
      expect(known.has((quad.material as MeshStandardMaterial).name), quad.name).toBe(true);
    }
    const scatter = await load('scatter.glb');
    const kinds: InstancedMesh[] = [];
    scatter.traverse((o) => {
      if (o instanceof InstancedMesh) kinds.push(o);
    });
    expect(kinds).toHaveLength(5);
    expect(kinds.reduce((n, k) => n + k.count, 0)).toBe(325);
    expect(kinds.map((k) => (k.material as MeshStandardMaterial).name).sort()).toEqual([
      'fabric-dust',
      'fabric-lint',
      'fabric-sock',
      'plastic-granule',
      'wood-clothespin',
    ]);
    // Dressed with the laundry grid, every instance lands inside the room's probe bounds.
    const manifest = parseArtManifest(
      JSON.parse(readFileSync(`${ROOT}public/maps/laundry/art.json`, 'utf8')),
    );
    const probes = readFileSync(`${ROOT}public/maps/laundry/probes.bin`) as Uint8Array;
    const grid = parseProbes(
      probes.buffer.slice(probes.byteOffset, probes.byteOffset + probes.byteLength) as ArrayBuffer,
      manifest.probes,
    );
    const materials = new Map<string, MeshStandardMaterial>();
    const report = applyDetailScene(scatter, {
      materialFor: (slot) => {
        let m = materials.get(slot);
        if (!m) materials.set(slot, (m = new MeshStandardMaterial({ name: slot })));
        return m;
      },
      grid,
      chunks: ShaderChunk,
    });
    expect(report.instances).toBe(325);
    for (const kind of kinds) {
      const attr = kind.geometry.getAttribute(DETAIL_PROBE_ATTRIBUTE)!;
      expect(attr.count).toBe(kind.count);
      for (let i = 0; i < kind.count; i++) expect(attr.getX(i), kind.name).toBeGreaterThan(0);
    }
  });
});

describe('lightmapped statics', () => {
  it('decodes RGBM as rgb × a × range', () => {
    expect(decodeRgbm(1, 0.5, 0.25, 1 / 16, 16)).toEqual([1, 0.5, 0.25]);
    expect(decodeRgbm(1, 1, 1, 1, 2.6414)).toEqual([2.6414, 2.6414, 2.6414]);
    expect(decodeRgbm(0.3, 0.3, 0.3, 0, 16)).toEqual([0, 0, 0]);
    expect(lightmapDecode({ encoding: 'rgbm16', range: 2.6414 })).toEqual({
      range: 2.6414,
      rgbm: true,
    });
    expect(lightmapDecode({ encoding: 'hdr' })).toEqual({ range: 1, rgbm: false });
  });

  it('finds every marker exactly once in the chunks three.js ships', () => {
    for (const name of STATIC_HOOK_CHUNKS) expect(ShaderChunk[name], name).toBeTypeOf('string');
    const begin = editChunk(
      'lights_fragment_begin',
      ShaderChunk.lights_fragment_begin,
      DIRECT_LIGHT_EDITS,
    );
    expect(begin).toContain('pointLights[ i ]'); // the bulb's loop survives
    expect(begin).not.toContain('getAmbientLightIrradiance( ambientLightColor )');
    // The sun can be the real-time light (P160): its loop stays, behind the window aperture.
    expect(begin).toContain('directionalLights[ i ]');
    expect(begin).toContain('directLight.color *= utSunAperture( geometryPosition );');
    expect(begin.split('#if 0').length - 1).toBe(5);
    const maps = editChunk(
      'lights_fragment_maps',
      ShaderChunk.lights_fragment_maps,
      LIGHTMAP_EDITS,
    );
    expect(maps).toContain('lightMapTexel.a * utLightmapRange');
    expect(maps).not.toContain('getIBLIrradiance( geometryNormal )');
    expect(maps).toContain('getIBLRadiance'); // reflections stay
    expect(() => editChunk('x', 'no markers', LIGHTMAP_EDITS)).toThrow(/found 0 times/);
    expect(() =>
      editChunk(
        'x',
        `${ShaderChunk.lights_fragment_maps}\n${ShaderChunk.lights_fragment_maps}`,
        LIGHTMAP_EDITS,
      ),
    ).toThrow(/found 2 times/);
  });

  it('extends a library material in place: atlas on uv1, env map, masked direct light', () => {
    const material = createPbrMaterial(resolveMaterialDef('enamel-washer'), {
      detailNormal: noiseDetailNormal(8),
      detailRough: neutralRoughness(),
    });
    expect(material).toBeInstanceOf(MeshPhysicalMaterial);
    const atlas = new DataTexture(new Uint8Array(4), 1, 1);
    const env = new DataTexture(new Uint8Array(4), 1, 1);
    const uniforms = applyStaticLighting(
      material,
      { lightMap: atlas, decode: { range: 2.5, rgbm: true }, envMap: env },
      ShaderChunk,
    );
    expect(material.lightMap).toBe(atlas);
    expect(atlas.channel).toBe(1);
    expect(material.lightMapIntensity).toBe(1);
    expect(material.envMap).toBe(env);
    expect(uniforms.utLightmapRange.value).toBe(2.5);
    expect(uniforms.utLightmapRgbm.value).toBe(1);
    expect(staticUniformsOf(material)).toBe(uniforms);
    const shader = stockShader();
    material.onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).toContain('utDetailNormalMap'); // P65 first
    expect(shader.fragmentShader).toContain('uniform float utLightmapRange;');
    expect(shader.fragmentShader).toContain('// ut-tiny: spot light is baked');
    expect(shader.fragmentShader).toContain('float utSunAperture(');
    expect(shader.uniforms.utSunOn).toBe(SUN_UNIFORMS.utSunOn);
    expect(shader.uniforms.utLightmapRange).toBe(uniforms.utLightmapRange);
    expect(material.customProgramCacheKey()).toContain('ut-static');
    // Again with an HDR atlas: same uniforms object, new values, no second hook.
    const again = applyStaticLighting(
      material,
      { lightMap: atlas, decode: { range: 1, rgbm: false } },
      ShaderChunk,
    );
    expect(again).toBe(uniforms);
    expect(uniforms.utLightmapRgbm.value).toBe(0);
    expect(material.envMap).toBeNull();
    const twice = stockShader();
    material.onBeforeCompile(twice as never, null as never);
    expect(twice.fragmentShader.split('uniform float utLightmapRange;').length - 1).toBe(1);
  });

  it('dresses a scene file: library material per slot, shadows received not cast, globe glows', async () => {
    const source = fakeArtSource({ slots: ['wall-back', 'wall-back', 'glass-bulb'] });
    const root = await source.gltf('/maps/laundry/scene.glb');
    const loaded = root.children.map((c) => (c as Mesh).material as MeshStandardMaterial);
    const library = new Map<string, MeshStandardMaterial>();
    const report = applyArtScene(root, {
      materialFor: (slot) => {
        let m = library.get(slot);
        if (!m) {
          m = new MeshStandardMaterial({ name: slot });
          library.set(slot, m);
        }
        return m;
      },
      lighting: { lightMap: source.textures[0] ?? null, decode: { range: 2.5, rgbm: true } },
      exposure: 19,
      chunks: ShaderChunk,
    });
    expect(report).toEqual({ meshes: 3, materials: 2, slots: ['glass-bulb', 'wall-back'] });
    for (const child of root.children) {
      const mesh = child as Mesh;
      expect(mesh.castShadow).toBe(false);
      expect(mesh.receiveShadow).toBe(true);
      expect(mesh.matrixAutoUpdate).toBe(false);
      expect((mesh.material as MeshStandardMaterial).name).toBe(mesh.name.slice('mesh:'.length));
      expect(staticUniformsOf(mesh.material as MeshStandardMaterial)).toBeDefined();
    }
    expect((root.children[0] as Mesh).material).toBe((root.children[1] as Mesh).material);
    const bulb = library.get('glass-bulb')!;
    expect(bulb.emissiveIntensity).toBeCloseTo(4 / 19, 5);
    expect(bulb.emissive.r).toBeGreaterThan(bulb.emissive.b);
    expect(library.get('wall-back')!.emissiveIntensity).toBe(1);
    for (const m of loaded) expect(m.userData).toBeDefined();
  });

  it('lights the emissive panels at their stills radiance; other slots stay unlit (P115)', async () => {
    const { PANEL_GLOW, DEFAULT_PANEL_GLOW } = await import('./lightmapped');
    const slots = ['emissive-led', 'emissive-clock', 'emissive-nightlight', 'steel-burner'];
    const source = fakeArtSource({ slots });
    const root = await source.gltf('/maps/kitchen/scene.glb');
    const library = new Map<string, MeshStandardMaterial>();
    applyArtScene(root, {
      materialFor: (slot) => {
        let m = library.get(slot);
        if (!m) {
          m = new MeshStandardMaterial({ name: slot, color: 0xf2e0c0 });
          library.set(slot, m);
        }
        return m;
      },
      lighting: { lightMap: source.textures[0] ?? null, decode: { range: 2.5, rgbm: true } },
      exposure: 38,
      chunks: ShaderChunk,
    });
    const led = library.get('emissive-led')!;
    expect(led.emissiveIntensity).toBe(PANEL_GLOW['emissive-led']);
    expect(led.emissive.getHex()).toBe(led.color.getHex());
    expect(led.emissiveMap).toBe(led.map);
    expect(library.get('emissive-clock')!.emissiveIntensity).toBe(0.5);
    // A panel without a figure (the bedroom's night-light) takes the placeholder strength.
    expect(library.get('emissive-nightlight')!.emissiveIntensity).toBe(DEFAULT_PANEL_GLOW);
    const burner = library.get('steel-burner')!;
    expect(burner.emissive.getHex()).toBe(0);
    // Panels stay out of GTAO's normal pass; an occluding slot does not.
    const flags = new Map(
      root.children.map((c) => [
        (c.userData as { art: { slot: string } }).art.slot,
        c.userData.noAO,
      ]),
    );
    expect(flags.get('emissive-led')).toBe(true);
    expect(flags.get('emissive-nightlight')).toBe(true);
    // The fake's 2 m cubes (24 m²) are under AO_MIN_AREA: small props stay out too.
    expect(flags.get('steel-burner')).toBe(true);
    // Every lamp clips at the kitchen's exposure; the clock face is the dim one.
    for (const k of ['emissive-dome', 'emissive-led', 'emissive-hoodlight', 'emissive-fridgelamp'])
      expect(PANEL_GLOW[k]! * 38, k).toBeGreaterThan(16);
  });

  it('keeps meshes under AO_MIN_AREA of surface out of the GTAO normal pass (P115)', async () => {
    const three = await import('three');
    const { AO_MIN_AREA, meshArea } = await import('./lightmapped');
    const root = new three.Group();
    const big = new three.Mesh(new three.BoxGeometry(10, 10, 10), new three.MeshStandardMaterial());
    big.material.name = 'wood-table';
    const small = new three.Mesh(new three.BoxGeometry(2, 2, 2), new three.MeshStandardMaterial());
    small.material.name = 'plastic-knob';
    // Scale counts: a 2 m cube scaled 3× is 216 m².
    const scaled = new three.Mesh(new three.BoxGeometry(2, 2, 2), new three.MeshStandardMaterial());
    scaled.material.name = 'steel-pot';
    scaled.scale.setScalar(3);
    root.add(big, small, scaled);
    root.updateMatrixWorld(true);
    expect(meshArea(big)).toBeCloseTo(600, 6);
    expect(meshArea(small)).toBeCloseTo(24, 6);
    expect(meshArea(scaled)).toBeCloseTo(216, 6);
    expect(AO_MIN_AREA).toBeGreaterThan(24);
    applyArtScene(root, {
      materialFor: (slot) => new MeshStandardMaterial({ name: slot }),
      lighting: { lightMap: null, decode: { range: 2.5, rgbm: true } },
      exposure: 38,
      chunks: ShaderChunk,
    });
    expect(big.userData.noAO).toBeUndefined();
    expect(small.userData.noAO).toBe(true);
    expect(scaled.userData.noAO).toBeUndefined();
  });

  it('drives the bulb in the bake units: inverse square, lumens / 683 / 4π × scale², luminance 1', () => {
    const light = new PointLight(0xffffff, 1.4, 0, 0);
    light.castShadow = true;
    const snapshot = snapshotBulb(light);
    configureArtBulb(light, { temperatureK: 2700 }, 40, 1600);
    expect(light.decay).toBe(2);
    expect(light.distance).toBe(0);
    const expected = (1600 / 683 / (4 * Math.PI)) * 1600;
    expect(light.intensity * luminance(light.color)).toBeCloseTo(expected, 3);
    expect(light.intensity).toBeGreaterThan(expected); // the warm color has luminance below 1
    expect(bulbIntensity(1600, 40, new Color(1, 1, 1))).toBeCloseTo(expected, 3);
    expect(bulbIntensity(800, 40, new Color(1, 1, 1))).toBeCloseTo(expected / 2, 3);
    expect(bulbIntensity(1600, 1, new Color(1, 1, 1))).toBeCloseTo(expected / 1600, 6);
    expect(light.shadow.normalBias).toBeGreaterThan(0);
    restoreBulb(light, snapshot);
    expect(light.intensity).toBe(1.4);
    expect(light.decay).toBe(0);
  });
});

describe('bundle loader', () => {
  it('loads every file the manifest names, in parallel, and reports bytes and stages', async () => {
    const source = fakeArtSource();
    const progress: ArtProgress[] = [];
    const bundle = await loadArtBundle('/maps/laundry/art.json', source, {
      onProgress: (p) => progress.push(p),
    });
    expect(source.calls).toEqual([
      '/maps/laundry/art.json',
      '/maps/laundry/scene.glb',
      '/maps/laundry/lightmaps/atlas-0.ktx2',
      '/maps/laundry/env.ktx2',
      '/maps/laundry/probes.bin',
    ]);
    expect(bundle.manifest.map).toBe('laundry-room');
    expect(bundle.scenes).toHaveLength(1);
    expect(bundle.lightmaps).toHaveLength(1);
    expect(bundle.lightmaps[0]!.channel).toBe(1);
    expect(bundle.envMap.name).toBe('pmrem:/maps/laundry/env.ktx2');
    expect(bundle.probes.dims).toEqual({ x: 3, y: 3, z: 3 });
    expect(bundle.bytes).toBe(1000 + 1000 + 1000 + probeByteLength({ x: 3, y: 3, z: 3 }));
    expect(progress[0]!.stage).toBe('manifest');
    expect(progress.some((p) => p.stage === 'scene' && p.totalBytes === 4000)).toBe(true);
    const last = progress[progress.length - 1]!;
    expect(last.stage).toBe('textures');
    expect(last.fraction).toBeCloseTo(0.9, 5);
    const fractions = progress.map((p) => p.fraction);
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions); // never goes backwards
    // The grid came through the parser: probe (1, 1, 1) is the generator's value there.
    const centre = fakeProbePosition(1, 1, 1);
    expect(bundle.probes.data[probeIndex(1, 1, 1, bundle.probes.dims) * PROBE_FLOATS]).toBeCloseTo(
      heightProbe(centre)[0]!,
      6,
    );
    const texDispose = vi.spyOn(bundle.lightmaps[0]!, 'dispose');
    bundle.dispose();
    bundle.dispose();
    expect(texDispose).toHaveBeenCalledOnce();
  });

  it('fails as a whole with the stage and URL, and releases what had loaded', async () => {
    for (const [pattern, stage] of [
      [/art\.json/, 'manifest'],
      [/scene\.glb/, 'scene'],
      [/atlas/, 'lightmaps'],
      [/env\.ktx2/, 'environment'],
      [/probes\.bin/, 'probes'],
    ] as const) {
      const source = fakeArtSource({ fail: pattern });
      const err = await loadArtBundle('/maps/laundry/art.json', source).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ArtLoadError);
      expect((err as ArtLoadError).stage).toBe(stage);
      expect((err as ArtLoadError).url).toMatch(pattern);
      expect((err as ArtLoadError).message).toContain('fake failure');
    }
    const notFound = fakeArtSource({ notFound: /art\.json/ });
    await expect(loadArtBundle('/maps/laundry/art.json', notFound)).rejects.toThrow(/HTTP 404/);
    // The decal index (P81) is one more file of the bundle: fetched, parsed, keyed by slot.
    const withDecals = fakeManifest({
      scene: [{ file: 'scene.glb', lightmap: 0 }, { file: 'decals/decals.glb' }],
      decals: { index: 'decals/index.json' },
    });
    const decalSource = fakeArtSource({ manifest: withDecals });
    const bundle = await loadArtBundle('/maps/laundry/art.json', decalSource);
    expect(decalSource.calls).toContain('/maps/laundry/decals/index.json');
    expect(bundle.scenes).toHaveLength(2);
    expect(bundle.decals?.indexUrl).toBe('/maps/laundry/decals/index.json');
    expect(bundle.decals?.byMaterial.get('decal-label-detergent')?.url).toBe(
      '/maps/laundry/decals/label-detergent.ktx2',
    );
    expect(bundle.decals?.byMaterial.get('decal-wear-scuffs')?.roughness).toBe(0.7);
    bundle.dispose();
    const badIndex = fakeArtSource({
      manifest: withDecals,
      decalIndex: { version: 1, map: 'x', decals: [{ name: 'a' }] },
    });
    const indexErr = await loadArtBundle('/maps/laundry/art.json', badIndex).catch(
      (e: unknown) => e,
    );
    expect(indexErr).toBeInstanceOf(ArtLoadError);
    expect((indexErr as ArtLoadError).stage).toBe('decals');
    expect((indexErr as ArtLoadError).url).toBe('/maps/laundry/decals/index.json');
    const noIndex = fakeArtSource({ manifest: withDecals, notFound: /index\.json/ });
    await expect(loadArtBundle('/maps/laundry/art.json', noIndex)).rejects.toThrow(
      /decals .*HTTP 404/,
    );
    // Without a `decals` section nothing is fetched and `decals` is null.
    const plain = await loadArtBundle('/maps/laundry/art.json', fakeArtSource());
    expect(plain.decals).toBeNull();
    plain.dispose();
    const badManifest = fakeArtSource({ manifest: fakeManifest({ version: 2 }) });
    await expect(loadArtBundle('/maps/laundry/art.json', badManifest)).rejects.toThrow(
      /manifest .*version/,
    );
    const shortProbes = fakeArtSource({
      manifest: fakeManifest({
        probes: {
          file: 'probes.bin',
          bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
          dims: { x: 2, y: 2, z: 2 },
          bytes: probeByteLength({ x: 2, y: 2, z: 2 }),
        },
      }),
      probe: () => new Array(PROBE_FLOATS).fill(Number.NaN),
    });
    const err = await loadArtBundle('/maps/laundry/art.json', shortProbes).catch((e: unknown) => e);
    expect((err as ArtLoadError).stage).toBe('probes');
    expect((err as ArtLoadError).message).toMatch(/not finite/);
  });

  it('aborts with the caller signal and does not fail', async () => {
    const source = fakeArtSource({ delayMs: 5 });
    const controller = new AbortController();
    const pending = loadArtBundle('/maps/laundry/art.json', source, { signal: controller.signal });
    controller.abort();
    const err = await pending.catch((e: unknown) => e);
    expect((err as Error).name).toBe('AbortError');
    expect(err).not.toBeInstanceOf(ArtLoadError);
    const already = new AbortController();
    already.abort();
    await expect(
      loadArtBundle('/maps/laundry/art.json', fakeArtSource(), { signal: already.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('fetchBytes streams with progress and rejects a bad status', async () => {
    const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])];
    const fetchFn = async (): Promise<Response> =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            for (const chunk of chunks) c.enqueue(chunk);
            c.close();
          },
        }),
      );
    const seen: number[] = [];
    const buffer = await fetchBytes('/x', { fetch: fetchFn, onBytes: (n) => seen.push(n) });
    expect([...new Uint8Array(buffer)]).toEqual([1, 2, 3, 4, 5]);
    expect(seen).toEqual([3, 5]);
    const noStream = await fetchBytes('/y', {
      fetch: async () => new Response(new Uint8Array([9, 9]).buffer),
    });
    expect(noStream.byteLength).toBe(2);
    await expect(
      fetchBytes('/z', { fetch: async () => new Response('nope', { status: 404 }) }),
    ).rejects.toThrow(/HTTP 404/);
  });

  it('parses the committed scene.glb with GLTFLoader and the Meshopt decoder: 94 meshes with uv1', async () => {
    await MeshoptDecoder.ready;
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const file = readFileSync(`${ROOT}public/maps/laundry/scene.glb`) as Uint8Array;
    const buffer = file.buffer.slice(
      file.byteOffset,
      file.byteOffset + file.byteLength,
    ) as ArrayBuffer;
    const gltf = await loader.parseAsync(buffer, '/maps/laundry/');
    // The packer leaves the bake blend's empty "Scene" as the default scene.
    expect(gltf.scene.children).toHaveLength(0);
    const root = mergeGltfScenes(gltf.scenes);
    const meshes: Mesh[] = [];
    root.traverse((o) => {
      if (o instanceof Mesh) meshes.push(o);
    });
    const manifest = parseArtManifest(
      JSON.parse(readFileSync(`${ROOT}public/maps/laundry/art.json`, 'utf8')),
    );
    // The budget counts every scene file (P81): scene.glb is the lightmapped statics; the
    // decal quads and the scatter kinds (`tests/art/bundle.test.ts`) make up the rest.
    expect(meshes).toHaveLength(94);
    expect(meshes.length).toBeLessThan(manifest.budget.drawCalls);
    const slots = new Set<string>();
    for (const mesh of meshes) {
      expect(mesh.geometry.getAttribute('uv1'), mesh.name).toBeDefined();
      slots.add((mesh.material as MeshStandardMaterial).name);
    }
    for (const slot of slots) expect(manifest.materials[slot], slot).toBeDefined();
  });
});

describe('sky card clear color', () => {
  it('is the card radiance in linear light, for the output pass to tonemap, and black at zero', async () => {
    const { skyCardColor, acesFilmic, luminance, SKY_CARD_RADIANCE } =
      await import('./lightmapped');
    const { Color } = await import('three');
    const sky = skyCardColor(19.03);
    // Not pre-tonemapped (P88): the buffer holds the radiance, about 4 at luminance.
    expect(luminance(sky)).toBeGreaterThan(SKY_CARD_RADIANCE * 0.9);
    expect(luminance(sky)).toBeLessThan(SKY_CARD_RADIANCE * 1.1);
    // 6500 K: near neutral.
    expect(Math.max(sky.r, sky.g, sky.b) / Math.min(sky.r, sky.g, sky.b)).toBeLessThan(1.15);
    expect(skyCardColor(1).equals(sky)).toBe(true);
    expect(skyCardColor(0).getHex()).toBe(0);
    // Through ACES at the laundry exposure it is white, as the glass in the stills.
    const shown = acesFilmic(sky.clone().multiplyScalar(19.03));
    expect(Math.min(shown.r, shown.g, shown.b)).toBeGreaterThan(0.99);
    // Mid grey stays mid grey-ish and the curve is monotonic and clamped.
    const mid = acesFilmic(new Color(0.18, 0.18, 0.18)).r;
    expect(mid).toBeGreaterThan(0.1);
    expect(mid).toBeLessThan(0.4);
    expect(acesFilmic(new Color(100, 100, 100)).r).toBeLessThanOrEqual(1);
  });
});

describe('window sky (P165)', () => {
  const bedroom = (): ReturnType<typeof parseArtManifest> =>
    parseArtManifest(JSON.parse(readFileSync(`${ROOT}public/maps/bedroom/art.json`, 'utf8')));
  const laundry = (): ReturnType<typeof parseArtManifest> =>
    parseArtManifest(JSON.parse(readFileSync(`${ROOT}public/maps/laundry/art.json`, 'utf8')));

  it('keeps the laundry on the flat P88 card, byte for byte', async () => {
    const { artSkyBackground, skyCardColor } = await import('./lightmapped');
    const manifest = laundry();
    expect(manifest.sky).toBeUndefined();
    const card = artSkyBackground(manifest.sky, manifest.exposure);
    const p88 = skyCardColor(manifest.exposure);
    expect([card.r, card.g, card.b]).toEqual([p88.r, p88.g, p88.b]);
    expect(artSkyBackground(undefined, 0).getHex()).toBe(0);
  });

  it('tonemaps the bedroom pane to a pale blue sky, brighter at the top, short of white', async () => {
    const { acesFilmic, artSkyBackground, skyAt, skyStops, SKY_HIGH, SKY_LOW } =
      await import('./lightmapped');
    const manifest = bedroom();
    const sky = manifest.sky!;
    expect(sky).toBeDefined();
    const { horizon, zenith } = skyStops(sky);
    expect(artSkyBackground(sky, manifest.exposure).equals(horizon)).toBe(true);
    expect(artSkyBackground(sky, 0).getHex()).toBe(0);
    const shown = (c: Color): Color => acesFilmic(c.clone().multiplyScalar(manifest.exposure));
    const low = shown(horizon);
    const high = shown(zenith);
    for (const c of [low, high]) {
      // Blue: the blue channel leads red clearly; pale: no channel is dark.
      expect(c.b - c.r).toBeGreaterThan(0.08);
      expect(Math.min(c.r, c.g, c.b)).toBeGreaterThan(0.25);
      // Not the white card: under white on every channel but the brightest.
      expect(c.r).toBeLessThan(0.95);
    }
    expect(luminance(high)).toBeGreaterThan(luminance(low) * 1.3);
    // The gradient: horizon at and below SKY_LOW, zenith at and above SKY_HIGH, monotonic between.
    expect(skyAt(sky, SKY_LOW - 0.5).equals(horizon)).toBe(true);
    expect(skyAt(sky, SKY_HIGH + 0.5).equals(zenith)).toBe(true);
    let last = -1;
    for (let y = SKY_LOW; y <= SKY_HIGH; y += 0.05) {
      const l = luminance(skyAt(sky, y));
      expect(l).toBeGreaterThanOrEqual(last);
      last = l;
    }
    // Far dimmer than the P88 card it replaces, which clipped to white at this exposure.
    expect(luminance(zenith)).toBeLessThan(0.1);
  });

  it('carries the radiance the packer derives from the exposed levels', () => {
    const sky = bedroom().sky!;
    const exposure = bedroom().exposure;
    expect(sky.horizon.kelvin).toBeLessThan(sky.zenith.kelvin);
    expect(sky.horizon.radiance * exposure).toBeCloseTo(0.3, 1);
    expect(sky.zenith.radiance * exposure).toBeCloseTo(1.28, 1);
  });

  it('hooks the glass after opaque_fragment so the blend shows the sky, not the clear colour', async () => {
    const { applySkyPaneHooks, SKY_PANE_GLSL } = await import('./lightmapped');
    const shader = stockShader();
    const uniforms = {
      utSkyHorizon: { value: new Color(0.1, 0.2, 0.3) },
      utSkyZenith: { value: new Color(0.3, 0.4, 0.5) },
      utSkyClear: { value: new Color(0.1, 0.2, 0.3) },
    };
    applySkyPaneHooks(shader, uniforms);
    expect(shader.fragmentShader.split(SKY_PANE_GLSL).length - 1).toBe(1);
    expect(shader.fragmentShader.indexOf(SKY_PANE_GLSL)).toBeGreaterThan(
      shader.fragmentShader.indexOf('#include <opaque_fragment>'),
    );
    expect(shader.fragmentShader.indexOf(SKY_PANE_GLSL)).toBeLessThan(
      shader.fragmentShader.indexOf('#include <premultiplied_alpha_fragment>'),
    );
    expect(shader.fragmentShader).toContain('uniform vec3 utSkyClear;');
    expect(shader.uniforms.utSkyZenith).toBe(uniforms.utSkyZenith);
    expect(() =>
      applySkyPaneHooks(
        { vertexShader: '', fragmentShader: 'void main() {}', uniforms: {} },
        uniforms,
      ),
    ).toThrow(/opaque_fragment/);
    // The compositing identity the GLSL relies on: c·a + B(1 − a) with c += (sky − B)(1 − a)/a
    // is the glass over the sky.
    const a = 0.25;
    const c = 0.4;
    const clear = 0.1;
    const sky = 0.7;
    const out = (c + ((sky - clear) * (1 - a)) / a) * a + clear * (1 - a);
    expect(out).toBeCloseTo(c * a + sky * (1 - a), 10);
  });

  it('gives only the window glass the sky, and only when the manifest has one', async () => {
    const { applyArtScene, skyPaneUniformsOf, skyStops, WINDOW_SLOT } =
      await import('./lightmapped');
    const sky = bedroom().sky!;
    const build = (withSky: boolean): Map<string, MeshStandardMaterial> => {
      const root = new Group();
      for (const slot of [WINDOW_SLOT, 'glass-trainwindow', 'wall-paint']) {
        root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: slot })));
      }
      const library = new Map<string, MeshStandardMaterial>();
      applyArtScene(root, {
        materialFor: (slot) => {
          let m = library.get(slot);
          if (!m) library.set(slot, (m = new MeshStandardMaterial({ name: slot })));
          return m;
        },
        lighting: {},
        exposure: 32,
        ...(withSky ? { sky } : {}),
        chunks: ShaderChunk,
      });
      return library;
    };
    const lit = build(true);
    const window = skyPaneUniformsOf(lit.get(WINDOW_SLOT)!);
    expect(window?.utSkyZenith.value.equals(skyStops(sky).zenith)).toBe(true);
    expect(window?.utSkyClear.value.equals(skyStops(sky).horizon)).toBe(true);
    expect(lit.get(WINDOW_SLOT)!.customProgramCacheKey()).toContain('ut-sky-1');
    expect(skyPaneUniformsOf(lit.get('glass-trainwindow')!)).toBeUndefined();
    expect(skyPaneUniformsOf(lit.get('wall-paint')!)).toBeUndefined();
    const plain = build(false);
    expect(skyPaneUniformsOf(plain.get(WINDOW_SLOT)!)).toBeUndefined();
    expect(plain.get(WINDOW_SLOT)!.customProgramCacheKey()).not.toContain('ut-sky');
    // The chained compile keeps the static hook and adds the pane.
    const shader = stockShader();
    lit.get(WINDOW_SLOT)!.onBeforeCompile(shader as never, undefined as never);
    expect(shader.fragmentShader).toContain('utLightmapRange');
    expect(shader.fragmentShader).toContain('ut-tiny: window sky (P165)');
  });
});

describe('lit screens (P166)', () => {
  const bedroom = (): ReturnType<typeof parseArtManifest> =>
    parseArtManifest(JSON.parse(readFileSync(`${ROOT}public/maps/bedroom/art.json`, 'utf8')));
  const srgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
  const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

  it('tonemaps the brightest texel to about 0.9 at the bedroom exposure, under the bloom', async () => {
    const { acesFilmic, SCREEN_GLOW, SCREEN_PAPER, DEFAULT_PANEL_GLOW } =
      await import('./lightmapped');
    const exposure = bedroom().exposure;
    expect(exposure).toBe(32);
    const exposed = linear(SCREEN_PAPER) * SCREEN_GLOW * exposure;
    const shown = acesFilmic(new Color(exposed, exposed, exposed));
    expect(srgb(shown.r)).toBeGreaterThan(0.86);
    expect(srgb(shown.r)).toBeLessThan(0.93);
    // The bloom threshold is 2 exposed (`postChain.ts`).
    expect(exposed).toBeLessThan(2);
    // The old glow clipped every texel.
    const old = acesFilmic(new Color().setScalar(linear(0.87) * DEFAULT_PANEL_GLOW * exposure));
    expect(srgb(old.r)).toBeGreaterThan(0.99);
  });

  it('keeps the pixel mask at a mean of 1, with dark gaps and tinted stripes', async () => {
    const { screenMaskAt } = await import('./lightmapped');
    const n = 300;
    const sum = [0, 0, 0];
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const m = screenMaskAt((x + 0.5) / n, (y + 0.5) / n);
        for (let c = 0; c < 3; c++) sum[c]! += m[c]!;
      }
    for (const s of sum) expect(s / (n * n)).toBeCloseTo(1, 1);
    expect(screenMaskAt(0.5, 0.02)).toEqual([0, 0, 0]);
    const red = screenMaskAt(1 / 6, 0.5);
    expect(red[0]).toBeGreaterThan(red[1] * 3);
  });

  it('hooks the mask after emissivemap_fragment and fails loudly without it', async () => {
    const { applyScreenHooks } = await import('./lightmapped');
    const shader = stockShader();
    const uniforms = {
      utScreenPixels: { value: new Vector2(1024, 1024) },
      utScreenMask: { value: 1 },
      utScreenGlow: { value: 0.04 },
      utScreenGlass: { value: 0 },
    };
    applyScreenHooks(shader, uniforms);
    // The picture is read after the colour, before the lights use the diffuse colour.
    const picture = shader.fragmentShader.indexOf('vec3 utPicture = diffuseColor.rgb;');
    expect(picture).toBeGreaterThan(shader.fragmentShader.indexOf('#include <color_fragment>'));
    expect(picture).toBeLessThan(shader.fragmentShader.indexOf('#include <emissivemap_fragment>'));
    const at = shader.fragmentShader.indexOf('vMapUv * utScreenPixels');
    expect(at).toBeGreaterThan(shader.fragmentShader.indexOf('#include <emissivemap_fragment>'));
    expect(at).toBeLessThan(shader.fragmentShader.indexOf('#include <lights_fragment_begin>'));
    expect(shader.fragmentShader).toContain('uniform vec2 utScreenPixels;');
    expect(shader.uniforms.utScreenMask).toBe(uniforms.utScreenMask);
    expect(() =>
      applyScreenHooks(
        { vertexShader: '', fragmentShader: 'void main() {}', uniforms: {} },
        uniforms,
      ),
    ).toThrow(/color_fragment/);
  });

  it('fits UV0 to the laptop screen: upright, once across, top at v = 0', async () => {
    const { fitScreenUv } = await import('./lightmapped');
    // The laptop's 42° ramp: rising toward −X... any direction; here it rises along +X.
    const a = (42 * Math.PI) / 180;
    const len = 9.1;
    const pts = [
      [0, 0, 0],
      [0, 0, -len],
      [len * Math.cos(a), len * Math.sin(a), -len],
      [len * Math.cos(a), len * Math.sin(a), 0],
    ];
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(pts.flat(), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    // A box-projected UV0 like the bake's, foreshortened and offset.
    geometry.setAttribute('uv', new Float32BufferAttribute([3, 4, 3, 4.4, 3.3, 4.4, 3.3, 4], 2));
    const mesh = new Mesh(geometry);
    mesh.position.set(55, 30.4, -41);
    expect(fitScreenUv(mesh)).toBe(true);
    const uv = geometry.getAttribute('uv');
    const at = (i: number): [number, number] => [uv.getX(i), uv.getY(i)];
    // The low (hinge) edge is the bottom, v = 1; the high edge the top, v = 0.
    expect(at(0)[1]).toBeCloseTo(1, 5);
    expect(at(1)[1]).toBeCloseTo(1, 5);
    expect(at(2)[1]).toBeCloseTo(0, 5);
    expect(at(3)[1]).toBeCloseTo(0, 5);
    // Seen from above the slope, u runs 0..1 across the width.
    expect([at(0)[0], at(1)[0]].sort()).toEqual([0, 1].map((v) => expect.closeTo(v, 5)));
    expect(at(0)[0]).toBeCloseTo(at(3)[0], 5);
    // A face-up screen still gets a frame.
    const flat = new BufferGeometry();
    flat.setAttribute(
      'position',
      new Float32BufferAttribute([0, 0, 0, 2, 0, 0, 2, 0, -1, 0, 0, -1], 3),
    );
    flat.setIndex([0, 1, 2, 0, 2, 3]);
    const flatMesh = new Mesh(flat);
    expect(fitScreenUv(flatMesh)).toBe(true);
    const fuv = flat.getAttribute('uv');
    expect(fuv.getX(1)).toBeCloseTo(1, 5);
    expect(fuv.getY(2)).toBeCloseTo(0, 5);
  });

  it('lights the screen as a picture and leaves the night-light a panel', async () => {
    const {
      applyArtScene,
      screenUniformsOf,
      SCREEN_GLOW,
      SCREEN_GLASS_ALBEDO,
      DEFAULT_PANEL_GLOW,
    } = await import('./lightmapped');
    const root = new Group();
    for (const slot of ['emissive-screen', 'emissive-nightlight']) {
      root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: slot })));
    }
    const map = new DataTexture(new Uint8Array(4), 1, 1);
    const library = new Map<string, MeshStandardMaterial>();
    applyArtScene(root, {
      materialFor: (slot) => {
        let m = library.get(slot);
        if (!m) {
          m = new MeshStandardMaterial({ name: slot, map, color: 0xffd48a });
          library.set(slot, m);
        }
        return m;
      },
      lighting: {},
      exposure: 32,
      chunks: ShaderChunk,
    });
    const screen = library.get('emissive-screen')!;
    // The emission is the picture in the shader, not the material's emissive slots, so it
    // holds whenever the textures arrive.
    expect(screenUniformsOf(screen)?.utScreenGlow.value).toBe(SCREEN_GLOW);
    expect(screenUniformsOf(screen)?.utScreenGlass.value).toBe(SCREEN_GLASS_ALBEDO);
    expect(screen.customProgramCacheKey()).toContain('ut-screen-2');
    const shader = stockShader();
    screen.onBeforeCompile(shader as never, undefined as never);
    expect(shader.fragmentShader).toContain('utLightmapRange');
    expect(shader.fragmentShader).toContain('utScreenPixels');
    expect(shader.fragmentShader).toContain('ut-tiny: lit screen (P166)');
    // The screen mesh's UV0 now spans its face once.
    const screenMesh = root.children.find((c) => (c as Mesh).material === screen) as Mesh;
    const uv = screenMesh.geometry.getAttribute('uv');
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < uv.count; i++) {
      lo = Math.min(lo, uv.getX(i), uv.getY(i));
      hi = Math.max(hi, uv.getX(i), uv.getY(i));
    }
    expect(lo).toBeCloseTo(0, 5);
    expect(hi).toBeCloseTo(1, 5);
    // The night-light: unchanged, the panel glow of P115 at its tint.
    const night = library.get('emissive-nightlight')!;
    expect(night.emissiveIntensity).toBe(DEFAULT_PANEL_GLOW);
    expect(night.emissive.getHex()).toBe(0xffd48a);
    expect(screenUniformsOf(night)).toBeUndefined();
    expect(night.customProgramCacheKey()).not.toContain('ut-screen');
  });
});
