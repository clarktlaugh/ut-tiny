/**
 * Loads the prop GLBs in headless Chromium through Three.js (GLTFLoader +
 * MeshoptDecoder) and screenshots them on the grey box from MapDef cameras.
 *
 *   node tools/art/blender/preview.ts [--camera machines[,overview]] [--out tools/art/blender/renders]
 *
 * Fails on any page error, a prop that did not load, or a mesh without the
 * Lightmap UV set. Needs `npm ci --prefix scripts` (playwright-core) and a
 * Chromium (PLAYWRIGHT_BROWSERS_PATH, or CHROMIUM at an executable).
 */
// The project has no @types/node; this file runs in Node only.
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { existsSync, mkdirSync } from 'node:fs';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { join, resolve } from 'node:path';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- installed under scripts/, not the root package.
import { chromium } from '../../../scripts/node_modules/playwright-core/index.mjs';
import { createServer } from 'vite';

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exit(code: number): never;
};

const ROOT = fileURLToPath(new URL('../../..', import.meta.url)) as string;
const PAGE = '/tools/art/blender/preview.html';

const argv = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i !== -1 && argv[i + 1] ? argv[i + 1]! : fallback;
};
const cameras = opt('camera', 'machines').split(',');
const outDir = resolve(ROOT, opt('out', 'tools/art/blender/renders')) as string;
mkdirSync(outDir, { recursive: true });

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
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m: { type(): string; text(): string }) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });
  for (const cam of cameras) {
    await page.goto(`${base}${PAGE}?camera=${encodeURIComponent(cam)}`);
    await page.waitForFunction(() => document.body.dataset.ready === '1', undefined, {
      timeout: 60_000,
    });
    const file = join(outDir, `three-${cam}.jpg`) as string;
    await page.screenshot({ path: file, type: 'jpeg', quality: 88 });
    const reports = (await page.evaluate(() => window.__props)) as Record<
      string,
      { nodes: string[]; triangles: number; materials: string[]; uv1: boolean }
    >;
    for (const [name, r] of Object.entries(reports ?? {})) {
      console.log(
        `${cam}: ${name} ${r.nodes.length} meshes, ${r.triangles} triangles, uv1=${r.uv1}, ${r.materials.length} materials`,
      );
      if (!r.nodes.length || !r.uv1) failed = true;
    }
    console.log(file);
  }
  if (errors.length) {
    failed = true;
    console.error(errors.join('\n'));
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
