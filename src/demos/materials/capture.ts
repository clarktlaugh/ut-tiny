/**
 * Screenshot set and shader check for the materials bench (P65).
 *
 *   node src/demos/materials/capture.ts [--out src/demos/materials/screenshots] [--only <name>]
 *
 * Starts a Vite dev server and headless Chromium (SwiftShader, like CI),
 * loads `/demos/materials.html` once per shot on desktop (1280 × 720) and on
 * an emulated landscape phone, waits for `body[data-ready="1"]`, writes a
 * JPEG per shot and a `report.json` with the numbers. It fails on any page or
 * console error, on a material whose compiled fragment shader lacks the
 * detail hooks or did not link (checked from the `wall` camera, where every
 * swatch is in view and therefore compiled), and on any material that fell
 * back to the placeholder because its KTX2 set was missing.
 *
 * Needs `npm ci --prefix scripts` (playwright-core) and a Chromium at
 * `$CHROMIUM`, `/opt/pw-browsers/chromium`, or Playwright's own download.
 */
// The project has no @types/node; this file runs in Node only.
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { join, resolve } from 'node:path';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- installed under scripts/, not the root package.
import { chromium, devices } from '../../../scripts/node_modules/playwright-core/index.mjs';
import { createServer } from 'vite';

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exit(code: number): never;
};

interface Shot {
  device: 'desktop' | 'phone';
  name: string;
  query: string;
  /** Check that every material compiled with the hooks (all swatches in view). */
  checkShaders?: boolean;
}

const SHOTS: readonly Shot[] = [
  { device: 'desktop', name: 'wall', query: 'camera=wall', checkShaders: true },
  { device: 'desktop', name: 'gallery', query: 'camera=gallery' },
  { device: 'desktop', name: 'macro-towel-detail', query: 'camera=macro&material=fabric-towel' },
  {
    device: 'desktop',
    name: 'macro-towel-nodetail',
    query: 'camera=macro&material=fabric-towel&detail=0',
  },
  { device: 'desktop', name: 'macro-steel-detail', query: 'camera=macro&material=steel-drain' },
  {
    device: 'desktop',
    name: 'macro-steel-nodetail',
    query: 'camera=macro&material=steel-drain&detail=0',
  },
  {
    device: 'desktop',
    name: 'macro-concrete-detail',
    query: 'camera=macro&material=floor-concrete',
  },
  { device: 'desktop', name: 'macro-wood-detail', query: 'camera=macro&material=wood-shelf' },
  {
    device: 'desktop',
    name: 'macro-sphere-enamel',
    query: 'camera=macro-sphere&material=enamel-washer',
  },
  { device: 'phone', name: 'gallery', query: 'camera=gallery&perf=1', checkShaders: false },
  { device: 'phone', name: 'macro-towel-detail', query: 'camera=macro&material=fabric-towel' },
];

interface ShaderReport {
  materials: number;
  hooked: number;
  linked: number;
  uncompiled: number;
  fallbacks: string[];
  detailFallbacks: string[];
  programs: number;
}

interface ShotReport {
  shot: string;
  file: string;
  fps: number;
  drawCalls: number;
  triangles: number;
  textures: number;
  shaders: ShaderReport;
  errors: string[];
}

const ROOT = fileURLToPath(new URL('../../..', import.meta.url)) as string;
const argv = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i !== -1 && argv[i + 1] ? argv[i + 1]! : fallback;
};
const outDir = resolve(ROOT, opt('out', 'src/demos/materials/screenshots')) as string;
const only = opt('only', '');
/** Extra query parameters for every shot (`--extra uncompressed=1`). */
const extra = opt('extra', '');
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

const reports: ShotReport[] = [];
let failed = false;
try {
  for (const shot of SHOTS) {
    const label = `${shot.device}-${shot.name}`;
    if (only && label !== only && shot.name !== only) continue;
    const context = await browser.newContext(
      shot.device === 'phone'
        ? { ...devices['Pixel 7 landscape'] }
        : { viewport: { width: 1280, height: 720 } },
    );
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err: Error) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg: { type(): string; text(): string }) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    await page.goto(`${base}/demos/materials.html?${shot.query}&card=0${extra ? `&${extra}` : ''}`);
    await page.waitForFunction(() => document.body.dataset.ready === '1', undefined, {
      timeout: 90_000,
    });
    // The page gives up waiting for textures after a while so the smoke check never hangs;
    // the screenshot set must show them all, so wait for the library itself.
    await page.evaluate(
      () =>
        (
          window as unknown as { __materialsBench: { library: { ready(): Promise<void> } } }
        ).__materialsBench.library.ready(),
      undefined,
    );
    // Two more frames so the detail toggle and camera are settled, then count frames for a second.
    const fps = await page.evaluate(
      () =>
        new Promise<number>((done) => {
          let n = 0;
          let start = 0;
          const tick = (t: number): void => {
            if (!start) start = t;
            n++;
            if (t - start >= 1000) done((n * 1000) / (t - start));
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
    );
    const file = join(outDir, `${label}.jpg`) as string;
    await page.screenshot({ path: file, type: 'jpeg', quality: 86 });
    const numbers = await page.evaluate(() => {
      const bench = (
        window as unknown as {
          __materialsBench: {
            renderer: {
              info: {
                render: { calls: number; triangles: number };
                memory: { textures: number };
              };
            };
            shaderReport(): ShaderReport;
          };
        }
      ).__materialsBench;
      const info = bench.renderer.info;
      return {
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        textures: info.memory.textures,
        shaders: bench.shaderReport(),
      };
    });
    await context.close();
    const report: ShotReport = { shot: label, file, fps: Math.round(fps), errors, ...numbers };
    reports.push(report);
    const s = report.shaders;
    console.log(
      `${label}: ${report.fps} fps, ${report.drawCalls} draw calls, ${report.textures} textures, ` +
        `${s.hooked}/${s.materials} hooked, ${s.linked} linked, ${s.uncompiled} uncompiled, ` +
        `${s.fallbacks.length} fallbacks -> ${file}`,
    );
    if (errors.length) {
      failed = true;
      console.error(`${label}: ${errors.join('; ')}`);
    }
    if (s.fallbacks.length) {
      failed = true;
      console.error(`${label}: placeholder fallback for ${s.fallbacks.join(', ')}`);
    }
    if (shot.checkShaders) {
      if (s.uncompiled !== 0 || s.hooked !== s.materials || s.linked !== s.materials) {
        failed = true;
        console.error(
          `${label}: expected every material compiled with the detail hooks ` +
            `(materials ${s.materials}, hooked ${s.hooked}, linked ${s.linked}, uncompiled ${s.uncompiled})`,
        );
      }
      if (s.detailFallbacks.length) {
        failed = true;
        console.error(
          `${label}: noise detail instead of the family maps for ${s.detailFallbacks.join(', ')}`,
        );
      }
    }
  }
} finally {
  await browser.close();
  await server.close();
}

writeFileSync(join(outDir, 'report.json'), JSON.stringify(reports, null, 2) + '\n');
if (failed) {
  console.error('materials capture FAILED');
  process.exit(1);
}
console.log('materials capture ok');
