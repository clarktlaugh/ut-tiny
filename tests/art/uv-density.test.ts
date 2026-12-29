/**
 * UV0 density of the committed scenes (P169, docs/ART.md section 3): UV0 is one
 * unit per real meter, `MapDef.scale` (40) game meters, and the renderer repeats
 * the macro set `scale / tiling` times a unit. The Blender export box-projects
 * every slot that has no UV0 of its own, so its area-weighted median lands
 * between 40 (faces square to an axis) and 40 × 3^¼ ≈ 52.6 (a face on the cube
 * diagonal). The exceptions are listed by slot with the reason, and each one has
 * to still be off the convention, so a re-export that fixes it fails here until
 * the list is trimmed.
 */
import { describe, expect, it } from 'vitest';
import { readGlb } from './gltf';
import { uv0Density } from './uvDensity';

const ROOT = new URL('../../', import.meta.url).pathname;
const SCALE = 40;
/** Box projection's range of medians, game meters per UV0 unit (with float slack). */
const BOX = { min: SCALE * 0.97, max: SCALE * 3 ** 0.25 * 1.01 } as const;

/**
 * Slots whose geometry writes UV0 at a declared density instead (real meters per
 * unit): the shells' tile grids (`TILES`, one set repeat per tile, `uvTile` in
 * `MATERIAL_OVERRIDES`) and the duvet's 2.5 m print tile (`bed.py` PRINT_TILE).
 */
const DECLARED: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  laundry: { 'floor-vinyl': 0.3048, 'floor-grout': 0.3048 },
  bedroom: { 'fabric-duvet': 2.5 },
  kitchen: { 'tile-floor': 0.5, 'tile-grout': 0.5 },
};

/**
 * Slots that keep a UV0 of their own off the convention (a curve's or a primitive's
 * own unwrap, which `uv.ensure` keeps): thin wires, cords, hoses, springs and the
 * dust bunnies' latitude-longitude blobs (`soft.blob(uv_tile=0.25)`). Their macro
 * set repeats finer than its `tileMeters`; they are too small to show it.
 */
const OWN_UV: Readonly<Record<string, readonly string[]>> = {
  laundry: [
    'chrome-knob',
    'metal-hook',
    'metal-leg-board',
    'metal-pipe',
    'metal-wire',
    'plastic-iron-handle',
    'plastic-standpipe',
    'rubber-cord',
    'rubber-drain',
    'rubber-hose',
  ],
  bedroom: [
    'fabric-dustbunny',
    'fabric-strap',
    'metal-mechanism',
    'metal-spring',
    'metal-trophy',
    'metal-zipper',
    'plastic-blind',
    'rubber-cord',
  ],
  kitchen: ['fabric-cushion', 'food-carrot', 'steel-burner', 'steel-faucet', 'steel-rack'],
};

describe.each(['laundry', 'bedroom', 'kitchen'])('%s scene.glb UV0 density', (map) => {
  it('is one unit per real meter on every box-projected slot', async () => {
    const glb = await readGlb(`${ROOT}public/maps/${map}/scene.glb`);
    const density = uv0Density(glb.document);
    expect(density.size).toBeGreaterThan(50);
    const declared = DECLARED[map]!;
    const own = new Set(OWN_UV[map]);
    for (const [slot, { median }] of density) {
      if (slot in declared) {
        expect(median, slot).toBeCloseTo(declared[slot]! * SCALE, 0);
      } else if (own.has(slot)) {
        expect(median >= BOX.min && median <= BOX.max, `${slot} is back on the convention`).toBe(
          false,
        );
      } else {
        expect(median, slot).toBeGreaterThanOrEqual(BOX.min);
        expect(median, slot).toBeLessThanOrEqual(BOX.max);
      }
    }
    for (const slot of [...Object.keys(declared), ...own]) {
      expect(density.has(slot), `${slot} is in the scene`).toBe(true);
    }
  });
});
