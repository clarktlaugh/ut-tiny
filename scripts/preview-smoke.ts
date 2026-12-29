/**
 * Preview smoke check (docs/DESIGN.md §18.8): proves every hub demo plays on
 * a deployed build, on an emulated landscape phone and on desktop.
 *
 *   node scripts/preview-smoke.ts --pr 51 --sha <head sha> [--out dir]
 *   node scripts/preview-smoke.ts --base https://host --sha <sha>
 *   node scripts/preview-smoke.ts --self-test
 *
 * Waits (up to `--wait` minutes, default 15) until `<base>/version.json`
 * serves the head SHA (failing at once if Netlify's commit status on GitHub
 * says the deploy for that SHA failed), then loads each demo in `src/demos/registry.ts` once
 * per device. A demo fails on a console error, an uncaught page error, a
 * failed request, a bad HTTP status, `body[data-ready="1"]` never appearing
 * (the art-loading demos get `ART_READY_TIMEOUT_MS`, since `data-ready` waits
 * for the map's art bundle),
 * or a blank frame (the canvas, or the page when there is none, is
 * screenshotted a few seconds after load and must show several distinct
 * colors with real contrast). Only requests to the page's own host count:
 * the Netlify deploy-preview overlay talks to `app.netlify.com`, and its
 * failed requests, bad statuses and console errors are ignored. Screenshots go to `--out`
 * (default `$TMPDIR/ut-tiny-preview-smoke`). `EXTRA_PAGES` adds demo URLs with a
 * query (the scene demo with `?art=1`, P75).
 *
 * The art pages and manifests are derived (P96, `artPlan`): a registry demo or an
 * `EXTRA_PAGES` entry whose `map` (`src/maps/index.ts`) has `MapDef.art` set is an
 * art page, and that map's manifest is checked.
 * Before the demos, the art bundles are checked (P75): every derived manifest
 * must be served as `application/json` and parse, and each
 * `.ktx2` it names (lightmaps, environment) as `image/ktx2` and `.glb` as
 * `model/gltf-binary`. The SPA fallback answers a missing file with
 * `index.html` and a 200, so the type is what proves the file is there.
 *
 * `--self-test` runs the same checks against a local fixture server: a good
 * demo must pass, and demos that throw on load, log an error, never become
 * ready or draw a blank canvas must each fail. A third-party host that fails
 * or answers 404 must not fail a demo; a 404 from the demo's own host must.
 */
import { createServer, type Server } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, devices, type Browser, type BrowserContextOptions } from 'playwright-core';
import { parseArgs, ssrLoad } from './browser.ts';
import { DEMOS } from '../src/demos/registry.ts';

const CHROMIUM_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
];

/** Time after the first frame before the pixels are sampled. */
const SETTLE_MS = 4_000;
const READY_TIMEOUT_MS = 60_000;
/**
 * Pages that load the laundry art bundle (about 10 MB) set `data-ready` only
 * once it has loaded; SwiftShader on a CI runner also compiles the PBR shaders
 * slowly, so they get longer.
 */
const ART_READY_TIMEOUT_MS = 150_000;

/** Playwright's default is 30 s; a software-rendered art frame can be slow. */
const SCREENSHOT_TIMEOUT_MS = 90_000;

/** The art loader's failure warning (`SceneView.loadArt`). */
const ART_FAILURE_TEXT = 'placeholder brushes stay';

/** Demo pages loaded on top of the registry's, as `<slug>.html?<query>`, on `map` if set. */
export const EXTRA_PAGES: readonly PageSpec[] = [
  { slug: 'scene', query: 'art=1', label: 'scene-art', map: 'laundry-room' },
];

/** What the smoke derives from the demo and map registries (P96). */
export interface ArtPlan {
  /** Art manifests the deploy must serve, with their bundle files (P75). */
  readonly manifests: readonly string[];
  /** Page labels that load a map's art: the long timeout, the loading bar, the warning. */
  readonly slugs: ReadonlySet<string>;
}

/**
 * Art pages and manifests: a demo (or extra page) whose `map` has an art bundle is an
 * art page, and every such map's manifest is checked once. `mapArt` is map key → its
 * `MapDef.art.manifest`, or null for a grey-box map.
 */
export function artPlan(
  demos: readonly { slug: string; map?: string }[],
  extras: readonly PageSpec[],
  mapArt: Readonly<Record<string, string | null>>,
): ArtPlan {
  const manifests: string[] = [];
  const slugs = new Set<string>();
  const pages = [...demos.map((d) => ({ label: d.slug, map: d.map })), ...extras];
  for (const p of pages) {
    if (p.map === undefined) continue;
    if (!(p.map in mapArt)) throw new Error(`${p.label}: map ${p.map} is not registered`);
    const manifest = mapArt[p.map];
    if (!manifest) continue;
    slugs.add(p.label);
    if (!manifests.includes(manifest)) manifests.push(manifest);
  }
  return { manifests, slugs };
}

/** Map key → art manifest (or null) for every registered map, read through Vite. */
async function loadMapArt(): Promise<Record<string, string | null>> {
  const mod = await ssrLoad<{ MAPS: Record<string, { art?: { manifest: string } }> }>(
    '/src/maps/index.ts',
  );
  return Object.fromEntries(
    Object.entries(mod.MAPS).map(([key, map]) => [key, map.art?.manifest ?? null]),
  );
}

const POLL_MS = 15_000;

interface Device {
  readonly name: string;
  readonly options: BrowserContextOptions;
}

const DEVICES: readonly Device[] = [
  {
    name: 'phone',
    // Landscape phone with touch; the Pixel 7 profile, rotated.
    options: { ...devices['Pixel 7 landscape'] },
  },
  { name: 'desktop', options: { viewport: { width: 1280, height: 720 } } },
];

export interface DemoResult {
  readonly slug: string;
  readonly device: string;
  readonly failures: string[];
}

/** Colors and contrast measured from a screenshot. */
export interface FrameStats {
  readonly distinctColors: number;
  readonly lumaStdDev: number;
}

/** A frame is blank when it is one flat color or nearly so. */
export function isBlank(stats: FrameStats): boolean {
  return stats.distinctColors < 8 || stats.lumaStdDev < 3;
}

/** Decode a PNG inside the page and measure it; no image dependency needed. */
async function frameStats(page: import('playwright-core').Page, png: Buffer): Promise<FrameStats> {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('2d canvas unavailable');
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    const colors = new Set<number>();
    let sum = 0;
    let sumSq = 0;
    let n = 0;
    const step = 4 * 7; // every 7th pixel is plenty
    for (let i = 0; i < data.length; i += step) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += luma;
      sumSq += luma * luma;
      n++;
    }
    const mean = sum / n;
    return {
      distinctColors: colors.size,
      lumaStdDev: Math.sqrt(Math.max(0, sumSq / n - mean * mean)),
    };
  }, png.toString('base64'));
}

/** True when `url` is served by `host` (a `URL.host`, so port included). */
export function isOwnHost(url: string, host: string): boolean {
  try {
    return new URL(url).host === host;
  } catch {
    return false;
  }
}

/** Load one demo URL on one device and return everything that was wrong. */
export async function checkPage(
  browser: Browser,
  device: Device,
  url: string,
  label: string,
  outDir: string,
  readyTimeoutMs = READY_TIMEOUT_MS,
  art = false,
): Promise<string[]> {
  const failures: string[] = [];
  const context = await browser.newContext(device.options);
  try {
    const page = await context.newPage();
    // Only the deploy-preview host itself counts; the Netlify overlay's
    // requests (and the console errors they cause) are not part of the demo.
    const host = new URL(url).host;
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      // The art loader's one failure line is a warning (the grey box stays); on an
      // art page that is a failure too.
      if (art && msg.type() === 'warning' && msg.text().includes(ART_FAILURE_TEXT)) {
        errors.push(`art failed: ${msg.text()}`);
        return;
      }
      if (msg.type() !== 'error') return;
      const from = msg.location().url;
      if (from && !isOwnHost(from, host)) return;
      errors.push(`console.error: ${msg.text()}`);
    });
    page.on('requestfailed', (req) => {
      if (!isOwnHost(req.url(), host)) return;
      failures.push(`request failed: ${req.url()} (${req.failure()?.errorText ?? 'unknown'})`);
    });
    page.on('response', (res) => {
      if (isOwnHost(res.url(), host)) {
        if (res.status() >= 400) failures.push(`HTTP ${res.status()}: ${res.url()}`);
      }
    });

    const nav = await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
    if (!nav || nav.status() >= 400) failures.push(`HTTP ${nav?.status() ?? 'none'} for ${url}`);

    const loadStart = Date.now();
    try {
      await page.waitForFunction(() => document.body.dataset.ready === '1', undefined, {
        timeout: readyTimeoutMs,
      });
      // Some demos set data-ready after their first frame, before the client's
      // art settles: on art pages also wait for the client's loading bar to go.
      if (art) {
        await page
          .waitForFunction(() => !document.querySelector('.ut-art-loading'), undefined, {
            timeout: Math.max(1_000, readyTimeoutMs - (Date.now() - loadStart)),
          })
          .catch(() => failures.push(`art still loading after ${readyTimeoutMs / 1000}s`));
      }
      await page.waitForTimeout(SETTLE_MS);
    } catch {
      failures.push(`never became ready (body[data-ready="1"]) within ${readyTimeoutMs / 1000}s`);
    }

    // The largest visible canvas when there is one; otherwise the whole page.
    const canvas = await page.evaluateHandle(() => {
      let best: HTMLCanvasElement | null = null;
      for (const c of document.querySelectorAll('canvas')) {
        const box = c.getBoundingClientRect();
        const shown =
          box.width > 1 && box.height > 1 && getComputedStyle(c).visibility !== 'hidden';
        if (shown && (!best || c.width * c.height > best.width * best.height)) best = c;
      }
      return best;
    });
    const element = canvas.asElement();
    // SwiftShader can take seconds per frame on the art pages; give the capture room.
    const shot = { timeout: SCREENSHOT_TIMEOUT_MS };
    const png = element ? await element.screenshot(shot) : await page.screenshot(shot);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, `${label}.png`), png);
    const stats = await frameStats(page, png);
    if (isBlank(stats)) {
      failures.push(
        `blank frame (${stats.distinctColors} colors, luma stddev ${stats.lumaStdDev.toFixed(1)})`,
      );
    }

    failures.push(...errors);
  } catch (err) {
    failures.push(err instanceof Error ? err.message : String(err));
  } finally {
    await context.close();
  }
  return [...new Set(failures)];
}

/** Netlify's deploy-preview commit status for one commit, as GitHub reports it. */
export interface DeployStatus {
  readonly state: string;
  readonly description: string;
  readonly url: string;
}

/** The newest Netlify deploy-preview status in a GitHub statuses list (newest first). */
export function latestDeployStatus(
  statuses: readonly {
    context?: string;
    state?: string;
    description?: string | null;
    target_url?: string | null;
  }[],
): DeployStatus | undefined {
  const s = statuses.find((x) => /^netlify\/.+\/deploy-preview$/.test(x.context ?? ''));
  return s
    ? { state: s.state ?? '', description: s.description ?? '', url: s.target_url ?? '' }
    : undefined;
}

/**
 * Reads Netlify's commit status for `sha` from GitHub (`GITHUB_TOKEN`, optional on
 * a public repo). Undefined when GitHub cannot be asked or there is none yet.
 */
async function fetchDeployStatus(repo: string, sha: string): Promise<DeployStatus | undefined> {
  const token = process.env.GITHUB_TOKEN;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/commits/${sha}/statuses?per_page=100`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
    );
    if (!res.ok) return undefined;
    return latestDeployStatus((await res.json()) as Parameters<typeof latestDeployStatus>[0]);
  } catch {
    return undefined;
  }
}

/** What one poll of `<base>/version.json` found. */
interface VersionBody {
  commit?: string;
  commitRef?: string;
}

/**
 * Poll `<base>/version.json` until it serves `sha`. With `deployStatus`, a failed
 * Netlify deploy for `sha` ends the wait at once (Netlify does not retry it, so
 * waiting out the clock only hides the reason), and a deploy reported ready that
 * still serves another commit is named as a stale build.
 */
async function waitForDeploy(
  base: string,
  sha: string,
  minutes: number,
  deployStatus?: () => Promise<DeployStatus | undefined>,
): Promise<void> {
  const deadline = Date.now() + minutes * 60_000;
  let last: string;
  for (;;) {
    try {
      const res = await fetch(`${base}/version.json?t=${Date.now()}`, {
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (res.ok) {
        const body = (await res.json()) as VersionBody;
        last = `serving ${body.commit ?? 'unknown commit'}`;
        if (body.commitRef) last += ` (Netlify's COMMIT_REF ${body.commitRef})`;
        if (body.commit === sha) return;
      } else {
        last = `HTTP ${res.status}`;
      }
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
    }
    const status = await deployStatus?.();
    if (status?.state === 'failure' || status?.state === 'error') {
      throw new Error(
        `Netlify's deploy preview for ${sha} failed: ${status.description} ${status.url}\n` +
          `  ${base}/version.json is ${last}. Netlify does not retry a failed preview: ` +
          'push a new commit, or retry the deploy in Netlify.',
      );
    }
    if (status?.state === 'success')
      last += `; Netlify reports the deploy for ${sha} ready (stale build?)`;
    if (Date.now() > deadline) {
      throw new Error(`${base}/version.json never served ${sha} within ${minutes} min (${last})`);
    }
    console.log(`waiting for deploy: ${last}`);
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

/** The type a bundle file must be served as, by extension; undefined when any type will do. */
export function expectedArtType(path: string): string | undefined {
  if (path.endsWith('.json')) return 'application/json';
  if (path.endsWith('.ktx2')) return 'image/ktx2';
  if (path.endsWith('.glb')) return 'model/gltf-binary';
  return undefined;
}

/** Files an art manifest names, relative to the manifest's directory. */
export function artManifestFiles(manifest: unknown): string[] {
  const m = manifest as {
    scene?: { file?: unknown }[];
    lightmaps?: { file?: unknown }[];
    probes?: { file?: unknown };
    environment?: { file?: unknown };
  };
  const files = [
    ...(m.scene ?? []).map((s) => s.file),
    ...(m.lightmaps ?? []).map((l) => l.file),
    m.probes?.file,
    m.environment?.file,
  ];
  return files.filter((f): f is string => typeof f === 'string');
}

/** One `fetch` of `url`: its status and media type (parameters dropped). */
async function headType(url: string): Promise<{ status: number; type: string }> {
  const res = await fetch(url, { method: 'HEAD', headers: { 'Cache-Control': 'no-cache' } });
  const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  return { status: res.status, type };
}

/**
 * Checks every art manifest and the files it names are served with the right
 * status and type (see the header). Returns the failures.
 */
export async function checkArtAssets(
  base: string,
  manifests: readonly string[],
): Promise<string[]> {
  const failures: string[] = [];
  for (const path of manifests) {
    const url = `${base}${path}`;
    let manifest: unknown;
    try {
      const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
      const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if (res.status !== 200) failures.push(`HTTP ${res.status}: ${url}`);
      if (type !== 'application/json') {
        failures.push(`${url} served as ${type || 'no type'}, not application/json`);
      }
      manifest = await res.json().catch(() => undefined);
    } catch (err) {
      failures.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    if (!manifest) {
      failures.push(`${url} is not JSON`);
      continue;
    }
    const dir = path.slice(0, path.lastIndexOf('/') + 1);
    const files = artManifestFiles(manifest);
    if (!files.length) failures.push(`${url} names no bundle files`);
    for (const file of files) {
      const fileUrl = `${base}${dir}${file}`;
      try {
        const { status, type } = await headType(fileUrl);
        const want = expectedArtType(file);
        if (status !== 200) failures.push(`HTTP ${status}: ${fileUrl}`);
        if (want && type !== want) {
          failures.push(`${fileUrl} served as ${type || 'no type'}, not ${want}`);
        }
      } catch (err) {
        failures.push(`${fileUrl}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return failures;
}

/** A page to load: a registry slug, or an `EXTRA_PAGES` entry with its query. */
interface PageSpec {
  readonly slug: string;
  readonly label: string;
  readonly query?: string;
  /** Registered map key the page plays on (`src/maps/index.ts`). */
  readonly map?: string;
}

async function runSlugs(
  browser: Browser,
  base: string,
  pages: readonly (string | PageSpec)[],
  outDir: string,
  artSlugs: ReadonlySet<string> = new Set(),
): Promise<DemoResult[]> {
  const results: DemoResult[] = [];
  for (const entry of pages) {
    const spec: PageSpec = typeof entry === 'string' ? { slug: entry, label: entry } : entry;
    const art = artSlugs.has(spec.label);
    const timeout = art ? ART_READY_TIMEOUT_MS : READY_TIMEOUT_MS;
    for (const device of DEVICES) {
      // card=0 so the What-to-check card does not cover the frame.
      const url = `${base}/demos/${spec.slug}.html?card=0${spec.query ? `&${spec.query}` : ''}`;
      const failures = await checkPage(
        browser,
        device,
        url,
        `${spec.label}-${device.name}`,
        outDir,
        timeout,
        art,
      );
      results.push({ slug: spec.label, device: device.name, failures });
      console.log(`${failures.length ? 'FAIL' : 'ok  '} ${spec.label} (${device.name})`);
      for (const f of failures) console.log(`       ${f}`);
    }
  }
  return results;
}

// --- Self-test -----------------------------------------------------------------

const FIXTURES: Record<string, { html: string; expectFail: boolean }> = {
  good: {
    expectFail: false,
    html: `<canvas id=c width=320 height=180></canvas><script>
      const g=document.getElementById('c').getContext('2d');
      for(let i=0;i<24;i++){g.fillStyle='hsl('+i*15+',70%,'+(20+i*2)+'%)';g.fillRect(i*13,(i%5)*30,13,60);}
      document.body.dataset.ready='1';</script>`,
  },
  throws: {
    expectFail: true,
    html: `<canvas id=c width=320 height=180></canvas><script>
      document.body.dataset.ready='1'; throw new Error('boom on load');</script>`,
  },
  'console-error': {
    expectFail: true,
    html: `<canvas id=c width=320 height=180></canvas><script>
      const g=document.getElementById('c').getContext('2d');
      for(let i=0;i<24;i++){g.fillStyle='hsl('+i*15+',70%,50%)';g.fillRect(i*13,0,13,180);}
      console.error('fixture console error'); document.body.dataset.ready='1';</script>`,
  },
  blank: {
    expectFail: true,
    html: `<canvas id=c width=320 height=180></canvas><script>
      const g=document.getElementById('c').getContext('2d'); g.fillStyle='#000'; g.fillRect(0,0,320,180);
      document.body.dataset.ready='1';</script>`,
  },
  'never-ready': {
    expectFail: true,
    html: `<canvas id=c width=320 height=180></canvas><script>
      const g=document.getElementById('c').getContext('2d');
      for(let i=0;i<24;i++){g.fillStyle='hsl('+i*15+',70%,50%)';g.fillRect(i*13,0,13,180);}</script>`,
  },
  // Stands in for the Netlify overlay: a request to another host that 404s,
  // one that is refused, and a console error raised by a script from there.
  'third-party': {
    expectFail: false,
    html: `<canvas id=c width=320 height=180></canvas><script>
      const g=document.getElementById('c').getContext('2d');
      for(let i=0;i<24;i++){g.fillStyle='hsl('+i*15+',70%,'+(20+i*2)+'%)';g.fillRect(i*13,(i%5)*30,13,60);}
      document.body.dataset.ready='1';</script>
      <img src="__OTHER__/overlay.png"><img src="http://127.0.0.1:1/refused.png">
      <script src="__OTHER__/overlay.js"></script>`,
  },
  // A 404 from the demo's own host must still fail.
  'missing-asset': {
    expectFail: true,
    html: `<canvas id=c width=320 height=180></canvas><script>
      const g=document.getElementById('c').getContext('2d');
      for(let i=0;i<24;i++){g.fillStyle='hsl('+i*15+',70%,50%)';g.fillRect(i*13,0,13,180);}
      document.body.dataset.ready='1';</script><img src="/nope.png">`,
  },
};

/**
 * Art bundle fixtures: `/good/art.json` serves every file with its type;
 * `/bad/art.json` serves its atlas as `application/octet-stream` and names an
 * environment that is missing; `/html/art.json` is the SPA fallback's HTML.
 */
const GOOD_MANIFEST = JSON.stringify({
  scene: [{ file: 'scene.glb' }],
  lightmaps: [{ file: 'lightmaps/atlas-0.ktx2' }],
  probes: { file: 'probes.bin' },
  environment: { file: 'env.ktx2' },
});
const ART_FIXTURES: Record<string, { type: string; body: string }> = {
  '/good/art.json': { type: 'application/json; charset=utf-8', body: GOOD_MANIFEST },
  '/good/scene.glb': { type: 'model/gltf-binary', body: 'glTF' },
  '/good/lightmaps/atlas-0.ktx2': { type: 'image/ktx2', body: 'KTX' },
  '/good/probes.bin': { type: 'application/octet-stream', body: '0' },
  '/good/env.ktx2': { type: 'image/ktx2', body: 'KTX' },
  '/bad/art.json': { type: 'application/json', body: GOOD_MANIFEST },
  '/bad/scene.glb': { type: 'model/gltf-binary', body: 'glTF' },
  '/bad/lightmaps/atlas-0.ktx2': { type: 'application/octet-stream', body: 'KTX' },
  '/bad/probes.bin': { type: 'application/octet-stream', body: '0' },
  '/html/art.json': { type: 'text/html', body: '<!doctype html>' },
};

/** A second host that 404s everything except a script that logs a console error. */
function startOtherServer(): Promise<{ server: Server; base: string }> {
  const server = createServer((req, res) => {
    if ((req.url ?? '').startsWith('/overlay.js')) {
      res.setHeader('Content-Type', 'text/javascript');
      res.end("console.error('fixture third-party console error');");
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  return new Promise((resolveListen) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolveListen({ server, base: `http://localhost:${port}` });
    });
  });
}

function startFixtureServer(
  sha: string,
  otherBase: string,
): Promise<{ server: Server; base: string }> {
  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path === '/version.json') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ commit: sha }));
      return;
    }
    const art = ART_FIXTURES[path];
    if (art) {
      res.setHeader('Content-Type', art.type);
      res.end(req.method === 'HEAD' ? undefined : art.body);
      return;
    }
    const m = /^\/demos\/(.+)\.html$/.exec(path);
    const fixture = m ? FIXTURES[m[1]!] : undefined;
    if (!fixture) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    res.setHeader('Content-Type', 'text/html');
    res.end(
      `<!doctype html><meta charset=utf-8><body>${fixture.html.replaceAll('__OTHER__', otherBase)}</body>`,
    );
  });
  return new Promise((resolveListen) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolveListen({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

async function selfTest(browser: Browser, outDir: string): Promise<boolean> {
  const sha = 'f'.repeat(40);
  const other = await startOtherServer();
  const { server, base } = await startFixtureServer(sha, other.base);
  let ok = true;
  try {
    await waitForDeploy(base, sha, 1);
    const results = await runSlugs(browser, base, Object.keys(FIXTURES), outDir);
    for (const r of results) {
      const expectFail = FIXTURES[r.slug]!.expectFail;
      if (expectFail !== r.failures.length > 0) {
        ok = false;
        console.error(
          `self-test: ${r.slug} (${r.device}) ${expectFail ? 'should have failed but passed' : 'should have passed'}`,
        );
      }
    }
    // The wait must time out against the wrong SHA.
    // Art bundle types: a good bundle passes; a wrong type, a 404 and HTML fail.
    const plan = artPlan(
      [{ slug: 'a', map: 'arty' }, { slug: 'b', map: 'grey' }, { slug: 'c' }],
      [{ slug: 'a', query: 'x=1', label: 'a-x', map: 'arty' }],
      { arty: '/maps/arty/art.json', grey: null },
    );
    if ([...plan.slugs].join() !== 'a,a-x' || plan.manifests.join() !== '/maps/arty/art.json') {
      ok = false;
      console.error(
        `self-test: artPlan derived ${JSON.stringify([...plan.slugs])} ${JSON.stringify(plan.manifests)}`,
      );
    }
    const mapArt = await loadMapArt();
    if (!artPlan(DEMOS, EXTRA_PAGES, mapArt).manifests.length) {
      ok = false;
      console.error('self-test: no art manifest derived from the registries');
    }
    const good = await checkArtAssets(base, ['/good/art.json']);
    if (good.length) {
      ok = false;
      console.error(`self-test: good art bundle failed: ${good.join('; ')}`);
    }
    const bad = await checkArtAssets(base, ['/bad/art.json']);
    if (
      !bad.some((f) => f.includes('atlas-0.ktx2 served as application/octet-stream')) ||
      !bad.some((f) => f.startsWith('HTTP 404') && f.includes('env.ktx2'))
    ) {
      ok = false;
      console.error(`self-test: bad art bundle not caught: ${bad.join('; ') || 'no failures'}`);
    }
    const html = await checkArtAssets(base, ['/html/art.json']);
    if (!html.some((f) => f.includes('served as text/html'))) {
      ok = false;
      console.error('self-test: an HTML art.json (SPA fallback) was not caught');
    }
    console.log('self-test: art bundle type checks done');

    const timedOut = await waitForDeploy(base, 'a'.repeat(40), 0).then(
      () => false,
      () => true,
    );
    if (!timedOut) {
      ok = false;
      console.error('self-test: waitForDeploy accepted the wrong SHA');
    }
    // A failed Netlify deploy for the SHA must end the wait at once, not at the deadline.
    const started = Date.now();
    const failedFast = await waitForDeploy(base, 'b'.repeat(40), 5, () =>
      Promise.resolve({ state: 'failure', description: 'Deploy Preview failed.', url: '' }),
    ).then(
      () => false,
      () => Date.now() - started < 10_000,
    );
    if (!failedFast) {
      ok = false;
      console.error('self-test: waitForDeploy did not fail fast on a failed Netlify deploy');
    }
    const picked = latestDeployStatus([
      { context: 'check', state: 'failure' },
      { context: 'netlify/tinyut/deploy-preview', state: 'success', description: 'ready' },
      { context: 'netlify/tinyut/deploy-preview', state: 'pending' },
    ]);
    if (picked?.state !== 'success') {
      ok = false;
      console.error('self-test: latestDeployStatus did not pick the newest Netlify status');
    }
  } finally {
    server.close();
    other.server.close();
  }
  return ok;
}

// --- Main ----------------------------------------------------------------------

const args = parseArgs(process.argv.slice(2));
const outDir = resolve(args.get('out') ?? join(tmpdir(), 'ut-tiny-preview-smoke'));
// CHROMIUM_PATH runs a local Chromium when the pinned Playwright build is not installed.
const browser = await chromium.launch({
  headless: true,
  args: CHROMIUM_ARGS,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});
let failed: boolean;
try {
  if (args.has('self-test')) {
    failed = !(await selfTest(browser, join(outDir, 'self-test')));
    console.log(failed ? 'preview-smoke self-test FAILED' : 'preview-smoke self-test ok');
  } else {
    const sha = args.get('sha');
    const pr = args.get('pr');
    const base = (
      args.get('base') ?? (pr ? `https://deploy-preview-${pr}--tinyut.netlify.app` : '')
    ).replace(/\/$/, '');
    if (!base || !sha) throw new Error('usage: preview-smoke.ts (--pr N | --base URL) --sha SHA');
    // Netlify's commit status on GitHub tells a failed deploy from a slow one.
    const repo = args.get('repo') ?? process.env.GITHUB_REPOSITORY ?? 'clarktlaugh/ut-tiny';
    await waitForDeploy(base, sha, Number(args.get('wait') ?? 15), () =>
      fetchDeployStatus(repo, sha),
    );
    const plan = artPlan(DEMOS, EXTRA_PAGES, await loadMapArt());
    console.log(
      `art pages: ${[...plan.slugs].join(', ') || 'none'}; manifests: ${plan.manifests.join(', ') || 'none'}`,
    );
    const artFailures = await checkArtAssets(base, plan.manifests);
    console.log(`${artFailures.length ? 'FAIL' : 'ok  '} art bundle types`);
    for (const f of artFailures) console.log(`       ${f}`);
    const only = args.get('demo')?.split(',');
    const pages: (string | PageSpec)[] = [
      ...DEMOS.map((d) => d.slug),
      ...EXTRA_PAGES.map((p) => ({ ...p })),
    ].filter((p) => !only || only.includes(typeof p === 'string' ? p : p.label));
    const results = await runSlugs(browser, base, pages, outDir, plan.slugs);
    failed = artFailures.length > 0 || results.some((r) => r.failures.length > 0);
    console.log(failed ? 'preview-smoke FAILED' : 'preview-smoke ok');
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  failed = true;
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
