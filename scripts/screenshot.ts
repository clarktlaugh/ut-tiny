/**
 * Writes a PNG per camera of a demo (docs/DESIGN.md §18.3, §18.8).
 *
 *   node scripts/screenshot.ts [--demo scene|laundry-art-tour] [--map <key> [--art]] [--out dir]
 *                              [--camera name[,name]] [--width 1280] [--height 720] [--phone]
 *
 * `--demo scene` (the default, what the smoke job runs) loads the scene demo
 * frozen at tick 0 at each named map camera. `--map <key>` (P96) shoots any
 * registered map (`src/maps/index.ts`) instead of the laundry sketch, through
 * `demos/scene.html?map=<key>` with its cameras; add `--art` to load its art bundle. `--demo laundry-art-tour` loads
 * the art tour once at its first stop (`?tour=0`, which sets `data-ready`
 * only after the art bundle has loaded), then steps through every stop with
 * the page's `window.__artTour` and screenshots each; `--camera` limits the
 * stops. `--phone` uses an emulated landscape phone (touch, Pixel 7) instead
 * of a `--width × --height` desktop viewport. Output defaults to
 * `$TMPDIR/ut-tiny-screenshots`. Fails on any page or console error.
 */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { devices, type Page } from 'playwright-core';
import {
  DEMO_PATH,
  collectPageErrors,
  demoPath,
  parseArgs,
  startHarness,
  waitForReady,
} from './browser.ts';

/** The art bundle and its shaders take a while on SwiftShader; the preview smoke gives 150 s. */
const ART_READY_TIMEOUT_MS = 240_000;

const args = parseArgs(process.argv.slice(2));
const demo = args.get('demo') ?? 'scene';
const outDir = resolve(args.get('out') ?? join(tmpdir(), 'ut-tiny-screenshots'));
const width = Number(args.get('width') ?? 1280);
const height = Number(args.get('height') ?? 720);
const only = args.get('camera')?.split(',');
const phone = args.has('phone');
const mapKey = args.get('map');
const withArt = args.has('art');

/** A few frames so shadows, interpolation and the new camera settle. */
async function settle(page: Page, frames = 3): Promise<void> {
  await page.evaluate(
    (n) =>
      new Promise<void>((r) => {
        const step = (left: number): void => {
          if (left <= 0) r();
          else requestAnimationFrame(() => step(left - 1));
        };
        step(n);
      }),
    frames,
  );
}

function filterNames(names: string[]): string[] {
  const wanted = only ?? names;
  const unknown = wanted.filter((n) => !names.includes(n));
  if (unknown.length)
    throw new Error(`unknown camera(s) ${unknown.join(', ')}; have ${names.join(', ')}`);
  return wanted;
}

mkdirSync(outDir, { recursive: true });
const harness = await startHarness();
let failed = false;
try {
  const context = await harness.browser.newContext(
    phone ? { ...devices['Pixel 7 landscape'] } : { viewport: { width, height } },
  );
  const page = await context.newPage();

  if (demo === 'scene' && mapKey) {
    // A registered map: its cameras come from the registry the demo reads.
    const base = `${harness.baseUrl}${demoPath('scene')}?card=0&map=${encodeURIComponent(mapKey)}${withArt ? '&art=1' : ''}`;
    await page.goto(base);
    await waitForReady(page, withArt ? ART_READY_TIMEOUT_MS : undefined);
    const names = await page.evaluate(async (key) => {
      const mod = await import('/src/maps/index.ts');
      return mod.mapByKey(key)?.cameras.map((c: { name: string }) => c.name) ?? null;
    }, mapKey);
    if (!names) throw new Error(`--map ${mapKey}: not a registered map (src/maps/index.ts)`);
    for (const name of filterNames(names)) {
      const errors = collectPageErrors(page);
      await page.goto(`${base}&camera=${encodeURIComponent(name)}`);
      await waitForReady(page, withArt ? ART_READY_TIMEOUT_MS : undefined);
      await settle(page, withArt ? 3 : 2);
      const file = join(outDir, `${mapKey}-${name}.png`);
      await page.screenshot({ path: file });
      console.log(file);
      if (errors.length) {
        failed = true;
        console.error(`${name}: ${errors.join('; ')}`);
      }
    }
  } else if (demo === 'scene') {
    // Camera names are read from the same fixture the demo renders.
    await page.goto(`${harness.baseUrl}${DEMO_PATH}`);
    await waitForReady(page);
    const names = await page.evaluate(async () => {
      const mod = await import('/src/render/scene/fixtures/laundrySketch.ts');
      return mod.LAUNDRY_SKETCH.cameras.map((c: { name: string }) => c.name);
    });
    for (const name of filterNames(names)) {
      const errors = collectPageErrors(page);
      await page.goto(`${harness.baseUrl}${DEMO_PATH}?camera=${encodeURIComponent(name)}`);
      await waitForReady(page);
      await settle(page, 2);
      const file = join(outDir, `${name}.png`);
      await page.screenshot({ path: file });
      console.log(file);
      if (errors.length) {
        failed = true;
        console.error(`${name}: ${errors.join('; ')}`);
      }
    }
  } else if (demo === 'laundry-art-tour') {
    const errors = collectPageErrors(page);
    const url = `${harness.baseUrl}${demoPath(demo)}?tour=0&card=0`;
    console.log(`loading ${url}`);
    await page.goto(url);
    await waitForReady(page, ART_READY_TIMEOUT_MS);
    const info = await page.evaluate(() => ({
      names: window.__artTour!.stops.map((s) => s.name),
      art: window.__artTour!.client.artStatus,
    }));
    console.log(`art ${info.art}; ${info.names.length} stops`);
    if (info.art !== 'on') {
      failed = true;
      console.error(`art did not load (status ${info.art})`);
    }
    for (const name of filterNames(info.names)) {
      const ok = await page.evaluate((n) => window.__artTour!.goTo(n), name);
      if (!ok) throw new Error(`goTo(${name}) failed`);
      await settle(page, 3);
      const file = join(outDir, `${name}.png`);
      await page.screenshot({ path: file });
      console.log(file);
    }
    if (errors.length) {
      failed = true;
      console.error(errors.join('\n'));
    }
  } else {
    throw new Error(`--demo must be scene or laundry-art-tour, not ${demo}`);
  }
} finally {
  await harness.close();
}
process.exit(failed ? 1 : 0);
