import { describe, expect, it } from 'vitest';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { ART_BUDGET } from '../../src/render/art/manifest';
import { KIDS_BEDROOM } from '../../src/maps/kids-bedroom';
import { KITCHEN } from '../../src/maps/kitchen';
import { HOME_THEATER } from '../../src/maps/home-theater';

const ROOT = new URL('../../', import.meta.url).pathname;
const DIR = `${ROOT}public/maps/shared/textures`;
const MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
/** docs/ART.md section 6: 8 MB for the laundry room, 24 MB since P95 (seven M6 maps share it). */
const BUDGET_BYTES = ART_BUDGET.sharedTextureBytes;

/**
 * M6 families (P95) whose CC0 set has not been packed yet. Each map's textures packet
 * (P101, P109, P118, P126, P134, P142, P150) adds the set to the index and removes the
 * family from this list; a family left here once its set exists fails the test below.
 */
const AWAITING_SET = new Set(['felt', 'mirror']);

interface Index {
  sets: Record<
    string,
    {
      source: string;
      license: string;
      url: string;
      tileMeters: number;
      files: Record<string, string>;
    }
  >;
  families: Record<string, string>;
  detail: Record<string, { normal: string; rough: string }>;
}

const index = JSON.parse(readFileSync(`${DIR}/index.json`, 'utf8')) as Index;

/** Family names from the table in docs/ART.md section 4. */
function artFamilies(): string[] {
  const text = readFileSync(`${ROOT}docs/ART.md`, 'utf8');
  const start = text.indexOf('| Family ');
  const names: string[] = [];
  for (const line of text.slice(start).split('\n')) {
    if (!line.startsWith('|')) break;
    const m = /^\|\s*`([a-z]+)`/.exec(line);
    if (m?.[1]) names.push(m[1]);
  }
  return names;
}

function walk(dir: string): string[] {
  return (readdirSync(dir) as string[]).flatMap((n) => {
    const p = `${dir}/${n}`;
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('shared CC0 textures', () => {
  it('reads the family list from docs/ART.md', () => {
    expect(artFamilies().length).toBeGreaterThanOrEqual(29);
    for (const family of AWAITING_SET) expect(artFamilies()).toContain(family);
  });

  it('has a set and detail maps for every family', () => {
    for (const family of artFamilies()) {
      // `decal` (P81) is textured per decal from the map's decal index, never from a shared set.
      if (family === 'decal') continue;
      if (AWAITING_SET.has(family)) {
        expect(
          index.families[family],
          `${family} set landed: drop it from AWAITING_SET`,
        ).toBeUndefined();
        continue;
      }
      const set = index.families[family] as string;
      expect(set, `family ${family} has no set`).toBeDefined();
      expect(index.sets[set], `set ${set}`).toBeDefined();
      expect(index.detail[family], `detail ${family}`).toBeDefined();
    }
  });

  it('references only files that exist and are KTX2', () => {
    const refs = [
      ...Object.values(index.sets).flatMap((s) => Object.values(s.files)),
      ...Object.values(index.detail).flatMap((d) => [d.normal, d.rough]),
    ];
    expect(refs.length).toBeGreaterThan(60);
    for (const ref of refs) {
      const path = `${DIR}/${ref}`;
      expect(existsSync(path), ref).toBe(true);
      const head = readFileSync(path).subarray(0, 12);
      expect([...head], ref).toEqual(MAGIC);
    }
  });

  it("resolves every Kid's Bedroom material id to KTX2 files (P101)", () => {
    const ids = new Set(KIDS_BEDROOM.brushes.map((b) => b.material).filter(Boolean) as string[]);
    for (const id of ids) {
      const family = id.split('-')[0] as string;
      const setId = index.families[family] as string;
      expect(setId, `${id}: family ${family} has no set`).toBeDefined();
      for (const ref of [...Object.values(index.sets[setId]!.files)]) {
        const head = readFileSync(`${DIR}/${ref}`).subarray(0, 12);
        expect([...head], `${id} ${ref}`).toEqual(MAGIC);
      }
      const d = index.detail[family]!;
      for (const ref of [d.normal, d.rough]) {
        expect([...readFileSync(`${DIR}/${ref}`).subarray(0, 12)], `${id} ${ref}`).toEqual(MAGIC);
      }
    }
  });

  it('resolves every Kitchen material id to KTX2 files (P109)', () => {
    const ids = new Set(KITCHEN.brushes.map((b) => b.material).filter(Boolean) as string[]);
    for (const id of ids) {
      const family = id.split('-')[0] as string;
      const setId = index.families[family] as string;
      expect(setId, `${id}: family ${family} has no set`).toBeDefined();
      for (const ref of [...Object.values(index.sets[setId]!.files)]) {
        const head = readFileSync(`${DIR}/${ref}`).subarray(0, 12);
        expect([...head], `${id} ${ref}`).toEqual(MAGIC);
      }
      const d = index.detail[family]!;
      for (const ref of [d.normal, d.rough]) {
        expect([...readFileSync(`${DIR}/${ref}`).subarray(0, 12)], `${id} ${ref}`).toEqual(MAGIC);
      }
    }
  });

  it('resolves every Home Theater material id to KTX2 files (P118)', () => {
    const ids = new Set(HOME_THEATER.brushes.map((b) => b.material).filter(Boolean) as string[]);
    for (const id of ids) {
      const family = id.split('-')[0] as string;
      const setId = index.families[family] as string;
      expect(setId, `${id}: family ${family} has no set`).toBeDefined();
      for (const ref of [...Object.values(index.sets[setId]!.files)]) {
        const head = readFileSync(`${DIR}/${ref}`).subarray(0, 12);
        expect([...head], `${id} ${ref}`).toEqual(MAGIC);
      }
      const d = index.detail[family]!;
      for (const ref of [d.normal, d.rough]) {
        expect([...readFileSync(`${DIR}/${ref}`).subarray(0, 12)], `${id} ${ref}`).toEqual(MAGIC);
      }
    }
  });

  it('every set has a CC0 license, a source URL and a tile size', () => {
    for (const [id, set] of Object.entries(index.sets)) {
      expect(set.license, id).toBe('CC0');
      expect(set.url, id).not.toBe('');
      expect(set.tileMeters, id).toBeGreaterThan(0);
    }
  });

  it('keeps the whole shared directory within the shared budget with no source images', () => {
    const files = walk(`${ROOT}public/maps/shared`);
    const total = files.reduce((sum, f) => sum + statSync(f).size, 0);
    expect(total).toBeLessThanOrEqual(BUDGET_BYTES);
    for (const f of files) expect(f).toMatch(/\.(ktx2|json)$/);
  });

  it('tools/art/sources.json entries are all CC0 with a URL', () => {
    const doc = JSON.parse(readFileSync(`${ROOT}tools/art/sources.json`, 'utf8')) as {
      sets: { id: string; license?: string; url?: string }[];
    };
    for (const s of doc.sets) {
      expect(s.license, s.id).toBe('CC0');
      expect(s.url, s.id).toMatch(/^https:\/\//);
    }
  });
});
