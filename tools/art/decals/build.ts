/**
 * Rasterises one map's decals (P74, P96) and packs them to KTX2.
 *
 *   bash tools/art/decals/run.sh [<dir>] [--only <name>]   (npm run art:decals -- <dir>)
 *
 * `<dir>` is the map's art directory (default `laundry`); its spec module is
 * `tools/art/decals/<dir>.ts` (`MAP`, `DECALS`; types in `spec.ts`).
 * For each entry: SVG (real millimetres) → `sharp` PNG at the
 * entry's pixel size → colour bled under transparent texels (so mipmaps of an
 * alpha-blended decal do not fringe dark) → `toktx` ETC1S RGBA with mipmaps,
 * sRGB → `public/maps/<dir>/decals/<name>.ktx2`. The SVG and PNG stay in
 * `.cache/decals/<dir>/` (the laundry room's in `.cache/decals/`, where
 * `tools/art/blender/detail/decals.py` reads them) for Blender (it cannot read
 * KTX2) and for inspection.
 * Finally `index.json`: file, size in real meters, pixels, material id,
 * roughness and placement hints, which `tools/art/blender/detail/decals.py`
 * reads. Deterministic: seeded marks, single-threaded encoder.
 */
// The project has no @types/node; these are Node built-ins.
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { execFileSync } from 'node:child_process';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- sharp ships its own types but is installed under tools/art only.
import sharp from 'sharp';
import { materialId, type DecalModule, type DecalSpec } from './spec.ts';
import { FONT } from './svg.ts';

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode?: number;
};

const ROOT = fileURLToPath(new URL('../../..', import.meta.url)) as string;
/** The map's art directory: the first argument that is not an option or its value. */
const DIR =
  process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--only') ??
  'laundry';
if (!/^[a-z][a-z0-9]*$/.test(DIR)) throw new Error(`bad map directory ${DIR}`);
const { MAP, DECALS } = (await import(`./${DIR}.ts`).catch(() => {
  throw new Error(`no decal spec tools/art/decals/${DIR}.ts`);
})) as DecalModule;
const OUT = `${ROOT}public/maps/${DIR}/decals`;
const CACHE = DIR === 'laundry' ? `${ROOT}.cache/decals` : `${ROOT}.cache/decals/${DIR}`;
/** Hard cap from the issue: the whole decals directory. */
const BUDGET_BYTES = 3_000_000;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/**
 * Fill the RGB of (nearly) transparent texels from their opaque neighbours, a few
 * dilation passes then the mean colour, so a mip of the edge averages decal colour,
 * not black. Alpha is untouched.
 */
function bleed(data: Uint8Array, w: number, h: number): void {
  const known = new Uint8Array(w * h);
  let sum = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < w * h; i++) {
    if (data[i * 4 + 3]! > 8) {
      known[i] = 1;
      for (let c = 0; c < 3; c++) sum[c]! += data[i * 4 + c]!;
      count++;
    }
  }
  if (count === 0) return;
  sum = sum.map((s) => s / count);
  for (let pass = 0; pass < 12; pass++) {
    const next = known.slice();
    let changed = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (known[i]) continue;
        const acc = [0, 0, 0];
        let n = 0;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (!known[j]) continue;
          for (let c = 0; c < 3; c++) acc[c]! += data[j * 4 + c]!;
          n++;
        }
        if (n) {
          for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(acc[c]! / n);
          next[i] = 1;
          changed = true;
        }
      }
    }
    known.set(next);
    if (!changed) break;
  }
  for (let i = 0; i < w * h; i++) {
    if (known[i]) continue;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(sum[c]!);
  }
}

function toktx(out: string, input: string): void {
  const args = [
    '--t2',
    '--encode',
    'etc1s',
    '--clevel',
    '2',
    '--qlevel',
    '160',
    '--genmipmap',
    '--threads',
    '1',
    '--assign_oetf',
    'srgb',
    '--assign_primaries',
    'bt709',
    '--target_type',
    'RGBA',
    out,
    input,
  ];
  execFileSync(process.env.TOKTX ?? 'toktx', args, { stdio: ['ignore', 'ignore', 'inherit'] });
}

async function build(spec: DecalSpec): Promise<number> {
  const [wM, hM] = spec.size;
  const [pw, ph] = spec.pixels;
  const svg = spec.svg(wM * 1000, hM * 1000, { w: pw, h: ph });
  writeFileSync(`${CACHE}/${spec.name}.svg`, svg);
  const { data, info } = await sharp(Buffer.from(svg), { density: 72 })
    .resize(pw, ph, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== pw || info.height !== ph)
    throw new Error(`${spec.name}: rasterised ${info.width}x${info.height}`);
  const px = new Uint8Array(data.buffer, data.byteOffset, data.length);
  bleed(px, pw, ph);
  const png = `${CACHE}/${spec.name}.png`;
  await sharp(Buffer.from(px), { raw: { width: pw, height: ph, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toFile(png);
  const ktx = `${OUT}/${spec.name}.ktx2`;
  toktx(ktx, png);
  const bytes = statSync(ktx).size as number;
  console.log(`${spec.name}: ${pw}x${ph} -> ${bytes} bytes`);
  return bytes;
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(CACHE, { recursive: true });
  const only = arg('only');
  const names = new Set(DECALS.map((d) => d.name));
  if (names.size !== DECALS.length) throw new Error('duplicate decal names');
  if (!only) {
    // Remove files of decals that no longer exist, so the directory is exactly the list.
    for (const f of readdirSync(OUT) as string[]) {
      if (f.endsWith('.ktx2') && !names.has(f.slice(0, -5))) rmSync(`${OUT}/${f}`);
    }
  }
  const bytes: Record<string, number> = {};
  for (const spec of DECALS) {
    if (only && spec.name !== only) {
      bytes[spec.name] = statSync(`${OUT}/${spec.name}.ktx2`).size as number;
      continue;
    }
    bytes[spec.name] = await build(spec);
  }
  const index = {
    version: 1,
    map: MAP,
    generator: 'tools/art/decals/build.ts',
    font: FONT,
    note: 'Sizes are real meters; placement `at` is game meters (MapDef frame). Material slots are `decal-<name>`, alpha-blended with a polygon offset.',
    decals: DECALS.map((d) => ({
      name: d.name,
      material: materialId(d.name),
      file: `${d.name}.ktx2`,
      kind: d.kind,
      size: { w: d.size[0], h: d.size[1] },
      pixels: { w: d.pixels[0], h: d.pixels[1] },
      roughness: d.roughness,
      bytes: bytes[d.name],
      ...(d.grid ? { grid: d.grid } : {}),
      ...(d.minHitShare ? { minHitShare: d.minHitShare } : {}),
      placements: d.placements.map((p) => ({
        target: p.target,
        face: p.face,
        at: { x: p.at[0], y: p.at[1], z: p.at[2] },
        ...(p.rotate ? { rotate: p.rotate } : {}),
        ...(p.scale ? { scale: p.scale } : {}),
      })),
    })),
    totalBytes: Object.values(bytes).reduce((a, b) => a + b, 0),
  };
  writeFileSync(`${OUT}/index.json`, JSON.stringify(index, null, 2) + '\n');
  try {
    execFileSync('npx', ['prettier', '--write', `${OUT}/index.json`], {
      cwd: ROOT,
      stdio: 'ignore',
    });
  } catch {
    // Prettier is a dev dependency of the root package; format:check will say if it is missing.
  }
  console.log(`index.json: ${DECALS.length} decals, ${index.totalBytes} bytes of KTX2`);
  if (index.totalBytes > BUDGET_BYTES) {
    console.error(`over the ${BUDGET_BYTES} byte budget`);
    process.exitCode = 1;
  }
}

await main();
