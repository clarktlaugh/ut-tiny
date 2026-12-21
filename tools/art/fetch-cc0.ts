/**
 * Fetches CC0 texture sets listed in tools/art/sources.json into .cache/cc0/<set>/.
 *
 *   node tools/art/fetch-cc0.ts [--set <id>] [--res 1k]
 *
 * Poly Haven: per-map files from api.polyhaven.com/files/<id>, md5-verified.
 * ambientCG: one zip per set and resolution, integrity-checked with `unzip -t`.
 * Re-running skips what is already present and verified. The first fetch of a
 * set records license, source URL and fetch date in its sources.json entry.
 * Downloads live in .cache/ (gitignored) and are never committed.
 */
// The project has no @types/node; these are Node built-ins.
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { createHash } from 'node:crypto';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { execFileSync } from 'node:child_process';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { fileURLToPath } from 'node:url';

declare const process: { argv: string[]; exitCode?: number };

interface SetEntry {
  id: string;
  source: 'polyhaven' | 'ambientcg';
  /** Poly Haven map keys to fetch (default below). */
  maps?: string[];
  license?: string;
  url?: string;
  fetched?: string;
}

interface PolyFile {
  url: string;
  md5?: string;
}

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SOURCES = fileURLToPath(new URL('./sources.json', import.meta.url));
const DEFAULT_MAPS = ['Diffuse', 'nor_gl', 'Rough', 'AO', 'arm', 'Displacement'];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function download(url: string): Promise<Uint8Array> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');

function fileStamp(path: string): string {
  return md5(readFileSync(path));
}

async function fetchPolyHaven(entry: SetEntry, res: string, dir: string): Promise<string> {
  const api = `https://api.polyhaven.com/files/${entry.id}`;
  const listing = (await (await fetch(api)).json()) as Record<
    string,
    Record<string, Record<string, PolyFile>>
  >;
  const wanted = entry.maps ?? DEFAULT_MAPS;
  let fetched = 0;
  for (const map of wanted) {
    const file = listing[map]?.[res]?.['jpg'];
    if (!file) {
      console.log(`  ${map}: no ${res} jpg, skipped`);
      continue;
    }
    const name = `${entry.id}_${map}_${res}.jpg`;
    const dest = `${dir}/${name}`;
    if (existsSync(dest) && (!file.md5 || fileStamp(dest) === file.md5)) {
      console.log(`  ${name}: present`);
      continue;
    }
    const bytes = await download(file.url);
    if (file.md5 && md5(bytes) !== file.md5) throw new Error(`${name}: md5 mismatch`);
    writeFileSync(`${dest}.part`, bytes);
    renameSync(`${dest}.part`, dest);
    fetched++;
    console.log(`  ${name}: downloaded${file.md5 ? ' (md5 ok)' : ''}`);
  }
  console.log(fetched ? `${entry.id}: ${fetched} file(s) fetched` : `${entry.id}: up to date`);
  return `https://polyhaven.com/a/${entry.id}`;
}

async function fetchAmbientCg(entry: SetEntry, res: string, dir: string): Promise<string> {
  const tag = `${entry.id}_${res.toUpperCase()}-JPG`;
  const marker = `${dir}/.${tag}.ok`;
  if (existsSync(marker)) {
    console.log(`${entry.id}: up to date`);
  } else {
    const zip = `${dir}/${tag}.zip`;
    writeFileSync(zip, await download(`https://ambientcg.com/get?file=${tag}.zip`));
    execFileSync('unzip', ['-tq', zip], { stdio: 'ignore' });
    execFileSync('unzip', ['-oq', zip, '-d', dir]);
    rmSync(zip);
    writeFileSync(marker, new Date().toISOString());
    console.log(`${entry.id}: downloaded and unpacked (${readdirSync(dir).length} files)`);
  }
  return `https://ambientcg.com/view?id=${entry.id}`;
}

async function main(): Promise<void> {
  const only = arg('set');
  const res = arg('res') ?? '1k';
  const doc = JSON.parse(readFileSync(SOURCES, 'utf8')) as { sets: SetEntry[] };
  const entries = doc.sets.filter((s) => !only || s.id === only);
  if (!entries.length) throw new Error(`no set "${only ?? ''}" in tools/art/sources.json`);
  let dirty = false;
  for (const entry of entries) {
    const dir = `${ROOT}.cache/cc0/${entry.id}`;
    mkdirSync(dir, { recursive: true });
    const url =
      entry.source === 'polyhaven'
        ? await fetchPolyHaven(entry, res, dir)
        : await fetchAmbientCg(entry, res, dir);
    if (!entry.fetched) {
      entry.license = 'CC0';
      entry.url = url;
      entry.fetched = new Date().toISOString().slice(0, 10);
      dirty = true;
    }
  }
  if (dirty) writeFileSync(SOURCES, `${JSON.stringify(doc, null, 2)}\n`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
