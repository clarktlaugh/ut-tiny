/**
 * Material family contract (docs/ART.md section 4, P81): the closed list of
 * `MaterialId` families lives in three places that must agree, since each is
 * read by a different tool: `MATERIAL_FAMILIES` (the manifest parser and the
 * material library), `FAMILIES` / `COLORS` in `tools/art/blender/lib/materials.py`
 * (the Blender scripts, which cannot import TypeScript) and the table in
 * `docs/ART.md` (the handbook, which the texture test reads). Adding a family
 * is a Fable contracts packet that edits all three; this test is what fails
 * when one is missed.
 *
 * It also pins P81's `decal` family: `decal-*` is the slot convention of the
 * projected labels, prints and wear (`tools/art/decals/spec.ts`), so a manifest
 * or a decal index naming such a slot must parse.
 */
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { readFileSync } from 'node:fs';
import {
  DECAL_FAMILY,
  DecalIndexError,
  isDecalId,
  parseDecalIndex,
  resolveDecals,
} from '../../src/render/art/decals';
import { fakeDecalIndex, fakeManifest } from '../../src/render/art/fakeArtSource';
import {
  MATERIAL_FAMILIES,
  isMaterialId,
  materialFamily,
  parseArtManifest,
} from '../../src/render/art/manifest';
import { FAMILY_PHYSICS, resolveMaterialDef } from '../../src/render/materials/materialDef';
import { PLACEHOLDER_COLORS, placeholderColor } from '../../src/render/scene/materials';

const ROOT = new URL('../../', import.meta.url).pathname;

/** `FAMILIES = ( "floor", ... )` from the Python module, in order. */
function pythonFamilies(source: string): string[] {
  const m = /FAMILIES = \(([\s\S]*?)\)/.exec(source);
  if (!m) throw new Error('materials.py has no FAMILIES tuple');
  return [...m[1]!.matchAll(/"([a-z]+)"/g)].map((x) => x[1]!);
}

/** `COLORS = { "floor": 0x8A8378, ... }` from the Python module. */
function pythonColors(source: string): Record<string, number> {
  const m = /COLORS = \{([\s\S]*?)\}/.exec(source);
  if (!m) throw new Error('materials.py has no COLORS dict');
  const out: Record<string, number> = {};
  for (const x of m[1]!.matchAll(/"([a-z]+)":\s*0x([0-9A-Fa-f]{6})/g)) {
    out[x[1]!] = parseInt(x[2]!, 16);
  }
  return out;
}

/** Family names from the first table in docs/ART.md section 4 (as `tests/art/textures.test.ts` reads them). */
function docFamilies(text: string): string[] {
  const start = text.indexOf('| Family ');
  const names: string[] = [];
  for (const line of text.slice(start).split('\n')) {
    if (!line.startsWith('|')) break;
    const m = /^\|\s*`([a-z]+)`/.exec(line);
    if (m?.[1]) names.push(m[1]);
  }
  return names;
}

describe('material families', () => {
  const py = readFileSync(`${ROOT}tools/art/blender/lib/materials.py`, 'utf8') as string;
  const doc = readFileSync(`${ROOT}docs/ART.md`, 'utf8') as string;

  it('are the same list, in the same order, in TypeScript, Python and docs/ART.md', () => {
    expect(pythonFamilies(py)).toEqual([...MATERIAL_FAMILIES]);
    expect(docFamilies(doc)).toEqual([...MATERIAL_FAMILIES]);
  });

  it('have the same placeholder colour in TypeScript and Python, and a physics row each', () => {
    const colors = pythonColors(py);
    expect(Object.keys(colors).sort()).toEqual([...MATERIAL_FAMILIES].sort());
    for (const family of MATERIAL_FAMILIES) {
      expect(colors[family], family).toBe(PLACEHOLDER_COLORS[family]);
      expect(FAMILY_PHYSICS[family], family).toBeDefined();
    }
  });

  it('include decal (P81): decal-* ids parse as material ids and in a manifest', () => {
    expect(MATERIAL_FAMILIES).toContain(DECAL_FAMILY);
    for (const id of ['decal-label-detergent', 'decal-wear-rust-ring', 'decal-badge-quellvane']) {
      expect(isMaterialId(id), id).toBe(true);
      expect(materialFamily(id)).toBe('decal');
      expect(isDecalId(id)).toBe(true);
      expect(placeholderColor(id)).toBe(PLACEHOLDER_COLORS.decal);
    }
    expect(isDecalId('paper-label')).toBe(false);
    expect(isDecalId('decal')).toBe(false);
    // A manifest may list a decal slot under `materials` (the packer's slot check accepts it)...
    const manifest = parseArtManifest(
      fakeManifest({
        materials: { 'decal-label-detergent': { set: 'fabric-087', tiling: 12 } },
        decals: { index: 'decals/index.json' },
      }),
    );
    expect(Object.keys(manifest.materials)).toEqual(['decal-label-detergent']);
    expect(manifest.decals).toEqual({ index: 'decals/index.json' });
    // ...and resolves without a shared set: the decal family has none.
    const def = resolveMaterialDef('decal-label-detergent', { index: null });
    expect(def.family).toBe('decal');
    expect(def.set).toBeNull();
    expect(def.detailStrength).toBe(0);
  });

  it('include the nine M6 families (P95) after decal, each with a colour, a row and a parse', () => {
    const m6 = [
      'carpet',
      'leather',
      'foam',
      'felt',
      'stone',
      'laminate',
      'emissive',
      'mirror',
      'food',
    ];
    expect([...MATERIAL_FAMILIES].slice(-m6.length)).toEqual(m6);
    expect(MATERIAL_FAMILIES).toHaveLength(29);
    expect(new Set(MATERIAL_FAMILIES).size).toBe(29);
    for (const family of m6) {
      const id = `${family}-test`;
      expect(isMaterialId(id), id).toBe(true);
      expect(materialFamily(id)).toBe(family);
      expect(placeholderColor(id), id).toBe(PLACEHOLDER_COLORS[family]);
      // No two families share a grey-box colour: the layout demos tell them apart by it.
      const same = MATERIAL_FAMILIES.filter(
        (f) => PLACEHOLDER_COLORS[f] === PLACEHOLDER_COLORS[family],
      );
      expect(same, `${family} colour`).toEqual([family]);
    }
    // The physical models the §4 table promises.
    expect(FAMILY_PHYSICS.mirror!.metalness).toEqual([1, 1]);
    expect(FAMILY_PHYSICS.mirror!.roughness[1]).toBeLessThanOrEqual(0.05);
    expect(FAMILY_PHYSICS.emissive!.detailStrength).toBe(0);
    expect(FAMILY_PHYSICS.carpet!.sheen).toBeGreaterThan(0);
    expect(FAMILY_PHYSICS.felt!.sheen).toBeGreaterThan(0);
    expect(FAMILY_PHYSICS.leather!.clearcoat).toBeGreaterThan(0);
    expect(FAMILY_PHYSICS.laminate!.clearcoat).toBeGreaterThan(0);
    // The ids the M6 rooms will use parse in a manifest; `emissive-screen` is the slot the
    // renderer may animate (§7.2).
    const manifest = parseArtManifest(
      fakeManifest({
        materials: {
          'emissive-screen': { set: 'emissive-001', tiling: 40 },
          'felt-baize': { set: 'felt-001', tiling: 20 },
          'mirror-dresser': { set: 'mirror-001', tiling: 40 },
        },
      }),
    );
    expect(Object.keys(manifest.materials)).toEqual([
      'emissive-screen',
      'felt-baize',
      'mirror-dresser',
    ]);
    expect(() =>
      parseArtManifest(fakeManifest({ materials: { 'velvet-x': { set: 's', tiling: 1 } } })),
    ).toThrow(/known family/);
    // The laundry bundle still parses with the extended list.
    const laundry: unknown = JSON.parse(
      readFileSync(`${ROOT}public/maps/laundry/art.json`, 'utf8') as string,
    );
    expect(parseArtManifest(laundry).map).toBe('laundry-room');
  });

  it('read the decal index: slot, file, roughness per decal, keyed by slot with URLs', () => {
    const index = parseDecalIndex(fakeDecalIndex());
    expect(index.decals.map((d) => d.material)).toEqual([
      'decal-label-detergent',
      'decal-wear-scuffs',
    ]);
    const set = resolveDecals('/maps/laundry/decals/index.json', index);
    const label = set.byMaterial.get('decal-label-detergent')!;
    expect(label.url).toBe('/maps/laundry/decals/label-detergent.ktx2');
    expect(label.roughness).toBe(0.45);
    expect(label.kind).toBe('label');
    expect(label.size).toEqual({ w: 0.124, h: 0.186 });
    const bad = (edit: (d: Record<string, unknown>) => void, path: string): void => {
      const json = fakeDecalIndex() as { decals: Record<string, unknown>[] };
      edit(json.decals[0]!);
      try {
        parseDecalIndex(json);
      } catch (e) {
        expect(e).toBeInstanceOf(DecalIndexError);
        expect((e as DecalIndexError).path).toBe(path);
        return;
      }
      throw new Error(`expected ${path} to fail`);
    };
    bad((d) => (d.material = 'paper-label'), 'decals[0].material');
    bad((d) => (d.roughness = 1.5), 'decals[0].roughness');
    bad((d) => delete d.file, 'decals[0].file');
    bad((d) => (d.kind = 'sticker'), 'decals[0].kind');
    bad((d) => (d.material = 'decal-wear-scuffs'), 'decals[1].material'); // listed twice
    expect(() => parseDecalIndex({ version: 2, map: 'x', decals: [] })).toThrow(/version/);
  });

  it('reads the committed laundry decal index: 12 decals, every slot a decal id, files next to it', () => {
    const json: unknown = JSON.parse(
      readFileSync(`${ROOT}public/maps/laundry/decals/index.json`, 'utf8') as string,
    );
    const index = parseDecalIndex(json);
    expect(index.map).toBe('laundry-room');
    expect(index.decals).toHaveLength(12);
    for (const d of index.decals) {
      expect(d.material).toBe(`decal-${d.name}`);
      expect(d.file).toBe(`${d.name}.ktx2`);
      expect(d.roughness).toBeGreaterThan(0);
      expect(d.roughness).toBeLessThan(1);
    }
  });
});
