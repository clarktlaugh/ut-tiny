/**
 * Decal materials (P81, docs/ART.md section 4 `decal`): a `decal-*` slot is a
 * thin quad projected 0.5 mm off a prop (`tools/art/blender/detail/decals.py`)
 * that shows one RGBA texture from the map's decal index. The material is a
 * plain `MeshStandardMaterial`, alpha-blended, without depth writes, with a
 * polygon offset that keeps it in front of its surface at any distance, the
 * index's roughness and no metalness. Until its texture is in it is invisible
 * rather than a flat placeholder quad: a missing label is a smaller flaw than
 * a tan rectangle on a bottle.
 *
 * P89: a decal printed on paper (`substrate: "paper"` in the index: the bottle
 * labels and the sheets box) also gets the detail layer with the `decal`
 * family's paper detail, tiled in game meters over the quad (UV0 spans the
 * decal once), so the label shows fibre at 0.5 m where the print alone is a
 * magnified raster. Wear and prints on enamel get no detail layer.
 */
import { Color, FrontSide, MeshStandardMaterial, Vector3, type Texture } from 'three';
import { DECAL_POLYGON_OFFSET, type DecalEntry } from '../art/decals';
import { attachDetailLayer } from './detailShader';
import { DEFAULT_ART_SCALE, type MaterialDef } from './materialDef';

/** `Material.userData` key marking a decal material (the slot's index entry). */
export const DECAL_USER_DATA_KEY = 'utDecal';

/** The decal fields the material reads. */
export type DecalMaterialEntry = Pick<DecalEntry, 'roughness'> &
  Partial<Pick<DecalEntry, 'substrate' | 'size'>>;

/**
 * The paper detail under a paper decal's print (P89): fibre in the normal, a little
 * roughness and albedo mottling. The tiling and the maps are the `decal` family's
 * (`detailTiling`, `detail/paper`); the family's own strengths stay 0, since wear decals
 * have no layer.
 */
export const PAPER_DECAL_DETAIL = { strength: 0.6, roughness: 0.2, albedo: 0.1 } as const;

/** Starting detail maps (the library's noise pair) and the map scale, for a paper decal. */
export interface DecalDetailInit {
  detailNormal: Texture;
  detailRough: Texture;
  /** `MapDef.scale` (default 40). */
  scale?: number;
}

/** True when the decal should carry the paper detail layer. */
export function decalHasDetail(decal: DecalMaterialEntry | null): boolean {
  return decal?.substrate === 'paper' && decal.size !== undefined;
}

/** Build the material for a decal slot; `decal` is its index entry, or null when the index lacks it. */
export function createDecalMaterial(
  def: Pick<MaterialDef, 'id' | 'roughness'> & Partial<Pick<MaterialDef, 'detailTiling'>>,
  decal: DecalMaterialEntry | null,
  detail?: DecalDetailInit,
): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    name: def.id,
    color: new Color(0xffffff),
    roughness: decal ? decal.roughness : (def.roughness[0] + def.roughness[1]) / 2,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: DECAL_POLYGON_OFFSET.factor,
    polygonOffsetUnits: DECAL_POLYGON_OFFSET.units,
    side: FrontSide,
    visible: false,
  });
  material.userData[DECAL_USER_DATA_KEY] = decal ? { ...decal } : null;
  if (detail && decal?.size && decalHasDetail(decal) && (def.detailTiling ?? 0) > 0) {
    const scale = detail.scale ?? DEFAULT_ART_SCALE;
    const roughness = material.roughness;
    attachDetailLayer(material, {
      detailNormal: detail.detailNormal,
      detailRough: detail.detailRough,
      repeats: (decal.size.w * scale) / def.detailTiling!,
      aspect: decal.size.h / decal.size.w,
      strength: PAPER_DECAL_DETAIL.strength,
      roughness: PAPER_DECAL_DETAIL.roughness,
      albedo: PAPER_DECAL_DETAIL.albedo,
      // No ORM map on a decal, so the ranges are unused; the flat roughness stays.
      roughnessRange: [roughness, roughness],
      metalnessRange: [0, 0],
      tint: new Vector3(1, 1, 1),
      recolor: false,
      tintGain: 1,
    });
  }
  return material;
}

/** True for a material built by `createDecalMaterial`. */
export function isDecalMaterial(material: { userData?: Record<string, unknown> }): boolean {
  return material.userData !== undefined && DECAL_USER_DATA_KEY in material.userData;
}

/** Put the decal's texture on the material and show it. */
export function applyDecalTexture(material: MeshStandardMaterial, texture: Texture): void {
  material.map = texture;
  material.visible = true;
  material.needsUpdate = true;
}
