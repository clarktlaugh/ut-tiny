/**
 * Packs a map's bake into its committed bundle (issue #143, docs/ART.md "The bake pattern").
 *
 *   node tools/art/pack/pack-bundle.ts [<key|dir>] [--in .cache/bake/<dir>] [--out public/maps/<dir>]
 *
 * The map is any registered map (`src/maps/index.ts`), by key or art directory (P96;
 * default `laundry`); `.cache/maps.json` (`npm run art:mapdef`, which `art-bake.sh` keeps
 * fresh) turns a key into its directory, and the bake must be of that map.
 * Reads what the Blender bake scripts left under `.cache/bake/<map>/`:
 *   bake.json, atlas-0.exr, scene-raw.glb   (bake/lightmaps.py)
 *   probes.json, probes.bin                 (bake/probes.py)
 *   env.json, env-<face>.exr × 6            (bake/environment.py)
 * and writes `public/maps/<map>/`:
 *   scene.glb              gltf-transform dedup, flatten, one mesh per material id, prune, weld, meshopt
 *   lightmaps/atlas-0.ktx2 RGBM16 (range = 16π / exposure, multiplier √m) in UASTC + zstd, a full mip chain
 *                          built in linear light before encoding
 *   probes.bin             copied, length checked against dims × 108
 *   env.ktx2               the six cube faces resampled to an equirectangular RGBA16F 2D
 *                          texture (zstd), three.js' equirect convention, for
 *                          `PMREMGenerator.fromEquirectangular` (`KTX2Loader` delivers HDR
 *                          only as a 2D texture)
 *   art.json               the manifest, `materials` resolved like the renderer does
 *                          (`resolveMaterialDef` with the shared texture index), `budget`
 *                          measured, validated with `parseArtManifest` through Vite SSR
 * plus `.cache/bake/<map>/pack.json` with sizes and times.
 *
 * P74's detail (`public/maps/<map>/decals/`: `decals.glb`, `scatter.glb`, `index.json`,
 * written by `rooms/<map>_scene.py`, not by the bake) is referenced, not rebuilt: when the
 * three files exist the manifest lists the two GLBs as scene files without a lightmap (P81
 * lights them from the probes), names the decal index under `decals`, lists the scatter's
 * shared-set slots under `materials` (decal slots are the index's business) and counts
 * their triangles (scatter × instances), draw calls and bytes in `budget`.
 *
 * Needs `source tools/art/env.sh` (`TOKTX`, `KTX`) and `npm ci --prefix tools/art`.
 */
// The project has no @types/node; these are Node built-ins.
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { execFileSync } from 'node:child_process';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
// @ts-expect-error -- untyped Node built-in (no @types/node in devDependencies).
import { fileURLToPath } from 'node:url';
import {
  Logger,
  NodeIO,
  PropertyType,
  type Document,
  type Node,
  type Primitive,
} from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  copyToDocument,
  dedup,
  flatten,
  joinPrimitives,
  meshopt,
  prune,
  unpartition,
  weld,
} from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
// @ts-expect-error -- sharp ships its own types but is installed under tools/art only.
import sharp from 'sharp';
import { FloatType } from 'three';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { createServer } from 'vite';

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode?: number;
};

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TEXTURE_INDEX = `${ROOT}public/maps/shared/textures/index.json`;
/** ACES filmic (three.js) reaches white near an input of 16; `range` = 16π / exposure. */
const RGBM_WHITE = 16;
const UASTC = ['--encode', 'uastc', '--uastc_quality', '2', '--zcmp', '18'];
/** Largest value of a normalised integer component type (glTF accessor componentType). */
const NORMALIZED_MAX: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

/**
 * The window sky per map (P165): what the glass shows, as a gradient from the
 * horizon (looking level) to the zenith (looking up). Each stop is a colour
 * temperature and an exposed level, the luminance it lands at after the map
 * exposure; the manifest stores the radiance (level / exposure, W/m²/sr), so
 * the pane keeps its look if the exposure is re-metered. The bedroom's dusk
 * (§7.5): the bake's 8000 K fill is the light the sky gives the room; the
 * glass shows a bluer sky, pale at the horizon (exposed 0.3, below the slats'
 * sunlit edges) and a brighter band at the top (1.28, short of ACES white),
 * so the slats read dark against it. A map not listed keeps the flat P88
 * card (no `sky` in the manifest): the laundry's daytime window.
 */
const SKY_NOTES: Record<string, { horizon: SkyLevel; zenith: SkyLevel }> = {
  'kids-bedroom': {
    horizon: { kelvin: 10000, exposed: 0.3 },
    zenith: { kelvin: 30000, exposed: 1.28 },
  },
};

interface SkyLevel {
  kelvin: number;
  exposed: number;
}

/** The manifest's `sky` note for a map at its exposure, or none for the flat card. */
function skyNote(
  mapName: string,
  exposure: number,
):
  | { horizon: { kelvin: number; radiance: number }; zenith: { kelvin: number; radiance: number } }
  | undefined {
  const note = SKY_NOTES[mapName];
  if (!note) return undefined;
  const stop = (s: SkyLevel): { kelvin: number; radiance: number } => ({
    kelvin: s.kelvin,
    radiance: round(s.exposed / exposure, 4),
  });
  return { horizon: stop(note.horizon), zenith: stop(note.zenith) };
}

interface BakeRecord {
  map: string;
  mapName: string;
  quality: string;
  exposure: number;
  atlas: { size: number; texelsPerMeter: number };
  irradianceScale: number;
}

interface ProbeRecord {
  bounds: { min: Vec3; max: Vec3 };
  dims: Vec3;
  count: number;
  bytes: number;
}

interface EnvRecord {
  size: number;
  faces: Record<string, { file: string; forward: number[]; up: number[] }>;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Image {
  width: number;
  height: number;
  /** RGBA float32, row 0 at the bottom. */
  data: Float32Array;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8') as string) as T;
const run = (cmd: string, args: string[]): void => {
  execFileSync(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'] });
};
const size = (path: string): number => statSync(path).size as number;

// ---------------------------------------------------------------------------
// Scene GLB
// ---------------------------------------------------------------------------

async function packScene(
  input: string,
  output: string,
): Promise<{ triangles: number; drawCalls: number; materials: string[]; bytes: number }> {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  const document = await io.read(input);
  document.setLogger(new Logger(Logger.Verbosity.ERROR)); // quantize notes every UV set past 0..1
  await document.transform(
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH] }),
    flatten(),
  );
  joinByMaterial(document);
  await document.transform(
    prune({ keepAttributes: true, keepLeaves: false }),
    weld(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  mkdirSync(output.slice(0, output.lastIndexOf('/')), { recursive: true });
  await io.write(output, document);

  const back = await io.read(output);
  const root = back.getRoot();
  let triangles = 0;
  let drawCalls = 0;
  const materials = new Set<string>();
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    for (const prim of mesh.listPrimitives()) {
      drawCalls += 1;
      const indices = prim.getIndices();
      const count = indices ? indices.getCount() : (prim.getAttribute('POSITION')?.getCount() ?? 0);
      if (prim.getMode() === 4) triangles += Math.floor(count / 3);
      const name = prim.getMaterial()?.getName();
      if (name) materials.add(name);
      const uv1 = prim.getAttribute('TEXCOORD_1');
      if (!uv1) throw new Error(`${output}: a primitive of ${node.getName()} has no TEXCOORD_1`);
      // meshopt quantises UVs to normalised integers; min/max come back unscaled.
      const scale = uv1.getNormalized() ? (NORMALIZED_MAX[uv1.getComponentType()] ?? 1) : 1;
      const [u0, v0] = uv1.getMin([]).map((v) => v / scale);
      const [u1, v1] = uv1.getMax([]).map((v) => v / scale);
      if (u0! < -1e-3 || v0! < -1e-3 || u1! > 1 + 1e-3 || v1! > 1 + 1e-3) {
        throw new Error(
          `${output}: ${node.getName()} Lightmap UVs outside 0..1 (${u0}, ${v0})..(${u1}, ${v1})`,
        );
      }
    }
  }
  return { triangles, drawCalls, materials: [...materials].sort(), bytes: size(output) };
}

/**
 * The mover parts the lightmap step took out of the bake (P106, `movers-raw.glb`): one node
 * per `MapDef.movers` entry, in mover-local game meters (world axes, the rest position at
 * the origin). Unlike `scene.glb` nothing is flattened or joined across nodes, as each car
 * rides its own mover, and the atlas UVs go: a moving mesh has no lightmap. Decals the
 * detail record (`decals/detail.json`) places on a mover are copied from `decals.glb` onto
 * its node, moved by the prop sidecar's `rest`, and the node's extras name the static
 * copies for the renderer to drop (`replacesDetail`) beside its index (`mover`).
 */
async function packMovers(
  input: string,
  outDir: string,
): Promise<{
  triangles: number;
  drawCalls: number;
  materials: string[];
  movers: number[];
  decals: number;
}> {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  const document = await io.read(input);
  document.setLogger(new Logger(Logger.Verbosity.ERROR));
  const byIndex = new Map<number, Node>();
  for (const node of document.getRoot().listNodes()) {
    const m = /^mover:(\d+)$/.exec(node.getName());
    if (!m)
      throw new Error(`${input}: node ${JSON.stringify(node.getName())} is not mover:<index>`);
    const index = Number(m[1]);
    byIndex.set(index, node);
    node.setName(`mover-${index}`);
    node.setExtras({ mover: index, replacesDetail: [] });
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      prim.getAttribute('TEXCOORD_1')?.dispose();
    }
  }

  // Each mover's rest position, from the prop sidecars' `movers` tables (P103).
  const rest = new Map<number, number[]>();
  const propsDir = `${outDir}/props`;
  if (existsSync(propsDir)) {
    for (const f of readdirSync(propsDir) as string[]) {
      if (!f.endsWith('.bounds.json')) continue;
      const table = readJson<{ movers?: Record<string, { index: number; rest: Vec3Json }> }>(
        `${propsDir}/${f}`,
      ).movers;
      for (const row of Object.values(table ?? {})) {
        rest.set(row.index, [row.rest.x, row.rest.y, row.rest.z]);
      }
    }
  }

  let decals = 0;
  const record = `${outDir}/decals/detail.json`;
  const decalsGlb = `${outDir}/decals/decals.glb`;
  if (existsSync(record) && existsSync(decalsGlb)) {
    const placed =
      readJson<{ decals?: { placed?: { object: string; mover?: number }[] } }>(record).decals
        ?.placed ?? [];
    const onMovers = placed.filter((d) => typeof d.mover === 'number' && byIndex.has(d.mover));
    if (onMovers.length > 0) {
      const source = await io.read(decalsGlb);
      const nodes = new Map(
        source
          .getRoot()
          .listNodes()
          .map((n) => [n.getName(), n] as const),
      );
      for (const d of onMovers) {
        // `decal:<name>:<n>` in the scene is the node `decal-<name>-<n>` in the GLB.
        const name = d.object.replace(/:/g, '-');
        const node = nodes.get(name);
        const at = rest.get(d.mover!);
        if (!node) throw new Error(`${decalsGlb} has no node ${name} for ${d.object}`);
        if (!at) throw new Error(`no rest position for mover ${d.mover} (props/*.bounds.json)`);
        const copy = copyToDocument(document, source, [node]).get(node) as Node;
        const [x, y, z] = copy.getTranslation();
        copy.setTranslation([x - at[0]!, y - at[1]!, z - at[2]!]);
        for (const scene of document.getRoot().listScenes()) scene.removeChild(copy);
        const parent = byIndex.get(d.mover!)!;
        parent.addChild(copy);
        (parent.getExtras() as { replacesDetail: string[] }).replacesDetail.push(name);
        decals++;
      }
    }
  }

  await document.transform(
    unpartition(),
    dedup({ propertyTypes: [PropertyType.ACCESSOR] }),
    prune({ keepAttributes: false, keepLeaves: false, keepExtras: true }),
    weld(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  const output = `${outDir}/movers.glb`;
  await io.write(output, document);
  return {
    ...(await summarizeGlb(output, io)),
    movers: [...byIndex.keys()].sort((a, b) => a - b),
    decals,
  };
}

interface Vec3Json {
  x: number;
  y: number;
  z: number;
}

/**
 * One mesh per material id (docs/ART.md section 6: merge by material in the pack step).
 * gltf-transform's `join()` would also merge materials that look alike, and two slots with
 * the same placeholder colour are still two ids, so the grouping is by name here. Node
 * transforms are identity (the bake script applied them), so primitives join as they are.
 */
function joinByMaterial(document: Document): void {
  const root = document.getRoot();
  const scene = root.listScenes()[0];
  if (!scene) throw new Error('scene-raw.glb has no scene');
  const groups = new Map<string, Primitive[]>();
  const oldNodes = new Set<Node>();
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const t = node.getTranslation();
    const r = node.getRotation();
    const sc = node.getScale();
    const identity =
      t.every((v) => v === 0) &&
      r[0] === 0 &&
      r[1] === 0 &&
      r[2] === 0 &&
      r[3] === 1 &&
      sc.every((v) => v === 1);
    if (!identity)
      throw new Error(`${node.getName()} has a transform; the bake script should have applied it`);
    for (const prim of mesh.listPrimitives()) {
      const name = prim.getMaterial()?.getName() ?? '';
      if (!name) throw new Error(`a primitive of ${node.getName()} has no material`);
      const list = groups.get(name) ?? [];
      list.push(prim);
      groups.set(name, list);
    }
    oldNodes.add(node);
  }
  for (const [name, prims] of [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const joined = prims.length === 1 ? prims[0]! : joinPrimitives(prims);
    const mesh = document.createMesh(name).addPrimitive(joined);
    const node = document.createNode(name).setMesh(mesh);
    scene.addChild(node);
  }
  for (const node of oldNodes) {
    const mesh = node.getMesh();
    node.dispose();
    if (mesh && mesh.listParents().every((p) => p.propertyType === PropertyType.ROOT))
      mesh.dispose();
  }
}

// ---------------------------------------------------------------------------
// EXR in, RGBM / half float out
// ---------------------------------------------------------------------------

function readExr(path: string): Image {
  const buf = readFileSync(path) as Uint8Array;
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const exr = new EXRLoader().setDataType(FloatType).parse(ab) as {
    width: number;
    height: number;
    data: Float32Array;
  };
  const channels = exr.data.length / (exr.width * exr.height);
  if (channels === 4) return { width: exr.width, height: exr.height, data: exr.data };
  const data = new Float32Array(exr.width * exr.height * 4);
  for (let i = 0; i < exr.width * exr.height; i++) {
    for (let c = 0; c < 3; c++)
      data[i * 4 + c] = exr.data[i * channels + Math.min(c, channels - 1)]!;
    data[i * 4 + 3] = 1;
  }
  return { width: exr.width, height: exr.height, data };
}

/** 2 × 2 box filter in linear light (odd edges clamp). */
function halve(img: Image): Image {
  const w = Math.max(1, img.width >> 1);
  const h = Math.max(1, img.height >> 1);
  const out = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.min(img.height - 1, y * 2);
    const y1 = Math.min(img.height - 1, y * 2 + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.min(img.width - 1, x * 2);
      const x1 = Math.min(img.width - 1, x * 2 + 1);
      for (let c = 0; c < 4; c++) {
        out[(y * w + x) * 4 + c] =
          (img.data[(y0 * img.width + x0) * 4 + c]! +
            img.data[(y0 * img.width + x1) * 4 + c]! +
            img.data[(y1 * img.width + x0) * 4 + c]! +
            img.data[(y1 * img.width + x1) * 4 + c]!) /
          4;
      }
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * RGBM: `rgb × a × range` decodes the texel; the multiplier is quantised first.
 *
 * The multiplier is `√m`, not `m` (P94), where `m` is the texel's largest channel over
 * `range`, so `a` and `rgb` each carry about half of the value's bits. With `a = m` the
 * reference white sits at alpha 16/255 and half the laundry atlas at 4/255 or below, and
 * UASTC holds alpha only to about ±1 level there: ±25 % irradiance, block by block (the
 * square blotches on the appliance fronts). With `a = √m` a quarter-white surface has alpha
 * and rgb near 32/255, so a one-level UASTC error is about 3 % and usually less.
 */
function encodeRgbm(img: Image, range: number): Uint8Array {
  const out = new Uint8Array(img.width * img.height * 4);
  for (let i = 0; i < img.width * img.height; i++) {
    const r = Math.max(0, img.data[i * 4]!) / range;
    const g = Math.max(0, img.data[i * 4 + 1]!) / range;
    const b = Math.max(0, img.data[i * 4 + 2]!) / range;
    const m = Math.min(1, Math.max(r, g, b, 1e-6));
    const a = Math.ceil(Math.sqrt(m) * 255) / 255;
    out[i * 4] = Math.round(Math.min(1, r / a) * 255);
    out[i * 4 + 1] = Math.round(Math.min(1, g / a) * 255);
    out[i * 4 + 2] = Math.round(Math.min(1, b / a) * 255);
    out[i * 4 + 3] = Math.round(a * 255);
  }
  return out;
}

/** PNG rows run top-down; the image's row 0 is the bottom, so flip while writing. */
async function writePng(path: string, img: { width: number; height: number }, rgba: Uint8Array) {
  const flipped = new Uint8Array(rgba.length);
  const row = img.width * 4;
  for (let y = 0; y < img.height; y++) {
    flipped.set(rgba.subarray(y * row, (y + 1) * row), (img.height - 1 - y) * row);
  }
  await sharp(Buffer.from(flipped.buffer, flipped.byteOffset, flipped.byteLength), {
    raw: { width: img.width, height: img.height, channels: 4 },
  })
    .png({ compressionLevel: 6 })
    .toFile(path);
}

declare const Buffer: {
  from(buffer: ArrayBufferLike, byteOffset?: number, length?: number): Uint8Array;
};

async function packLightmap(
  exrPath: string,
  output: string,
  work: string,
  range: number,
): Promise<{ size: number; levels: number; bytes: number; stats: Record<string, number> }> {
  let img = readExr(exrPath);
  if (img.width !== img.height) throw new Error(`${exrPath}: atlas is not square`);
  const base = img.width;
  const stats = atlasStats(img);
  const files: string[] = [];
  mkdirSync(work, { recursive: true });
  for (let level = 0; ; level++) {
    const file = `${work}/atlas-${level}.png`;
    await writePng(file, img, encodeRgbm(img, range));
    files.push(file);
    if (img.width === 1 && img.height === 1) break;
    img = halve(img);
  }
  mkdirSync(output.slice(0, output.lastIndexOf('/')), { recursive: true });
  run(process.env.TOKTX ?? 'toktx', [
    '--t2',
    ...UASTC,
    '--mipmap',
    '--threads',
    '1',
    '--assign_oetf',
    'linear',
    '--assign_primaries',
    'bt709',
    output,
    ...files,
  ]);
  return { size: base, levels: files.length, bytes: size(output), stats };
}

function atlasStats(img: Image): Record<string, number> {
  const luma: number[] = [];
  for (let i = 0; i < img.width * img.height; i++) {
    luma.push(
      0.2126 * img.data[i * 4]! + 0.7152 * img.data[i * 4 + 1]! + 0.0722 * img.data[i * 4 + 2]!,
    );
  }
  luma.sort((a, b) => a - b);
  const at = (q: number): number => luma[Math.min(luma.length - 1, Math.floor(q * luma.length))]!;
  return {
    median: round(at(0.5), 6),
    p99: round(at(0.99), 5),
    max: round(luma[luma.length - 1]!, 4),
  };
}

const round = (v: number, digits: number): number => Number(v.toFixed(digits));

// ---------------------------------------------------------------------------
// Environment: six faces → equirect RGBA16F KTX2
// ---------------------------------------------------------------------------

function floatToHalf(value: number): number {
  const f = new Float32Array([value]);
  const bits = new Uint32Array(f.buffer)[0]!;
  const sign = (bits >>> 16) & 0x8000;
  let exp = (bits >>> 23) & 0xff;
  let mant = bits & 0x7fffff;
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0);
  exp = exp - 127 + 15;
  if (exp >= 0x1f) return sign | 0x7c00;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant |= 0x800000;
    const shift = 14 - exp;
    let half = mant >> shift;
    if ((mant >> (shift - 1)) & 1) half += 1;
    return sign | half;
  }
  let half = sign | (exp << 10) | (mant >> 13);
  if (mant & 0x1000) half += 1;
  return half;
}

interface Face {
  img: Image;
  forward: number[];
  right: number[];
  up: number[];
}

function cross(a: number[], b: number[]): number[] {
  return [
    a[1]! * b[2]! - a[2]! * b[1]!,
    a[2]! * b[0]! - a[0]! * b[2]!,
    a[0]! * b[1]! - a[1]! * b[0]!,
  ];
}

const dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

/** Bilinear sample of a face image at pixel coordinates (row 0 at the bottom), clamped. */
function sampleFace(img: Image, px: number, py: number, out: number[]): void {
  const x = Math.min(img.width - 1, Math.max(0, px - 0.5));
  const y = Math.min(img.height - 1, Math.max(0, py - 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(img.width - 1, x0 + 1);
  const y1 = Math.min(img.height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  for (let c = 0; c < 3; c++) {
    const a = img.data[(y0 * img.width + x0) * 4 + c]!;
    const b = img.data[(y0 * img.width + x1) * 4 + c]!;
    const d = img.data[(y1 * img.width + x0) * 4 + c]!;
    const e = img.data[(y1 * img.width + x1) * 4 + c]!;
    out[c] = (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
  }
}

/**
 * three.js' equirectangular convention (`equirectUv`): `u = atan2(z, x) / 2π + 0.5`,
 * `v = asin(y) / π + 0.5`, texture row 0 at the bottom (`flipY` false), game axes.
 */
function cubeToEquirect(faces: Face[], width: number, height: number): Float32Array {
  const out = new Float32Array(width * height * 4);
  const rgb = [0, 0, 0];
  for (let row = 0; row < height; row++) {
    const lat = ((row + 0.5) / height - 0.5) * Math.PI;
    const y = Math.sin(lat);
    const cl = Math.cos(lat);
    for (let col = 0; col < width; col++) {
      const lon = ((col + 0.5) / width - 0.5) * 2 * Math.PI;
      const d = [cl * Math.cos(lon), y, cl * Math.sin(lon)];
      let best: Face | undefined;
      let bestDot = -1;
      for (const f of faces) {
        const k = dot(d, f.forward);
        if (k > bestDot) {
          bestDot = k;
          best = f;
        }
      }
      const f = best!;
      const s = dot(d, f.right) / bestDot;
      const t = dot(d, f.up) / bestDot;
      sampleFace(f.img, ((s + 1) / 2) * f.img.width, ((t + 1) / 2) * f.img.height, rgb);
      const o = (row * width + col) * 4;
      out[o] = rgb[0]!;
      out[o + 1] = rgb[1]!;
      out[o + 2] = rgb[2]!;
      out[o + 3] = 1;
    }
  }
  return out;
}

function packEnvironment(
  inDir: string,
  env: EnvRecord,
  output: string,
  work: string,
): { width: number; height: number; bytes: number; max: number } {
  const faces: Face[] = Object.values(env.faces).map((f) => ({
    img: readExr(`${inDir}/${f.file}`),
    forward: f.forward,
    up: f.up,
    right: cross(f.forward, f.up),
  }));
  if (faces.length !== 6) throw new Error(`env.json lists ${faces.length} faces, expected 6`);
  const width = env.size * 4;
  const height = env.size * 2;
  const rgba = cubeToEquirect(faces, width, height);
  const half = new Uint16Array(rgba.length);
  let max = 0;
  for (let i = 0; i < rgba.length; i++) {
    half[i] = floatToHalf(rgba[i]!);
    if (i % 4 !== 3 && rgba[i]! > max) max = rgba[i]!;
  }
  mkdirSync(work, { recursive: true });
  const raw = `${work}/env.rgba16f`;
  writeFileSync(raw, new Uint8Array(half.buffer));
  run(process.env.KTX ?? 'ktx', [
    'create',
    '--raw',
    '--width',
    String(width),
    '--height',
    String(height),
    '--format',
    'R16G16B16A16_SFLOAT',
    '--zstd',
    '18',
    '--assign-oetf',
    'linear',
    '--assign-primaries',
    'bt709',
    raw,
    output,
  ]);
  return { width, height, bytes: size(output), max: round(max, 4) };
}

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

interface ArtModules {
  parseArtManifest: (json: unknown) => unknown;
  probeByteLength: (dims: Vec3) => number;
  isMaterialId: (id: string) => boolean;
  isDecalId: (id: string) => boolean;
  parseDecalIndex: (json: unknown) => { decals: { material: string; file: string }[] };
  ART_BUDGET: { bundleBytes: number };
  resolveMaterialDef: (
    id: string,
    options: { index: unknown },
  ) => { set: string | null; tiling: number; detailSet: string | null; detailTiling: number };
  parseTextureIndex: (json: unknown) => unknown;
}

async function loadArtModules(): Promise<{ mods: ArtModules; close: () => Promise<void> }> {
  const server = await createServer({
    root: ROOT,
    logLevel: 'warn',
    server: { middlewareMode: true },
    appType: 'custom',
  });
  const manifest = (await server.ssrLoadModule('/src/render/art/manifest.ts')) as Record<
    string,
    unknown
  >;
  const materialDef = (await server.ssrLoadModule(
    '/src/render/materials/materialDef.ts',
  )) as Record<string, unknown>;
  const textureIndex = (await server.ssrLoadModule(
    '/src/render/materials/textureIndex.ts',
  )) as Record<string, unknown>;
  const decals = (await server.ssrLoadModule('/src/render/art/decals.ts')) as Record<
    string,
    unknown
  >;
  const mods = {
    parseArtManifest: manifest.parseArtManifest,
    probeByteLength: manifest.probeByteLength,
    isMaterialId: manifest.isMaterialId,
    isDecalId: decals.isDecalId,
    parseDecalIndex: decals.parseDecalIndex,
    ART_BUDGET: manifest.ART_BUDGET,
    resolveMaterialDef: materialDef.resolveMaterialDef,
    parseTextureIndex: textureIndex.parseTextureIndex,
  } as ArtModules;
  return { mods, close: () => server.close() };
}

function materialsFor(ids: string[], mods: ArtModules): Record<string, unknown> {
  const index = mods.parseTextureIndex(readJson(TEXTURE_INDEX));
  const out: Record<string, unknown> = {};
  for (const id of ids) {
    if (!mods.isMaterialId(id))
      throw new Error(`scene slot ${JSON.stringify(id)} is not a MaterialId`);
    if (mods.isDecalId(id)) continue; // textured from the decal index, not a shared set
    const def = mods.resolveMaterialDef(id, { index });
    if (!def.set) throw new Error(`no shared texture set for ${id}`);
    const ref: Record<string, unknown> = { set: def.set, tiling: round(def.tiling, 4) };
    if (def.detailSet) ref.detail = { set: def.detailSet, tiling: round(def.detailTiling, 4) };
    out[id] = ref;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Detail files (P74 / P81)
// ---------------------------------------------------------------------------

interface DetailSummary {
  /** Scene entries for the manifest, after `scene.glb`. */
  scene: { file: string }[];
  /** Files to count in the budget, relative to the bundle directory. */
  files: string[];
  /** Slots of the detail GLBs (decal slots included; `materialsFor` skips those). */
  materials: string[];
  triangles: number;
  drawCalls: number;
  indexFile: string | null;
}

/** Triangles and draw calls of a GLB; an `EXT_mesh_gpu_instancing` node counts its instances. */
async function summarizeGlb(
  path: string,
  io: NodeIO,
): Promise<{ triangles: number; drawCalls: number; materials: string[] }> {
  const document = await io.read(path);
  let triangles = 0;
  let drawCalls = 0;
  const materials = new Set<string>();
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const instancing = node.getExtension('EXT_mesh_gpu_instancing') as {
      getAttribute(name: string): { getCount(): number } | null;
    } | null;
    const instances = instancing?.getAttribute('TRANSLATION')?.getCount() ?? 1;
    for (const prim of mesh.listPrimitives()) {
      drawCalls += 1;
      const indices = prim.getIndices();
      const count = indices ? indices.getCount() : (prim.getAttribute('POSITION')?.getCount() ?? 0);
      if (prim.getMode() === 4) triangles += Math.floor(count / 3) * instances;
      const name = prim.getMaterial()?.getName();
      if (name) materials.add(name);
    }
  }
  return { triangles, drawCalls, materials: [...materials].sort() };
}

/**
 * The detail the scene script left under `<outDir>/decals/`, if all of it is there. The
 * decal index is validated and every decal file must exist, so a half-built detail set
 * never ships as a bundle that hides its labels.
 */
async function readDetail(outDir: string, mods: ArtModules): Promise<DetailSummary | null> {
  const dir = `${outDir}/decals`;
  const names = ['decals.glb', 'scatter.glb', 'index.json'];
  const present = names.filter((n) => existsSync(`${dir}/${n}`));
  if (present.length === 0) return null;
  if (present.length !== names.length) {
    throw new Error(
      `${dir} has ${present.join(', ')} but not ${names.join(', ')}; run the scene script`,
    );
  }
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const decals = await summarizeGlb(`${dir}/decals.glb`, io);
  const scatter = await summarizeGlb(`${dir}/scatter.glb`, io);
  const index = mods.parseDecalIndex(readJson(`${dir}/index.json`));
  const slots = new Set(index.decals.map((d) => d.material));
  for (const id of decals.materials) {
    if (!slots.has(id)) throw new Error(`decals.glb slot ${id} is not in decals/index.json`);
  }
  const files = ['decals/decals.glb', 'decals/scatter.glb', 'decals/index.json'];
  for (const d of index.decals) {
    if (!existsSync(`${dir}/${d.file}`))
      throw new Error(`decals/index.json names a missing ${d.file}`);
    files.push(`decals/${d.file}`);
  }
  return {
    scene: [{ file: 'decals/decals.glb' }, { file: 'decals/scatter.glb' }],
    files,
    materials: [...new Set([...decals.materials, ...scatter.materials])].sort(),
    triangles: decals.triangles + scatter.triangles,
    drawCalls: decals.drawCalls + scatter.drawCalls,
    indexFile: 'decals/index.json',
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/** A row of `.cache/maps.json` (`tools/art/mapdef-json.ts`). */
interface MapRow {
  key: string;
  dir: string;
}

/**
 * The art directory and MapDef key for a map named by key or directory, from the
 * registry table; without the table (a bake copied in by hand) the name is the directory.
 */
function resolveMap(name: string): { dir: string; key?: string } {
  const table = `${ROOT}.cache/maps.json`;
  if (!existsSync(table)) return { dir: name };
  const rows = readJson<MapRow[]>(table);
  const row = rows.find((m) => m.key === name || m.dir === name);
  if (!row) {
    throw new Error(
      `no registered map ${name}; have ${rows.map((m) => `${m.key} (${m.dir})`).join(', ')}`,
    );
  }
  return { dir: row.dir, key: row.key };
}

async function main(): Promise<number> {
  const t0 = Date.now();
  const named =
    process.argv.slice(2).find((a) => !a.startsWith('--') && !isValueOf(a)) ?? 'laundry';
  const { dir: map, key: mapKey } = resolveMap(named);
  const inDir = `${ROOT}${arg('in') ?? `.cache/bake/${map}`}`;
  const outDir = `${ROOT}${arg('out') ?? `public/maps/${map}`}`;
  const work = `${inDir}/pack`;
  const times: Record<string, number> = {};
  const lap = (name: string): void => {
    times[name] = round((Date.now() - t0) / 1000, 1);
  };

  for (const f of [
    'bake.json',
    'atlas-0.exr',
    'scene-raw.glb',
    'probes.json',
    'probes.bin',
    'env.json',
  ]) {
    if (!existsSync(`${inDir}/${f}`))
      throw new Error(`${inDir}/${f} missing; run the bake scripts first`);
  }
  const bake = readJson<BakeRecord>(`${inDir}/bake.json`);
  if (mapKey && bake.mapName !== mapKey) {
    throw new Error(`${inDir}/bake.json is a bake of ${bake.mapName}, not ${mapKey}`);
  }
  const probes = readJson<ProbeRecord>(`${inDir}/probes.json`);
  const env = readJson<EnvRecord>(`${inDir}/env.json`);
  mkdirSync(outDir, { recursive: true });
  rmSync(work, { recursive: true, force: true });

  const scene = await packScene(`${inDir}/scene-raw.glb`, `${outDir}/scene.glb`);
  lap('scene');
  console.log(
    `scene.glb: ${scene.triangles} triangles, ${scene.drawCalls} draw calls, ${scene.materials.length} materials, ${scene.bytes} bytes`,
  );

  const range = round((RGBM_WHITE * Math.PI) / bake.exposure, 4);
  const atlas = await packLightmap(
    `${inDir}/atlas-0.exr`,
    `${outDir}/lightmaps/atlas-0.ktx2`,
    work,
    range,
  );
  lap('lightmap');
  console.log(
    `lightmaps/atlas-0.ktx2: ${atlas.size}², ${atlas.levels} levels, RGBM range ${range}, ${atlas.bytes} bytes (irradiance median ${atlas.stats.median}, max ${atlas.stats.max})`,
  );

  const { mods, close } = await loadArtModules();
  try {
    const probeBytes = size(`${inDir}/probes.bin`);
    const expected = mods.probeByteLength(probes.dims);
    if (probeBytes !== expected) {
      throw new Error(
        `probes.bin is ${probeBytes} bytes, expected ${expected} for ${JSON.stringify(probes.dims)}`,
      );
    }
    copyFileSync(`${inDir}/probes.bin`, `${outDir}/probes.bin`);
    lap('probes');

    const envOut = packEnvironment(inDir, env, `${outDir}/env.ktx2`, work);
    lap('environment');
    console.log(
      `env.ktx2: ${envOut.width}×${envOut.height} RGBA16F, ${envOut.bytes} bytes, max ${envOut.max}`,
    );

    const moversIn = `${inDir}/movers-raw.glb`;
    const movers = existsSync(moversIn)
      ? await packMovers(moversIn, outDir)
      : (rmSync(`${outDir}/movers.glb`, { force: true }), null);
    if (movers) {
      lap('movers');
      console.log(
        `movers.glb: movers ${movers.movers.join(', ')} with ${movers.decals} decals, ${movers.triangles} triangles, ${movers.drawCalls} draw calls`,
      );
    }
    const detail = await readDetail(outDir, mods);
    if (detail) {
      console.log(
        `decals/: ${detail.scene.length} detail files, ${detail.triangles} triangles (scatter × instances), ${detail.drawCalls} draw calls, ${detail.files.length} files`,
      );
    }
    const materials = materialsFor(
      [
        ...new Set([
          ...scene.materials,
          ...(movers?.materials ?? []),
          ...(detail?.materials ?? []),
        ]),
      ].sort(),
      mods,
    );
    const manifestPath = `${outDir}/art.json`;
    const files = [
      'scene.glb',
      'lightmaps/atlas-0.ktx2',
      'probes.bin',
      'env.ktx2',
      ...(movers ? ['movers.glb'] : []),
      ...(detail?.files ?? []),
    ];
    const sky = skyNote(bake.mapName, bake.exposure);
    const manifest: Record<string, unknown> = {
      version: 1,
      map: bake.mapName,
      scene: [
        { file: 'scene.glb', lightmap: 0 },
        ...(movers ? [{ file: 'movers.glb' }] : []),
        ...(detail?.scene ?? []),
      ],
      lightmaps: [{ file: 'lightmaps/atlas-0.ktx2', encoding: 'rgbm16', range, size: atlas.size }],
      probes: { file: 'probes.bin', bounds: probes.bounds, dims: probes.dims, bytes: probeBytes },
      environment: { file: 'env.ktx2' },
      ...(detail?.indexFile ? { decals: { index: detail.indexFile } } : {}),
      exposure: bake.exposure,
      materials,
      hideBrushes: true,
      budget: {
        bytes: 0,
        triangles: scene.triangles + (movers?.triangles ?? 0) + (detail?.triangles ?? 0),
        drawCalls: scene.drawCalls + (movers?.drawCalls ?? 0) + (detail?.drawCalls ?? 0),
      },
      notes: {
        lightmap: `irradiance in three.js' lightMap convention (E; Cycles' diffuse pass × π); decode rgb × a × range, range = ${RGBM_WHITE}π / exposure`,
        probes: 'radiance SH9 (three.js SphericalHarmonics3 order), game axes',
        environment:
          'equirectangular RGBA16F, three.js equirect convention, for PMREMGenerator.fromEquirectangular',
        quality: bake.quality,
        texelsPerMeter: bake.atlas.texelsPerMeter,
        ...(movers
          ? {
              movers:
                'movers.glb (P106): one node mover:<index> per MapDef.movers entry in mover-local game meters, probe-lit like a detail file; the renderer parents each to its mover view',
            }
          : {}),
        ...(detail
          ? {
              detail:
                'decals/decals.glb and decals/scatter.glb (P74) are probe-lit detail files (P81): no lightmap, band-0 probe term per vertex or instance; budget counts their triangles (scatter × instances) and draw calls, and the decal KTX2s',
            }
          : {}),
      },
      ...(sky ? { sky } : {}),
    };
    const fileBytes = files.reduce((sum, f) => sum + size(`${outDir}/${f}`), 0);
    for (let pass = 0; pass < 3; pass++) {
      const text = `${JSON.stringify(manifest, null, 2)}\n`;
      const total = fileBytes + Buffer.from(text).length;
      if ((manifest.budget as { bytes: number }).bytes === total) break;
      (manifest.budget as { bytes: number }).bytes = total;
      writeFileSync(manifestPath, text);
    }
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    mods.parseArtManifest(readJson(manifestPath));
    const bundleBytes = (manifest.budget as { bytes: number }).bytes;
    if (bundleBytes > mods.ART_BUDGET.bundleBytes) {
      throw new Error(
        `bundle is ${bundleBytes} bytes, over the ${mods.ART_BUDGET.bundleBytes} budget`,
      );
    }
    lap('manifest');
    console.log(
      `art.json: ${Object.keys(materials).length} materials, bundle ${bundleBytes} bytes; parseArtManifest ok`,
    );

    writeFileSync(
      `${inDir}/pack.json`,
      `${JSON.stringify(
        {
          generated: new Date().toISOString(),
          map,
          quality: bake.quality,
          scene,
          lightmap: { ...atlas, range },
          probes: { bytes: probeBytes, count: probes.count },
          environment: envOut,
          bundleBytes,
          seconds: times,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await close();
  }
  rmSync(work, { recursive: true, force: true });
  console.log(`packed ${outDir} in ${round((Date.now() - t0) / 1000, 1)} s`);
  return 0;
}

/** True for a value that follows a `--flag`. */
function isValueOf(a: string): boolean {
  const i = process.argv.indexOf(a);
  return i > 0 && process.argv[i - 1]!.startsWith('--');
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  },
);
