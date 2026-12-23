/**
 * Screenshot set and shader check for the art renderer (P72).
 *
 *   node src/render/art/capture.ts [--out src/render/art/screenshots] [--only <name>]
 *
 * Starts a Vite dev server and headless Chromium (SwiftShader, like CI), loads
 * `/demos/scene.html?art=1` at each of the laundry room's six cameras (the
 * poses of P69's reference stills in `docs/art/laundry/`) plus a probe-lighting
 * still with one pawn on the dryer top and one in the drum, P81's decal and
 * scatter close-ups (0.5 m and 20 m), and a phone shot;
 * waits for `body[data-ready="1"]` (which the demo sets only after the art
 * finished), writes a JPEG per shot and `report.json`. It fails on any page or
 * console error, when the art did not load, or when a static material did
 * not compile with the lightmap hooks. Two fallback shots (`?art=0` and a
 * 404 manifest) must show the grey box with no errors.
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
  /** The art must be on (else it must have fallen back cleanly). */
  art: 'on' | 'failed' | 'off';
}

const CAMERAS = ['overview', 'machines', 'shelf', 'table', 'sink', 'hose'] as const;

const PROBE_PAWNS = '48,34.9,-30;48,6.9,-32';

const SHOTS: readonly Shot[] = [
  ...CAMERAS.map((name): Shot => ({
    device: 'desktop',
    name,
    query: `art=1&camera=${name}`,
    art: 'on',
  })),
  // Probe lighting: one pawn on the dryer top under the bulb, one in the drum
  // room lit by the drum lamp; the same scene framed close on each pawn.
  {
    device: 'desktop',
    name: 'probes-dryer-top',
    query: `art=1&pawns=${PROBE_PAWNS}&pose=42,38,-21,48,35,-30`,
    art: 'on',
  },
  {
    device: 'desktop',
    name: 'probes-drum',
    query: `art=1&pawns=${PROBE_PAWNS}&pose=47,10,-16,48,7,-32`,
    art: 'on',
  },
  // P81 decals and scatter: the detergent label and the left-wall scuffs straight on at
  // 0.5 m and 20 m (polygon offset: no z-fighting at either), the washer console print
  // with its fingerprints, the detergent granules on the shelf, and lint and dust by
  // the dryer (probe-lit per instance, in their tints).
  {
    device: 'desktop',
    name: 'decal-label-0.5m',
    query: 'art=1&pose=-20,77.5,-42.48,-20,77.5,-43',
    art: 'on',
  },
  {
    device: 'desktop',
    name: 'decal-label-20m',
    query: 'art=1&pose=-20,77.5,-23,-20,77.5,-43',
    art: 'on',
  },
  {
    device: 'desktop',
    name: 'decal-scuffs-0.5m',
    query: 'art=1&pose=-59.48,5.6,-38,-60,5.6,-38',
    art: 'on',
  },
  {
    device: 'desktop',
    name: 'decal-scuffs-20m',
    query: 'art=1&pose=-40,5.6,-38,-60,5.6,-38',
    art: 'on',
  },
  {
    device: 'desktop',
    name: 'decal-console',
    query: 'art=1&pose=22,38,-35,20,35.5,-42.6',
    art: 'on',
  },
  {
    device: 'desktop',
    name: 'scatter-shelf',
    query: 'art=1&pose=-19,75,-35.5,-19.5,72,-41.5',
    art: 'on',
  },
  {
    device: 'desktop',
    name: 'scatter-floor',
    query: 'art=1&pose=44,4,-6,50,0.3,-15',
    art: 'on',
  },
  { device: 'phone', name: 'overview', query: 'art=1&camera=overview&perf=1', art: 'on' },
  { device: 'desktop', name: 'fallback-art-off', query: 'art=0&camera=overview', art: 'off' },
  {
    device: 'desktop',
    name: 'fallback-404',
    query: 'art=1&manifest=/maps/nowhere/art.json&camera=overview',
    art: 'failed',
  },
];

interface ShaderReport {
  statics: number;
  staticsHooked: number;
  staticsCompiled: number;
  probeLit: number;
  programs: number;
  artPrograms: number;
}

interface ShotReport {
  shot: string;
  file: string;
  artStatus: string;
  fps: number;
  drawCalls: number;
  triangles: number;
  textures: number;
  shaders: ShaderReport;
  warnings: string[];
  errors: string[];
  loadMs: number;
}

const ROOT = fileURLToPath(new URL('../../..', import.meta.url)) as string;
const argv = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i !== -1 && argv[i + 1] ? argv[i + 1]! : fallback;
};
const outDir = resolve(ROOT, opt('out', 'src/render/art/screenshots')) as string;
const only = opt('only', '');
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
        : { viewport: { width: 960, height: 540 } },
    );
    const page = await context.newPage();
    const errors: string[] = [];
    const warnings: string[] = [];
    page.on('pageerror', (err: Error) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg: { type(): string; text(): string }) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
      // Chromium's own driver notes (ReadPixels stalls from the screenshot) are not ours.
      if (msg.type() === 'warning' && !/GL Driver Message/.test(msg.text()))
        warnings.push(msg.text());
    });
    const started = Date.now();
    await page.goto(`${base}/demos/scene.html?${shot.query}&card=0`);
    await page.waitForFunction(() => document.body.dataset.ready === '1', undefined, {
      timeout: 180_000,
    });
    const loadMs = Date.now() - started;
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
      const demo = (
        window as unknown as {
          __sceneDemo: {
            artStatus: string;
            renderer: {
              info: {
                render: { calls: number; triangles: number };
                memory: { textures: number };
              };
            };
            shaderReport(): ShaderReport;
          };
        }
      ).__sceneDemo;
      const info = demo.renderer.info;
      return {
        artStatus: demo.artStatus,
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        textures: info.memory.textures,
        shaders: demo.shaderReport(),
      };
    });
    await context.close();
    const report: ShotReport = {
      shot: label,
      file,
      fps: Math.round(fps * 10) / 10,
      loadMs,
      warnings,
      errors,
      ...numbers,
    };
    reports.push(report);
    const s = report.shaders;
    console.log(
      `${label}: art ${report.artStatus} in ${(loadMs / 1000).toFixed(1)}s, ${report.fps} fps, ` +
        `${report.drawCalls} draw calls, ${report.triangles} tris, ${report.textures} textures, ` +
        `${s.staticsHooked}/${s.statics} statics hooked (${s.staticsCompiled} compiled), ${s.probeLit} probe-lit, ` +
        `${s.artPrograms}/${s.programs} art programs, ${warnings.length} warnings -> ${file}`,
    );
    if (errors.length) {
      failed = true;
      console.error(`${label}: ${errors.join('; ')}`);
    }
    if (report.artStatus !== shot.art) {
      failed = true;
      console.error(`${label}: expected art ${shot.art}, got ${report.artStatus}`);
    }
    if (shot.art === 'on') {
      if (s.statics === 0 || s.staticsHooked !== s.statics || s.staticsCompiled === 0) {
        failed = true;
        console.error(
          `${label}: expected every static to carry the lightmap hooks and the visible ones compiled (${s.staticsHooked}/${s.statics} hooked, ${s.staticsCompiled} compiled)`,
        );
      }
      if (s.probeLit === 0) {
        failed = true;
        console.error(`${label}: no probe-lit material in the scene`);
      }
    } else if (warnings.length !== (shot.art === 'failed' ? 1 : 0)) {
      failed = true;
      console.error(
        `${label}: expected ${shot.art === 'failed' ? 'one warning' : 'no warnings'}, got ${warnings.length}: ${warnings.join('; ')}`,
      );
    }
  }
} finally {
  await browser.close();
  await server.close();
}

writeFileSync(join(outDir, 'report.json'), JSON.stringify(reports, null, 2) + '\n');
if (failed) {
  console.error('art capture FAILED');
  process.exit(1);
}
console.log('art capture ok');
