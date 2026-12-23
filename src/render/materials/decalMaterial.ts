/**
 * Decal materials (P81, docs/ART.md section 4 `decal`): a `decal-*` slot is a
 * thin quad projected 0.5 mm off a prop (`tools/art/blender/detail/decals.py`)
 * that shows one RGBA texture from the map's decal index. The material is a
 * plain `MeshStandardMaterial`, alpha-blended, without depth writes, with a
 * polygon offset that keeps it in front of its surface at any distance, the
 * index's roughness, no metalness and no detail layer. Until its texture is
 * in it is invisible rather than a flat placeholder quad: a missing label is
 * a smaller flaw than a tan rectangle on a bottle.
 */
import { Color, FrontSide, MeshStandardMaterial, type Texture } from 'three';
import { DECAL_POLYGON_OFFSET, type DecalEntry } from '../art/decals';
import type { MaterialDef } from './materialDef';

/** `Material.userData` key marking a decal material (the slot's index entry). */
export const DECAL_USER_DATA_KEY = 'utDecal';

/** Build the material for a decal slot; `decal` is its index entry, or null when the index lacks it. */
export function createDecalMaterial(
  def: Pick<MaterialDef, 'id' | 'roughness'>,
  decal: Pick<DecalEntry, 'roughness'> | null,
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
