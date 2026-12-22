/**
 * Loads the detail GLBs (P74) in headless Chromium through three.js and screenshots them:
 * proves GLTFLoader reads the scatter's EXT_mesh_gpu_instancing (one InstancedMesh per
 * kind, instance counts as `detail.json` records them) and the decal quads, and that every
 * decal KTX2 transcodes.
 *
 *   node tools/art/blender/detail/preview.ts [--camera machines] [--look x,y,z:x,y,z] [--out <dir>]
 *
 * Fails on any page error or console error, a kind that is not instanced, a count that
 * differs from detail.json, a decal without `uv1` or without its texture. Needs
 * `npm ci --prefix scripts` (playwright-core) and a Chromium (CHROMIUM, or /opt/pw-browsers).
 */
// The project has no @types/node; this file runs in Node only.
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { join, resolve } from 'node:path';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- installed under scripts/, not the root package.
import { chromium } from '../../../../scripts/node_modules/playwright-core/index.mjs';
import { createServer } from 'vite';

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exit(code: number): never;
};

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url)) as string;
const PAGE = '/tools/art/blender/detail/preview.html';

const argv = process.argv.slice(2);
/** `--name value` or `--name=value` (a `--look` value starts with `-` for negative x). */
const opt = (name: string, fallback: string): string => {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = argv.indexOf(`--${name}`);
  return i !== -1 && argv[i + 1] ? argv[i + 1]! : fallback;
};
const look = opt('look', '');
const cam = opt('camera', 'machines');
const outDir = resolve(ROOT, opt('out', 'tools/art/blender/detail/renders')) as string;
mkdirSync(outDir, { recursive: true });

const record = JSON.parse(
  readFileSync(`${ROOT}public/maps/laundry/decals/detail.json`, 'utf8'),
) as {
  scatter: { kinds: Record<string, { count: number; material: string }> };
  decals: { placed: unknown[] };
};

const server = await createServer({
  root: ROOT,
  logLevel: 'warn',
  server: { port: 0, strictPort: false, host: '127.0.0.1' },
});
await server.listen();
const base = server.resolvedUrls?.local[0]?.replace(/\/$/, '');
if (!base) throw new Error('vite reported no local URL');

const candidate = process.env.CHROMIUM ?? '/opt/pw-browsers/chromium';
const browser = await chromium.launch({
  headless: true,
  ...(existsSync(candidate) ? { executablePath: candidate } : {}),
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ],
});
let failed = false;
const fail = (msg: string): void => {
  failed = true;
  console.error(`FAIL ${msg}`);
};
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m: { type(): string; text(): string }) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });
  const query = look ? `look=${encodeURIComponent(look)}` : `camera=${encodeURIComponent(cam)}`;
  await page.goto(`${base}${PAGE}?${query}`);
  await page.waitForFunction(() => document.body.dataset.ready === '1', undefined, {
    timeout: 120_000,
  });
  const file = join(outDir, `three-${look ? 'look' : cam}.jpg`) as string;
  await page.screenshot({ path: file, type: 'jpeg', quality: 88 });
  const r = (await page.evaluate(() => window.__detail)) as {
    instanced: { name: string; count: number; material: string }[];
    decals: { name: string; material: string; uv1: boolean; textured: boolean }[];
    textures: number;
    drawCalls: number;
  };
  for (const i of r.instanced) console.log(`instanced ${i.name}: ${i.count} × ${i.material}`);
  for (const [kind, k] of Object.entries(record.scatter.kinds)) {
    const got = r.instanced.filter((i) => i.material === k.material);
    const count = got.reduce((a, i) => a + i.count, 0);
    if (got.length !== 1) fail(`${kind}: ${got.length} InstancedMesh (want 1)`);
    if (count !== k.count) fail(`${kind}: ${count} instances (detail.json says ${k.count})`);
  }
  if (r.decals.length !== record.decals.placed.length) {
    fail(`${r.decals.length} decal meshes (detail.json says ${record.decals.placed.length})`);
  }
  for (const d of r.decals) {
    if (!d.uv1) fail(`${d.name}: no uv1`);
    if (!d.textured) fail(`${d.name}: slot ${d.material} has no KTX2 texture`);
  }
  console.log(`${r.decals.length} decals, ${r.textures} KTX2 textures, ${r.drawCalls} draw calls`);
  console.log(file);
  if (errors.length) fail(errors.join('\n'));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
