/**
 * What every map's decal spec module shares (P74, P96). A map's decals live in
 * `tools/art/decals/<dir>.ts` (`laundry.ts`), which exports `MAP` (the
 * `MapDef.name`) and `DECALS`; `build.ts <dir>` rasterises them into
 * `public/maps/<dir>/decals/`.
 *
 * Placement hints, game meters (the MapDef's frame, +Y up):
 *   target  `<prop>:<part>` as the scene assembly names imported objects
 *           (`shell:wallLeft`, `shelf:detergent`, `washer:console`)
 *   face    the outward normal of the face it sits on: `+x -x +y +z -z`
 *   at      a point near the decal's centre; the decal is projected onto the
 *           target along -face from there, so it follows bevels and waists
 *   rotate  degrees about the face normal, counter-clockwise seen from outside
 *   scale   optional size multiplier for this placement
 * For a vertical face "up" is +Y; for `+y` (a top) "up" is -Z, toward the back
 * wall, so text reads for someone standing in front.
 */
export type Face = '+x' | '-x' | '+y' | '+z' | '-z';

export interface Placement {
  target: string;
  face: Face;
  at: [number, number, number];
  rotate?: number;
  scale?: number;
}

export interface DecalSpec {
  name: string;
  kind: 'label' | 'print' | 'wear';
  /** Size on the prop, real meters (width, height). */
  size: [number, number];
  /** Texture size in pixels (width, height). */
  pixels: [number, number];
  /** Roughness of the decal's surface, a hint for the stills and the renderer. */
  roughness: number;
  svg: (wMm: number, hMm: number, px: { w: number; h: number }) => string;
  placements: Placement[];
  /**
   * Optional projection grid, cells across and up (P105). Default: about 6 cells per 10 cm.
   * A decal over a fine relief (a row of rounded book spines) asks for more cells across.
   */
  grid?: [number, number];
  /**
   * Optional share of the projection rays that must land on the target (P114; default 0.5).
   * A decal round a hole (a scorch ring round a drip pan's cut-out) asks for less; the vertices
   * that miss take the depth of their nearest hit, under a transparent part of the texture.
   */
  minHitShare?: number;
}

/** A map's spec module: `tools/art/decals/<dir>.ts`. */
export interface DecalModule {
  /** `MapDef.name` of the map, recorded in `index.json`. */
  readonly MAP: string;
  readonly DECALS: readonly DecalSpec[];
}

/** `decal-<name>`: the material slot convention P72's `lightmapped.ts` keys on. */
export const materialId = (name: string): string => `decal-${name}`;
