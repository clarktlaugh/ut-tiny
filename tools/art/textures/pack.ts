/**
 * Packs the CC0 texture sets listed in tools/art/sources.json into KTX2 under
 * public/maps/shared/textures/ (P64). Run with `npm run art:textures`.
 *
 *   node tools/art/textures/pack.ts [--set <id>]
 *
 * Needs the sets fetched at their `res` (`npm run art:fetch -- --res 1k`, and
 * `--res 2k` for the 2 k sets) and `source tools/art/env.sh` for `toktx`
 * (`run.sh` sources env.sh). Per set it writes
 *   <slug>/albedo.ktx2  sRGB, ETC1S
 *   <slug>/normal.ktx2  linear, UASTC (--uastc_quality 2 --zcmp 18)
 *   <slug>/orm.ktx2     AO, roughness, metalness in R, G, B; linear, ETC1S
 * and per family detail/<family>-normal.ktx2 (UASTC) and -rough.ktx2 (ETC1S),
 * 1 k tiling, from the high-frequency part of the set's normal / roughness map
 * or from a procedural weave, brushed or ripple pattern. Finally index.json.
 * Sets with `"procedural": true` (glass, water) have no photo source.
 * Output is deterministic (single-threaded encoders, seeded noise), so a re-run
 * reproduces the directory byte for byte. No source image is committed.
 */
// The project has no @types/node; these are Node built-ins.
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { execFileSync } from 'node:child_process';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- sharp ships its own types but is installed under tools/art only.
import sharp from 'sharp';

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode?: number;
};

interface SetEntry {
  id: string;
  source: 'polyhaven' | 'ambientcg';
  license?: string;
  url?: string;
  families: string[];
  /** Packed edge in pixels (default 512; the 1k source is resized). Budget decides, see docs/ART.md. */
  size?: number;
  /** Real-world size of one repeat, meters. */
  tileMeters: number;
  /** Detail pattern when the photo has no usable high frequency: weave, brushed. */
  detailPattern?: 'weave' | 'brushed' | 'fine-brushed';
  /**
   * Extra detail pair `detail/<name>-*` from this set's own maps, for a set that a
   * material picks by name rather than by family (P90: `fabric-020` and `detail/towel`
   * for the towel's pile, while `detail/fabric` stays the shirts' weave).
   */
  detail?: string;
  /**
   * High-pass gains of the extra `detail` pair's normal (default 2.5) and roughness
   * (default 1.5); the family pairs keep the defaults. A smooth scan (Wood099's pine,
   * WoodFloor064's laminate) has a normal map whose high pass is a few levels of 255 at
   * the default, which ETC1S flattens to nothing (P163: `detail/pine`, `detail/melamine`).
   */
  detailGain?: number;
  detailRoughGain?: number;
  /**
   * Compress the albedo's linear luminance around its mean, `L' = mean^(1-k) L^k`, before
   * packing (default 1, unchanged). For a pile scan whose gaps are near black and tips
   * many times the mean (Carpet012: p5 0.004, p95 0.15), which reads as blotches, and
   * whose recolor then leaves a dark mean albedo (P163).
   */
  albedoContrast?: number;
}

interface ProceduralSet {
  id: string;
  families: string[];
  tileMeters: number;
  albedo: [number, number, number];
  roughness: number;
  metalness: number;
  detailPattern: 'ripple' | 'smudge';
}

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SOURCES = `${ROOT}tools/art/sources.json`;
const OUT = `${ROOT}public/maps/shared/textures`;
const CACHE = `${ROOT}.cache/textures`;
const DETAIL_SIZE = 512;
const PROC_SIZE = 256;

const SRC_RES = '1k';
const ETC1S = ['--encode', 'etc1s', '--clevel', '2', '--qlevel', '128'];
// UASTC (--uastc_quality 2 --zcmp 18) costs about 1.1 MB per 1 k normal map, which the 8 MB
// budget cannot carry for 19 families; normals use ETC1S in normal mode unless asked for.
const UASTC = ['--encode', 'uastc', '--uastc_quality', '2', '--zcmp', '18'];
const NORMAL_CODEC: 'etc1s' | 'uastc' = process.env.ART_NORMAL_UASTC ? 'uastc' : 'etc1s';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const slug = (id: string): string =>
  id
    .replace(/([a-z])([0-9A-Z])/g, '$1-$2')
    .replace(/([0-9])([A-Z])/g, '$1-$2')
    .toLowerCase();

function toktx(
  out: string,
  input: string,
  mode: 'albedo' | 'normal' | 'linear',
  etc1s: boolean,
): void {
  const args = [
    '--t2',
    ...(etc1s ? ETC1S : UASTC),
    '--genmipmap',
    '--threads',
    '1',
    '--assign_oetf',
    mode === 'albedo' ? 'srgb' : 'linear',
    '--assign_primaries',
    'bt709',
    ...(mode === 'normal' && etc1s ? ['--normal_mode'] : []),
    out,
    input,
  ];
  execFileSync(process.env.TOKTX ?? 'toktx', args, { stdio: ['ignore', 'ignore', 'inherit'] });
}

async function writePng(
  path: string,
  data: Uint8Array,
  w: number,
  h: number,
  ch: 1 | 3,
): Promise<void> {
  await sharp(data, { raw: { width: w, height: h, channels: ch } })
    .png({ compressionLevel: 1 })
    .toFile(path);
}

async function gray(path: string, size: number): Promise<Uint8Array> {
  const buf = await sharp(path).resize(size, size, { fit: 'fill' }).greyscale().raw().toBuffer();
  return new Uint8Array(buf);
}

async function rgb(path: string, size: number): Promise<Uint8Array> {
  const buf = await sharp(path)
    .resize(size, size, { fit: 'fill' })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer();
  return new Uint8Array(buf);
}

// ---- tileable float helpers -------------------------------------------------

/** Box blur with wrap-around, three passes (close to a Gaussian). */
function blurWrap(src: Float32Array, n: number, radius: number): Float32Array {
  let a: Float32Array = src;
  const tmp = new Float32Array(n * n);
  const d = 2 * radius + 1;
  for (let pass = 0; pass < 3; pass++) {
    const out = new Float32Array(n * n);
    for (let y = 0; y < n; y++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += a[y * n + ((k + n) % n)];
      for (let x = 0; x < n; x++) {
        tmp[y * n + x] = sum / d;
        sum += a[y * n + ((x + radius + 1) % n)] - a[y * n + ((x - radius + n) % n)];
      }
    }
    for (let x = 0; x < n; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += tmp[((k + n) % n) * n + x];
      for (let y = 0; y < n; y++) {
        out[y * n + x] = sum / d;
        sum += tmp[((y + radius + 1) % n) * n + x] - tmp[((y - radius + n) % n) * n + x];
      }
    }
    a = out;
  }
  return a;
}

/** Mulberry32, so procedural patterns are the same on every run. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Periodic value noise with `fx` x `fy` lattice cells over the tile. */
function periodicNoise(n: number, fx: number, fy: number, seed: number): Float32Array {
  const rand = rng(seed);
  const lat = new Float32Array(fx * fy);
  for (let i = 0; i < lat.length; i++) lat[i] = rand() * 2 - 1;
  const out = new Float32Array(n * n);
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  for (let y = 0; y < n; y++) {
    const gy = (y / n) * fy;
    const y0 = Math.floor(gy);
    const ty = smooth(gy - y0);
    for (let x = 0; x < n; x++) {
      const gx = (x / n) * fx;
      const x0 = Math.floor(gx);
      const tx = smooth(gx - x0);
      const at = (cx: number, cy: number): number => lat[(cy % fy) * fx + (cx % fx)];
      const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
      const bot = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
      out[y * n + x] = top * (1 - ty) + bot * ty;
    }
  }
  return out;
}

/** Height field in about [-1, 1] for a procedural detail pattern. */
function proceduralHeight(pattern: string, n: number): Float32Array {
  const h = new Float32Array(n * n);
  if (pattern === 'brushed' || pattern === 'fine-brushed') {
    const fine = pattern === 'fine-brushed';
    const a = periodicNoise(n, 3, fine ? 400 : 220, 11);
    const b = periodicNoise(n, 6, fine ? 700 : 480, 12);
    for (let i = 0; i < h.length; i++) h[i] = a[i] * 0.6 + b[i] * 0.4;
  } else if (pattern === 'weave') {
    const cells = 32;
    const jitter = periodicNoise(n, 64, 64, 21);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const u = (x / n) * cells * Math.PI * 2;
        const v = (y / n) * cells * Math.PI * 2;
        // Over-under plain weave: warp and weft swap which one is on top.
        const over = Math.cos(u / 2) * Math.cos(v / 2) > 0 ? 1 : -1;
        const warp = Math.cos(u) * 0.5 + 0.5;
        const weft = Math.cos(v) * 0.5 + 0.5;
        h[y * n + x] = (over > 0 ? warp : weft) * 1.6 - 0.8 + jitter[y * n + x] * 0.15;
      }
    }
  } else if (pattern === 'ripple') {
    const rand = rng(31);
    for (let w = 0; w < 7; w++) {
      const kx = Math.round(rand() * 8 - 4) || 3;
      const ky = Math.round(rand() * 8 - 4) || 2;
      const phase = rand() * Math.PI * 2;
      const amp = 1 / (1 + 0.3 * (Math.abs(kx) + Math.abs(ky)));
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          h[y * n + x] += Math.sin(((kx * x + ky * y) / n) * Math.PI * 2 + phase) * amp * 0.5;
        }
      }
    }
  } else {
    // smudge: soft blotches
    const a = periodicNoise(n, 5, 5, 41);
    const b = periodicNoise(n, 13, 13, 42);
    for (let i = 0; i < h.length; i++) h[i] = a[i] * 0.7 + b[i] * 0.3;
  }
  return h;
}

/** Tangent normal map (RGB bytes) from a height field, `strength` in slope per unit. */
function normalFromHeight(h: Float32Array, n: number, strength: number): Uint8Array {
  const out = new Uint8Array(n * n * 3);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = h[y * n + ((x + 1) % n)] - h[y * n + ((x - 1 + n) % n)];
      const dy = h[((y + 1) % n) * n + x] - h[((y - 1 + n) % n) * n + x];
      let nx = -dx * strength;
      let ny = dy * strength; // +Y up (OpenGL convention): image y grows downward
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const o = (y * n + x) * 3;
      out[o] = Math.round((nx * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    }
  }
  return out;
}

/** Keeps only the high frequencies of a tangent normal map and rebuilds Z. */
function highPassNormal(src: Uint8Array, n: number, gain: number): Uint8Array {
  const xs = new Float32Array(n * n);
  const ys = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    xs[i] = (src[i * 3] / 255) * 2 - 1;
    ys[i] = (src[i * 3 + 1] / 255) * 2 - 1;
  }
  const bx = blurWrap(xs, n, 6);
  const by = blurWrap(ys, n, 6);
  const out = new Uint8Array(n * n * 3);
  for (let i = 0; i < n * n; i++) {
    let nx = (xs[i] - bx[i]) * gain;
    let ny = (ys[i] - by[i]) * gain;
    const len2 = nx * nx + ny * ny;
    if (len2 > 0.64) {
      const s = Math.sqrt(0.64 / len2);
      nx *= s;
      ny *= s;
    }
    const nz = Math.sqrt(1 - nx * nx - ny * ny);
    out[i * 3] = Math.round((nx * 0.5 + 0.5) * 255);
    out[i * 3 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    out[i * 3 + 2] = Math.round(nz * 255);
  }
  return out;
}

function highPassGray(src: Uint8Array, n: number, gain: number): Uint8Array {
  const f = new Float32Array(n * n);
  for (let i = 0; i < f.length; i++) f[i] = src[i] / 255;
  const b = blurWrap(f, n, 6);
  const out = new Uint8Array(n * n);
  for (let i = 0; i < f.length; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(128 + (f[i] - b[i]) * gain * 255)));
  }
  return out;
}

const srgbToLinear = (c: number): number =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const linearToSrgb = (c: number): number =>
  c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;

/**
 * In place on sRGB RGB bytes: scale each texel's linear colour so its Rec. 709
 * luminance becomes `mean^(1-k) L^k` (`SetEntry.albedoContrast`); hue is kept.
 */
function compressContrast(rgbBytes: Uint8Array, k: number): void {
  const n = rgbBytes.length / 3;
  const lin = new Float32Array(rgbBytes.length);
  const lum = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) lin[i * 3 + c] = srgbToLinear(rgbBytes[i * 3 + c] / 255);
    lum[i] = 0.2126 * lin[i * 3] + 0.7152 * lin[i * 3 + 1] + 0.0722 * lin[i * 3 + 2];
    sum += lum[i];
  }
  const mean = sum / n;
  for (let i = 0; i < n; i++) {
    const l = Math.max(lum[i], 1e-5);
    const f = (mean / l) ** (1 - k);
    for (let c = 0; c < 3; c++) {
      const v = Math.min(1, lin[i * 3 + c] * f);
      rgbBytes[i * 3 + c] = Math.round(linearToSrgb(v) * 255);
    }
  }
}

function roughFromHeight(h: Float32Array, gain: number): Uint8Array {
  const out = new Uint8Array(h.length);
  for (let i = 0; i < h.length; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(128 + h[i] * gain * 128)));
  }
  return out;
}

// ---- packing ----------------------------------------------------------------

function kb(path: string): number {
  return statSync(path).size;
}

async function packSet(entry: SetEntry): Promise<Record<string, string>> {
  const res = SRC_RES;
  const size = entry.size ?? 512;
  const dir = `${ROOT}.cache/cc0/${entry.id}`;
  const prefix = `${dir}/${entry.id}_${res.toUpperCase()}-JPG_`;
  const need = `${prefix}Color.jpg`;
  if (!existsSync(need)) {
    throw new Error(
      `${entry.id}: ${need} missing; run: npm run art:fetch -- --set ${entry.id} --res ${res}`,
    );
  }
  const tmp = `${CACHE}/${entry.id}`;
  const out = `${OUT}/${slug(entry.id)}`;
  mkdirSync(tmp, { recursive: true });
  mkdirSync(out, { recursive: true });

  const albedo = await rgb(need, size);
  if (entry.albedoContrast !== undefined) compressContrast(albedo, entry.albedoContrast);
  await writePng(`${tmp}/albedo.png`, albedo, size, size, 3);
  toktx(`${out}/albedo.ktx2`, `${tmp}/albedo.png`, 'albedo', true);

  await writePng(`${tmp}/normal.png`, await rgb(`${prefix}NormalGL.jpg`, size), size, size, 3);
  toktx(`${out}/normal.ktx2`, `${tmp}/normal.png`, 'normal', NORMAL_CODEC === 'etc1s');

  const rough = await gray(`${prefix}Roughness.jpg`, size);
  const ao = existsSync(`${prefix}AmbientOcclusion.jpg`)
    ? await gray(`${prefix}AmbientOcclusion.jpg`, size)
    : new Uint8Array(size * size).fill(255);
  const metal = existsSync(`${prefix}Metalness.jpg`)
    ? await gray(`${prefix}Metalness.jpg`, size)
    : new Uint8Array(size * size);
  const orm = new Uint8Array(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    orm[i * 3] = ao[i];
    orm[i * 3 + 1] = rough[i];
    orm[i * 3 + 2] = metal[i];
  }
  await writePng(`${tmp}/orm.png`, orm, size, size, 3);
  toktx(`${out}/orm.ktx2`, `${tmp}/orm.png`, 'linear', true);

  const files: Record<string, string> = {
    albedo: `${slug(entry.id)}/albedo.ktx2`,
    normal: `${slug(entry.id)}/normal.ktx2`,
    orm: `${slug(entry.id)}/orm.ktx2`,
  };

  // Detail maps, one pair per family the set serves.
  const detailN = DETAIL_SIZE;
  const srcNormal = await rgb(`${prefix}NormalGL.jpg`, detailN);
  const srcRough = await gray(`${prefix}Roughness.jpg`, detailN);
  for (const family of [...entry.families, ...(entry.detail ? [entry.detail] : [])]) {
    const extra = family === entry.detail;
    let dn: Uint8Array;
    let dr: Uint8Array;
    if (entry.detailPattern) {
      const h = proceduralHeight(entry.detailPattern, detailN);
      dn = normalFromHeight(h, detailN, entry.detailPattern === 'weave' ? 6 : 3);
      dr = roughFromHeight(h, 0.35);
    } else {
      dn = highPassNormal(srcNormal, detailN, (extra && entry.detailGain) || 2.5);
      dr = highPassGray(srcRough, detailN, (extra && entry.detailRoughGain) || 1.5);
    }
    await writeDetail(family, dn, dr, tmp);
  }
  return files;
}

async function writeDetail(
  family: string,
  dn: Uint8Array,
  dr: Uint8Array,
  tmp: string,
): Promise<void> {
  mkdirSync(`${OUT}/detail`, { recursive: true });
  await writePng(`${tmp}/${family}-dn.png`, dn, DETAIL_SIZE, DETAIL_SIZE, 3);
  toktx(
    `${OUT}/detail/${family}-normal.ktx2`,
    `${tmp}/${family}-dn.png`,
    'normal',
    NORMAL_CODEC === 'etc1s',
  );
  await writePng(`${tmp}/${family}-dr.png`, dr, DETAIL_SIZE, DETAIL_SIZE, 1);
  toktx(`${OUT}/detail/${family}-rough.ktx2`, `${tmp}/${family}-dr.png`, 'linear', true);
}

async function packProcedural(p: ProceduralSet): Promise<Record<string, string>> {
  const tmp = `${CACHE}/${p.id}`;
  const out = `${OUT}/${p.id}`;
  mkdirSync(tmp, { recursive: true });
  mkdirSync(out, { recursive: true });
  const n = PROC_SIZE;
  const px = n * n;
  const albedo = new Uint8Array(px * 3);
  const orm = new Uint8Array(px * 3);
  const h = proceduralHeight(p.detailPattern, n);
  const normal = normalFromHeight(h, n, p.detailPattern === 'ripple' ? 2 : 0.4);
  for (let i = 0; i < px; i++) {
    albedo.set(
      p.albedo.map((c) => Math.round(c * 255)),
      i * 3,
    );
    orm[i * 3] = 255;
    orm[i * 3 + 1] = Math.round(p.roughness * 255);
    orm[i * 3 + 2] = Math.round(p.metalness * 255);
  }
  await writePng(`${tmp}/albedo.png`, albedo, n, n, 3);
  toktx(`${out}/albedo.ktx2`, `${tmp}/albedo.png`, 'albedo', true);
  await writePng(`${tmp}/normal.png`, normal, n, n, 3);
  toktx(`${out}/normal.ktx2`, `${tmp}/normal.png`, 'normal', NORMAL_CODEC === 'etc1s');
  await writePng(`${tmp}/orm.png`, orm, n, n, 3);
  toktx(`${out}/orm.ktx2`, `${tmp}/orm.png`, 'linear', true);

  const dn = normalFromHeight(
    proceduralHeight(p.detailPattern, DETAIL_SIZE),
    DETAIL_SIZE,
    p.detailPattern === 'ripple' ? 2 : 0.5,
  );
  const dr = roughFromHeight(proceduralHeight(p.detailPattern, DETAIL_SIZE), 0.25);
  for (const family of p.families) await writeDetail(family, dn, dr, tmp);
  return {
    albedo: `${p.id}/albedo.ktx2`,
    normal: `${p.id}/normal.ktx2`,
    orm: `${p.id}/orm.ktx2`,
  };
}

/** Procedural sets: no photo is useful for clear glass and water. */
const PROCEDURAL: ProceduralSet[] = [
  {
    id: 'glass-clear',
    families: ['glass'],
    tileMeters: 1,
    albedo: [0.92, 0.96, 0.95],
    roughness: 0.03,
    metalness: 0,
    detailPattern: 'smudge',
  },
  {
    id: 'water-ripple',
    families: ['water'],
    tileMeters: 1,
    albedo: [0.62, 0.78, 0.85],
    roughness: 0.04,
    metalness: 0,
    detailPattern: 'ripple',
  },
  // P101: a lit panel (laptop screen, night-light) has no photo worth scanning. The
  // albedo is a neutral light grey; each emissive-* row tints it and wires the glow.
  {
    id: 'emissive-panel',
    families: ['emissive'],
    tileMeters: 0.5,
    albedo: [0.85, 0.87, 0.9],
    roughness: 0.12,
    metalness: 0,
    detailPattern: 'smudge',
  },
];

async function main(): Promise<void> {
  const only = arg('set');
  const doc = JSON.parse(readFileSync(SOURCES, 'utf8')) as { sets: SetEntry[] };
  const entries = doc.sets.filter((s) => !only || s.id === only);
  if (!entries.length) throw new Error(`no set "${only ?? ''}" in tools/art/sources.json`);
  for (const e of entries) {
    if (e.license !== 'CC0' || !e.url) {
      throw new Error(`${e.id}: sources.json needs license "CC0" and a url (run art:fetch)`);
    }
  }
  if (!only) rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  const sets: Record<string, unknown> = {};
  const families: Record<string, string> = {};
  const detail: Record<string, { normal: string; rough: string }> = {};
  const record = (
    key: string,
    files: Record<string, string>,
    meta: Record<string, unknown>,
    fam: string[],
    extraDetail?: string,
  ): void => {
    const bytes = Object.values(files).reduce((s, f) => s + kb(`${OUT}/${f}`), 0);
    sets[key] = { ...meta, files, bytes };
    for (const f of fam) families[f] = key;
    for (const f of [...fam, ...(extraDetail ? [extraDetail] : [])]) {
      detail[f] = { normal: `detail/${f}-normal.ktx2`, rough: `detail/${f}-rough.ktx2` };
    }
  };

  for (const e of entries) {
    const files = await packSet(e);
    const size = e.size ?? 512;
    record(
      slug(e.id),
      files,
      {
        source: e.source,
        sourceId: e.id,
        license: e.license,
        url: e.url,
        tileMeters: e.tileMeters,
        size,
        families: e.families,
      },
      e.families,
      e.detail,
    );
    console.log(`${slug(e.id)}: ${size}px packed`);
  }
  if (!only) {
    for (const p of PROCEDURAL) {
      const files = await packProcedural(p);
      record(
        p.id,
        files,
        {
          source: 'procedural',
          license: 'CC0',
          url: 'tools/art/textures/pack.ts',
          tileMeters: p.tileMeters,
          size: PROC_SIZE,
          families: p.families,
        },
        p.families,
      );
      console.log(`${p.id}: procedural`);
    }
    const detailBytes = Object.values(detail).reduce(
      (s, d) => s + kb(`${OUT}/${d.normal}`) + kb(`${OUT}/${d.rough}`),
      0,
    );
    const index = { version: 1, sets, families, detail, detailBytes };
    writeFileSync(`${OUT}/index.json`, `${JSON.stringify(index, null, 2)}\n`);
    // The repository's format check covers index.json, so write it the way Prettier does.
    execFileSync('npx', ['prettier', '--write', `${OUT}/index.json`], {
      stdio: 'ignore',
      cwd: ROOT,
    });
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
