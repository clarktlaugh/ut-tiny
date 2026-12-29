/**
 * `createPbrMaterial(def, textures)`: a `MeshStandardMaterial`, or a
 * `MeshPhysicalMaterial` when the definition has clearcoat, sheen or
 * transmission, with the macro texture set wired to three's slots (ORM in
 * one texture: AO from R, roughness from G, metalness from B) and the detail
 * layer attached (`detailShader.ts`).
 *
 * Textures may be absent: a definition without a set renders as a flat
 * placeholder colour at the middle of its roughness and metalness ranges,
 * with the procedural noise detail, so a map never renders black.
 * `applyPbrTextures` adds the macro set later when it finishes loading.
 */
import {
  Color,
  FrontSide,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Vector3,
  type Texture,
} from 'three';
import { attachDetailLayer, detailLayerOf, isPackedNormal, type DetailLayer } from './detailShader';
import {
  detailRepeats,
  macroRepeats,
  needsPhysical,
  rangeMid,
  type MaterialDef,
} from './materialDef';

/** Textures for one material; the macro set is all-or-nothing. */
export interface PbrTextures {
  /** sRGB albedo. */
  albedo?: Texture | null;
  /** Tangent-space normal. */
  normal?: Texture | null;
  /** AO, roughness, metalness in R, G, B. */
  orm?: Texture | null;
  /** Tiling detail normal (the noise fallback when the KTX2 one is missing). */
  detailNormal: Texture;
  /** Tiling detail roughness in R (`neutralRoughness()` when missing). */
  detailRough: Texture;
}

export type PbrMaterial = MeshStandardMaterial | MeshPhysicalMaterial;

/** Whether a texture set is complete enough to use. */
export function hasMacroSet(t: Pick<PbrTextures, 'albedo' | 'normal' | 'orm'>): boolean {
  return Boolean(t.albedo && t.normal && t.orm);
}

/** Build the material for a definition. */
export function createPbrMaterial(def: MaterialDef, textures: PbrTextures): PbrMaterial {
  const material: PbrMaterial = needsPhysical(def)
    ? new MeshPhysicalMaterial()
    : new MeshStandardMaterial();
  material.name = def.id;
  material.side = FrontSide;
  material.roughness = rangeMid(def.roughness);
  material.metalness = rangeMid(def.metalness);
  if (def.opacity < 1) {
    material.transparent = true;
    material.opacity = def.opacity;
    material.depthWrite = false;
  }
  if (material instanceof MeshPhysicalMaterial) {
    material.clearcoat = def.clearcoat;
    material.clearcoatRoughness = def.clearcoatRoughness;
    material.sheen = def.sheen;
    material.sheenRoughness = def.sheenRoughness;
    // three's default sheen color is black, which hides the sheen entirely.
    material.sheenColor = new Color(0xffffff);
    material.transmission = def.transmission;
    material.ior = def.ior;
    material.thickness = def.thickness;
  }
  attachDetailLayer(material, {
    detailNormal: textures.detailNormal,
    detailRough: textures.detailRough,
    macroRepeats: macroRepeats(def),
    repeats: detailRepeats(def),
    strength: def.detailStrength,
    roughness: def.detailRoughness,
    roughnessRange: def.roughness,
    metalnessRange: def.metalness,
    tint: linearTint(def),
    recolor: def.tintMode === 'recolor',
    tintGain: def.tintGain,
  });
  applyPbrTextures(material, def, textures);
  return material;
}

/**
 * Assign (or clear) the macro set on an existing material. With a complete
 * set the colour becomes the definition's tint over the albedo; without one
 * it is the flat placeholder colour. Marks the material for recompilation,
 * which three.js needs when map slots appear or vanish.
 */
export function applyPbrTextures(
  material: PbrMaterial,
  def: MaterialDef,
  textures: PbrTextures,
): void {
  if (hasMacroSet(textures)) {
    material.map = textures.albedo!;
    material.normalMap = textures.normal!;
    material.roughnessMap = textures.orm!;
    material.metalnessMap = textures.orm!;
    material.aoMap = textures.orm!;
    material.aoMapIntensity = 1;
    // Recolor mode applies the tint in the shader; multiply mode through `color`.
    material.color = def.tintMode === 'recolor' ? new Color(0xffffff) : new Color(def.tint);
  } else {
    material.map = null;
    material.normalMap = null;
    material.roughnessMap = null;
    material.metalnessMap = null;
    material.aoMap = null;
    material.color = new Color(def.color);
  }
  detailLayerOf(material)?.setMacroNormalPacked(isPackedNormal(material.normalMap));
  material.needsUpdate = true;
}

/** `MaterialDef.tint` (sRGB hex) as a linear RGB vector for the shader. */
export function linearTint(def: Pick<MaterialDef, 'tint'>): Vector3 {
  const c = new Color(def.tint);
  return new Vector3(c.r, c.g, c.b);
}

/** The detail layer of a material built here (always present). */
export function pbrDetailLayer(material: PbrMaterial): DetailLayer {
  const layer = detailLayerOf(material);
  if (!layer) throw new Error(`material "${material.name}" has no detail layer`);
  return layer;
}
