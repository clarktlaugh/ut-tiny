import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { isMaterialId } from '../../render/art/manifest';
import { viewDirection } from '../../render/scene/debugCamera';
import {
  CELL_W,
  DEFAULT_MACRO_ID,
  GALLERY_DISTANCE,
  MACRO_DISTANCE,
  PROP_MATERIAL_IDS,
  ROWS,
  SWATCH,
  benchCameras,
  benchMaterialIds,
  columnsFor,
  layoutSwatches,
  nextMacro,
  pickMacro,
  uvRepeats,
  wallWidth,
} from './bench';

describe('materials bench', () => {
  const ids = benchMaterialIds(LAUNDRY_ROOM);
  const swatches = layoutSwatches(ids);

  it('shows every laundry brush material and the prop ids once, grouped by family', () => {
    const brushIds = new Set(LAUNDRY_ROOM.brushes.map((b) => b.material));
    for (const id of brushIds) expect(ids).toContain(id);
    for (const id of PROP_MATERIAL_IDS) expect(ids).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(30);
    for (const id of ids) expect(isMaterialId(id), id).toBe(true);
    expect(ids).toContain(DEFAULT_MACRO_ID);
    // Families stay together.
    const families = ids.map((id) => id.split('-')[0]);
    const seen = new Set<string>();
    let last = '';
    for (const f of families) {
      if (f !== last) {
        expect(seen.has(f!), `family ${f} split`).toBe(false);
        seen.add(f!);
        last = f!;
      }
    }
  });

  it('lays the swatches out in two rows with no overlaps', () => {
    expect(swatches).toHaveLength(ids.length);
    const columns = columnsFor(ids.length);
    expect(wallWidth(ids.length)).toBe(columns * CELL_W);
    const keys = new Set(swatches.map((s) => `${s.column},${s.row}`));
    expect(keys.size).toBe(swatches.length);
    for (const s of swatches) {
      expect(s.row).toBeLessThan(ROWS);
      expect(s.column).toBeLessThan(columns);
      // Sphere above its plane with a gap, both clear of the floor.
      expect(s.sphere.y - SWATCH / 2).toBeGreaterThan(s.plane.y + SWATCH / 2);
      expect(s.plane.y - SWATCH / 2).toBeGreaterThan(0);
    }
    const xs = [...new Set(swatches.map((s) => s.plane.x))].sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeCloseTo(CELL_W);
    // Centred on x = 0.
    expect(xs[0]! + xs[xs.length - 1]!).toBeCloseTo(0);
  });

  it('puts the macro camera 0.5 m from the plane, looking straight at it', () => {
    const macro = pickMacro(swatches, null);
    expect(macro.id).toBe(DEFAULT_MACRO_ID);
    const cams = benchCameras(swatches, macro);
    expect(cams.map((c) => c.name)).toEqual(['gallery', 'wall', 'macro', 'macro-sphere']);
    const cam = cams.find((c) => c.name === 'macro')!;
    const p = cam.pose.position;
    expect(p.z - macro.plane.z).toBeCloseTo(MACRO_DISTANCE);
    expect(p.x).toBeCloseTo(macro.plane.x);
    expect(p.y).toBeCloseTo(macro.plane.y);
    const dir = viewDirection(cam.pose.yaw, cam.pose.pitch);
    expect(dir.z).toBeCloseTo(-1);
    // Sphere camera: 0.5 m from the surface, so 1.0 m from the centre.
    const sphereCam = cams.find((c) => c.name === 'macro-sphere')!;
    const q = sphereCam.pose.position;
    const d = Math.hypot(q.x - macro.sphere.x, q.y - macro.sphere.y, q.z - macro.sphere.z);
    expect(d).toBeCloseTo(SWATCH / 2 + MACRO_DISTANCE);
    // Gallery: 5 m from the plane of the planes.
    const gallery = cams.find((c) => c.name === 'gallery')!;
    expect(gallery.pose.position.z).toBeCloseTo(GALLERY_DISTANCE);
  });

  it('cycles the macro target and honours ?material=', () => {
    expect(pickMacro(swatches, 'steel-drain').id).toBe('steel-drain');
    expect(pickMacro(swatches, 'nope').id).toBe(DEFAULT_MACRO_ID);
    let s = swatches[0]!;
    const seen = new Set<string>();
    for (let i = 0; i < swatches.length; i++) {
      seen.add(s.id);
      s = nextMacro(swatches, s);
    }
    expect(seen.size).toBe(swatches.length);
    expect(s).toBe(swatches[0]);
  });

  it('scales UVs so a swatch shows the texture at its game tiling', () => {
    // A 1 m plane over a 0.6 m real tile (24 m in game) shows 1/24 of a repeat.
    expect(uvRepeats(1, 24)).toBeCloseTo(1 / 24);
    expect(uvRepeats(32, 40)).toBeCloseTo(0.8);
  });
});
