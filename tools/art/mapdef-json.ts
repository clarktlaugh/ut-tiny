/**
 * Dumps registered maps' MapDefs to JSON for Blender (P63, P96).
 *
 *   node tools/art/mapdef-json.ts [--map <key|dir>] [--verify]
 *   node tools/art/mapdef-json.ts <module> [<export> [<out.json>]] [--verify]   (one module)
 *
 * By default every map in `src/maps/index.ts` (`MAP_LIST`) is written to
 * `.cache/<key>.mapdef.json`, and the registry itself to `.cache/maps.json`:
 * `[{ key, name, dir, mapdef, art }]`, which the Blender library
 * (`lib/maps.py`), `run.sh`, the decal builder, `art-bake.sh` and
 * `build-map.sh` read to turn a key or an art directory into the other.
 * `--map` writes one map (and still refreshes `.cache/maps.json`). The modules
 * are loaded through Vite's ssrLoadModule (the same way scripts/browser.ts
 * starts Vite). With --verify each JSON is read back and its brush, spawn and
 * pickup counts are compared with the live MapDef; exit code 1 on mismatch.
 */
// The project has no @types/node; these are Node built-ins.
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { dirname, resolve } from 'node:path';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

declare const process: { argv: string[]; exitCode?: number };

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

interface Counted {
  name: string;
  brushes: unknown[];
  spawns: unknown[];
  pickups: unknown[];
  art?: { manifest: string };
}

interface Entry {
  key: string;
  name: string;
  dir: string;
}

const counts = (m: Counted): Record<string, number> => ({
  brushes: m.brushes.length,
  spawns: m.spawns.length,
  pickups: m.pickups.length,
});

/** Writes one MapDef; with `verify`, reads it back and compares the counts. */
function dump(mapDef: Counted, out: string, verify: boolean): boolean {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(mapDef)}\n`);
  console.log(`wrote ${out}`);
  if (!verify) return true;
  const back = JSON.parse(readFileSync(out, 'utf8')) as Counted;
  const want = counts(mapDef);
  const got = counts(back);
  const bad = Object.keys(want).filter((k) => want[k] !== got[k]);
  console.log(`${mapDef.name} counts: ${JSON.stringify(got)}`);
  if (bad.length) {
    console.error(`MISMATCH in ${bad.join(', ')}: expected ${JSON.stringify(want)}`);
    return false;
  }
  console.log(`${mapDef.name} verify ok`);
  return true;
}

function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<number> {
  const only = option('map');
  const args = process.argv
    .slice(2)
    .filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--map');
  const verify = process.argv.includes('--verify');

  const server = await createServer({
    root: ROOT,
    logLevel: 'warn',
    server: { middlewareMode: true },
    appType: 'custom',
  });
  try {
    if (args.length) {
      // One module, as before P96: <module> [<export> [<out.json>]].
      const [modulePath, exportName = 'default', outArg] = args as [string, string?, string?];
      const mod = (await server.ssrLoadModule(`/${modulePath}`)) as Record<string, unknown>;
      const mapDef = mod[exportName] as Counted | undefined;
      if (!mapDef) throw new Error(`${modulePath} has no export ${exportName}`);
      return dump(mapDef, resolve(ROOT, outArg ?? `.cache/${mapDef.name}.mapdef.json`), verify)
        ? 0
        : 1;
    }

    const registry = (await server.ssrLoadModule('/src/maps/index.ts')) as {
      MAP_LIST: readonly Entry[];
      MAPS: Record<string, Counted>;
    };
    const table = registry.MAP_LIST.map((e) => ({
      key: e.key,
      name: e.name,
      dir: e.dir,
      mapdef: `.cache/${e.key}.mapdef.json`,
      art: registry.MAPS[e.key]?.art?.manifest ?? null,
    }));
    const chosen = only ? table.filter((e) => e.key === only || e.dir === only) : table;
    if (!chosen.length) {
      throw new Error(
        `no registered map ${only}; have ${table.map((e) => `${e.key} (${e.dir})`).join(', ')}`,
      );
    }
    let ok = true;
    for (const e of chosen) ok = dump(registry.MAPS[e.key]!, resolve(ROOT, e.mapdef), verify) && ok;
    const tableOut = resolve(ROOT, '.cache/maps.json');
    writeFileSync(tableOut, `${JSON.stringify(table, null, 2)}\n`);
    console.log(`wrote ${tableOut} (${table.length} maps)`);
    return ok ? 0 : 1;
  } finally {
    await server.close();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  },
);
