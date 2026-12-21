/**
 * Layout of the materials bench (P65): a wall of 1 m spheres and 1 m planes,
 * one per laundry material, and the cameras that judge them. Pure geometry so
 * the test can check the macro camera really stands 0.5 m from a surface.
 *
 * Game meters throughout. UV0 on every swatch follows docs/ART.md section 3:
 * one UV unit is one repeat of the macro set, so a swatch spans
 * `size / tiling` repeats and the texture shows at its true in-game scale.
 */
import { MATERIAL_FAMILIES, materialFamily } from '../../render/art/manifest';
import { lookAtPose } from '../../render/scene/debugCamera';
import type { CameraDef, MapDef, MaterialId, Vec3 } from '../../sim/types';

/** Edge of a plane and diameter of a sphere. */
export const SWATCH = 1;
/** Horizontal pitch of the columns. */
export const CELL_W = 1.4;
/** Vertical pitch of the rows: a plane, a gap and a sphere. */
export const CELL_H = 2.6;
export const ROWS = 2;
/** Height of the bottom row's plane bottom above the floor. */
export const BASE_Y = 0.3;
/** The spheres sit this far in front of the planes' z = 0. */
export const SPHERE_Z = 0.5;
/** The §15 acceptance distance: the macro camera to the surface. */
export const MACRO_DISTANCE = 0.5;
/** Where a material should read as its real thing. */
export const GALLERY_DISTANCE = 5;

/** Floor and back wall behind the swatches, textured at true game tiling. */
export const BACKDROP = {
  width: 32,
  wallHeight: 8,
  wallZ: -0.6,
  floorDepth: 22,
  floorZ: 5,
  floorMaterial: 'floor-concrete' as MaterialId,
  wallMaterial: 'wall-back' as MaterialId,
};

/**
 * Ids the washer and dryer props add beyond the brushes (docs/ART.md section
 * 4; P66 sidecars), so every family with a laundry use is on the wall.
 */
export const PROP_MATERIAL_IDS: readonly MaterialId[] = [
  'steel-drum',
  'glass-window',
  'water-tub',
  'paper-label',
];

/** The swatch the macro cameras face unless `?material=` says otherwise. */
export const DEFAULT_MACRO_ID: MaterialId = 'fabric-towel';

export interface Swatch {
  id: MaterialId;
  family: string;
  column: number;
  row: number;
  /** Sphere centre. */
  sphere: Vec3;
  /** Plane centre; the plane faces +Z. */
  plane: Vec3;
}

const FAMILY_ORDER: readonly string[] = MATERIAL_FAMILIES;

function familyRank(id: MaterialId): number {
  const i = FAMILY_ORDER.indexOf(materialFamily(id));
  return i === -1 ? FAMILY_ORDER.length : i;
}

/** Every distinct brush material of a map plus the prop ids, grouped by family. */
export function benchMaterialIds(
  map: Pick<MapDef, 'brushes'>,
  extra: readonly MaterialId[] = PROP_MATERIAL_IDS,
): MaterialId[] {
  const ids = new Set<MaterialId>();
  for (const brush of map.brushes) ids.add(brush.material);
  for (const id of extra) ids.add(id);
  return [...ids].sort((a, b) => familyRank(a) - familyRank(b) || a.localeCompare(b));
}

/** Columns needed for `count` swatches over `ROWS` rows. */
export function columnsFor(count: number): number {
  return Math.max(1, Math.ceil(count / ROWS));
}

/** Total width of the wall of swatches. */
export function wallWidth(count: number): number {
  return columnsFor(count) * CELL_W;
}

/** Lay the ids out left to right, top row first. */
export function layoutSwatches(ids: readonly MaterialId[]): Swatch[] {
  const columns = columnsFor(ids.length);
  return ids.map((id, i) => {
    const column = i % columns;
    const row = Math.floor(i / columns);
    const x = (column - (columns - 1) / 2) * CELL_W;
    const base = BASE_Y + (ROWS - 1 - row) * CELL_H;
    return {
      id,
      family: materialFamily(id),
      column,
      row,
      plane: { x, y: base + SWATCH / 2, z: 0 },
      sphere: { x, y: base + SWATCH + 0.1 + SWATCH / 2, z: SPHERE_Z },
    };
  });
}

/** Vertical centre of the wall of swatches. */
export function wallCenterY(): number {
  return BASE_Y + (ROWS * CELL_H - (CELL_H - (2 * SWATCH + 0.1))) / 2;
}

/** The swatch `wanted` names, else the default, else the first. */
export function pickMacro(swatches: readonly Swatch[], wanted: string | null): Swatch {
  return (
    swatches.find((s) => s.id === wanted) ??
    swatches.find((s) => s.id === DEFAULT_MACRO_ID) ??
    swatches[0]!
  );
}

/** Index of the swatch after `current` (wraps). */
export function nextMacro(swatches: readonly Swatch[], current: Swatch): Swatch {
  const i = swatches.indexOf(current);
  return swatches[(i + 1) % swatches.length]!;
}

/**
 * Cameras: `wall` sees every swatch, `gallery` stands `GALLERY_DISTANCE` from
 * the bottom-left of the wall, `macro` is `MACRO_DISTANCE` straight in front
 * of the macro swatch's plane, `macro-sphere` the same distance from its
 * sphere's surface.
 */
export function benchCameras(swatches: readonly Swatch[], macro: Swatch): CameraDef[] {
  const width = wallWidth(swatches.length);
  const centerY = wallCenterY();
  const wallEye = { x: 0, y: centerY + 0.6, z: Math.max(8, width * 0.42) };
  const galleryX = -width / 2 + CELL_W * 2;
  const bottom = swatches.find((s) => s.row === ROWS - 1) ?? swatches[0]!;
  const galleryY = bottom.plane.y + 0.9;
  return [
    {
      name: 'gallery',
      pose: lookAtPose(
        { x: galleryX, y: galleryY, z: GALLERY_DISTANCE },
        { x: galleryX, y: galleryY - 0.2, z: 0 },
      ),
    },
    { name: 'wall', pose: lookAtPose(wallEye, { x: 0, y: centerY, z: 0 }) },
    {
      name: 'macro',
      pose: lookAtPose(
        { x: macro.plane.x, y: macro.plane.y, z: macro.plane.z + MACRO_DISTANCE },
        macro.plane,
      ),
    },
    {
      name: 'macro-sphere',
      pose: lookAtPose(
        { x: macro.sphere.x, y: macro.sphere.y, z: macro.sphere.z + SWATCH / 2 + MACRO_DISTANCE },
        macro.sphere,
      ),
    },
  ];
}

/** UV repeats a `size`-meter edge spans for a material tiling every `tiling` meters. */
export function uvRepeats(size: number, tiling: number): number {
  return size / tiling;
}
