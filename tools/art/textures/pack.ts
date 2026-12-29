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
 * Sets with `"procedural": true` (glass, water) have no photo source; nor have the lit
 * screens (`SCREENS`, P166), whose albedo is a generated desktop the renderer shows as
 * emission. `--procedural <id>` packs one procedural or screen set alone and merges it
 * into the existing index.json, so a new generated set needs no CC0 fetch and leaves
 * every other file byte for byte.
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

/**
 * A lit screen's content (P166): a generated desktop (wallpaper, a few windows with
 * title bars and text-like lines, desktop icons, a taskbar), packed as the set's albedo.
 * The renderer fits UV0 to the screen face and shows the albedo as emission
 * (`applyScreenGlow` in `src/render/art/lightmapped.ts`); its brightest texel is the
 * window paper, `SCREEN_PAPER`. One generator for every screen: the laptop (P166) and the
 * Home Theater's TV take different seeds and palettes.
 */
interface ScreenSet {
  id: string;
  /** Edge in pixels; the renderer's panel pixel grid has this many cells across. */
  size: number;
  /** Matches the box-projected UV0 tile of the bake (any value: the renderer refits UV0). */
  tileMeters: number;
  seed: number;
  /** Wallpaper gradient, sRGB 0..1, top then bottom. */
  wallpaper: [[number, number, number], [number, number, number]];
  /** Title bar of the focused window, sRGB 0..1. */
  accent: [number, number, number];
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

// ---- screens (P166) -----------------------------------------------------------

/** Window paper, the brightest texel of every screen (sRGB 0..1). */
const SCREEN_PAPER = 0.92;

type Rgb = [number, number, number];

/** A desktop at `spec.size` square, sRGB bytes; deterministic for a seed. */
function desktopAlbedo(spec: ScreenSet): Uint8Array {
  const n = spec.size;
  const k = n / 1024; // layout below is in 1 k pixels
  const px = (v: number): number => Math.round(v * k);
  const rand = rng(spec.seed);
  const img = new Float32Array(n * n * 3);
  const put = (x: number, y: number, c: Rgb, a = 1): void => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    const o = (y * n + x) * 3;
    for (let i = 0; i < 3; i++) img[o + i] = img[o + i] * (1 - a) + c[i] * a;
  };
  const rect = (x0: number, y0: number, w: number, h: number, c: Rgb, a = 1): void => {
    for (let y = px(y0); y < px(y0 + h); y++)
      for (let x = px(x0); x < px(x0 + w); x++) put(x, y, c, a);
  };

  // Wallpaper: a vertical gradient with two soft ridges of hills.
  const hills = periodicNoise(n, 3, 1, spec.seed + 1);
  const far = periodicNoise(n, 5, 1, spec.seed + 2);
  const [top, bottom] = spec.wallpaper;
  for (let y = 0; y < n; y++) {
    const t = y / n;
    for (let x = 0; x < n; x++) {
      const c: Rgb = [0, 0, 0];
      for (let i = 0; i < 3; i++) c[i] = top[i] * (1 - t) + bottom[i] * t;
      const ridge1 = 0.62 + far[x] * 0.06;
      const ridge2 = 0.74 + hills[x] * 0.07;
      if (t > ridge1) for (let i = 0; i < 3; i++) c[i] *= 0.82;
      if (t > ridge2) for (let i = 0; i < 3; i++) c[i] *= 0.78;
      put(x, y, c);
    }
  }

  // Text-like lines: runs of 3x5 glyphs (a random bit mask per glyph) in words.
  const text = (x0: number, y0: number, w: number, lines: number, c: Rgb, scale = 2): void => {
    const g = scale; // glyph pixel, 1 k pixels
    for (let l = 0; l < lines; l++) {
      let x = x0;
      const end = x0 + w * (l === lines - 1 ? 0.3 + rand() * 0.5 : 0.85 + rand() * 0.15);
      while (x < end) {
        const word = 2 + Math.floor(rand() * 7);
        for (let ch = 0; ch < word && x + 4 * g <= end; ch++) {
          const bits = Math.floor(rand() * 32768) | 0x2;
          for (let b = 0; b < 15; b++) {
            if (bits & (1 << b))
              rect(x + (b % 3) * g, y0 + l * 9 * g + Math.floor(b / 3) * g, g, g, c);
          }
          x += 4 * g;
        }
        x += 3 * g;
      }
    }
  };

  const paper: Rgb = [SCREEN_PAPER, SCREEN_PAPER, SCREEN_PAPER];
  const ink: Rgb = [0.24, 0.25, 0.28];
  const drawWindow = (
    x: number,
    y: number,
    w: number,
    h: number,
    bar: Rgb,
    body: (bx: number, by: number, bw: number, bh: number) => void,
  ): void => {
    rect(x + 10, y + 12, w, h, [0, 0, 0], 0.35); // drop shadow
    rect(x - 1, y - 1, w + 2, h + 2, [0.3, 0.32, 0.36]); // frame
    rect(x, y, w, 34, bar);
    text(x + 14, y + 13, Math.min(160, w * 0.4), 1, [0.95, 0.95, 0.95]);
    for (let i = 0; i < 3; i++) rect(x + w - 30 - i * 30, y + 11, 14, 12, [0.9, 0.9, 0.9], 0.8);
    rect(x, y + 34, w, h - 34, paper);
    body(x, y + 34, w, h - 34);
  };

  // Desktop icons down the left edge.
  for (let i = 0; i < 4; i++) {
    const c: Rgb = [0.3 + rand() * 0.6, 0.3 + rand() * 0.6, 0.3 + rand() * 0.6];
    rect(34, 40 + i * 120, 64, 56, c);
    text(30, 104 + i * 120, 72, 1, [0.96, 0.96, 0.96]);
  }
  const grey: Rgb = [0.46, 0.5, 0.56];
  // A file browser at the back, top right.
  drawWindow(470, 60, 500, 360, grey, (bx, by, bw, bh) => {
    rect(bx, by, 120, bh, [0.82, 0.84, 0.87]);
    text(bx + 14, by + 16, 90, 8, ink);
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++) {
        rect(bx + 150 + c * 84, by + 20 + r * 96, 56, 48, [0.55 + rand() * 0.3, 0.6, 0.75]);
        text(bx + 146 + c * 84, by + 76 + r * 96, 64, 1, ink);
      }
  });
  // A drawing program, left: a canvas with blocks of colour.
  drawWindow(150, 150, 420, 420, grey, (bx, by, bw) => {
    rect(bx, by, bw, 30, [0.8, 0.82, 0.85]);
    for (let i = 0; i < 8; i++) rect(bx + 10 + i * 34, by + 6, 22, 18, [rand(), rand(), rand()]);
    rect(bx + 70, by + 70, 160, 120, [0.95, 0.55, 0.2]);
    rect(bx + 180, by + 150, 150, 150, [0.25, 0.6, 0.9]);
    rect(bx + 100, by + 240, 110, 90, [0.3, 0.75, 0.4]);
  });
  // The focused document in front: its title bar and top-left corner cross the centre,
  // so the 0.5 m macro view of the screen's middle shows a window edge.
  drawWindow(500, 470, 440, 440, spec.accent, (bx, by, bw) => {
    text(bx + 26, by + 26, bw - 60, 1, ink, 3);
    text(bx + 26, by + 70, bw - 60, 13, ink);
    rect(bx + 26, by + 320, 180, 50, [0.9, 0.62, 0.3]);
    text(bx + 222, by + 322, bw - 260, 2, ink);
  });
  // Taskbar.
  rect(0, 978, 1024, 46, [0.12, 0.13, 0.15]);
  rect(10, 986, 30, 30, spec.accent);
  for (let i = 0; i < 4; i++) rect(60 + i * 46, 988, 28, 26, [0.35 + rand() * 0.5, 0.5, 0.7]);
  rect(60 + 2 * 46 - 4, 1018, 36, 3, spec.accent);
  text(920, 994, 80, 1, [0.9, 0.9, 0.9]);

  const out = new Uint8Array(n * n * 3);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(Math.min(img[i], SCREEN_PAPER) * 255)));
  }
  return out;
}

async function packScreen(s: ScreenSet): Promise<Record<string, string>> {
  const tmp = `${CACHE}/${s.id}`;
  const out = `${OUT}/${s.id}`;
  mkdirSync(tmp, { recursive: true });
  mkdirSync(out, { recursive: true });
  await writePng(`${tmp}/albedo.png`, desktopAlbedo(s), s.size, s.size, 3);
  toktx(`${out}/albedo.ktx2`, `${tmp}/albedo.png`, 'albedo', true);
  // Flat glass: a tiny normal and ORM (AO 1, roughness 0.1, dielectric).
  const m = 16;
  const normal = new Uint8Array(m * m * 3);
  const orm = new Uint8Array(m * m * 3);
  for (let i = 0; i < m * m; i++) {
    normal.set([128, 128, 255], i * 3);
    orm.set([255, 26, 0], i * 3);
  }
  await writePng(`${tmp}/normal.png`, normal, m, m, 3);
  toktx(`${out}/normal.ktx2`, `${tmp}/normal.png`, 'normal', NORMAL_CODEC === 'etc1s');
  await writePng(`${tmp}/orm.png`, orm, m, m, 3);
  toktx(`${out}/orm.ktx2`, `${tmp}/orm.png`, 'linear', true);
  return {
    albedo: `${s.id}/albedo.ktx2`,
    normal: `${s.id}/normal.ktx2`,
    orm: `${s.id}/orm.ktx2`,
  };
}

/** Lit screens; no family (the `emissive` family stays `emissive-panel`): ids pick them. */
const SCREENS: ScreenSet[] = [
  {
    id: 'screen-desktop',
    size: 1024,
    tileMeters: 0.5,
    seed: 166,
    wallpaper: [
      [0.22, 0.46, 0.78],
      [0.5, 0.74, 0.86],
    ],
    accent: [0.2, 0.42, 0.78],
  },
];

const screenMeta = (s: ScreenSet): Record<string, unknown> => ({
  source: 'procedural',
  license: 'CC0',
  url: 'tools/art/textures/pack.ts',
  tileMeters: s.tileMeters,
  size: s.size,
  families: [],
});

/** `--procedural <id>`: pack one generated set and merge it into the existing index. */
async function packOneGenerated(id: string): Promise<void> {
  const indexPath = `${OUT}/index.json`;
  const index = JSON.parse(readFileSync(indexPath, 'utf8')) as {
    sets: Record<string, unknown>;
    families: Record<string, string>;
  };
  const screen = SCREENS.find((s) => s.id === id);
  const proc = PROCEDURAL.find((p) => p.id === id);
  if (!screen && !proc) throw new Error(`no procedural or screen set "${id}" in pack.ts`);
  let files: Record<string, string>;
  let meta: Record<string, unknown>;
  if (screen) {
    files = await packScreen(screen);
    meta = screenMeta(screen);
  } else {
    files = await packProcedural(proc!);
    meta = {
      source: 'procedural',
      license: 'CC0',
      url: 'tools/art/textures/pack.ts',
      tileMeters: proc!.tileMeters,
      size: PROC_SIZE,
      families: proc!.families,
    };
  }
  const bytes = Object.values(files).reduce((s, f) => s + kb(`${OUT}/${f}`), 0);
  index.sets[id] = { ...meta, files, bytes };
  writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);
  execFileSync('npx', ['prettier', '--write', indexPath], { stdio: 'ignore', cwd: ROOT });
  console.log(`${id}: packed, ${bytes} bytes`);
}

async function main(): Promise<void> {
  const generated = arg('procedural');
  if (generated) return packOneGenerated(generated);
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
    for (const sc of SCREENS) {
      record(sc.id, await packScreen(sc), screenMeta(sc), []);
      console.log(`${sc.id}: screen`);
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
