/**
 * Progress capture for the hands-off build (docs/DESIGN.md §18.9).
 *
 * Opens the live demo hub (production by default), screenshots every demo on a
 * landscape phone-sized viewport, and records a short video of the newest demo
 * with scripted input. Writes PNGs, a contact sheet and an MP4 to --out.
 *
 *   node scripts/progress-capture.ts [--base https://tinyut.netlify.app] [--out dir] [--seconds 12]
 *
 * Needs `npm ci --prefix scripts` and ffmpeg on PATH (for the MP4 and sheet).
 * Set CHROMIUM_PATH to use an installed Chromium instead of Playwright's own
 * download (for example /opt/pw-browsers/chromium in Claude Code cloud sessions).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i]!.replace(/^--/, ''), process.argv[i + 1] ?? '');
}
const base = (args.get('base') ?? 'https://tinyut.netlify.app').replace(/\/$/, '');
const out = resolve(args.get('out') ?? 'progress');
const seconds = Number(args.get('seconds') ?? 12);
const viewport = { width: 1280, height: 720 };

const CHROMIUM_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--autoplay-policy=no-user-gesture-required',
];

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'shots'), { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: CHROMIUM_ARGS,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});
const summary: string[] = [];
try {
  const hub = await browser.newPage({ viewport });
  await hub.goto(`${base}/demos/`, { waitUntil: 'networkidle' });
  await hub.waitForSelector('a.tile', { timeout: 20_000 });
  const version = await hub.evaluate(async () => {
    try {
      return (await (await fetch('/version.json')).json()) as { commit?: string; builtAt?: string };
    } catch {
      return {};
    }
  });
  const demos = await hub.$$eval('a.tile', (as) =>
    as.map((a) => ({
      href: (a as HTMLAnchorElement).href,
      title: a.querySelector('.title')?.textContent?.trim() ?? (a as HTMLAnchorElement).href,
    })),
  );
  await hub.screenshot({ path: join(out, 'shots', '00-hub.png') });
  await hub.close();
  summary.push(
    `Build ${String(version.commit ?? 'unknown').slice(0, 7)} (${version.builtAt ?? '?'})`,
  );
  summary.push(`${demos.length} demos on ${base}/demos/`);

  let n = 1;
  for (const demo of demos) {
    const page = await browser.newPage({ viewport });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(demo.href, { waitUntil: 'load', timeout: 30_000 });
      await page.waitForTimeout(5_000);
      await page
        .getByRole('button', { name: 'Got it' })
        .click({ timeout: 2_000 })
        .catch(() => {});
      await page.mouse.click(viewport.width / 2, viewport.height / 2).catch(() => {});
      await page.waitForTimeout(1_500);
      const name = `${String(n).padStart(2, '0')}-${demo.href.split('/').pop()!.replace('.html', '')}.png`;
      await page.screenshot({ path: join(out, 'shots', name) });
      summary.push(`${demo.title}: ${errors.length ? `errors: ${errors[0]}` : 'ok'}`);
    } catch (err) {
      summary.push(`${demo.title}: failed to load (${(err as Error).message.split('\n')[0]})`);
    }
    await page.close();
    n++;
  }

  // Video of the newest demo (the hub lists newest first), with scripted input.
  const newest = demos[0];
  if (newest) {
    const context = await browser.newContext({
      viewport,
      recordVideo: { dir: join(out, 'video'), size: viewport },
    });
    const page = await context.newPage();
    await page.goto(newest.href, { waitUntil: 'load', timeout: 30_000 });
    await page.waitForTimeout(3_000);
    await page
      .getByRole('button', { name: 'Got it' })
      .click({ timeout: 2_000 })
      .catch(() => {});
    await page.mouse.click(viewport.width / 2, viewport.height / 2).catch(() => {});
    const end = Date.now() + seconds * 1000;
    let step = 0;
    while (Date.now() < end) {
      const key = ['w', 'w', 'a', 'w', 'd', 's'][step % 6]!;
      await page.keyboard.down(key);
      if (step % 2 === 0) await page.keyboard.press('Space');
      await page.mouse.move(viewport.width / 2 + ((step % 3) - 1) * 120, viewport.height / 2);
      await page.mouse.down().catch(() => {});
      await page.waitForTimeout(700);
      await page.mouse.up().catch(() => {});
      await page.keyboard.up(key);
      step++;
    }
    await page.close();
    await context.close();
    const webm = readdirSync(join(out, 'video')).find((f) => f.endsWith('.webm'));
    if (webm) {
      const src = join(out, 'video', webm);
      try {
        execFileSync('ffmpeg', [
          '-y',
          '-loglevel',
          'error',
          '-i',
          src,
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          '-vf',
          'scale=960:-2',
          join(out, 'newest-demo.mp4'),
        ]);
        summary.push(`Video: ${newest.title}`);
      } catch {
        renameSync(src, join(out, 'newest-demo.webm'));
        summary.push(`Video (webm): ${newest.title}`);
      }
    }
  }
} finally {
  await browser.close();
}

// Contact sheet: every screenshot in a grid, small enough for a phone.
try {
  const shots = readdirSync(join(out, 'shots'))
    .filter((f) => f.endsWith('.png'))
    .sort();
  const cols = 2;
  const rows = Math.ceil(shots.length / cols);
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-pattern_type',
    'glob',
    '-i',
    join(out, 'shots', '*.png'),
    '-vf',
    `scale=640:360,tile=${cols}x${rows}:padding=4:color=0x101418`,
    '-frames:v',
    '1',
    join(out, 'contact-sheet.png'),
  ]);
} catch {
  summary.push('Contact sheet: ffmpeg unavailable');
}

writeFileSync(join(out, 'summary.txt'), summary.join('\n') + '\n');
console.log(summary.join('\n'));
