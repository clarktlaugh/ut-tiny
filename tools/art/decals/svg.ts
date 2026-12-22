/**
 * Small SVG helpers for the decal generators (P74). Every drawing works in
 * real millimetres: a decal of `w × h` metres has the viewBox
 * `0 0 (w·1000) (h·1000)` and is rasterised to its pixel size with
 * `preserveAspectRatio="none"`, so one millimetre in the code is one
 * millimetre on the prop whatever the texture's resolution.
 *
 * Randomness is seeded (`rng`), so a re-run draws the same marks.
 */

/** Font stack for printed text; librsvg (through sharp) picks the first installed. */
export const FONT = "'DejaVu Sans', 'Inter', 'FreeSans', sans-serif";
export const FONT_CONDENSED = "'DejaVu Sans Condensed', 'DejaVu Sans', 'Inter', sans-serif";

/** mulberry32: a tiny deterministic PRNG in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (n: number): string => (Math.round(n * 100) / 100).toString();

/** The document around a body drawn in millimetres. */
export function doc(wMm: number, hMm: number, px: { w: number; h: number }, body: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${px.w}" height="${px.h}" ` +
    `viewBox="0 0 ${r2(wMm)} ${r2(hMm)}" preserveAspectRatio="none">\n${body}\n</svg>\n`
  );
}

export interface TextOpts {
  size: number;
  fill?: string;
  weight?: number | string;
  anchor?: 'start' | 'middle' | 'end';
  family?: string;
  spacing?: number;
  italic?: boolean;
  /** Squash or stretch horizontally (1 = none), e.g. 0.8 for a condensed look. */
  stretch?: number;
  opacity?: number;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One line of text with its baseline at (x, y). */
export function text(x: number, y: number, s: string, o: TextOpts): string {
  const sx = o.stretch ?? 1;
  const attrs = [
    `x="${r2(x / sx)}"`,
    `y="${r2(y)}"`,
    `font-family="${o.family ?? FONT}"`,
    `font-size="${r2(o.size)}"`,
    `font-weight="${o.weight ?? 400}"`,
    `fill="${o.fill ?? '#222'}"`,
    `text-anchor="${o.anchor ?? 'start'}"`,
    o.spacing ? `letter-spacing="${r2(o.spacing)}"` : '',
    o.italic ? `font-style="italic"` : '',
    o.opacity !== undefined ? `opacity="${r2(o.opacity)}"` : '',
    sx !== 1 ? `transform="scale(${r2(sx)} 1)"` : '',
  ].filter(Boolean);
  return `<text ${attrs.join(' ')}>${esc(s)}</text>`;
}

export function rect(
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  extra: { rx?: number; stroke?: string; strokeWidth?: number; opacity?: number } = {},
): string {
  const a = [
    `x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}"`,
    extra.rx ? `rx="${r2(extra.rx)}"` : '',
    `fill="${fill}"`,
    extra.stroke ? `stroke="${extra.stroke}" stroke-width="${r2(extra.strokeWidth ?? 0.3)}"` : '',
    extra.opacity !== undefined ? `opacity="${r2(extra.opacity)}"` : '',
  ];
  return `<rect ${a.filter(Boolean).join(' ')}/>`;
}

/**
 * Lines of "fine print": grey bars of word-like lengths. At decal scale real
 * small print is a texture, not text; bars read the same at 0.5 m and cost no font.
 */
export function finePrint(
  x: number,
  y: number,
  w: number,
  lines: number,
  lineH: number,
  fill: string,
  seed: number,
): string {
  const rand = rng(seed);
  const out: string[] = [];
  for (let i = 0; i < lines; i++) {
    let cx = x;
    const end = i === lines - 1 ? x + w * (0.35 + 0.4 * rand()) : x + w;
    while (cx < end) {
      const word = Math.min(end - cx, lineH * (1.2 + 3.5 * rand()));
      if (word > lineH * 0.6) {
        out.push(rect(cx, y + i * lineH * 1.55, word, lineH * 0.7, fill));
      }
      cx += word + lineH * 0.55;
    }
  }
  return out.join('\n');
}

/** A blurred, noise-eroded alpha mask filter; `id` must be unique in the document. */
export function grungeFilter(
  id: string,
  seed: number,
  freq: number,
  blur: number,
  cut = 0.5,
): string {
  // Turbulence → alpha; multiply with the source alpha; threshold softly with a transfer table.
  const k = Math.max(1, 1 / Math.max(0.05, 1 - cut));
  return `<filter id="${id}" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
  <feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="4" seed="${seed}" result="n"/>
  <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 ${r2(k * 1.6)} ${r2(-k * cut)}" result="na"/>
  <feComposite in="SourceGraphic" in2="na" operator="in" result="g"/>
  <feGaussianBlur in="g" stdDeviation="${blur}"/>
</filter>`;
}

/** An ellipse path, for masks and smudges. */
export function ellipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  fill: string,
  extra = '',
): string {
  return `<ellipse cx="${r2(cx)}" cy="${r2(cy)}" rx="${r2(rx)}" ry="${r2(ry)}" fill="${fill}" ${extra}/>`;
}

/** A closed blob around (cx, cy): `n` points at radius r·(1 ± jitter), smoothed with quadratic curves. */
export function blob(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  jitter: number,
  n: number,
  rand: () => number,
  fill: string,
  extra = '',
): string {
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const f = 1 + jitter * (rand() * 2 - 1);
    pts.push([cx + Math.cos(a) * rx * f, cy + Math.sin(a) * ry * f]);
  }
  const mid = (p: [number, number], q: [number, number]): [number, number] => [
    (p[0] + q[0]) / 2,
    (p[1] + q[1]) / 2,
  ];
  const first = mid(pts[n - 1]!, pts[0]!);
  let d = `M${r2(first[0])},${r2(first[1])}`;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    const m = mid(p, pts[(i + 1) % n]!);
    d += ` Q${r2(p[0])},${r2(p[1])} ${r2(m[0])},${r2(m[1])}`;
  }
  return `<path d="${d} Z" fill="${fill}" ${extra}/>`;
}

export { r2 };
