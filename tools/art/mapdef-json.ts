/**
 * Dumps a map module's MapDef to JSON for Blender.
 *
 *   node tools/art/mapdef-json.ts [<module> [<export> [<out.json>]]] [--verify]
 *
 * Defaults: src/maps/laundry-room.ts LAUNDRY_ROOM .cache/laundry-room.mapdef.json.
 * The module is loaded through Vite's ssrLoadModule (the same way
 * scripts/browser.ts starts Vite). With --verify the JSON is read back and
 * its brush, spawn and pickup counts are compared with the live MapDef;
 * exit code 1 on mismatch.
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
  brushes: unknown[];
  spawns: unknown[];
  pickups: unknown[];
}

const counts = (m: Counted): Record<string, number> => ({
  brushes: m.brushes.length,
  spawns: m.spawns.length,
  pickups: m.pickups.length,
});

async function main(): Promise<number> {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const verify = process.argv.includes('--verify');
  const [modulePath = 'src/maps/laundry-room.ts', exportName = 'LAUNDRY_ROOM', outArg] = args;
  const out = resolve(ROOT, outArg ?? '.cache/laundry-room.mapdef.json');

  const server = await createServer({
    root: ROOT,
    logLevel: 'warn',
    server: { middlewareMode: true },
    appType: 'custom',
  });
  try {
    const mod = (await server.ssrLoadModule(`/${modulePath}`)) as Record<string, unknown>;
    const mapDef = mod[exportName] as (Counted & { name: string }) | undefined;
    if (!mapDef) throw new Error(`${modulePath} has no export ${exportName}`);

    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(mapDef)}\n`);
    console.log(`wrote ${out}`);

    if (verify) {
      const back = JSON.parse(readFileSync(out, 'utf8')) as Counted;
      const want = counts(mapDef);
      const got = counts(back);
      const bad = Object.keys(want).filter((k) => want[k] !== got[k]);
      console.log(`counts: ${JSON.stringify(got)}`);
      if (bad.length) {
        console.error(`MISMATCH in ${bad.join(', ')}: expected ${JSON.stringify(want)}`);
        return 1;
      }
      console.log('verify ok');
    }
    return 0;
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
