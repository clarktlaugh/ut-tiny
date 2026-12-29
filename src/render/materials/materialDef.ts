/**
 * Material definitions for the realistic art layer (P65, docs/ART.md section
 * 12, docs/DESIGN.md §8.3 "Realistic look pipeline").
 *
 * A `MaterialDef` says which shared texture set a `MaterialId` draws, how it
 * tiles in game meters, and the physical model of its family: roughness and
 * metalness ranges that the ORM texture is remapped into, clearcoat for
 * appliance enamel and gloss paint, sheen for fabric, alpha-blended opacity
 * for glass and water (P86: not transmission, which redraws every opaque
 * object into a transmission target each frame), and the tiling detail layer (`detailShader.ts`) that keeps a
 * surface crisp at 0.5 m when the macro texture covers tens of game meters.
 *
 * Resolution order (`resolveMaterialDef`): the exact id, then the family
 * (`docs/ART.md` section 4), then a flat placeholder. No three.js here, so the
 * tables and the tiling math run in plain vitest.
 */
import type { MaterialId } from '../../sim/types';
import { MATERIAL_FAMILIES, materialFamily, type ArtMaterialRef } from '../art/manifest';
import { placeholderColor } from '../scene/materials';
import type { TextureIndex } from './textureIndex';

/** `MapDef.scale` for every map so far: 1 m real = 40 m in game. */
export const DEFAULT_ART_SCALE = 40;

/** Inclusive `[min, max]`; a texture channel in 0..1 is remapped into it. */
export type Range = readonly [number, number];

/** Everything a family shares; an exact id may override any field. */
export interface MaterialPhysics {
  /** Roughness range the ORM green channel maps into (flat `mid` without a texture). */
  roughness: Range;
  /** Metalness range the ORM blue channel maps into; `[0, 0]` for dielectrics. */
  metalness: Range;
  /** `MeshPhysicalMaterial.clearcoat` (0 = none). */
  clearcoat: number;
  clearcoatRoughness: number;
  /** `MeshPhysicalMaterial.sheen` (0 = none); the sheen color is the albedo tint. */
  sheen: number;
  sheenRoughness: number;
  /**
   * `MeshPhysicalMaterial.transmission` (0 = opaque). No family uses it since
   * P86: any visible transmissive material makes three.js draw every opaque
   * object a second time into a transmission target, which doubled the laundry
   * room's draw calls and triangles for a few panes of glass. Glass and water
   * use `opacity` instead.
   */
  transmission: number;
  /**
   * Alpha-blended opacity (1 = opaque). Below 1 the material is drawn
   * transparent without depth writes; its specular and environment reflection
   * fade with it, so keep glass high enough to read as a surface.
   */
  opacity: number;
  /** Index of refraction, used with transmission. */
  ior: number;
  /** Volume thickness (game meters) for the transmission's absorption. */
  thickness: number;
  /** Default detail tiling, game meters per repeat of the detail maps. */
  detailTiling: number;
  /** Strength of the detail normal at full fade (0..1+). */
  detailStrength: number;
  /** How much the detail roughness map moves roughness (± this × 0.5). */
  detailRoughness: number;
  /**
   * How much the detail roughness map darkens the albedo where it is rough (and
   * lightens it where smooth, so the mean is kept): ± this at full fade. P89: the
   * lightmap and the probes ignore the shading normal, so on a smooth family lit
   * only by the bake the detail normal is nearly invisible at 0.5 m; dust, cracks
   * and streaks in the albedo are not. 0 = off.
   */
  detailAlbedo: number;
  /**
   * sRGB color applied to the albedo: multiplied in (`multiply`), or, in
   * `recolor` mode, the albedo's luminance × `tintGain` × this color, which
   * turns one photo set into variants (a cream towel, a blue shirt, white
   * appliance enamel from a red painted-metal scan). White by default.
   */
  tint: number;
  tintMode: 'multiply' | 'recolor';
  /** Luminance gain in `recolor` mode (a dark source needs > 1); clamped to 1 in the shader. */
  tintGain: number;
  /**
   * Borrow another family's detail maps (`detail/<family>`), for a family whose
   * own P64 detail map does not read at 0.5 m (the tile sets' is a miniature grout grid).
   */
  detailFamily?: string;
}

/** A fully resolved material: textures and physics for one `MaterialId`. */
export interface MaterialDef extends MaterialPhysics {
  id: MaterialId;
  family: string;
  /**
   * Shared texture set under `/maps/shared/textures/`, or `null` when the
   * library should use the procedural fallback (flat `color` + noise detail).
   */
  set: string | null;
  /** Game meters per repeat of the macro set: real tile size × `MapDef.scale`. */
  tiling: number;
  /** Detail set name (`detail/<family>`), `null` for the procedural noise detail only. */
  detailSet: string | null;
  /** Flat sRGB color for the fallback and the tint base. */
  color: number;
}

const STANDARD: MaterialPhysics = {
  roughness: [0.5, 0.95],
  metalness: [0, 0],
  clearcoat: 0,
  clearcoatRoughness: 0,
  sheen: 0,
  sheenRoughness: 0.5,
  transmission: 0,
  opacity: 1,
  ior: 1.5,
  thickness: 0,
  detailTiling: 2.5,
  detailStrength: 0.5,
  detailRoughness: 0.25,
  detailAlbedo: 0,
  tint: 0xffffff,
  tintMode: 'multiply',
  tintGain: 1,
};

/**
 * The physical model per family (docs/ART.md section 4, "Physical model"
 * column). Detail tiling is in game meters: at 40× a 2.5 m repeat is 6 cm of
 * real surface, so grain and weave read at the 0.5 m acceptance distance and
 * the pattern never shows from across the room (the fade removes it anyway).
 */
export const FAMILY_PHYSICS: Readonly<Record<string, MaterialPhysics>> = {
  // The tile sets' own detail maps are high-passed grout grids; glaze grain instead (`glaze` is
  // Porcelain001's high-pass, the porcelain detail before P89 gave porcelain its crackle).
  floor: {
    ...STANDARD,
    roughness: [0.35, 0.8],
    detailTiling: 2.5,
    detailStrength: 0.5,
    detailFamily: 'glaze',
  },
  tile: {
    ...STANDARD,
    roughness: [0.15, 0.6],
    detailTiling: 2.5,
    detailStrength: 0.4,
    detailFamily: 'glaze',
  },
  concrete: { ...STANDARD, roughness: [0.6, 1.0], detailTiling: 3, detailStrength: 1.0 },
  wall: { ...STANDARD, roughness: [0.5, 0.95], detailTiling: 3, detailStrength: 0.7 },
  drywall: { ...STANDARD, roughness: [0.7, 1.0], detailTiling: 3, detailStrength: 0.7 },
  ceiling: { ...STANDARD, roughness: [0.6, 1.0], detailTiling: 3, detailStrength: 0.7 },
  // PaintedMetal004 is a red paint scan (P91): paint at linear luminance 0.21-0.25, chipped
  // bare metal 0.45-0.57. Gain 6 lifts even the 1st percentile (0.21) past the clip, so every
  // texel is the tint: factory enamel is one flat white, and the scan's chips and scratches
  // (P76's "grey smears" at gain 4) are gone from the albedo; its normal map keeps faint wear.
  // The cool tint keeps the cabinets white, not beige, under the 2700 K bulb. A narrow, low
  // roughness range keeps the chips from breaking up the clearcoat highlight.
  enamel: {
    ...STANDARD,
    roughness: [0.14, 0.24],
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    // P89: orange peel in the coat and dust specks (`detail/enamel`), strong enough to read
    // at 0.5 m under the bake alone; the clearcoat takes the same detail normal. A 1 m repeat
    // (2.5 cm real) keeps the 512 px map under 5x magnification at 0.5 m.
    detailTiling: 1,
    detailStrength: 0.7,
    detailRoughness: 0.35,
    detailAlbedo: 0.06,
    tint: 0xf4f6fa,
    tintMode: 'recolor',
    tintGain: 6,
  },
  metal: {
    ...STANDARD,
    roughness: [0.3, 0.7],
    metalness: [0.6, 1],
    // P89: brushed lines (`detail/metal`) instead of the scan's faint mottling, fine enough
    // at 0.5 m not to read as corrugation.
    detailTiling: 0.8,
    detailStrength: 0.6,
    detailRoughness: 0.35,
    detailAlbedo: 0.15,
  },
  chrome: {
    ...STANDARD,
    roughness: [0.05, 0.25],
    metalness: [0.9, 1],
    // P89: fine brushed lines that read in the reflection at 0.5 m.
    detailTiling: 1,
    detailStrength: 0.5,
    detailRoughness: 0.2,
    detailAlbedo: 0.08,
  },
  steel: {
    ...STANDARD,
    roughness: [0.25, 0.55],
    metalness: [0.8, 1],
    detailTiling: 1.5,
    detailStrength: 0.8,
    detailRoughness: 0.35,
    // Metal046B scans dark; stainless and galvanised steel sit at mid grey.
    tint: 0xb4b8bc,
    tintMode: 'recolor',
    tintGain: 12,
  },
  wood: { ...STANDARD, roughness: [0.35, 0.8], detailTiling: 2, detailStrength: 1.5 },
  plastic: {
    ...STANDARD,
    roughness: [0.25, 0.6],
    sheen: 0.15,
    sheenRoughness: 0.6,
    detailTiling: 2,
    detailStrength: 0.5,
  },
  fabric: {
    ...STANDARD,
    roughness: [0.7, 1.0],
    sheen: 0.6,
    sheenRoughness: 0.5,
    detailTiling: 1.2,
    detailStrength: 0.6,
    detailRoughness: 0.3,
  },
  cardboard: { ...STANDARD, roughness: [0.7, 1.0], detailTiling: 2, detailStrength: 0.9 },
  rubber: { ...STANDARD, roughness: [0.5, 0.9], detailTiling: 1.5, detailStrength: 0.8 },
  glass: {
    ...STANDARD,
    roughness: [0.0, 0.1],
    opacity: 0.25,
    ior: 1.5,
    thickness: 0.2,
    detailTiling: 4,
    detailStrength: 0.1,
    detailRoughness: 0.1,
  },
  water: {
    ...STANDARD,
    roughness: [0.02, 0.15],
    opacity: 0.6,
    ior: 1.33,
    thickness: 2,
    detailTiling: 6,
    detailStrength: 0.6,
    detailRoughness: 0.1,
    tint: 0xbfe0ea,
  },
  porcelain: {
    ...STANDARD,
    roughness: [0.1, 0.35],
    clearcoat: 0.8,
    clearcoatRoughness: 0.1,
    // P89: glaze crackle (`detail/porcelain`), the cracks rougher and darker with old grime;
    // a 1.2 m repeat puts about six crackle cells across the 0.5 m macro view.
    detailTiling: 1.2,
    detailStrength: 0.55,
    detailRoughness: 0.3,
    detailAlbedo: 0.3,
  },
  paper: { ...STANDARD, roughness: [0.6, 1.0], detailTiling: 1.5, detailStrength: 0.8 },
  // Projected labels, prints and wear (P81): alpha-blended over their surface, no shared
  // set and no detail of their own; the decal index gives each one its texture and
  // roughness. A decal printed on paper (P89) borrows the paper detail maps at this tiling,
  // with the strengths in `PAPER_DECAL_DETAIL` (`decalMaterial.ts`); wear decals get none.
  decal: {
    ...STANDARD,
    roughness: [0.1, 0.95],
    detailStrength: 0,
    detailRoughness: 0,
    detailFamily: 'paper',
    detailTiling: 1.5,
  },
  // M6 families (P95, docs/ART.md section 4). Rows are the physical model only; each
  // map's textures packet adds the shared set and may tune the row against its scan.
  // Pile and nap: a sheen like fabric, a coarser detail repeat.
  carpet: {
    ...STANDARD,
    roughness: [0.8, 1.0],
    sheen: 0.3,
    sheenRoughness: 0.7,
    detailTiling: 1.2,
    detailStrength: 1.0,
    detailRoughness: 0.3,
  },
  // Upholstery and shoes: a faint coat over grain, a little sheen on the folds.
  leather: {
    ...STANDARD,
    roughness: [0.3, 0.6],
    clearcoat: 0.15,
    clearcoatRoughness: 0.4,
    sheen: 0.2,
    detailTiling: 1.5,
    detailStrength: 0.8,
  },
  // Toy blocks and cushion foam: matte, open-celled, the detail is the cell texture.
  foam: { ...STANDARD, roughness: [0.7, 1.0], detailTiling: 1.5, detailStrength: 0.6 },
  // The pool table's baize: the sheen reads as nap under a low light.
  felt: {
    ...STANDARD,
    roughness: [0.85, 1.0],
    sheen: 0.5,
    sheenRoughness: 0.8,
    detailTiling: 1,
    detailStrength: 0.6,
    detailRoughness: 0.2,
  },
  // Polished counter stone: the macro set's veins, a gentle gloss.
  stone: { ...STANDARD, roughness: [0.2, 0.6], detailTiling: 3, detailStrength: 0.4 },
  // Laminate furniture and counters: a thin coat over a printed grain. WoodFloor064's own
  // high pass at the default gain is flat (normal xy RMS 0.017, a few levels of 255 that
  // ETC1S loses), so the family draws `detail/melamine`, the same high pass at gain 40
  // (RMS 0.29): the print's fine grain lines and pores at 0.5 m (P163).
  laminate: {
    ...STANDARD,
    roughness: [0.25, 0.55],
    clearcoat: 0.3,
    clearcoatRoughness: 0.2,
    detailTiling: 2,
    detailStrength: 0.7,
    detailRoughness: 0.15,
    detailFamily: 'melamine',
  },
  // Screens, LED strips, neon, the pilot light: unlit and self-illuminated. The row is
  // the glass over the light; the renderer wires the glow from the albedo and may
  // animate an `emissive-screen` slot. No detail layer: a lit panel has no grain.
  emissive: {
    ...STANDARD,
    roughness: [0.05, 0.3],
    detailTiling: 4,
    detailStrength: 0,
    detailRoughness: 0,
  },
  // Mirror glass: a perfect metal, so the environment map is the reflection (M6);
  // a planar reflection is an M7 high-preset option. No detail: a mirror is flat.
  mirror: {
    ...STANDARD,
    roughness: [0.0, 0.05],
    metalness: [1, 1],
    detailTiling: 4,
    detailStrength: 0,
    detailRoughness: 0,
  },
  // Oranges, kibble, cereal, bread, popcorn, pretzels: slightly waxy or crusty.
  food: {
    ...STANDARD,
    roughness: [0.3, 0.7],
    sheen: 0.1,
    sheenRoughness: 0.6,
    detailTiling: 1.5,
    detailStrength: 0.7,
  },
};

/**
 * The Kid's Bedroom's pine (P163): Wood099's family pair (`detail/wood`, the laundry's and
 * the kitchen's) is the scan's high pass at gain 2.5, a normal xy RMS of 0.021 that reads
 * as nothing at 0.5 m on the bedroom's furniture. `detail/pine` is the same high pass at
 * gain 36 (RMS 0.30, under 1 % clamped): the raised grain and pores of flat-sawn pine.
 * Prop UV0 is one unit per real meter (40 game m), not per macro repeat, so a detail
 * repeat is `detailTiling × 40 / 24` game meters: 2 is 3.3 m, 8 cm of real wood, a texel
 * 0.16 mm: pores a texel or two across and grain ridges 1.5 to 3 mm apart. Only the
 * bedroom's own wood ids take it; the laundry's `wood-door` and `wood-trim` keep the
 * family row.
 */
const PINE: Partial<MaterialPhysics> = { detailFamily: 'pine', detailStrength: 1.0 };

/**
 * Bedding on the Fabric087 weave (P163): `detail/fabric` has 32 over-under cells a repeat.
 * With UV0 per real meter over the 0.3 m macro tile, a repeat is `detailTiling × 40 / 12`
 * game meters: the family's 1.2 is 4 m, a 3.1 mm cell, a coarse basket weave across the
 * 1.25 cm a 0.5 m view spans. 0.6 halves it to a 1.6 mm cell, under the 2 mm target.
 */
const BEDDING: Partial<MaterialPhysics> = { detailTiling: 0.6, detailStrength: 0.7 };

/**
 * Per-id overrides for the laundry room: ids whose look differs from their
 * family default. Everything else takes the family row.
 */
export const MATERIAL_OVERRIDES: Readonly<Record<MaterialId, Partial<MaterialPhysics>>> = {
  // The washer lid and dryer door are the glossiest enamel in the room.
  'enamel-lid': { roughness: [0.08, 0.3] },
  'enamel-door': { roughness: [0.08, 0.3] },
  // Painted steel (Metal027 scans near black): brackets and legs stay black paint; the
  // vent, pipe and hose are galvanised or braided grey; the iron's sole is polished.
  'metal-bracket': { roughness: [0.45, 0.8] },
  'metal-leg': { roughness: [0.45, 0.8] },
  'metal-vent': { tint: 0xaab0b5, tintMode: 'recolor', tintGain: 14, roughness: [0.35, 0.65] },
  'metal-pipe': { tint: 0x9ea3a8, tintMode: 'recolor', tintGain: 14 },
  'metal-hose': { tint: 0x8e9398, tintMode: 'recolor', tintGain: 14, roughness: [0.4, 0.75] },
  'metal-iron': {
    roughness: [0.15, 0.45],
    metalness: [0.85, 1],
    tint: 0xd0d4d8,
    tintMode: 'recolor',
    tintGain: 16,
  },
  // The towel draws Fabric020's terry loops (`MATERIAL_SETS`, P90), a dark blue scan (mean
  // linear luminance 0.041, 95th percentile 0.065): gain 11 puts the loops at 0.45 (p95 0.72)
  // before the cream tint, an albedo of about 0.29, so they keep their shading under the bulb.
  // Fabric087 (mean 0.45) at gain 3.2 clipped every texel to the flat tint.
  'fabric-towel': {
    roughness: [0.8, 1.0],
    sheen: 0.8,
    sheenRoughness: 0.6,
    detailTiling: 1.4,
    detailStrength: 0.5,
    tint: 0xdcd2c0,
    tintMode: 'recolor',
    tintGain: 11,
  },
  // Fabric087 is a white weave with a green check: shirts, socks and the rest are recolored.
  'fabric-shirt': { tint: 0x6f8fc2, tintMode: 'recolor', tintGain: 3 },
  'fabric-sock': { tint: 0xeeeeea, tintMode: 'recolor', tintGain: 3.2 },
  'fabric-basket': {
    sheen: 0.3,
    roughness: [0.6, 0.9],
    tint: 0xc9a86a,
    tintMode: 'recolor',
    tintGain: 3,
  },
  'fabric-ironing-board': { tint: 0xb9c6d4, tintMode: 'recolor', tintGain: 3 },
  // P74's scatter: lint and dust bunnies are grey fluff, detergent granules pale blue
  // (the still colours in `tools/art/blender/detail/scatter.py`).
  'fabric-lint': { sheen: 0.8, tint: 0xbdbfc6, tintMode: 'recolor', tintGain: 3.2 },
  'fabric-dust': { sheen: 0.7, tint: 0x9a958c, tintMode: 'recolor', tintGain: 3.2 },
  'plastic-granule': { roughness: [0.2, 0.5], tint: 0xa9d6e8, tintMode: 'recolor', tintGain: 2 },
  // Plastic010 is a neutral grey: bottles take their product colours.
  'plastic-detergent': { tint: 0xe87a2c, tintMode: 'recolor', tintGain: 2 },
  'plastic-bleach': { tint: 0xf1f1ee, tintMode: 'recolor', tintGain: 2 },
  'wood-table': { roughness: [0.3, 0.7] },
  // A frosted globe: opaque, so its emissive glow (`applyGlobeGlow`) is not blended away.
  'glass-bulb': { opacity: 1 },

  // Kid's Bedroom (P101). Scans and their mean linear luminance: Carpet012 0.055 (a navy
  // pile), WoodFloor064 0.073 (a dark orange laminate), Styrofoam004 0.83 (white beads),
  // Fabric087 0.45 and Plastic010 0.38 as in the laundry room. A dark source takes `recolor`
  // with a gain that lands the albedo at 0.2 to 0.5 before the tint, so the pile and the
  // laminate keep their shading instead of clipping to the flat tint.
  // Carpet012 (P163): the pile's gaps are near black and its tips many times the mean (p5
  // 0.004, p95 0.15, p99 0.22), so at gain 5 the carpet was a dark brown under the 2700 K
  // drum with bright blue-white tips in the sun bars. Gain was not the clip (the blue channel
  // clipped above p99.9 only). The pack compresses the scan around its mean
  // (`albedoContrast` 0.6 in `sources.json`: mean 0.050, p5 0.012, p95 0.10, p99 0.125) and
  // the gain goes up to 10: p99 × 10 × the tint's blue 0.62 is 0.78, under the clamp, and
  // the mean albedo is about 0.15 instead of 0.085.
  'carpet-floor': { tint: 0x7b97cf, tintMode: 'recolor', tintGain: 10 },
  'carpet-rug': { tint: 0xd0584a, tintMode: 'recolor', tintGain: 5, sheen: 0.4 },
  // Toy blocks: dense, matte foam; the white beads take any colour.
  'foam-block': { tint: 0xe8c040, tintMode: 'recolor', tintGain: 1, roughness: [0.75, 1.0] },
  'plastic-block': { tint: 0xd8382e, tintMode: 'recolor', tintGain: 2.2, roughness: [0.3, 0.6] },
  // Flat-pack furniture: the desk is birch, the shelf white melamine.
  'laminate-desk': { tint: 0xe0c08e, tintMode: 'recolor', tintGain: 5 },
  'laminate-shelf': { tint: 0xe9e6dc, tintMode: 'recolor', tintGain: 9, roughness: [0.2, 0.45] },
  // Lit panels: the albedo is a light grey, the tint is the colour of the light.
  'emissive-screen': { tint: 0xa8d4ff },
  'emissive-nightlight': { tint: 0xffd48a },
  // Bedding and upholstery on the Fabric087 weave (mean 0.45, so gain 3 like the shirts).
  'fabric-duvet': { tint: 0x6f98d6, tintMode: 'recolor', tintGain: 3, sheen: 0.4, ...BEDDING },
  'fabric-pillow': { tint: 0xf1ece0, tintMode: 'recolor', tintGain: 3, sheen: 0.4, ...BEDDING },
  'fabric-mattress': { tint: 0xe6e2d6, tintMode: 'recolor', tintGain: 3, ...BEDDING },
  'fabric-seat': { tint: 0x4a5e8c, tintMode: 'recolor', tintGain: 3 },
  'fabric-backpack': { tint: 0xc23b2e, tintMode: 'recolor', tintGain: 3, roughness: [0.6, 0.9] },
  'fabric-dustbunny': { sheen: 0.8, tint: 0xb4b0a8, tintMode: 'recolor', tintGain: 3.2 },
  // Cracker crumbs (P105's scatter) until the food family's own scan lands: the
  // Styrofoam004 beads (`MATERIAL_SETS`) read as a porous bake, recolored to the
  // family's toasted orange (P106).
  'food-crumb': { tint: 0xd8923a, tintMode: 'recolor', tintGain: 1, roughness: [0.55, 0.9] },
  // Hardback covers (Paper001 is near white): a faded red.
  'paper-book': { tint: 0xc4694a },
  // Toys, the train and the chair on the grey Plastic010 (0.38).
  'plastic-chair': { tint: 0x2f5fb0, tintMode: 'recolor', tintGain: 2 },
  'plastic-chairbase': { tint: 0x2a2c30, tintMode: 'recolor', tintGain: 2 },
  'plastic-cup': { tint: 0x3a9a64, tintMode: 'recolor', tintGain: 2 },
  'plastic-laptop': { tint: 0xb8bcc4, tintMode: 'recolor', tintGain: 2, roughness: [0.25, 0.5] },
  'plastic-train': { tint: 0xe2a620, tintMode: 'recolor', tintGain: 2 },
  'wood-train': { tint: 0xd47a4a, ...PINE },
  'wood-block': { tint: 0xe6b868, ...PINE },
  'wood-chest': { roughness: [0.45, 0.8], ...PINE },
  'wood-chestback': PINE,
  'wood-headboard': PINE,
  'wood-bedframe': PINE,
  'wood-bedleg': PINE,
  'wood-tray': PINE,
  'wood-track': PINE,
  'wood-trainstripe': PINE,
  'wood-wheel': PINE,
  'wood-chassis': PINE,
  'wood-pencil': PINE,
  'wood-trophybase': PINE,

  // Kitchen (P109). Granite002A is a grey speckle (mean linear luminance 0.47, p5 0.13,
  // p95 0.79) and takes a plain multiply tint: a warm counter, a paler windowsill.
  // Pizza002 is the one food scan (mean 0.29, p5 0.04, p95 0.70): a pitted, uneven skin that
  // reads as orange peel, kibble, eggshell or a juice sheen once `recolor` with a gain that
  // lands the albedo at 0.25 to 0.5 before the tint, so no texel clips to the flat tint.
  'stone-counter': { tint: 0xd9d2c4, roughness: [0.12, 0.4] },
  'stone-sill': { tint: 0xeee8dc, roughness: [0.2, 0.5] },
  'food-orange': { tint: 0xf58a14, tintMode: 'recolor', tintGain: 1.9, roughness: [0.45, 0.75] },
  'food-kibble': { tint: 0x8a5a34, tintMode: 'recolor', tintGain: 1.3, roughness: [0.6, 0.95] },
  'food-egg': { tint: 0xf3ead8, tintMode: 'recolor', tintGain: 2.4, roughness: [0.35, 0.6] },
  'food-juice': { tint: 0xf2a21a, tintMode: 'recolor', tintGain: 1.5, roughness: [0.05, 0.25] },
  // Cereal box board: the cardboard scan under a warm yellow.
  'cardboard-cereal': { tint: 0xe6b84e },
};

/**
 * Per-id texture sets that differ from the family's default set (`index.families`),
 * used when the map manifest has no `materials` entry for the id (the materials
 * bench). A manifest reference still wins. `detail` names a `detail/<name>` pair
 * in the index; the tiling comes from the set's `tileMeters` × scale.
 */
export const MATERIAL_SETS: Readonly<Record<MaterialId, { set: string; detail?: string }>> = {
  // Terry loops for the towel (P90); `detail/fabric` stays the shirts' plain weave.
  'fabric-towel': { set: 'fabric-020', detail: 'detail/towel' },
  // Cracker crumbs on the foam beads until the food family has a set (P106).
  'food-crumb': { set: 'styrofoam-004', detail: 'detail/foam' },
};

/** Game meters per repeat for a real tile size at a map scale (0.6 m × 40 = 24 m). */
export function tilingFor(tileMeters: number, scale: number = DEFAULT_ART_SCALE): number {
  return tileMeters * scale;
}

/** UV repeats of the detail layer per repeat of the macro set. */
export function detailRepeats(def: Pick<MaterialDef, 'tiling' | 'detailTiling'>): number {
  return def.tiling / def.detailTiling;
}

/** The family of an id if it is a known one (docs/ART.md section 4), else `null`. */
export function knownFamily(id: MaterialId): string | null {
  const family = materialFamily(id.toLowerCase());
  return (MATERIAL_FAMILIES as readonly string[]).includes(family) ? family : null;
}

export interface ResolveOptions {
  /** Parsed `index.json` of the shared textures, or `null` when it is unavailable. */
  index?: TextureIndex | null;
  /** `MapDef.scale`. */
  scale?: number;
  /** The manifest's `materials` entry for this id (texture set and tiling), if any. */
  ref?: ArtMaterialRef;
  /** Extra exact-id overrides on top of `MATERIAL_OVERRIDES`. */
  overrides?: Readonly<Record<MaterialId, Partial<MaterialPhysics>>>;
}

/**
 * Resolve a `MaterialId` to a full definition: physics from the exact id then
 * the family; textures from the manifest reference, else the family's default
 * set in the texture index; tiling from the reference, else the set's real
 * tile size × scale. An unknown family or a missing index yields a
 * texture-less definition (`set: null`), which the library renders as the
 * procedural fallback. Never throws.
 */
export function resolveMaterialDef(id: MaterialId, options: ResolveOptions = {}): MaterialDef {
  const scale = options.scale ?? DEFAULT_ART_SCALE;
  const family = knownFamily(id);
  const base = (family && FAMILY_PHYSICS[family]) || STANDARD;
  const physics: MaterialPhysics = {
    ...base,
    ...MATERIAL_OVERRIDES[id],
    ...options.overrides?.[id],
  };
  const index = options.index ?? null;
  const ref = options.ref;

  const idSet = MATERIAL_SETS[id];
  let set: string | null =
    ref?.set ??
    (idSet && index?.sets[idSet.set] ? idSet.set : null) ??
    (family && index?.families[family]) ??
    null;
  if (set && index && !index.sets[set]) set = null;
  const tileMeters = set && index ? index.sets[set]?.tileMeters : undefined;
  const tiling = ref?.tiling ?? (tileMeters !== undefined ? tilingFor(tileMeters, scale) : scale);

  const detailOwner = physics.detailFamily ?? family;
  const idDetail = idSet?.detail && set === idSet.set ? idSet.detail : undefined;
  let detailSet: string | null =
    ref?.detail?.set ?? idDetail ?? (detailOwner ? `detail/${detailOwner}` : null);
  if (detailSet && index && !index.detail[detailFamily(detailSet)]) detailSet = null;
  const detailTiling = ref?.detail?.tiling ?? physics.detailTiling;

  return {
    ...physics,
    id,
    family: family ?? materialFamily(id),
    set,
    tiling,
    detailSet,
    detailTiling,
    color: placeholderColor(id),
  };
}

/** `detail/<family>` → `<family>`; anything else is returned unchanged. */
export function detailFamily(detailSet: string): string {
  return detailSet.startsWith('detail/') ? detailSet.slice('detail/'.length) : detailSet;
}

/** Midpoint of a range, for the flat value a texture-less material uses. */
export function rangeMid(range: Range): number {
  return (range[0] + range[1]) / 2;
}

/** True when the definition needs `MeshPhysicalMaterial` (clearcoat, sheen or transmission). */
export function needsPhysical(def: MaterialPhysics): boolean {
  return def.clearcoat > 0 || def.sheen > 0 || def.transmission > 0;
}
