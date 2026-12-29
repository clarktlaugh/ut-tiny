import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { readFileSync } from 'node:fs';
import {
  DataTexture,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  ShaderChunk,
  ShaderLib,
  SRGBColorSpace,
  type IUniform,
  type Texture,
} from 'three';
import { MATERIAL_FAMILIES } from '../art/manifest';
import { KIDS_BEDROOM } from '../../maps/kids-bedroom';
import { KITCHEN } from '../../maps/kitchen';
import { HOME_THEATER } from '../../maps/home-theater';
import { placeholderColor } from '../scene/materials';
import { ArtMaterialLibrary, materialKey, parseMaterialKey } from './artMaterialLibrary';
import { applyDecalTexture, createDecalMaterial, isDecalMaterial } from './decalMaterial';
import { createPbrMaterial, pbrDetailLayer } from './createPbrMaterial';
import {
  DETAIL_FADE,
  DETAIL_HOOK_CHUNKS,
  MACRO_NORMAL_SAMPLE,
  MACRO_UV_CHUNKS,
  MACRO_UV_LINES,
  PACKED_NORMAL_FLAG,
  applyDetailHooks,
  detailLayerOf,
} from './detailShader';
import { ClampToEdgeWrapping, RepeatWrapping } from 'three';
import {
  configureArtTexture,
  isPackedNormalKtx2,
  ktx2KeyValues,
  type TextureKind,
  type TextureSource,
} from './ktx2';
import {
  FAMILY_PHYSICS,
  MATERIAL_OVERRIDES,
  MATERIAL_SETS,
  detailRepeats,
  knownFamily,
  macroRepeats,
  needsPhysical,
  resolveMaterialDef,
  tilingFor,
  uvGameMeters,
} from './materialDef';
import { neutralRoughness, noiseDetailNormal } from './procedural';
import { parseTextureIndex, sharedTextureUrl, type TextureIndex } from './textureIndex';

const ROOT = new URL('../../../', import.meta.url).pathname;

/** The committed P64 index, as the browser fetches it. */
const INDEX: TextureIndex = parseTextureIndex(
  JSON.parse(readFileSync(`${ROOT}public/maps/shared/textures/index.json`, 'utf8')),
);

/** A texture source that answers with DataTextures, or fails URLs matching `fail`. */
function fakeSource(fail: RegExp | null = null): TextureSource & {
  calls: string[];
  textures: Texture[];
} {
  const calls: string[] = [];
  const textures: Texture[] = [];
  return {
    calls,
    textures,
    async load(url: string, kind: TextureKind) {
      calls.push(url);
      await Promise.resolve();
      if (fail?.test(url)) throw new Error(`404 ${url}`);
      const tex = new DataTexture(new Uint8Array(4), 1, 1);
      tex.name = url;
      configureArtTexture(tex, kind, 4);
      if (kind === 'normal') tex.userData[PACKED_NORMAL_FLAG] = true;
      textures.push(tex);
      return tex;
    },
    dispose: vi.fn(),
  };
}

describe('material definitions', () => {
  it('resolves by family, with the exact id taking precedence', () => {
    const washer = resolveMaterialDef('enamel-washer', { index: INDEX });
    expect(washer.family).toBe('enamel');
    expect(washer.roughness).toEqual(FAMILY_PHYSICS.enamel!.roughness);
    expect(washer.clearcoat).toBe(1);
    expect(washer.set).toBe('painted-metal-004');

    const lid = resolveMaterialDef('enamel-lid', { index: INDEX });
    expect(lid.family).toBe('enamel');
    expect(lid.roughness).toEqual(MATERIAL_OVERRIDES['enamel-lid']!.roughness);
    expect(lid.clearcoat).toBe(1); // family fields the override does not name are kept
    expect(lid.set).toBe(washer.set);

    // A caller's override beats the built-in one, a manifest ref beats the index.
    const custom = resolveMaterialDef('enamel-lid', {
      index: INDEX,
      overrides: { 'enamel-lid': { roughness: [0.5, 0.5] } },
      ref: { set: 'metal-027', tiling: 12, detail: { set: 'detail/steel', tiling: 1 } },
    });
    expect(custom.roughness).toEqual([0.5, 0.5]);
    expect(custom.set).toBe('metal-027');
    expect(custom.tiling).toBe(12);
    expect(custom.detailSet).toBe('detail/steel');
    expect(custom.detailTiling).toBe(1);
  });

  it('has a physics row for every family in the contract, and a shared set for all but decal', () => {
    // M6 families (P95) whose CC0 set has not landed yet: each map's textures packet
    // (P101, P109, P118, P126, P134, P142, P150) adds the set and removes the family here.
    const awaitingSet = new Set(['felt', 'mirror']);
    for (const family of MATERIAL_FAMILIES) {
      expect(FAMILY_PHYSICS[family], family).toBeDefined();
      if (family === 'decal') {
        // P81: a decal's texture is its own file in the map's decal index, not a shared set.
        expect(INDEX.families[family]).toBeUndefined();
        expect(INDEX.detail[family]).toBeUndefined();
        continue;
      }
      if (awaitingSet.has(family)) {
        // Until its set lands the family resolves to the procedural fallback. Once the
        // set is in the index this fails, so the list above shrinks with each packet.
        expect(
          INDEX.families[family],
          `${family} set landed: drop it from awaitingSet`,
        ).toBeUndefined();
        expect(resolveMaterialDef(`${family}-test`, { index: INDEX }).set).toBeNull();
        continue;
      }
      expect(INDEX.families[family], `${family} set`).toBeDefined();
      expect(INDEX.detail[family], `${family} detail`).toBeDefined();
    }
  });

  it('falls back to a texture-less placeholder for an unknown family or no index', () => {
    const odd = resolveMaterialDef('unobtainium-plate', { index: INDEX });
    expect(odd.set).toBeNull();
    expect(odd.detailSet).toBeNull();
    expect(odd.color).toBe(placeholderColor('unobtainium-plate'));
    const noIndex = resolveMaterialDef('wood-shelf', { index: null });
    expect(noIndex.set).toBeNull();
    expect(noIndex.family).toBe('wood');
    expect(noIndex.tiling).toBe(40);
    // A ref naming a set the index does not have is dropped, not trusted.
    const ghost = resolveMaterialDef('wood-shelf', {
      index: INDEX,
      ref: { set: 'nope', tiling: 5 },
    });
    expect(ghost.set).toBeNull();
  });

  it('tiles in real meters × scale: a 0.6 m tile at 40 repeats every 24 m', () => {
    expect(tilingFor(0.6, 40)).toBe(24);
    expect(tilingFor(0.6)).toBe(24);
    const floor = resolveMaterialDef('floor-concrete', { index: INDEX });
    expect(INDEX.sets[floor.set!]!.tileMeters).toBe(0.6);
    expect(floor.tiling).toBe(24);
    // UV0 is one unit per real meter (P169): 40 / 24 macro repeats, 40 / detailTiling detail.
    expect(uvGameMeters(floor)).toBe(40);
    expect(macroRepeats(floor)).toBeCloseTo(40 / 24);
    expect(detailRepeats(floor)).toBeCloseTo(40 / FAMILY_PHYSICS.floor!.detailTiling);
    const sixty = resolveMaterialDef('floor-concrete', { index: INDEX, scale: 60 });
    expect(sixty.tiling).toBe(36);
    expect(macroRepeats(sixty)).toBeCloseTo(60 / 36);
  });

  it('keeps a shell tile grid at one set repeat per cell, whatever the set or manifest say', () => {
    // The laundry's 12-inch vinyl (`laundry_shell.py` TILES) and the kitchen's 0.5 m tiles.
    for (const [id, cell] of [
      ['floor-vinyl', 0.3048],
      ['floor-grout', 0.3048],
      ['tile-floor', 0.5],
      ['tile-grout', 0.5],
    ] as const) {
      const def = resolveMaterialDef(id, {
        index: INDEX,
        ref: { set: INDEX.families[knownFamily(id)!]!, tiling: 24 },
      });
      expect(def.tiling, id).toBeCloseTo(cell * 40);
      expect(uvGameMeters(def), id).toBeCloseTo(cell * 40);
      expect(macroRepeats(def), id).toBeCloseTo(1);
    }
    // The kitchen's backsplash is box-projected like any prop: per real meter.
    expect(macroRepeats(resolveMaterialDef('tile-backsplash', { index: INDEX }))).toBeCloseTo(
      40 / 12,
    );
  });

  it('gives the towel its loop-pile set and detail; the other fabrics keep the weave (P90)', () => {
    const towel = resolveMaterialDef('fabric-towel', { index: INDEX });
    expect(MATERIAL_SETS['fabric-towel']!.set).toBe('fabric-020');
    expect(towel.set).toBe('fabric-020');
    expect(towel.detailSet).toBe('detail/towel');
    expect(INDEX.detail.towel).toBeDefined();
    expect(towel.tiling).toBeCloseTo(INDEX.sets['fabric-020']!.tileMeters * 40);
    expect(towel.detailTiling).toBe(9.33);
    // Loops about 1.5 mm across real: the set holds about 100 loop columns per repeat.
    expect(towel.tiling / 100).toBeLessThan(0.1);
    for (const id of ['fabric-shirt', 'fabric-sock', 'fabric-clothes']) {
      const def = resolveMaterialDef(id, { index: INDEX });
      expect(def.set, id).toBe(INDEX.families.fabric);
      expect(def.detailSet, id).toBe('detail/fabric');
    }
    // A manifest reference still wins, and without the set in the index the family set is used.
    const ref = { set: 'fabric-087', tiling: 12, detail: { set: 'detail/fabric', tiling: 1.2 } };
    expect(resolveMaterialDef('fabric-towel', { index: INDEX, ref }).set).toBe('fabric-087');
    const bare = { ...INDEX, sets: { ...INDEX.sets } };
    delete bare.sets['fabric-020'];
    const fallback = resolveMaterialDef('fabric-towel', { index: bare });
    expect(fallback.set).toBe(INDEX.families.fabric);
    expect(fallback.detailSet).toBe('detail/fabric');
  });

  it('keeps the towel albedo out of the clip: recolor gain over a dark scan', () => {
    // Fabric020's mean linear luminance is 0.041 and its 95th percentile 0.065
    // (measured from the 1k source when the set was packed): the recolor must not
    // saturate the loops (gain × p95 < 1) and must land a cream towel at 0.25 to 0.5.
    const towel = resolveMaterialDef('fabric-towel', { index: INDEX });
    expect(towel.tintMode).toBe('recolor');
    expect(towel.tintGain * 0.065).toBeLessThan(1);
    const tintLuma = (hex: number): number => {
      const lin = [16, 8, 0].map((s) => {
        const c = ((hex >> s) & 0xff) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
    };
    const albedo = 0.041 * towel.tintGain * tintLuma(towel.tint);
    expect(albedo).toBeGreaterThan(0.25);
    expect(albedo).toBeLessThan(0.5);
    expect(towel.sheen).toBeGreaterThan(0);
  });

  it('dresses the Kid’s Bedroom bed: a matte larger print, a black cover, grey fluff (P164)', () => {
    const lin = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const luma = (hex: number): number => {
      const [r, g, b] = [16, 8, 0].map((s) => lin(((hex >> s) & 0xff) / 255));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const duvet = resolveMaterialDef('fabric-duvet', { index: INDEX });
    const sheet = resolveMaterialDef('fabric-mattress', { index: INDEX });
    expect(duvet.sheen).toBeLessThanOrEqual(0.15);
    // The print tile is 2.5x the sheet's (`bed.py` PRINT_TILE: UV0 at 2.5 m a unit), the
    // weave cell the same.
    expect(duvet.detailTiling * 2.5).toBeCloseTo(sheet.detailTiling);
    const cover = resolveMaterialDef('fabric-dustcover', { index: INDEX });
    expect(cover.roughness).toEqual([1, 1]);
    expect(cover.sheen).toBe(0);
    // Fabric087's brightest texels (near 1) stay under a 0.02 albedo: no check at 5 m.
    expect(cover.tintGain * luma(cover.tint)).toBeLessThan(0.02);
    const bunny = resolveMaterialDef('fabric-dustbunny', { index: INDEX });
    expect(bunny.set).toBe('fabric-020');
    expect(bunny.detailSet).toBe('detail/towel');
    expect(bunny.sheen).toBeGreaterThan(0);
    expect(bunny.sheen).toBeLessThanOrEqual(0.5); // white sheen: a full one glints
    expect(bunny.roughness[0]).toBeGreaterThanOrEqual(0.95);
    expect(bunny.transmission).toBe(0);
    // Grey: no channel of the tint more than 10 % off the others, at a 0.15 to 0.35 albedo.
    const ch = [16, 8, 0].map((s) => (bunny.tint >> s) & 0xff);
    expect(Math.max(...ch) / Math.min(...ch)).toBeLessThan(1.1);
    expect(bunny.tintGain * 0.065).toBeLessThan(1);
    const albedo = 0.041 * bunny.tintGain * luma(bunny.tint);
    expect(albedo).toBeGreaterThan(0.15);
    expect(albedo).toBeLessThan(0.35);
  });

  it('flattens the enamel scan to white: every PaintedMetal004 texel clips to the tint (P91)', () => {
    const washer = resolveMaterialDef('enamel-washer', { index: INDEX });
    expect(washer.tintMode).toBe('recolor');
    // The scan's 1st percentile linear luminance is 0.212 (its red paint); chips are brighter.
    expect(0.212 * washer.tintGain).toBeGreaterThan(1);
    // A white tint, a touch cool so the 2700 K bulb leaves it white rather than beige.
    const r = (washer.tint >> 16) & 0xff;
    const b = washer.tint & 0xff;
    expect(Math.min(r, b)).toBeGreaterThan(0xe8);
    expect(b).toBeGreaterThanOrEqual(r);
    // Glossy and even under the clearcoat; the lid and door stay the glossiest.
    expect(washer.roughness[1] - washer.roughness[0]).toBeLessThanOrEqual(0.15);
    expect(washer.clearcoat).toBe(1);
    const lid = resolveMaterialDef('enamel-lid', { index: INDEX });
    expect(lid.roughness[0]).toBeLessThan(washer.roughness[0]);
  });

  it('picks the physical model for enamel and fabric but not wood or glass', () => {
    expect(needsPhysical(resolveMaterialDef('enamel-washer'))).toBe(true);
    expect(needsPhysical(resolveMaterialDef('fabric-towel'))).toBe(true);
    expect(needsPhysical(resolveMaterialDef('wood-shelf'))).toBe(false);
    // P86: glass and water blend instead of transmitting (no second opaque pass).
    expect(needsPhysical(resolveMaterialDef('glass-window'))).toBe(false);
  });

  it('gives no material transmission; glass and water blend, the bulb globe is opaque', () => {
    for (const family of Object.keys(FAMILY_PHYSICS)) {
      expect(FAMILY_PHYSICS[family]!.transmission, family).toBe(0);
    }
    for (const id of ['glass-bulb', 'glass-display', 'glass-lens', 'glass-window', 'water-tub']) {
      expect(resolveMaterialDef(id).transmission, id).toBe(0);
    }
    expect(resolveMaterialDef('glass-window').opacity).toBeLessThan(0.5);
    expect(resolveMaterialDef('water-tub').opacity).toBeLessThan(1);
    expect(resolveMaterialDef('glass-bulb').opacity).toBe(1);
    expect(resolveMaterialDef('wood-shelf').opacity).toBe(1);
  });
});

describe("Kid's Bedroom materials (P101)", () => {
  const ids = [...new Set(KIDS_BEDROOM.brushes.map((b) => b.material).filter(Boolean))] as string[];

  it('resolves every id the map names to a shared set and a detail pair', () => {
    expect(ids.length).toBeGreaterThan(30);
    for (const id of ids) {
      const def = resolveMaterialDef(id, { index: INDEX });
      expect(def.set, id).not.toBeNull();
      expect(INDEX.sets[def.set as string], id).toBeDefined();
      expect(def.detailSet, id).not.toBeNull();
      expect(def.tiling, id).toBeGreaterThan(0);
    }
  });

  it('draws the new families from their own scans', () => {
    expect(resolveMaterialDef('carpet-floor', { index: INDEX }).set).toBe('carpet-012');
    expect(resolveMaterialDef('foam-block', { index: INDEX }).set).toBe('styrofoam-004');
    expect(resolveMaterialDef('laminate-desk', { index: INDEX }).set).toBe('wood-floor-064');
    expect(resolveMaterialDef('emissive-screen', { index: INDEX }).set).toBe('screen-desktop');
    expect(resolveMaterialDef('emissive-nightlight', { index: INDEX }).set).toBe('emissive-panel');
  });

  it('recolors a dark scan with a gain that keeps the albedo under the clamp', () => {
    for (const id of ['carpet-floor', 'carpet-rug', 'laminate-desk', 'laminate-shelf']) {
      const def = resolveMaterialDef(id, { index: INDEX });
      expect(def.tintMode, id).toBe('recolor');
      expect(def.tintGain, id).toBeGreaterThan(1);
    }
  });
});

describe("Kid's Bedroom detail at 0.5 m (P163)", () => {
  const bedroomManifest = JSON.parse(
    readFileSync(`${ROOT}public/maps/bedroom/art.json`, 'utf8'),
  ) as {
    materials: Record<
      string,
      { set: string; tiling: number; detail?: { set: string; tiling: number } }
    >;
  };
  const laundryManifest = JSON.parse(
    readFileSync(`${ROOT}public/maps/laundry/art.json`, 'utf8'),
  ) as typeof bedroomManifest;
  // UV0 of every exported prop is one unit per real meter (40 game m), so a detail
  // repeat is `detailTiling` game meters (P169) and its 512 texels cover that. The duvet's
  // UV0 runs at 2.5 real meters a unit (`bed.py` PRINT_TILE).
  const uvMeters: Record<string, number> = { 'fabric-duvet': 2.5 };
  const repeatGameMeters = (id: string): number =>
    resolveMaterialDef(id, { index: INDEX }).detailTiling * (uvMeters[id] ?? 1);

  it('gives the bedroom pine, laminate and bedding a detail pair packed for 0.5 m', () => {
    for (const id of ['wood-headboard', 'wood-chest', 'wood-block', 'wood-bedframe']) {
      expect(resolveMaterialDef(id, { index: INDEX }).detailSet, id).toBe('detail/pine');
    }
    for (const id of ['laminate-shelf', 'laminate-desk']) {
      expect(resolveMaterialDef(id, { index: INDEX }).detailSet, id).toBe('detail/melamine');
    }
    expect(INDEX.detail.pine).toBeDefined();
    expect(INDEX.detail.melamine).toBeDefined();
    // A visible feature per 2 mm real (0.08 game m): pine grain and the print sit 1 to 10
    // texels apart, the weave has 32 cells a repeat (1.6 mm at the bedding's 2 m).
    for (const id of ['wood-headboard', 'laminate-shelf']) {
      expect((repeatGameMeters(id) / 512) * 10, id).toBeLessThan(0.08);
    }
    for (const id of ['fabric-duvet', 'fabric-pillow']) {
      expect(resolveMaterialDef(id, { index: INDEX }).detailSet, id).toBe('detail/fabric');
      expect(repeatGameMeters(id) / 32, id).toBeLessThan(0.08);
    }
  });

  it('leaves the laundry and kitchen wood on the family pair', () => {
    for (const id of ['wood-door', 'wood-trim', 'wood-table', 'wood-shelf', 'wood-cabinet']) {
      expect(resolveMaterialDef(id, { index: INDEX }).detailSet, id).toBe('detail/wood');
    }
    expect(resolveMaterialDef('fabric-sheet', { index: INDEX }).detailTiling).toBe(
      FAMILY_PHYSICS.fabric!.detailTiling,
    );
  });

  it('keeps the carpet pile under the clamp with a mean albedo of a light carpet', () => {
    // Carpet012 after the pack's contrast compression (`albedoContrast` 0.6): mean 0.050,
    // p99 0.125 linear luminance (measured from the 1k source).
    const def = resolveMaterialDef('carpet-floor', { index: INDEX });
    const lin = [16, 8, 0].map((sh) => {
      const c = ((def.tint >> sh) & 0xff) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    expect(0.125 * def.tintGain * Math.max(...lin)).toBeLessThan(1);
    const luma = 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
    expect(0.05 * def.tintGain * luma).toBeGreaterThan(0.12);
  });

  it.each([
    ['bedroom', bedroomManifest],
    ['laundry', laundryManifest],
  ] as const)('%s manifest refs are what the packer derives from the rows', (_map, manifest) => {
    for (const [id, ref] of Object.entries(manifest.materials)) {
      const def = resolveMaterialDef(id, { index: INDEX });
      expect(ref.set, id).toBe(def.set);
      expect(ref.detail?.set, id).toBe(def.detailSet ?? undefined);
      expect(ref.detail?.tiling, id).toBeCloseTo(def.detailTiling, 4);
    }
  });
});

describe('Kitchen materials (P109)', () => {
  const ids = [...new Set(KITCHEN.brushes.map((b) => b.material).filter(Boolean))] as string[];

  it('resolves every id the map names to a shared set and a detail pair', () => {
    expect(ids.length).toBeGreaterThan(30);
    for (const id of ids) {
      const def = resolveMaterialDef(id, { index: INDEX });
      expect(def.set, id).not.toBeNull();
      expect(INDEX.sets[def.set as string], id).toBeDefined();
      expect(def.detailSet, id).not.toBeNull();
      expect(def.tiling, id).toBeGreaterThan(0);
    }
  });

  it('draws stone and food from their own scans', () => {
    expect(resolveMaterialDef('stone-counter', { index: INDEX }).set).toBe('granite-002-a');
    expect(resolveMaterialDef('stone-sill', { index: INDEX }).set).toBe('granite-002-a');
    for (const id of ['food-orange', 'food-kibble', 'food-egg', 'food-juice']) {
      expect(resolveMaterialDef(id, { index: INDEX }).set, id).toBe('pizza-002');
    }
  });

  it('recolors the food scan with a gain that keeps the albedo under the clamp', () => {
    for (const id of ['food-orange', 'food-kibble', 'food-egg', 'food-juice']) {
      const def = resolveMaterialDef(id, { index: INDEX });
      expect(def.tintMode, id).toBe('recolor');
      expect(def.tintGain, id).toBeGreaterThan(1);
      // Mean luminance 0.29 times the gain stays well under 1.
      expect(0.29 * def.tintGain, id).toBeLessThan(0.8);
    }
  });
});

describe('Home Theater materials (P118)', () => {
  const ids = [...new Set(HOME_THEATER.brushes.map((b) => b.material).filter(Boolean))] as string[];

  it('resolves every id the map names to a shared set and a detail pair', () => {
    expect(ids.length).toBeGreaterThan(10);
    for (const id of ids) {
      const def = resolveMaterialDef(id, { index: INDEX });
      expect(def.set, id).not.toBeNull();
      expect(INDEX.sets[def.set as string], id).toBeDefined();
      expect(def.detailSet, id).not.toBeNull();
      expect(def.tiling, id).toBeGreaterThan(0);
    }
  });

  it('draws the couch from the leather scan, recolored under the clamp', () => {
    for (const id of ['leather-couch', 'leather-cushion']) {
      const def = resolveMaterialDef(id, { index: INDEX });
      expect(def.set, id).toBe('leather-028');
      expect(def.detailSet, id).toBe('detail/leather');
      expect(def.tintMode, id).toBe('recolor');
      // Leather028's linear mean is 0.05: the gain lands the albedo under 0.5.
      expect(0.09 * def.tintGain, id).toBeLessThan(0.6);
    }
  });

  it('has a row for every prop id in the theater families', () => {
    for (const id of [
      'fabric-grille',
      'fabric-throw',
      'wood-console',
      'emissive-display',
      'plastic-remote',
      'metal-receiver',
      'food-popcorn',
    ]) {
      expect(MATERIAL_OVERRIDES[id], id).toBeDefined();
    }
  });
});

describe('detail shader hooks', () => {
  it('replaces named chunks that three.js still ships', () => {
    for (const name of DETAIL_HOOK_CHUNKS) {
      expect((ShaderChunk as Record<string, string>)[name], name).toBeTypeOf('string');
      expect(ShaderLib.physical.fragmentShader).toContain(`#include <${name}>`);
    }
    // The two lines we edit inside the roughness and metalness chunks.
    expect(ShaderChunk.roughnessmap_fragment).toContain('roughnessFactor *= texelRoughness.g;');
    expect(ShaderChunk.metalnessmap_fragment).toContain('metalnessFactor *= texelMetalness.b;');
    expect(ShaderChunk.normal_fragment_maps).toContain(MACRO_NORMAL_SAMPLE);
    for (const name of MACRO_UV_CHUNKS) {
      expect(ShaderLib.physical.vertexShader).toContain(`#include <${name}>`);
      expect(ShaderLib.standard.vertexShader).toContain(`#include <${name}>`);
    }
    for (const line of MACRO_UV_LINES) expect(ShaderChunk.uv_vertex).toContain(line);
  });

  it('writes the detail layer into the physical fragment shader', () => {
    const material = createPbrMaterial(resolveMaterialDef('fabric-towel', { index: INDEX }), {
      detailNormal: noiseDetailNormal(8),
      detailRough: neutralRoughness(),
    });
    const layer = detailLayerOf(material)!;
    const shader = {
      vertexShader: ShaderLib.physical.vertexShader,
      fragmentShader: ShaderLib.physical.fragmentShader,
      uniforms: {} as Record<string, IUniform>,
    };
    applyDetailHooks(shader, layer.uniforms);
    const frag = shader.fragmentShader;
    for (const name of DETAIL_HOOK_CHUNKS) expect(frag).not.toContain(`#include <${name}>`);
    expect(frag).toContain('uniform sampler2D utDetailNormalMap;');
    expect(frag).toContain('utDetailFrame( - vViewPosition, normal, utUv )');
    expect(frag).toContain('mix( utRoughnessRange.x, utRoughnessRange.y, texelRoughness.g )');
    expect(frag).toContain('mix( utMetalnessRange.x, utMetalnessRange.y, texelMetalness.b )');
    expect(frag).not.toContain('roughnessFactor *= texelRoughness.g;');
    expect(frag).toContain('smoothstep( utDetailFade.x, utDetailFade.y, d )');
    // Both normal maps go through the packed/unpacked reader; the plain three.js read is gone.
    expect(frag).not.toContain(MACRO_NORMAL_SAMPLE);
    expect(frag).toContain(
      'utUnpackNormal( texture2D( normalMap, vNormalMapUv ), utMacroNormalPacked )',
    );
    expect(frag).toContain(
      'utUnpackNormal( texture2D( utDetailNormalMap, utUv ), utDetailNormalPacked )',
    );
    expect(layer.uniforms.utMacroNormalPacked.value).toBe(0);
    expect(layer.uniforms.utDetailNormalPacked.value).toBe(0); // the noise map is plain RGB
    expect(shader.uniforms.utDetailStrength).toBe(layer.uniforms.utDetailStrength);
    expect(layer.uniforms.utDetailFade.value.x).toBe(DETAIL_FADE.near);
    expect(layer.uniforms.utDetailFade.value.y).toBe(DETAIL_FADE.far);
    // P90: the towel draws its own loop-pile set (`MATERIAL_SETS`), not the family's weave.
    expect(layer.uniforms.utDetailRepeats.value).toBeCloseTo(
      40 / MATERIAL_OVERRIDES['fabric-towel']!.detailTiling!,
    );
    // UV0 per real meter: the 0.15 m loop set repeats 40 / 6 times a unit.
    expect(layer.uniforms.utMacroRepeats.value).toBeCloseTo(
      40 / (INDEX.sets['fabric-020']!.tileMeters * 40),
    );
    const vert = shader.vertexShader;
    for (const name of MACRO_UV_CHUNKS) expect(vert).not.toContain(`#include <${name}>`);
    expect(vert).toContain('uniform float utMacroRepeats;');
    for (const v of ['vMapUv', 'vAoMapUv', 'vNormalMapUv', 'vRoughnessMapUv', 'vMetalnessMapUv']) {
      expect(vert, v).toMatch(
        new RegExp(`${v} = \\( \\w+ \\* vec3\\( \\w+_UV \\* utMacroRepeats, 1 \\)`),
      );
    }
    // The lightmap reads UV1 unscaled, and the detail layer's vUv stays raw UV0.
    expect(vert).toContain('vLightMapUv = ( lightMapTransform * vec3( LIGHTMAP_UV, 1 ) ).xy;');
    expect(vert).toContain('vUv = vec3( uv, 1 ).xy;');
    expect(material.defines).toMatchObject({ USE_UV: '' });
    expect(material.customProgramCacheKey()).toMatch(/^ut-detail-/);
  });

  it('builds a physical material with sheen for fabric and a standard one for wood', () => {
    const detail = { detailNormal: noiseDetailNormal(8), detailRough: neutralRoughness() };
    const towel = createPbrMaterial(resolveMaterialDef('fabric-towel'), detail);
    expect(towel).toBeInstanceOf(MeshPhysicalMaterial);
    expect((towel as MeshPhysicalMaterial).sheen).toBeGreaterThan(0);
    expect((towel as MeshPhysicalMaterial).sheenColor.getHex()).toBe(0xffffff);
    const shelf = createPbrMaterial(resolveMaterialDef('wood-shelf'), detail);
    expect(shelf).toBeInstanceOf(MeshStandardMaterial);
    expect(shelf).not.toBeInstanceOf(MeshPhysicalMaterial);
    expect(shelf.roughness).toBeCloseTo((0.35 + 0.8) / 2);
    const washer = createPbrMaterial(resolveMaterialDef('enamel-washer'), detail);
    expect((washer as MeshPhysicalMaterial).clearcoat).toBe(1);
    const glass = createPbrMaterial(resolveMaterialDef('glass-window'), detail);
    expect(glass.transparent).toBe(true);
    expect(glass.depthWrite).toBe(false);
    expect(glass.opacity).toBeCloseTo(resolveMaterialDef('glass-window').opacity);
    expect(shelf.transparent).toBe(false);
    expect(shelf.depthWrite).toBe(true);
    const on = pbrDetailLayer(towel);
    expect(on.enabled).toBe(true);
    on.setEnabled(false);
    expect(on.uniforms.utDetailOn.value).toBe(0);
  });
});

describe('ArtMaterialLibrary', () => {
  it('loads the shared set and detail maps, sharing textures across a family', async () => {
    const source = fakeSource();
    const warn = vi.fn();
    const lib = new ArtMaterialLibrary({ textures: source, index: INDEX, warn });
    const washer = lib.get('enamel-washer');
    const lid = lib.get('enamel-lid');
    expect(lib.isFallback('enamel-washer')).toBe(true); // before the textures arrive
    expect(washer.map).toBeNull();
    await lib.ready();
    expect(lib.isFallback('enamel-washer')).toBe(false);
    expect(lib.isDetailFallback('enamel-washer')).toBe(false);
    expect(washer.map?.name).toBe(sharedTextureUrl('painted-metal-004/albedo.ktx2'));
    expect(washer.map?.colorSpace).toBe(SRGBColorSpace);
    expect(washer.normalMap?.colorSpace).toBe(NoColorSpace);
    expect(washer.roughnessMap).toBe(washer.metalnessMap);
    expect(washer.aoMap).toBe(washer.roughnessMap);
    // The KTX2 normals are two-channel; the shader is told so for both layers.
    expect(pbrDetailLayer(washer).uniforms.utMacroNormalPacked.value).toBe(1);
    expect(pbrDetailLayer(washer).uniforms.utDetailNormalPacked.value).toBe(1);
    // Same family: the set and the detail maps are loaded once and shared.
    expect(lid.map).toBe(washer.map);
    expect(pbrDetailLayer(lid).uniforms.utDetailNormalMap.value).toBe(
      pbrDetailLayer(washer).uniforms.utDetailNormalMap.value,
    );
    expect(source.calls).toHaveLength(5); // albedo, normal, orm, detail normal, detail rough
    expect(lib.textureCount).toBe(5 + 2);
    expect(warn).not.toHaveBeenCalled();
    expect(lib.get('enamel-washer')).toBe(washer); // cached
    expect(lib.size).toBe(2);
  });

  it('falls back to the procedural material when the set is missing or fails', async () => {
    const source = fakeSource(/wood-099/);
    const warn = vi.fn();
    const lib = new ArtMaterialLibrary({ textures: source, index: INDEX, warn });
    const shelf = await lib.load('wood-shelf');
    expect(lib.isFallback('wood-shelf')).toBe(true);
    expect(shelf.map).toBeNull();
    expect(shelf.color.getHex()).toBe(placeholderColor('wood-shelf'));
    // The family's detail maps still loaded; the noise is the fallback only for them.
    expect(lib.isDetailFallback('wood-shelf')).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('wood-shelf');
    // A second id of the family warns about itself, not twice about the first.
    await lib.load('wood-table');
    expect(warn).toHaveBeenCalledTimes(2);

    // No index at all: everything is the fallback, nothing is fetched.
    const dark = new ArtMaterialLibrary({ textures: fakeSource(), index: null, warn: vi.fn() });
    const m = await dark.load('tile-6x6-white');
    expect(dark.isFallback('tile-6x6-white')).toBe(true);
    expect(dark.isDetailFallback('tile-6x6-white')).toBe(true);
    expect(m.color.getHex()).toBe(placeholderColor('tile-6x6-white'));
    expect(pbrDetailLayer(m).uniforms.utDetailNormalMap.value.name).toBe('ut-noise-detail-normal');
  });

  it('turns the detail layer on and off for every material', async () => {
    const lib = new ArtMaterialLibrary({ textures: fakeSource(), index: INDEX, warn: vi.fn() });
    const a = lib.get('fabric-towel');
    lib.setDetailEnabled(false);
    const b = lib.get('steel-drain'); // created after the switch
    expect(pbrDetailLayer(a).enabled).toBe(false);
    expect(pbrDetailLayer(b).enabled).toBe(false);
    lib.setDetailEnabled(true);
    expect(pbrDetailLayer(a).enabled).toBe(true);
    expect(pbrDetailLayer(b).enabled).toBe(true);
  });

  it('dispose releases every material and texture', async () => {
    const source = fakeSource();
    const lib = new ArtMaterialLibrary({ textures: source, index: INDEX, warn: vi.fn() });
    const ids = ['floor-concrete', 'enamel-washer', 'fabric-towel', 'steel-drain'];
    const materials = ids.map((id) => lib.get(id));
    await lib.ready();
    const disposedMaterials = vi.fn();
    for (const m of materials) m.addEventListener('dispose', disposedMaterials);
    const disposedTextures = vi.fn();
    // Every loaded file plus the library's own noise detail normal and neutral roughness.
    const noise = pbrDetailLayer(lib.get('tile-6x6-white')).uniforms.utDetailNormalMap.value;
    const neutral = pbrDetailLayer(lib.get('tile-6x6-white')).uniforms.utDetailRoughMap.value;
    expect(noise.name).toBe('ut-noise-detail-normal');
    expect(neutral.name).toBe('ut-neutral-roughness');
    const owned = [...source.textures, noise, neutral];
    for (const t of owned) t.addEventListener('dispose', disposedTextures);
    expect(lib.textureCount).toBe(owned.length);
    lib.dispose();
    expect(disposedMaterials).toHaveBeenCalledTimes(ids.length);
    expect(disposedTextures).toHaveBeenCalledTimes(owned.length);
    expect(source.dispose).toHaveBeenCalledTimes(1);
    expect(lib.size).toBe(0);
    expect(() => lib.get('wood-shelf')).toThrow(/disposed/);
  });

  it('disposes textures that finish loading after dispose', async () => {
    const releases: ((t: Texture) => void)[] = [];
    const onDispose = vi.fn();
    const source: TextureSource = {
      load: () => new Promise<Texture>((resolve) => releases.push(resolve)),
      dispose: vi.fn(),
    };
    const lib = new ArtMaterialLibrary({ textures: source, index: INDEX, warn: vi.fn() });
    const pending = lib.load('paper-label');
    expect(releases).toHaveLength(5); // albedo, normal, orm, detail normal, detail rough
    lib.dispose();
    for (const release of releases) {
      const late = new DataTexture(new Uint8Array(4), 1, 1);
      late.addEventListener('dispose', onDispose);
      release(late);
    }
    await pending;
    expect(onDispose).toHaveBeenCalledTimes(5);
  });
});

describe('KTX2 metadata', () => {
  const file = (rel: string): ArrayBuffer => {
    const buf = readFileSync(`${ROOT}public/maps/shared/textures/${rel}`) as Uint8Array;
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  };

  it('reads the writer parameters of the committed files', () => {
    const kv = ktx2KeyValues(file('fabric-087/albedo.ktx2'));
    expect(kv.get('KTXwriter')).toMatch(/^toktx/);
    expect(kv.get('KTXwriterScParams')).toContain('--encode etc1s');
    expect(ktx2KeyValues(new ArrayBuffer(16)).size).toBe(0);
  });

  it('flags every shared normal map as packed and nothing else', () => {
    for (const [name, set] of Object.entries(INDEX.sets)) {
      expect(isPackedNormalKtx2(file(set.files.normal)), `${name} normal`).toBe(true);
      expect(isPackedNormalKtx2(file(set.files.albedo)), `${name} albedo`).toBe(false);
      expect(isPackedNormalKtx2(file(set.files.orm)), `${name} orm`).toBe(false);
    }
    for (const [family, detail] of Object.entries(INDEX.detail)) {
      expect(isPackedNormalKtx2(file(detail.normal)), `${family} detail normal`).toBe(true);
      expect(isPackedNormalKtx2(file(detail.rough)), `${family} detail rough`).toBe(false);
    }
  });
});

describe('decal materials (P81)', () => {
  const DECALS = new Map([
    [
      'decal-label-detergent',
      {
        name: 'label-detergent',
        material: 'decal-label-detergent',
        file: 'label-detergent.ktx2',
        url: '/maps/laundry/decals/label-detergent.ktx2',
        kind: 'label' as const,
        roughness: 0.45,
        size: { w: 0.124, h: 0.186 },
        pixels: { w: 256, h: 512 },
      },
    ],
  ]);

  it('builds an alpha-blended, depth-read-only, polygon-offset material with the index roughness', () => {
    const def = resolveMaterialDef('decal-label-detergent');
    expect(def.family).toBe('decal');
    expect(def.set).toBeNull();
    const material = createDecalMaterial(def, { roughness: 0.45 });
    expect(material).toBeInstanceOf(MeshStandardMaterial);
    expect(material).not.toBeInstanceOf(MeshPhysicalMaterial);
    expect(material.name).toBe('decal-label-detergent');
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.depthTest).toBe(true);
    expect(material.polygonOffset).toBe(true);
    expect(material.polygonOffsetFactor).toBe(-1);
    expect(material.polygonOffsetUnits).toBe(-4);
    expect(material.roughness).toBe(0.45);
    expect(material.metalness).toBe(0);
    expect(material.color.getHex()).toBe(0xffffff);
    expect(material.visible).toBe(false); // hidden until its texture is in
    expect(detailLayerOf(material)).toBeUndefined(); // no detail layer on a decal
    expect(isDecalMaterial(material)).toBe(true);
    expect(isDecalMaterial(new MeshStandardMaterial())).toBe(false);
    const texture = new DataTexture(new Uint8Array(4), 1, 1);
    applyDecalTexture(material, texture);
    expect(material.map).toBe(texture);
    expect(material.visible).toBe(true);
    // Without an index entry the roughness is the family's middle.
    const orphan = createDecalMaterial(def, null);
    expect(orphan.roughness).toBeCloseTo(
      (FAMILY_PHYSICS.decal!.roughness[0] + FAMILY_PHYSICS.decal!.roughness[1]) / 2,
    );
  });

  it('clamps and reads sRGB for the decal texture kind', () => {
    const decal = new DataTexture(new Uint8Array(4), 1, 1);
    configureArtTexture(decal, 'decal', 8);
    expect(decal.wrapS).toBe(ClampToEdgeWrapping);
    expect(decal.wrapT).toBe(ClampToEdgeWrapping);
    expect(decal.colorSpace).toBe(SRGBColorSpace);
    expect(decal.anisotropy).toBe(8);
    const albedo = new DataTexture(new Uint8Array(4), 1, 1);
    configureArtTexture(albedo, 'srgb', 8);
    expect(albedo.wrapS).toBe(RepeatWrapping);
  });

  it('is textured by the library from the decal index, hidden when the index lacks the slot or the file fails', async () => {
    const source = fakeSource(/wear-scuffs/);
    const warn = vi.fn();
    const decals = new Map(DECALS);
    decals.set('decal-wear-scuffs', {
      ...DECALS.get('decal-label-detergent')!,
      name: 'wear-scuffs',
      material: 'decal-wear-scuffs',
      file: 'wear-scuffs.ktx2',
      url: '/maps/laundry/decals/wear-scuffs.ktx2',
      roughness: 0.7,
    });
    const lib = new ArtMaterialLibrary({ textures: source, index: INDEX, decals, warn });
    const label = lib.get('decal-label-detergent', 'probe');
    const scuffs = lib.get('decal-wear-scuffs', 'probe');
    const orphan = lib.get('decal-print-outlet', 'probe');
    expect(lib.isDecal('decal-label-detergent')).toBe(true);
    expect(lib.isDecal('paper-label')).toBe(false);
    expect(label.visible).toBe(false);
    expect(label.roughness).toBe(0.45);
    expect(scuffs.roughness).toBe(0.7);
    await lib.ready();
    expect(label.visible).toBe(true);
    expect(label.map?.name).toBe('/maps/laundry/decals/label-detergent.ktx2');
    expect(label.map?.wrapS).toBe(ClampToEdgeWrapping);
    expect(label.map?.colorSpace).toBe(SRGBColorSpace);
    expect(lib.isFallback(materialKey('decal-label-detergent', 'probe'))).toBe(false);
    expect(scuffs.visible).toBe(false);
    expect(lib.isFallback(materialKey('decal-wear-scuffs', 'probe'))).toBe(true);
    expect(orphan.visible).toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0]![0])).toMatch(/decal-print-outlet.*not in the decal index/);
    expect(String(warn.mock.calls[1]![0])).toMatch(/decal-wear-scuffs.*failed.*hidden/);
    expect(source.calls).toEqual([
      '/maps/laundry/decals/label-detergent.ktx2',
      '/maps/laundry/decals/wear-scuffs.ktx2',
    ]);
    // Toggling the detail layer skips decals (they have none) without throwing.
    lib.setDetailEnabled(false);
    lib.dispose();
    // Without an index at all every decal is hidden, with one warning each.
    const bare = new ArtMaterialLibrary({ textures: fakeSource(), index: INDEX, warn: vi.fn() });
    await bare.load(materialKey('decal-label-detergent', 'probe'));
    expect(bare.get('decal-label-detergent', 'probe').visible).toBe(false);
  });

  it('hands out a probe-lit variant per id that shares the textures with the static one', async () => {
    const source = fakeSource();
    const lib = new ArtMaterialLibrary({ textures: source, index: INDEX, warn: vi.fn() });
    const sock = lib.get('fabric-sock');
    const sockProbe = lib.get('fabric-sock', 'probe');
    expect(sockProbe).not.toBe(sock);
    expect(sockProbe.name).toBe('fabric-sock');
    expect(lib.get('fabric-sock', 'probe')).toBe(sockProbe);
    expect(lib.get('fabric-sock', 'static')).toBe(sock);
    expect(lib.ids.sort()).toEqual(['fabric-sock', 'fabric-sock@probe']);
    expect(parseMaterialKey('fabric-sock@probe')).toEqual({ id: 'fabric-sock', variant: 'probe' });
    expect(parseMaterialKey('fabric-sock')).toEqual({ id: 'fabric-sock', variant: 'static' });
    await lib.ready();
    expect(sockProbe.map).toBe(sock.map); // one load per URL
    expect(source.calls).toHaveLength(5);
    expect(lib.isFallback('fabric-sock@probe')).toBe(false);
    // Both carry the detail layer and the same tint.
    expect(pbrDetailLayer(sockProbe).uniforms.utTint.value).toEqual(
      pbrDetailLayer(sock).uniforms.utTint.value,
    );
    lib.setDetailEnabled(false);
    expect(pbrDetailLayer(sockProbe).enabled).toBe(false);
  });

  it('tints the P74 scatter ids: grey lint and dust, pale blue granules', () => {
    const lint = resolveMaterialDef('fabric-lint', { index: INDEX });
    expect(lint.tint).toBe(0xbdbfc6);
    expect(lint.tintMode).toBe('recolor');
    expect(lint.set).toBe(INDEX.families.fabric);
    const dust = resolveMaterialDef('fabric-dust', { index: INDEX });
    expect(dust.tint).toBe(0x9a958c);
    expect(dust.tintMode).toBe('recolor');
    const granule = resolveMaterialDef('plastic-granule', { index: INDEX });
    expect(granule.tint).toBe(0xa9d6e8);
    expect(granule.tintMode).toBe('recolor');
    expect(granule.set).toBe(INDEX.families.plastic);
    // The other scatter kinds keep the ids the clothes pile and the shelf already use.
    expect(resolveMaterialDef('fabric-sock', { index: INDEX }).tint).toBe(
      MATERIAL_OVERRIDES['fabric-sock']!.tint,
    );
    expect(resolveMaterialDef('wood-clothespin', { index: INDEX }).set).toBe(INDEX.families.wood);
  });
});

describe("Kid's Bedroom screen (P166)", () => {
  const linear = (hex: number): number[] =>
    [hex >> 16, (hex >> 8) & 0xff, hex & 0xff].map((c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });

  it('draws the generated desktop, a 1 k set with no family, for the screen only', () => {
    const set = INDEX.sets['screen-desktop'];
    expect(set).toBeDefined();
    expect(set!.size).toBe(1024);
    expect(set!.families).toEqual([]);
    expect(INDEX.families.emissive).toBe('emissive-panel');
    const screen = resolveMaterialDef('emissive-screen', { index: INDEX });
    expect(screen.set).toBe('screen-desktop');
    // The box-projected UV0 tile of the bake is unchanged (the renderer refits UV0).
    expect(screen.tiling).toBe(20);
    expect(screen.tint).toBe(0xffffff);
    // The night-light and the theater's receiver keep the plain panel and their tints.
    for (const [id, tint] of [
      ['emissive-nightlight', 0xffd48a],
      ['emissive-display', 0xffb347],
    ] as const) {
      const def = resolveMaterialDef(id, { index: INDEX });
      expect(def.set, id).toBe('emissive-panel');
      expect(def.tint, id).toBe(tint);
    }
  });

  it('frames the screen in a dark bezel', () => {
    const bezel = resolveMaterialDef('plastic-laptop', { index: INDEX });
    const [r, g, b] = linear(bezel.tint);
    // Plastic010's mean luminance 0.38 × gain 2 × the tint: a dark graphite, under 0.05.
    const albedo = 0.38 * bezel.tintGain * (0.2126 * r! + 0.7152 * g! + 0.0722 * b!);
    expect(albedo).toBeLessThan(0.05);
  });
});
