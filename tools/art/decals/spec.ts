/**
 * The laundry room's decals (P74): what each one looks like (an SVG drawn in
 * real millimetres), how big it is on the prop, and where it goes. `build.ts`
 * rasterises them and writes `public/maps/laundry/decals/index.json`, which is
 * the only thing `tools/art/blender/detail/decals.py` reads.
 *
 * Brands are invented (Brisolux detergent, Whitmere bleach, Featherfold dryer
 * sheets, Quellvane appliances); nothing imitates a real trademark.
 *
 * Placement hints, game meters (the MapDef's frame, +Y up):
 *   target  `<prop>:<part>` as the scene assembly names imported objects
 *           (`shell:wallLeft`, `shelf:detergent`, `washer:console`)
 *   face    the outward normal of the face it sits on: `+x -x +y +z -z`
 *   at      a point near the decal's centre; the decal is projected onto the
 *           target along -face from there, so it follows bevels and waists
 *   rotate  degrees about the face normal, counter-clockwise seen from outside
 *   scale   optional size multiplier for this placement
 * For a vertical face "up" is +Y; for `+y` (a top) "up" is -Z, toward the back
 * wall, so text reads for someone standing in front.
 */
import {
  blob,
  doc,
  ellipse,
  finePrint,
  FONT_CONDENSED,
  grungeFilter,
  r2,
  rect,
  rng,
  text,
} from './svg.ts';

export type Face = '+x' | '-x' | '+y' | '+z' | '-z';

export interface Placement {
  target: string;
  face: Face;
  at: [number, number, number];
  rotate?: number;
  scale?: number;
}

export interface DecalSpec {
  name: string;
  kind: 'label' | 'print' | 'wear';
  /** Size on the prop, real meters (width, height). */
  size: [number, number];
  /** Texture size in pixels (width, height). */
  pixels: [number, number];
  /** Roughness of the decal's surface, a hint for the stills and the renderer. */
  roughness: number;
  /**
   * What the print is on, when the renderer should show it (P89): `paper` gives
   * the decal the paper detail layer under the print, so a label still shows
   * fibre at 0.5 m. Wear and prints on enamel or plastic leave it out.
   */
  substrate?: 'paper';
  svg: (wMm: number, hMm: number, px: { w: number; h: number }) => string;
  placements: Placement[];
}

// ---------------------------------------------------------------------------
// Labels and prints
// ---------------------------------------------------------------------------

function detergentLabel(w: number, h: number, px: { w: number; h: number }): string {
  const navy = '#16306b';
  const blue = '#2b63c6';
  const orange = '#f08a24';
  const parts = [
    rect(0, 0, w, h, '#fbfbf8', { rx: 4 }),
    // A blue wave across the top third with a lighter crest.
    `<path d="M0,0 H${w} V${h * 0.36} C${w * 0.7},${h * 0.44} ${w * 0.35},${h * 0.27} 0,${h * 0.36} Z" fill="${navy}"/>`,
    `<path d="M0,${h * 0.36} C${w * 0.35},${h * 0.27} ${w * 0.7},${h * 0.44} ${w},${h * 0.36} V${h * 0.39} C${w * 0.7},${h * 0.47} ${w * 0.35},${h * 0.3} 0,${h * 0.39} Z" fill="${blue}"/>`,
    // Brand and descriptor.
    text(w / 2, h * 0.13, 'Brisolux', {
      size: h * 0.105,
      weight: 700,
      anchor: 'middle',
      fill: '#ffffff',
      italic: true,
    }),
    text(w / 2, h * 0.2, 'ULTRA CLEAN', {
      size: h * 0.045,
      weight: 700,
      anchor: 'middle',
      fill: orange,
      spacing: 0.8,
    }),
    text(w / 2, h * 0.27, 'LAUNDRY DETERGENT', {
      size: h * 0.032,
      weight: 400,
      anchor: 'middle',
      fill: '#dfe8ff',
      spacing: 0.4,
    }),
    // Splash of bubbles over the wave edge.
    ...[0.18, 0.27, 0.8, 0.86, 0.73].map((fx, i) =>
      ellipse(
        w * fx,
        h * (0.38 + (i % 2) * 0.025),
        h * (0.012 + i * 0.003),
        h * (0.012 + i * 0.003),
        'none',
        `stroke="#9ec0ff" stroke-width="0.5"`,
      ),
    ),
    // A "2X" roundel and the scent line.
    ellipse(w * 0.25, h * 0.52, h * 0.065, h * 0.065, orange),
    text(w * 0.25, h * 0.54, '2X', { size: h * 0.06, weight: 700, anchor: 'middle', fill: '#fff' }),
    text(w * 0.58, h * 0.5, 'Fresh', { size: h * 0.05, weight: 700, anchor: 'middle', fill: navy }),
    text(w * 0.58, h * 0.555, 'Linen', {
      size: h * 0.05,
      weight: 700,
      anchor: 'middle',
      fill: navy,
    }),
    rect(w * 0.1, h * 0.62, w * 0.8, 0.6, '#c8d3e6'),
    text(w / 2, h * 0.68, '50 LOADS', {
      size: h * 0.04,
      weight: 700,
      anchor: 'middle',
      fill: blue,
    }),
    text(w / 2, h * 0.73, '64 FL OZ (1.89 L)', { size: h * 0.03, anchor: 'middle', fill: '#333' }),
    finePrint(w * 0.1, h * 0.77, w * 0.8, 5, h * 0.016, '#9aa3b5', 11),
    rect(w * 0.1, h * 0.92, w * 0.22, h * 0.04, '#222'),
    // Barcode-like bars (not a real code), no brand marks.
    ...Array.from({ length: 22 }, (_, i) =>
      rect(w * 0.6 + i * w * 0.0136, h * 0.91, (i * 7) % 3 === 0 ? 0.8 : 0.4, h * 0.06, '#222'),
    ),
  ];
  return doc(w, h, px, parts.join('\n'));
}

function bleachLabel(w: number, h: number, px: { w: number; h: number }): string {
  const blue = '#1f5fae';
  const red = '#c8202a';
  const parts = [
    rect(0, 0, w, h, '#f7f9fc', { rx: 3 }),
    rect(0, 0, w, h * 0.08, blue),
    text(w / 2, h * 0.21, 'Whitmere', {
      size: h * 0.1,
      weight: 700,
      anchor: 'middle',
      fill: blue,
      family: "'DejaVu Serif', serif",
    }),
    rect(w * 0.12, h * 0.25, w * 0.76, h * 0.1, blue, { rx: 2 }),
    text(w / 2, h * 0.325, 'BLEACH', {
      size: h * 0.075,
      weight: 700,
      anchor: 'middle',
      fill: '#fff',
      spacing: 1.2,
    }),
    text(w / 2, h * 0.42, 'Regular · Disinfecting', {
      size: h * 0.034,
      anchor: 'middle',
      fill: '#333',
    }),
    // A stylised drop.
    `<path d="M${w / 2},${h * 0.46} C${w * 0.6},${h * 0.55} ${w * 0.62},${h * 0.6} ${w / 2},${h * 0.62} C${w * 0.38},${h * 0.6} ${w * 0.4},${h * 0.55} ${w / 2},${h * 0.46} Z" fill="#7fb4ea"/>`,
    rect(w * 0.08, h * 0.66, w * 0.84, h * 0.085, 'none', { stroke: red, strokeWidth: 0.8 }),
    text(w / 2, h * 0.72, 'CAUTION', {
      size: h * 0.045,
      weight: 700,
      anchor: 'middle',
      fill: red,
      spacing: 1,
    }),
    finePrint(w * 0.1, h * 0.77, w * 0.8, 6, h * 0.015, '#9aa3b5', 23),
    text(w / 2, h * 0.95, '81 FL OZ (2.4 L)', { size: h * 0.03, anchor: 'middle', fill: '#333' }),
  ];
  return doc(w, h, px, parts.join('\n'));
}

function sheetsPrint(w: number, h: number, px: { w: number; h: number }): string {
  const plum = '#5a2f7a';
  const teal = '#2aa198';
  const rand = rng(7);
  // A feather: a curved shaft with barbs either side.
  const fx = w * 0.72;
  const fy = h * 0.62;
  const barbs: string[] = [];
  for (let i = 0; i < 16; i++) {
    const t = i / 15;
    const x = fx - 18 * t + 4 * t * t;
    const y = fy + 22 - 44 * t;
    const len = 9 * Math.sin(Math.PI * (0.15 + 0.8 * t));
    barbs.push(
      `<path d="M${r2(x)},${r2(y)} q${r2(-len * 0.6)},${r2(-2 - rand())} ${r2(-len)},${r2(-4)}" stroke="${teal}" stroke-width="0.7" fill="none"/>`,
      `<path d="M${r2(x)},${r2(y)} q${r2(len * 0.6)},${r2(-2 - rand())} ${r2(len)},${r2(-5)}" stroke="${teal}" stroke-width="0.7" fill="none"/>`,
    );
  }
  const parts = [
    rect(0, 0, w, h, '#f3eee4', { rx: 2 }),
    rect(0, 0, w, h * 0.3, plum),
    text(w * 0.07, h * 0.2, 'Featherfold', {
      size: h * 0.15,
      weight: 700,
      fill: '#fff',
      italic: true,
    }),
    text(w * 0.07, h * 0.42, 'DRYER SHEETS', {
      size: h * 0.09,
      weight: 700,
      fill: plum,
      spacing: 0.8,
    }),
    text(w * 0.07, h * 0.53, 'Outdoor Fresh', { size: h * 0.07, fill: teal, italic: true }),
    text(w * 0.07, h * 0.7, 'Softens · Reduces static', { size: h * 0.05, fill: '#555' }),
    rect(w * 0.07, h * 0.78, w * 0.3, h * 0.13, plum, { rx: 1.5 }),
    text(w * 0.22, h * 0.875, '120 SHEETS', {
      size: h * 0.055,
      weight: 700,
      anchor: 'middle',
      fill: '#fff',
    }),
    `<path d="M${fx},${fy + 22} C${fx - 8},${fy + 4} ${fx - 14},${fy - 10} ${fx - 14},${fy - 22}" stroke="${plum}" stroke-width="0.9" fill="none"/>`,
    ...barbs,
  ];
  return doc(w, h, px, parts.join('\n'));
}

/** `n` ticks from 150° to 30° over the top of a dial at (cx, cy). */
function dialTicks(cx: number, cy: number, r: number, n: number, ink: string): string[] {
  return Array.from({ length: n }, (_, i) => {
    const a = ((210 + (i / (n - 1)) * 120) * Math.PI) / 180;
    const [x0, y0] = [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    const [x1, y1] = [cx + Math.cos(a) * (r + 3), cy + Math.sin(a) * (r + 3)];
    return `<line x1="${r2(x0)}" y1="${r2(y0)}" x2="${r2(x1)}" y2="${r2(y1)}" stroke="${ink}" stroke-width="0.8"/>`;
  });
}

/** Dial ticks and labels around (cx, cy). */
function dialRing(
  cx: number,
  cy: number,
  r: number,
  labels: string[],
  size: number,
  ink: string,
): string {
  const n = labels.length;
  const out = dialTicks(cx, cy, r, n, ink);
  // Labels in a row above the dial (they would be on an arc on a real panel; at 4 mm a row reads).
  labels.forEach((s, i) => {
    const x = cx + (i - (n - 1) / 2) * (r * 1.05);
    out.push(
      text(x, cy - r - 3.2 - (i % 2) * (size * 0.95), s, {
        size,
        weight: 700,
        anchor: 'middle',
        fill: ink,
        family: FONT_CONDENSED,
      }),
    );
  });
  return out.join('\n');
}

// Panel ink (P91): near-black bold print, sized to read from the `machines` stop (about 1.5 m
// real) as on a real fascia; the hairlines, ticks and dot rings keep it from looking flat at 0.5 m.
const PANEL_INK = '#1c2026';
const PANEL_RULE = '#6b737c';
const PANEL_RED = '#b3161c';

function washerPanel(w: number, h: number, px: { w: number; h: number }): string {
  // Origin at the console face centre: x in [-w/2, w/2] mm, the knobs on the centre line.
  const ink = PANEL_INK;
  const cx = (x: number): number => w / 2 + x * 1000;
  const cy = h / 2;
  const parts = [
    // Hairlines framing the recessed band (25 mm above and below the centre line).
    // The top rule stops short of the programme dial, whose labels stand above the band.
    rect(4, cy - 27, cx(0.09) - 4, 0.7, PANEL_RULE),
    rect(4, cy + 26.3, w - 8, 0.7, PANEL_RULE),
    ...[
      ['SOIL', -0.2],
      ['TEMP', -0.14],
      ['RINSE', -0.08],
    ].map(([s, x]) =>
      text(cx(x as number), cy - 14, s as string, {
        size: 8,
        weight: 700,
        anchor: 'middle',
        fill: ink,
      }),
    ),
    ...[-0.2, -0.14, -0.08].map((x) =>
      ellipse(
        cx(x),
        cy,
        11,
        11,
        'none',
        `stroke="${ink}" stroke-width="0.7" stroke-dasharray="0.9 2.1"`,
      ),
    ),
    dialRing(cx(0.18), cy, 22, ['QUICK', 'NORMAL', 'HEAVY', 'BULKY', 'DELICATE', 'SPIN'], 5, ink),
    rect(cx(0.05) - 17, cy - 24, 34, 12, PANEL_RED, { rx: 3 }),
    text(cx(0.05), cy - 15.6, 'START', {
      size: 7,
      weight: 700,
      anchor: 'middle',
      fill: '#ffffff',
      spacing: 0.4,
    }),
    text(cx(-0.255), cy + 4, 'Q', { size: 11, weight: 700, anchor: 'middle', fill: '#4a5058' }),
    text(cx(-0.255), cy + 14, 'QUELLVANE', {
      size: 3,
      weight: 700,
      anchor: 'middle',
      fill: '#4a5058',
      spacing: 0.3,
    }),
  ];
  return doc(w, h, px, parts.join('\n'));
}

function dryerPanel(w: number, h: number, px: { w: number; h: number }): string {
  // Knobs on the centre line; the door bezel covers the lower half, so labels go above.
  const ink = PANEL_INK;
  const cx = (x: number): number => w / 2 + x * 1000;
  const cy = h / 2;
  const parts = [
    ...[
      ['SENSOR', -0.2],
      ['TIMED', -0.16],
      ['AIR', -0.12],
      ['SIGNAL', -0.08],
    ].map(([s, x]) =>
      text(cx(x as number), cy - 10, s as string, {
        size: 7,
        weight: 700,
        anchor: 'middle',
        fill: ink,
        family: FONT_CONDENSED,
      }),
    ),
    ...[-0.2, -0.16, -0.12, -0.08].map((x) =>
      ellipse(cx(x), cy, 8, 8, 'none', `stroke="${ink}" stroke-width="0.7"`),
    ),
    rect(cx(-0.225), cy - 22, 0.7, 30, PANEL_RULE),
    rect(cx(-0.025), cy - 22, 0.7, 30, PANEL_RULE),
    // A printed red start button: white on red reads on the grey display inset behind it.
    rect(cx(0.05) - 17, cy - 13, 34, 12, PANEL_RED, { rx: 3 }),
    text(cx(0.05), cy - 4.6, 'START', {
      size: 7,
      weight: 700,
      anchor: 'middle',
      fill: '#ffffff',
      spacing: 0.4,
    }),
    // The cabinet's lip hides the band's top 15 mm, so the dial's cycles flank it instead of
    // standing on an arc above it.
    ...[
      ['COTTON', -1, -6],
      ['DELICATE', -1, 3],
      ['PERM', 1, -6],
      ['FLUFF', 1, 3],
    ].flatMap(([s, side, dy]) => [
      // A tick on the dial's rim pointing at its label.
      `<line x1="${r2(cx(0.2) + (side as number) * 21)}" y1="${r2(cy + (dy as number) - 1.8)}" x2="${r2(cx(0.2) + (side as number) * 24)}" y2="${r2(cy + (dy as number) - 1.8)}" stroke="${ink}" stroke-width="0.8"/>`,
      text(cx(0.2) + (side as number) * 26, cy + (dy as number), s as string, {
        size: 5,
        weight: 700,
        anchor: (side as number) < 0 ? 'end' : 'start',
        fill: ink,
        family: FONT_CONDENSED,
      }),
    ]),
  ];
  return doc(w, h, px, parts.join('\n'));
}

function badge(w: number, h: number, px: { w: number; h: number }): string {
  const parts = [
    `<defs><linearGradient id="chrome" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f4f6f8"/><stop offset="0.45" stop-color="#a9b0b8"/>
      <stop offset="0.55" stop-color="#7b838c"/><stop offset="1" stop-color="#d9dde2"/></linearGradient>
      <linearGradient id="letter" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset="0.5" stop-color="#e3e7eb"/>
      <stop offset="1" stop-color="#c4cad1"/></linearGradient></defs>`,
    rect(0.3, 0.3, w - 0.6, h - 0.6, 'url(#chrome)', {
      rx: h * 0.25,
      stroke: '#5c636b',
      strokeWidth: 0.5,
    }),
    rect(1.6, 1.6, w - 3.2, h - 3.2, '#111418', { rx: h * 0.2 }),
    // Bright letters on the black plate (P91): the chrome ramp's dark middle vanished at 1.5 m.
    text(w / 2, h * 0.7, 'QUELLVANE', {
      size: h * 0.54,
      weight: 700,
      anchor: 'middle',
      fill: 'url(#letter)',
      spacing: h * 0.08,
    }),
  ];
  return doc(w, h, px, parts.join('\n'));
}

function outletPrint(w: number, h: number, px: { w: number; h: number }): string {
  // Moulded-in marks on an ivory plate: low-contrast grey, as the real thing.
  const ink = '#8f897c';
  const parts = [
    text(w * 0.04, h * 0.7, '15A 125V~', {
      size: h * 0.5,
      weight: 700,
      fill: ink,
      family: FONT_CONDENSED,
      stretch: 0.82,
    }),
    ellipse(w * 0.86, h * 0.5, h * 0.36, h * 0.36, 'none', `stroke="${ink}" stroke-width="0.3"`),
    text(w * 0.86, h * 0.66, 'TR', { size: h * 0.36, weight: 700, anchor: 'middle', fill: ink }),
  ];
  return doc(w, h, px, parts.join('\n'));
}

// ---------------------------------------------------------------------------
// Wear masks
// ---------------------------------------------------------------------------

function scuffs(w: number, h: number, px: { w: number; h: number }): string {
  // Black rubber and grey mop streaks, mostly horizontal, eroded by noise.
  const rand = rng(31);
  const marks: string[] = [];
  for (let i = 0; i < 26; i++) {
    const y = h * (0.2 + 0.6 * rand());
    const x = w * (0.05 + 0.75 * rand());
    const len = w * (0.05 + 0.2 * rand());
    const th = 0.6 + 2.4 * rand();
    const dark = rand() < 0.45;
    const col = dark ? '#1b1a19' : '#6a645b';
    const a = (rand() - 0.5) * 8;
    marks.push(
      `<path d="M${r2(x)},${r2(y)} q${r2(len / 2)},${r2(a * 0.3)} ${r2(len)},${r2(a)}" stroke="${col}" stroke-width="${r2(th)}" stroke-linecap="round" fill="none" opacity="${r2(0.35 + 0.45 * rand())}"/>`,
    );
  }
  // A broad grey mop haze along the bottom.
  marks.push(rect(0, h * 0.55, w, h * 0.45, '#5f5a52', { opacity: 0.18 }));
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 31, 0.06, 0.6, 0.35)}
  <linearGradient id="fade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/>
  <stop offset="0.12" stop-color="#fff"/><stop offset="0.88" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <mask id="m"><rect width="${w}" height="${h}" fill="url(#fade)"/></mask></defs>
<g mask="url(#m)"><g filter="url(#g)">${marks.join('\n')}</g></g>`,
  );
}

function rustRing(w: number, h: number, px: { w: number; h: number }): string {
  // The ring a wet steel foot leaves: a dark orange rim, a paler halo, runs toward the drain.
  const cx = w / 2;
  const cy = h / 2;
  const rand = rng(43);
  const runs = Array.from({ length: 4 }, (_, i) =>
    blob(
      cx + (rand() - 0.3) * 20,
      cy + 18 + i * 9,
      4 + rand() * 4,
      6 + rand() * 6,
      0.4,
      9,
      rand,
      '#7a3b12',
      `opacity="0.35"`,
    ),
  );
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 43, 0.09, 0.8, 0.3)}
  <radialGradient id="halo"><stop offset="0.55" stop-color="#8a4a1c" stop-opacity="0"/>
  <stop offset="0.7" stop-color="#8a4a1c" stop-opacity="0.55"/><stop offset="0.8" stop-color="#5e2a0c" stop-opacity="0.9"/>
  <stop offset="0.88" stop-color="#a0602c" stop-opacity="0.35"/><stop offset="1" stop-color="#a0602c" stop-opacity="0"/></radialGradient></defs>
<g filter="url(#g)">
  ${blob(cx, cy, w * 0.34, h * 0.32, 0.08, 14, rand, 'url(#halo)')}
  ${ellipse(cx, cy, w * 0.16, h * 0.15, '#9a5a28', 'opacity="0.18"')}
  ${runs.join('\n')}
</g>`,
  );
}

function detergentDrip(w: number, h: number, px: { w: number; h: number }): string {
  // A dried blue-green puddle with a darker rim, a couple of splashes, glossy (roughness hint).
  const rand = rng(57);
  const splash = Array.from({ length: 6 }, () =>
    ellipse(
      w * (0.15 + 0.7 * rand()),
      h * (0.1 + 0.8 * rand()),
      1 + 2 * rand(),
      1 + 2 * rand(),
      '#1f6f86',
      'opacity="0.6"',
    ),
  );
  return doc(
    w,
    h,
    px,
    `<defs><filter id="soft"><feGaussianBlur stdDeviation="0.5"/></filter></defs>
<g filter="url(#soft)">
  ${blob(w * 0.5, h * 0.52, w * 0.3, h * 0.26, 0.25, 12, rand, '#2c8aa6', 'opacity="0.55" stroke="#145a6e" stroke-width="1.2" stroke-opacity="0.8"')}
  ${blob(w * 0.42, h * 0.48, w * 0.12, h * 0.1, 0.3, 9, rand, '#69c3d6', 'opacity="0.45"')}
  ${splash.join('\n')}
</g>`,
  );
}

function fingerprints(w: number, h: number, px: { w: number; h: number }): string {
  // Three greasy prints: concentric ridge ellipses inside an oval, faint (alpha does the work).
  const rand = rng(71);
  const print = (cx: number, cy: number, rx: number, ry: number, rot: number): string => {
    const ridges: string[] = [];
    for (let k = 1; k <= 11; k++) {
      const f = k / 11;
      ridges.push(
        ellipse(
          cx + (rand() - 0.5) * 0.4,
          cy + f * ry * 0.15,
          rx * f,
          ry * f,
          'none',
          `stroke="#4a4640" stroke-width="0.32"`,
        ),
      );
    }
    return `<g transform="rotate(${r2(rot)} ${r2(cx)} ${r2(cy)})" clip-path="url(#c${r2(cx).replace('.', '_')})">
  <clipPath id="c${r2(cx).replace('.', '_')}">${ellipse(cx, cy, rx, ry, '#000')}</clipPath>
  ${ellipse(cx, cy, rx, ry, '#4a4640', 'opacity="0.18"')}
  ${ridges.join('\n')}
</g>`;
  };
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 71, 0.35, 0.25, 0.25)}</defs>
<g filter="url(#g)" opacity="0.5">
  ${print(w * 0.28, h * 0.6, 6.5, 8.5, -18)}
  ${print(w * 0.5, h * 0.38, 7, 9, -4)}
  ${print(w * 0.72, h * 0.45, 6.5, 8.5, 10)}
</g>`,
  );
}

function lint(w: number, h: number, px: { w: number; h: number }): string {
  // A felted mat of grey-blue lint over the trap screen, fibres at the edges.
  const rand = rng(89);
  const fibres: string[] = [];
  for (let i = 0; i < 140; i++) {
    const x = w * rand();
    const y = h * (0.15 + 0.7 * rand());
    const a = rand() * Math.PI * 2;
    const len = 2 + 5 * rand();
    fibres.push(
      `<path d="M${r2(x)},${r2(y)} q${r2(Math.cos(a) * len * 0.5 + rand())},${r2(Math.sin(a) * len * 0.5)} ${r2(Math.cos(a) * len)},${r2(Math.sin(a) * len)}" stroke="${rand() < 0.2 ? '#a7a0b6' : '#c3c6cc'}" stroke-width="0.3" fill="none"/>`,
    );
  }
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 89, 0.12, 0.4, 0.2)}</defs>
<g filter="url(#g)">
  ${rect(w * 0.03, h * 0.18, w * 0.94, h * 0.64, '#b9bcc4', { rx: h * 0.25, opacity: 0.92 })}
  ${rect(w * 0.1, h * 0.3, w * 0.5, h * 0.35, '#9fa3ae', { rx: h * 0.15, opacity: 0.6 })}
</g>
${fibres.join('\n')}`,
  );
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

export const DECALS: DecalSpec[] = [
  {
    name: 'label-detergent',
    kind: 'label',
    size: [0.124, 0.186],
    // P89: 1024 wide, so the wordmark's edge holds at the 0.5 m macro distance (was 256 x 512).
    pixels: [1024, 2048],
    roughness: 0.45,
    substrate: 'paper',
    svg: detergentLabel,
    placements: [{ target: 'shelf:detergent', face: '+z', at: [-20, 77.5, -43] }],
  },
  {
    name: 'label-bleach',
    kind: 'label',
    size: [0.104, 0.186],
    pixels: [1024, 2048],
    roughness: 0.45,
    substrate: 'paper',
    svg: bleachLabel,
    placements: [{ target: 'shelf:bleach', face: '+z', at: [45, 77.5, -43] }],
  },
  {
    name: 'print-sheets',
    kind: 'print',
    size: [0.2, 0.13],
    pixels: [1024, 512],
    roughness: 0.75,
    substrate: 'paper',
    svg: sheetsPrint,
    placements: [{ target: 'shelf:sheets', face: '+z', at: [-4, 75.6, -42] }],
  },
  {
    name: 'panel-washer',
    kind: 'print',
    size: [0.58, 0.094],
    pixels: [1024, 256],
    roughness: 0.3,
    svg: washerPanel,
    placements: [{ target: 'washer:console', face: '+z', at: [20, 36, -42.5] }],
  },
  {
    name: 'panel-dryer',
    kind: 'print',
    size: [0.5, 0.068],
    pixels: [1024, 256],
    roughness: 0.3,
    svg: dryerPanel,
    placements: [{ target: 'dryer:cabinet', face: '+z', at: [48, 31.4, -19.9] }],
  },
  {
    name: 'badge-quellvane',
    kind: 'print',
    size: [0.1, 0.022],
    pixels: [512, 128],
    roughness: 0.2,
    svg: badge,
    placements: [
      { target: 'washer:cabinet', face: '+z', at: [20, 30.2, -19.9] },
      { target: 'dryer:cabinet', face: '+z', at: [38.6, 29.6, -19.9], scale: 0.75 },
    ],
  },
  {
    name: 'print-outlet',
    kind: 'print',
    size: [0.04, 0.009],
    pixels: [256, 64],
    roughness: 0.5,
    svg: outletPrint,
    placements: [{ target: 'shell:outlets', face: '+z', at: [9.6, 42.08, -49.8] }],
  },
  {
    name: 'wear-scuffs',
    kind: 'wear',
    size: [0.45, 0.1],
    pixels: [512, 128],
    roughness: 0.7,
    svg: scuffs,
    placements: [
      { target: 'shell:wallLeft', face: '+x', at: [-60, 5.6, -38] },
      { target: 'shell:wallLeft', face: '+x', at: [-60, 5.2, 18], rotate: 1.5, scale: 0.8 },
      { target: 'shell:wallBack', face: '+z', at: [-46, 5.4, -50] },
      { target: 'shell:wallBack', face: '+z', at: [-6, 5.0, -50], rotate: -1, scale: 0.7 },
      { target: 'shell:wallFront', face: '-z', at: [-14, 5.4, 50], rotate: 1 },
      { target: 'shell:wallFront', face: '-z', at: [12, 5.0, 50], scale: 0.9 },
      { target: 'shell:wallRight', face: '-x', at: [60, 5.4, -2], rotate: -1.5 },
    ],
  },
  {
    name: 'wear-rust-ring',
    kind: 'wear',
    size: [0.14, 0.14],
    pixels: [256, 256],
    roughness: 0.8,
    svg: rustRing,
    placements: [{ target: 'shell:floor', face: '+y', at: [-37.6, 0, 31.4], rotate: 20 }],
  },
  {
    name: 'wear-detergent-drip',
    kind: 'wear',
    size: [0.07, 0.06],
    pixels: [256, 256],
    roughness: 0.12,
    svg: detergentDrip,
    placements: [{ target: 'shelf:shelf', face: '+y', at: [-19.4, 72, -41.5], rotate: 8 }],
  },
  {
    name: 'wear-fingerprints',
    kind: 'wear',
    size: [0.08, 0.06],
    pixels: [256, 256],
    roughness: 0.18,
    svg: fingerprints,
    placements: [
      { target: 'washer:top', face: '+y', at: [13.5, 34, -40.6], rotate: 12 },
      { target: 'washer:lid', face: '+z', at: [26, 41.5, -42.5], rotate: 180 },
      // P91: a few prints where hands go (the lid and the lip under it, the dryer front beside the
      // badge), not a cabinet-wide texture; the dryer one moved up from knee height.
      { target: 'washer:cabinet', face: '+z', at: [27.5, 31.9, -19.9], rotate: 175, scale: 0.8 },
      { target: 'dryer:cabinet', face: '+z', at: [39.5, 26.5, -19.9], rotate: 80 },
      { target: 'dryer:top', face: '+y', at: [47.5, 34, -23.2], rotate: -8 },
    ],
  },
  {
    name: 'wear-lint-trap',
    kind: 'wear',
    size: [0.15, 0.02],
    pixels: [512, 64],
    roughness: 0.95,
    svg: lint,
    placements: [{ target: 'dryer:lintTrap', face: '+y', at: [42, 34, -22.4] }],
  },
];

/** `decal-<name>`: the material slot convention P72's `lightmapped.ts` keys on. */
export const materialId = (name: string): string => `decal-${name}`;
