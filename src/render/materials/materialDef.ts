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
  /**
   * Default detail tiling, game meters per repeat of the detail maps (true surface size:
   * UV0 is one unit per real meter, docs/ART.md section 3).
   */
  detailTiling: number;
  /** Strength of the detail normal at full fade (0..1+). */
  detailStrength: number;
  /** How much the detail roughness map moves roughness (± this × 0.5). */
  detailRoughness: number;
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
  /**
   * For a slot whose geometry writes UV0 in repeats of the macro set instead of real
   * meters: the real size of one UV0 unit, which is then also the macro repeat (a shell's
   * tile grid, `TILES` in `tools/art/blender/rooms/*_shell.py`, lines the set up with its
   * cells: one repeat per 12-inch vinyl tile; a laptop screen's fitted UV0). Absent for
   * every box-projected slot, whose UV0 is one unit per real meter and whose macro repeat
   * is the set's `tileMeters`.
   */
  uvTile?: number;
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
  /** `MapDef.scale` the tilings are for: game meters per real meter, so per unit of UV0. */
  scale?: number;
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
  tint: 0xffffff,
  tintMode: 'multiply',
  tintGain: 1,
};

/**
 * The physical model per family (docs/ART.md section 4, "Physical model"
 * column). Detail tiling is in game meters of surface per repeat: at 40× a 4 m
 * repeat is 10 cm of real surface, and the fade removes the layer from across
 * the room. P169 restated every tiling in true game meters: until then UV0 was
 * read as macro repeats while the export writes it per real meter, so a repeat
 * measured `detailTiling / tileMeters` game meters. Each row is that old size
 * (the family set's `tileMeters`), so the detail on screen did not move.
 */
export const FAMILY_PHYSICS: Readonly<Record<string, MaterialPhysics>> = {
  // The tile sets' own detail maps are high-passed grout grids; glaze grain from porcelain instead.
  floor: {
    ...STANDARD,
    roughness: [0.35, 0.8],
    detailTiling: 4.17,
    detailStrength: 0.5,
    detailFamily: 'porcelain',
  },
  tile: {
    ...STANDARD,
    roughness: [0.15, 0.6],
    detailTiling: 8.33,
    detailStrength: 0.4,
    detailFamily: 'porcelain',
  },
  concrete: { ...STANDARD, roughness: [0.6, 1.0], detailTiling: 2, detailStrength: 1.0 },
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
    detailTiling: 5,
    detailStrength: 0.25,
    detailRoughness: 0.15,
    tint: 0xf4f6fa,
    tintMode: 'recolor',
    tintGain: 6,
  },
  metal: {
    ...STANDARD,
    roughness: [0.3, 0.7],
    metalness: [0.6, 1],
    detailTiling: 4,
    detailStrength: 0.5,
  },
  chrome: {
    ...STANDARD,
    roughness: [0.05, 0.25],
    metalness: [0.9, 1],
    detailTiling: 6.67,
    detailStrength: 0.15,
    detailRoughness: 0.1,
  },
  steel: {
    ...STANDARD,
    roughness: [0.25, 0.55],
    metalness: [0.8, 1],
    detailTiling: 3,
    detailStrength: 0.8,
    detailRoughness: 0.35,
    // Metal046B scans dark; stainless and galvanised steel sit at mid grey.
    tint: 0xb4b8bc,
    tintMode: 'recolor',
    tintGain: 12,
  },
  wood: { ...STANDARD, roughness: [0.35, 0.8], detailTiling: 3.33, detailStrength: 1.5 },
  plastic: {
    ...STANDARD,
    roughness: [0.25, 0.6],
    sheen: 0.15,
    sheenRoughness: 0.6,
    detailTiling: 6.67,
    detailStrength: 0.5,
  },
  fabric: {
    ...STANDARD,
    roughness: [0.7, 1.0],
    sheen: 0.6,
    sheenRoughness: 0.5,
    detailTiling: 4,
    detailStrength: 0.6,
    detailRoughness: 0.3,
  },
  cardboard: { ...STANDARD, roughness: [0.7, 1.0], detailTiling: 5, detailStrength: 0.9 },
  rubber: { ...STANDARD, roughness: [0.5, 0.9], detailTiling: 5, detailStrength: 0.8 },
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
    detailTiling: 6,
    detailStrength: 0.2,
    detailRoughness: 0.1,
  },
  paper: { ...STANDARD, roughness: [0.6, 1.0], detailTiling: 5, detailStrength: 0.8 },
  // Projected labels, prints and wear (P81): alpha-blended over their surface, no shared
  // set and no detail layer; the decal index gives each one its texture and roughness.
  decal: { ...STANDARD, roughness: [0.1, 0.95], detailStrength: 0, detailRoughness: 0 },
  // M6 families (P95, docs/ART.md section 4). Rows are the physical model only; each
  // map's textures packet adds the shared set and may tune the row against its scan.
  // Pile and nap: a sheen like fabric, a coarser detail repeat.
  carpet: {
    ...STANDARD,
    roughness: [0.8, 1.0],
    sheen: 0.3,
    sheenRoughness: 0.7,
    detailTiling: 2.4,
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
    detailTiling: 3.75,
    detailStrength: 0.8,
  },
  // Toy blocks and cushion foam: matte, open-celled, the detail is the cell texture.
  foam: { ...STANDARD, roughness: [0.7, 1.0], detailTiling: 7.5, detailStrength: 0.6 },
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
  stone: { ...STANDARD, roughness: [0.2, 0.6], detailTiling: 5, detailStrength: 0.4 },
  // Laminate furniture and counters: a thin coat over a printed grain. WoodFloor064's own
  // high pass at the default gain is flat (normal xy RMS 0.017, a few levels of 255 that
  // ETC1S loses), so the family draws `detail/melamine`, the same high pass at gain 40
  // (RMS 0.29): the print's fine grain lines and pores at 0.5 m (P163).
  laminate: {
    ...STANDARD,
    roughness: [0.25, 0.55],
    clearcoat: 0.3,
    clearcoatRoughness: 0.2,
    detailTiling: 3.33,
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
    detailTiling: 8,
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
    detailTiling: 7.5,
    detailStrength: 0.7,
  },
};

/**
 * The Kid's Bedroom's pine (P163): Wood099's family pair (`detail/wood`, the laundry's and
 * the kitchen's) is the scan's high pass at gain 2.5, a normal xy RMS of 0.021 that reads
 * as nothing at 0.5 m on the bedroom's furniture. `detail/pine` is the same high pass at
 * gain 36 (RMS 0.30, under 1 % clamped): the raised grain and pores of flat-sawn pine.
 * The wood row's 3.33 m detail repeat is 8 cm of real wood, a texel 0.16 mm: pores a
 * texel or two across and grain ridges 1.5 to 3 mm apart. Only the
 * bedroom's own wood ids take it; the laundry's `wood-door` and `wood-trim` keep the
 * family row.
 */
const PINE: Partial<MaterialPhysics> = { detailFamily: 'pine', detailStrength: 1.0 };

/**
 * Bedding on the Fabric087 weave (P163): `detail/fabric` has 32 over-under cells a repeat.
 * The family's 4 m repeat is a 3.1 mm cell, a coarse basket weave across the 1.25 cm a
 * 0.5 m view spans. 2 m halves it to a 1.6 mm cell, under the 2 mm target.
 */
const BEDDING: Partial<MaterialPhysics> = { detailTiling: 2, detailStrength: 0.7 };

/**
 * Per-id overrides for the laundry room: ids whose look differs from their
 * family default. Everything else takes the family row.
 */
export const MATERIAL_OVERRIDES: Readonly<Record<MaterialId, Partial<MaterialPhysics>>> = {
  // Tile grids (P169): the shells write these floors' UV0 in tiles, one set repeat per
  // cell, so the scan's grout falls on the modelled seams (`TILES` in the shell scripts):
  // the laundry's 12-inch vinyl and the kitchen's 0.5 m tiles. The detail repeat is the
  // size it had before P169 (2.5 × cell / tileMeters game meters).
  'floor-vinyl': { uvTile: 0.3048, detailTiling: 1.27 },
  'floor-grout': { uvTile: 0.3048, detailTiling: 1.27 },
  'tile-floor': { uvTile: 0.5, detailTiling: 4.17 },
  'tile-grout': { uvTile: 0.5, detailTiling: 4.17 },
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
    detailTiling: 9.33,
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
  // The laptop screen (P166) draws `screen-desktop` (`MATERIAL_SETS`), a generated desktop
  // that carries its own colour, so the tint is white: a 6500 K panel shows what it shows.
  // `fitScreenUv` (`lightmapped.ts`) spans each screen's face once, so its UV0 counts
  // pictures, not meters (P169): `uvTile` keeps the desktop at one repeat a unit and its
  // pixel grid on the texels. 0.5 m is the set's size; it only scales the (unused) detail.
  'emissive-screen': { tint: 0xffffff, uvTile: 0.5, detailTiling: 4 },
  'emissive-nightlight': { tint: 0xffd48a },
  // Bedding and upholstery on the Fabric087 weave (mean 0.45, so gain 3 like the shirts).
  // The duvet's UV0 runs along its surface at 2.5 real meters a unit (P164, `bed.py`
  // `PRINT_TILE`), so the check prints 2.5x larger than the sheet's; the detail tiling
  // shrinks by the same factor to keep BEDDING's weave cell (2 / 2.5). Sheen 0.4 read as foil on the
  // fold flanks; 0.15 is a matte cotton cover.
  'fabric-duvet': {
    tint: 0x6f98d6,
    tintMode: 'recolor',
    tintGain: 3,
    ...BEDDING,
    sheen: 0.15,
    detailTiling: 0.8,
  },
  'fabric-pillow': { tint: 0xf1ece0, tintMode: 'recolor', tintGain: 3, sheen: 0.4, ...BEDDING },
  'fabric-mattress': { tint: 0xe6e2d6, tintMode: 'recolor', tintGain: 3, ...BEDDING },
  'fabric-seat': { tint: 0x4a5e8c, tintMode: 'recolor', tintGain: 3 },
  // The backpack is a red polyester weave, not a plastic ottoman (P168): gain 3 clipped every
  // Fabric087 texel (mean 0.45) to the flat tint and sheen 0.6 wrapped its rounded edges like
  // a clearcoat. Gain 1.6 keeps the weave and the check's shading (mean 0.72 before the tint, under the
  // clip), roughness 0.9 and a soft sheen 0.3 at roughness 0.8 leave only a cloth rim. The
  // front pocket is a darker red panel in the same weave (navy went grey-brown under the
  // 2700 K drum, the tan flap again) and the webbing (straps, handle, zip tape and the
  // train's strap) a charcoal nylon.
  'fabric-backpack': {
    tint: 0xc8402f,
    tintMode: 'recolor',
    tintGain: 1.6,
    roughness: [0.85, 0.95],
    sheen: 0.3,
    sheenRoughness: 0.8,
  },
  'fabric-pocket': {
    tint: 0x8a2a22,
    tintMode: 'recolor',
    tintGain: 1.6,
    roughness: [0.85, 0.95],
    sheen: 0.3,
    sheenRoughness: 0.8,
  },
  'fabric-strap': {
    tint: 0x34363b,
    tintMode: 'recolor',
    tintGain: 1.4,
    roughness: [0.75, 0.9],
    sheen: 0.25,
    sheenRoughness: 0.7,
    detailTiling: 0.6,
  },
  // The black non-woven dust cover under the bed (P164): near-black, fully rough, no sheen and
  // a faint detail, so Fabric087's check and weave vanish at 5 m (it read as brown burlap).
  'fabric-dustcover': {
    tint: 0x161618,
    tintMode: 'recolor',
    tintGain: 1,
    roughness: [1, 1],
    sheen: 0,
    detailStrength: 0.15,
  },
  // Dust bunnies are grey fluff, not knitted beige (P164): the towel's Fabric020 loops and
  // `detail/towel` pair (`MATERIAL_SETS`) at the towel's gain under a cool grey, an albedo of
  // about 0.29, fully rough with a soft half sheen for the fibres (a full white sheen and
  // the 0.85 roughness floor glinted like foil under the crawl space's warm light). No
  // transmission (P86: it redraws every opaque object).
  'fabric-dustbunny': {
    roughness: [0.95, 1.0],
    sheen: 0.5,
    sheenRoughness: 1,
    detailTiling: 9.33,
    detailStrength: 0.25,
    tint: 0xd0d3da,
    tintMode: 'recolor',
    tintGain: 11,
  },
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
  // Graphite (P166): the lid's bezel frames the lit screen, so it is dark enough that the
  // screen's edge stays sharp at 5 m (it was silver 0xb8bcc4, which the glow washed into).
  'plastic-laptop': { tint: 0x303236, tintMode: 'recolor', tintGain: 2, roughness: [0.25, 0.5] },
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
  // The trophy (P168): under `metal` its cup was the dark Metal027 scan at metalness 1 with
  // no recolor, black at every distance. The cup and handles are `chrome-trophy` on the chrome
  // set (Metal055A, the gas lift's) under a cool silver, roughness 0.15 to 0.3 so the window
  // and the room show in it; the plinth is black moulded plastic and the plate brass on the
  // Metal027 scan at the sconce's gain.
  'chrome-trophy': { tint: 0xe4e6ea, roughness: [0.15, 0.3], metalness: [0.95, 1] },
  'plastic-trophybase': { tint: 0x17181b, tintMode: 'recolor', tintGain: 2, roughness: [0.3, 0.5] },
  'metal-plate': {
    tint: 0xc9a14a,
    tintMode: 'recolor',
    tintGain: 14,
    roughness: [0.2, 0.4],
    metalness: [0.95, 1],
  },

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

  // Home Theater (P118). Leather028 is a brown hide (linear mean 0.05, p5 0.036, p95 0.08,
  // a tight range): `recolor` at gain 5 lands the couch albedo at 0.2 to 0.4 before the tint,
  // so the pebbled grain survives instead of clipping to the flat colour. The cushions are
  // the same hide a shade warmer and a little glossier from handling.
  'leather-couch': { tint: 0x7a4a34, tintMode: 'recolor', tintGain: 5, roughness: [0.35, 0.6] },
  'leather-cushion': { tint: 0x8c5a3e, tintMode: 'recolor', tintGain: 5, roughness: [0.3, 0.55] },
  // Speaker grille cloth: black acoustic weave, no sheen, a faint detail so Fabric087's
  // cells do not read as burlap from the couch; the throw and the floor seating are wool
  // and canvas on the same weave (mean 0.45, so gain 3 like the shirts).
  'fabric-grille': {
    tint: 0x18181a,
    tintMode: 'recolor',
    tintGain: 1,
    roughness: [0.95, 1],
    sheen: 0,
    detailStrength: 0.25,
  },
  'fabric-speaker': {
    tint: 0x18181a,
    tintMode: 'recolor',
    tintGain: 1,
    roughness: [0.95, 1],
    sheen: 0,
    detailStrength: 0.25,
  },
  'fabric-throw': { tint: 0x8c3b3b, tintMode: 'recolor', tintGain: 3, sheen: 0.4, ...BEDDING },
  'fabric-beanbag': { tint: 0x3a4f78, tintMode: 'recolor', tintGain: 3, roughness: [0.7, 1.0] },
  'fabric-floorcushion': { tint: 0x7a3a46, tintMode: 'recolor', tintGain: 3, ...BEDDING },
  // Cabinets: a dark walnut console over Wood099, speaker and subwoofer boxes in
  // black-stained MDF (rougher, lower grain). Pine's coarse pores belong to the bedroom ids only.
  'wood-console': { tint: 0x6b4a32, roughness: [0.3, 0.65] },
  'wood-speaker': { tint: 0x2a211c, roughness: [0.4, 0.75], detailStrength: 0.8 },
  'wood-subwoofer': { tint: 0x241c18, roughness: [0.4, 0.75], detailStrength: 0.8 },
  // The receiver's display: a lit panel, the tint is the colour of the light.
  'emissive-display': { tint: 0xffb347 },
  // Gear and snacks: black plastic, dark metal, brass sconce, popcorn and soda on
  // Pizza002's pitted skin (mean 0.29, so `recolor` as the kitchen's food ids).
  'plastic-remote': { tint: 0x1b1c1f, tintMode: 'recolor', tintGain: 2, roughness: [0.3, 0.6] },
  'plastic-bezel': { tint: 0x141518, tintMode: 'recolor', tintGain: 2, roughness: [0.25, 0.5] },
  'plastic-cable': { tint: 0x111214, tintMode: 'recolor', tintGain: 2, roughness: [0.4, 0.7] },
  'plastic-cablebox': { tint: 0x1d1e22, tintMode: 'recolor', tintGain: 2 },
  'plastic-chipbag': { tint: 0xd9442e, tintMode: 'recolor', tintGain: 2, roughness: [0.2, 0.5] },
  'metal-receiver': { tint: 0x2a2c30, tintMode: 'recolor', tintGain: 14, roughness: [0.3, 0.6] },
  'metal-sconce': { tint: 0xc9a14a, tintMode: 'recolor', tintGain: 14, roughness: [0.25, 0.55] },
  'food-popcorn': { tint: 0xf1dc9a, tintMode: 'recolor', tintGain: 2.4, roughness: [0.55, 0.9] },
  'food-soda': { tint: 0x5a2616, tintMode: 'recolor', tintGain: 1.5, roughness: [0.05, 0.25] },
};

/**
 * Per-id texture sets that differ from the family's default set (`index.families`),
 * used when the map manifest has no `materials` entry for the id (the materials
 * bench). A manifest reference still wins. `detail` names a `detail/<name>` pair
 * in the index; the tiling comes from the set's `tileMeters` × scale.
 */
export const MATERIAL_SETS: Readonly<Record<MaterialId, { set: string; detail?: string }>> = {
  // The generated desktop for every screen (P166), not the night-light's plain panel.
  'emissive-screen': { set: 'screen-desktop' },
  // Terry loops for the towel (P90); `detail/fabric` stays the shirts' plain weave.
  'fabric-towel': { set: 'fabric-020', detail: 'detail/towel' },
  // Grey fluff on the same loops (P164).
  'fabric-dustbunny': { set: 'fabric-020', detail: 'detail/towel' },
  // Cracker crumbs on the foam beads until the food family has a set (P106).
  'food-crumb': { set: 'styrofoam-004', detail: 'detail/foam' },
};

/** Game meters per repeat for a real tile size at a map scale (0.6 m × 40 = 24 m). */
export function tilingFor(tileMeters: number, scale: number = DEFAULT_ART_SCALE): number {
  return tileMeters * scale;
}

type UvDef = Pick<MaterialDef, 'tiling' | 'detailTiling' | 'scale' | 'uvTile'>;

/**
 * Game meters of surface per unit of UV0 (docs/ART.md section 3): `MapDef.scale` for a
 * box-projected slot (one unit per real meter), `uvTile × scale` for a tile grid.
 */
export function uvGameMeters(def: Pick<MaterialDef, 'scale' | 'uvTile'>): number {
  return (def.uvTile ?? 1) * (def.scale ?? DEFAULT_ART_SCALE);
}

/** Repeats of the macro set per unit of UV0: `scale / tiling` (40 / 24 for a 0.6 m set). */
export function macroRepeats(def: UvDef): number {
  return uvGameMeters(def) / def.tiling;
}

/** Repeats of the detail maps per unit of UV0: `scale / detailTiling`. */
export function detailRepeats(def: UvDef): number {
  return uvGameMeters(def) / def.detailTiling;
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
  // A tile grid's repeat is its cell, whatever the set's `tileMeters` or the manifest says.
  const tiling =
    physics.uvTile !== undefined
      ? tilingFor(physics.uvTile, scale)
      : (ref?.tiling ?? (tileMeters !== undefined ? tilingFor(tileMeters, scale) : scale));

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
    scale,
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
