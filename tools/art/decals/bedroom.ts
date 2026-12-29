/**
 * The Kid's Bedroom's decals (P105): crayon drawings on the walls at knee height, stickers on
 * the bed frame, the headboard and the laptop's palm rest, worn paint on the toy chest's rim and
 * a stencilled lid, the hardbacks' spines as two label strips, and the train's livery. Drawn in
 * real millimetres (`svg.ts`), rasterised by `build.ts` (`npm run art:decals -- bedroom`) into
 * `public/maps/bedroom/decals/`, projected by `tools/art/blender/detail/decals.py` from
 * `rooms/bedroom_scene.py`. Types and placement conventions are in `spec.ts`.
 *
 * Every title, brand and character is invented. Anything with print is rasterised at least
 * 1024 px wide (P89: softer than that and type smears at 0.5 m); the stickers, 5 cm across,
 * at 512.
 */
import {
  blob,
  doc,
  ellipse,
  FONT,
  FONT_CONDENSED,
  grungeFilter,
  r2,
  rect,
  rng,
  text,
} from './svg.ts';
import type { DecalSpec } from './spec.ts';

/** The map these decals dress (`MapDef.name`), written into `index.json`. */
export const MAP = 'kids-bedroom';

type Px = { w: number; h: number };
type Pt = [number, number];

// ---------------------------------------------------------------------------
// Crayon
// ---------------------------------------------------------------------------

/**
 * Wax on paint: strokes broken up by the wall's tooth (fine noise eats the alpha where the
 * crayon skipped) and a hair of blur. Frequencies are per millimetre.
 */
function crayonFilter(id: string, seed: number): string {
  return `<filter id="${id}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">
  <feTurbulence type="fractalNoise" baseFrequency="1.1 0.55" numOctaves="2" seed="${seed}" result="n"/>
  <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 3.2 -1.05" result="na"/>
  <feComposite in="SourceGraphic" in2="na" operator="in" result="g"/>
  <feGaussianBlur in="g" stdDeviation="0.18"/>
</filter>`;
}

/** A hand-drawn line through `pts`: resampled, jittered and smoothed (quadratic midpoints). */
function wobble(pts: Pt[], rand: () => number, amp: number, step = 6, closed = false): string {
  const src = closed ? [...pts, pts[0]!] : pts;
  const out: Pt[] = [];
  for (let i = 0; i < src.length - 1; i++) {
    const [x0, y0] = src[i]!;
    const [x1, y1] = src[i + 1]!;
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push([
        x0 + (x1 - x0) * t + (rand() - 0.5) * 2 * amp,
        y0 + (y1 - y0) * t + (rand() - 0.5) * 2 * amp,
      ]);
    }
  }
  out.push(closed ? out[0]! : src[src.length - 1]!);
  let d = `M${r2(out[0]![0])},${r2(out[0]![1])}`;
  for (let i = 1; i < out.length - 1; i++) {
    const [x, y] = out[i]!;
    const [nx, ny] = out[i + 1]!;
    d += ` Q${r2(x)},${r2(y)} ${r2((x + nx) / 2)},${r2((y + ny) / 2)}`;
  }
  const last = out[out.length - 1]!;
  d += ` L${r2(last[0])},${r2(last[1])}`;
  return d;
}

function stroke(d: string, color: string, width: number, opacity = 0.92): string {
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${r2(width)}" stroke-linecap="round" stroke-linejoin="round" opacity="${r2(opacity)}"/>`;
}

/** Points round an ellipse. */
function ring(cx: number, cy: number, rx: number, ry: number, n = 18, start = 0): Pt[] {
  return Array.from({ length: n }, (_, i) => {
    const a = start + (i / n) * Math.PI * 2;
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as Pt;
  });
}

/** Back-and-forth fill strokes inside a box, the way a kid colours in. */
function hatch(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rand: () => number,
  gap: number,
  color: string,
  width: number,
): string {
  const pts: Pt[] = [];
  let up = true;
  for (let x = x0; x <= x1; x += gap * (0.8 + 0.4 * rand())) {
    pts.push([x, up ? y0 + rand() * 3 : y1 - rand() * 3]);
    up = !up;
  }
  return stroke(wobble(pts, rand, 0.8, 8), color, width, 0.55);
}

/** Wobbly capital letters, each turned and sized a little differently. */
function kidLetters(
  x: number,
  y: number,
  s: string,
  size: number,
  colors: string[],
  rand: () => number,
): string {
  const out: string[] = [];
  let cx = x;
  [...s].forEach((ch, i) => {
    if (ch === ' ') {
      cx += size * 0.5;
      return;
    }
    const sz = size * (0.85 + 0.3 * rand());
    const rot = (rand() - 0.5) * 22;
    const dy = (rand() - 0.5) * size * 0.2;
    out.push(
      `<g transform="rotate(${r2(rot)} ${r2(cx)} ${r2(y + dy)})">${text(cx, y + dy, ch, {
        size: sz,
        weight: 700,
        fill: colors[i % colors.length],
        family: FONT,
        opacity: 0.9,
      })}</g>`,
    );
    cx += sz * (ch === 'M' || ch === 'W' ? 0.95 : 0.72);
  });
  return out.join('\n');
}

const CRAYON = {
  red: '#d2302b',
  orange: '#ee8a1f',
  yellow: '#f2c418',
  green: '#3e9d3a',
  blue: '#2f62c8',
  sky: '#6fb6e6',
  purple: '#7a3fa6',
  brown: '#8a5328',
  black: '#2a2626',
  pink: '#e96aa6',
};

function stickFigure(
  x: number,
  foot: number,
  h: number,
  color: string,
  rand: () => number,
): string {
  const head = h * 0.16;
  const neck = foot - h + head * 2;
  const hip = foot - h * 0.38;
  const parts = [
    wobble(ring(x, foot - h + head, head, head * 1.05, 14), rand, 0.6, 4, true),
    wobble(
      [
        [x, neck],
        [x + (rand() - 0.5) * 3, hip],
      ],
      rand,
      0.6,
    ),
    wobble(
      [
        [x - h * 0.26, neck + h * 0.12 + rand() * 6],
        [x, neck + h * 0.14],
        [x + h * 0.26, neck + h * 0.02 + rand() * 6],
      ],
      rand,
      0.7,
    ),
    wobble(
      [
        [x - h * 0.16, foot],
        [x, hip],
        [x + h * 0.17, foot],
      ],
      rand,
      0.7,
    ),
  ];
  const smile = `M${r2(x - head * 0.45)},${r2(foot - h + head * 1.2)} q${r2(head * 0.45)},${r2(head * 0.45)} ${r2(head * 0.9)},0`;
  return (
    parts.map((d) => stroke(d, color, 3.2)).join('\n') +
    stroke(smile, color, 1.8) +
    ellipse(x - head * 0.35, foot - h + head * 0.8, 1.3, 1.3, color) +
    ellipse(x + head * 0.35, foot - h + head * 0.8, 1.3, 1.3, color)
  );
}

/** "My house": house, sun, a tree, the family and a dog, a zigzag of grass, letters. */
function crayonHouse(w: number, h: number, px: Px): string {
  const rand = rng(1051);
  const c = CRAYON;
  const ground = h * 0.9;
  const grass: Pt[] = [];
  for (let x = 12; x < w - 10; x += 9) grass.push([x, ground - (grass.length % 2 ? 11 : 0)]);
  const sun = ring(w * 0.86, h * 0.2, 30, 29, 16);
  const rays = Array.from({ length: 11 }, (_, i) => {
    const a = (i / 11) * Math.PI * 2 + 0.2;
    return stroke(
      wobble(
        [
          [w * 0.86 + Math.cos(a) * 40, h * 0.2 + Math.sin(a) * 40],
          [w * 0.86 + Math.cos(a) * (58 + rand() * 10), h * 0.2 + Math.sin(a) * (58 + rand() * 10)],
        ],
        rand,
        0.8,
      ),
      c.orange,
      3.4,
    );
  });
  const hx0 = w * 0.25;
  const hx1 = w * 0.53;
  const hy0 = h * 0.47;
  const house = wobble(
    [
      [hx0, ground - 2],
      [hx0 + 2, hy0],
      [hx1, hy0 + 2],
      [hx1 - 1, ground - 1],
    ],
    rand,
    1.2,
    8,
    true,
  );
  const roof = wobble(
    [
      [hx0 - 14, hy0 + 4],
      [(hx0 + hx1) / 2, h * 0.18],
      [hx1 + 14, hy0 + 2],
    ],
    rand,
    1.2,
    8,
    true,
  );
  const door = wobble(
    [
      [hx0 + 52, ground - 1],
      [hx0 + 53, ground - 58],
      [hx0 + 82, ground - 57],
      [hx0 + 81, ground],
    ],
    rand,
    0.8,
  );
  const win = wobble(ring(hx0 + 30, hy0 + 32, 16, 15, 4, Math.PI / 4), rand, 0.7, 6, true);
  const win2 = wobble(ring(hx1 - 28, hy0 + 32, 15, 15, 4, Math.PI / 4), rand, 0.7, 6, true);
  const chimney = wobble(
    [
      [hx1 - 30, h * 0.31],
      [hx1 - 30, h * 0.2],
      [hx1 - 16, h * 0.2],
      [hx1 - 16, h * 0.36],
    ],
    rand,
    0.6,
  );
  const smoke = wobble(
    [
      [hx1 - 23, h * 0.17],
      [hx1 - 12, h * 0.12],
      [hx1 - 24, h * 0.07],
      [hx1 - 8, h * 0.03],
    ],
    rand,
    1.5,
    5,
  );
  const trunk = wobble(
    [
      [w * 0.1, ground],
      [w * 0.11, h * 0.52],
      [w * 0.13, h * 0.52],
      [w * 0.135, ground],
    ],
    rand,
    0.8,
  );
  const crown = wobble(
    Array.from({ length: 40 }, (_, i) => {
      const a = (i / 40) * Math.PI * 6;
      const rr = 30 + 8 * Math.sin(i * 1.7);
      return [w * 0.12 + Math.cos(a) * rr * 0.9, h * 0.38 + Math.sin(a) * rr * 0.75] as Pt;
    }),
    rand,
    1.5,
    5,
  );
  const cloud = wobble(
    [
      [w * 0.58, h * 0.14],
      [w * 0.6, h * 0.06],
      [w * 0.65, h * 0.05],
      [w * 0.68, h * 0.1],
      [w * 0.72, h * 0.08],
      [w * 0.74, h * 0.15],
      [w * 0.58, h * 0.15],
    ],
    rand,
    1,
    5,
  );
  // A dog: an oval body, a round head, four sticks and a tail.
  const dx = w * 0.79;
  const dog = [
    wobble(ring(dx, ground - 22, 22, 10, 14), rand, 0.8, 5, true),
    wobble(ring(dx + 27, ground - 34, 10, 9, 12), rand, 0.6, 4, true),
    ...[-14, -6, 8, 15].map((o) =>
      wobble(
        [
          [dx + o, ground - 14],
          [dx + o + (rand() - 0.5) * 4, ground - 2],
        ],
        rand,
        0.4,
      ),
    ),
    wobble(
      [
        [dx - 21, ground - 26],
        [dx - 32, ground - 40],
      ],
      rand,
      0.6,
    ),
  ];
  const body = [
    hatch(hx0 + 4, hy0 + 4, hx1 - 4, ground - 6, rand, 7, c.yellow, 3),
    hatch(w * 0.07, h * 0.24, w * 0.17, h * 0.5, rand, 6, c.green, 3.5),
    stroke(grass.length ? wobble(grass, rand, 0.8, 5) : '', c.green, 3.6),
    stroke(house, c.red, 4),
    stroke(roof, c.brown, 4.2),
    stroke(door, c.blue, 3.6),
    stroke(win, c.blue, 3),
    stroke(win2, c.blue, 3),
    stroke(chimney, c.brown, 3.4),
    stroke(smoke, '#8a8a8a', 2.4, 0.7),
    stroke(trunk, c.brown, 3.6),
    stroke(crown, c.green, 3.4),
    stroke(cloud, c.sky, 3),
    ellipse(w * 0.86, h * 0.2, 26, 25, c.yellow, 'opacity="0.55"'),
    stroke(wobble(sun, rand, 0.8, 5, true), c.orange, 4),
    ...rays,
    stickFigure(w * 0.6, ground - 2, 92, c.purple, rand),
    stickFigure(w * 0.67, ground - 2, 84, c.pink, rand),
    stickFigure(w * 0.715, ground - 2, 52, c.blue, rand),
    ...dog.map((d) => stroke(d, c.black, 3)),
    kidLetters(w * 0.035, h * 0.13, 'MY HOUSE', 30, [c.red, c.purple, c.blue, c.green], rand),
  ];
  return doc(
    w,
    h,
    px,
    `<defs>${crayonFilter('cr', 1051)}</defs>\n<g filter="url(#cr)">${body.join('\n')}</g>`,
  );
}

/** A wall a toddler got to: a spiral, loops, a rainbow, a rocket, big ABC and a zigzag. */
function crayonScribble(w: number, h: number, px: Px): string {
  const rand = rng(1052);
  const c = CRAYON;
  const spiral = wobble(
    Array.from({ length: 70 }, (_, i) => {
      const a = i * 0.38;
      const rr = 3 + i * 0.95;
      return [w * 0.14 + Math.cos(a) * rr, h * 0.55 + Math.sin(a) * rr * 0.9] as Pt;
    }),
    rand,
    1.2,
    4,
  );
  const loops = wobble(
    Array.from({ length: 90 }, (_, i) => {
      const t = i / 89;
      const a = i * 0.9;
      return [w * (0.3 + 0.32 * t) + Math.cos(a) * 18, h * 0.78 + Math.sin(a) * 14 - t * 20] as Pt;
    }),
    rand,
    1.5,
    4,
  );
  const zig: Pt[] = [];
  for (let x = w * 0.05; x < w * 0.95; x += 14) zig.push([x, h * 0.95 - (zig.length % 2) * 16]);
  const rainbow = [c.red, c.orange, c.yellow, c.green, c.blue, c.purple].map((col, i) => {
    const rr = 92 - i * 9;
    const pts = Array.from({ length: 16 }, (_, k) => {
      const a = Math.PI + (k / 15) * Math.PI;
      return [w * 0.62 + Math.cos(a) * rr, h * 0.62 + Math.sin(a) * rr * 0.95] as Pt;
    });
    return stroke(wobble(pts, rand, 0.9, 6), col, 6.5, 0.85);
  });
  const rx = w * 0.88;
  const rocket = [
    stroke(
      wobble(
        [
          [rx - 13, h * 0.62],
          [rx - 13, h * 0.3],
          [rx, h * 0.14],
          [rx + 13, h * 0.3],
          [rx + 13, h * 0.62],
        ],
        rand,
        0.8,
        6,
        true,
      ),
      c.black,
      3.4,
    ),
    stroke(wobble(ring(rx, h * 0.38, 7, 7, 10), rand, 0.4, 3, true), c.blue, 3),
    rect(rx - 10, h * 0.46, 20, h * 0.14, c.red, { opacity: 0.5 }),
    stroke(
      wobble(
        [
          [rx - 12, h * 0.55],
          [rx - 26, h * 0.68],
          [rx - 12, h * 0.64],
        ],
        rand,
        0.5,
      ),
      c.red,
      3.4,
    ),
    stroke(
      wobble(
        [
          [rx + 12, h * 0.55],
          [rx + 26, h * 0.68],
          [rx + 12, h * 0.64],
        ],
        rand,
        0.5,
      ),
      c.red,
      3.4,
    ),
    ...[-7, 0, 7].map((o) =>
      stroke(
        wobble(
          [
            [rx + o, h * 0.64],
            [rx + o * 1.4, h * (0.78 + rand() * 0.06)],
          ],
          rand,
          1.2,
          4,
        ),
        c.orange,
        3.6,
      ),
    ),
  ];
  const body = [
    stroke(spiral, c.blue, 3.6),
    stroke(loops, c.purple, 3.2, 0.8),
    stroke(wobble(zig, rand, 1, 6), c.green, 3.6),
    ...rainbow,
    ...rocket,
    kidLetters(w * 0.29, h * 0.24, 'ABC', 46, [c.red, c.blue, c.green], rand),
    kidLetters(w * 0.04, h * 0.17, '3', 40, [c.orange], rand),
  ];
  return doc(
    w,
    h,
    px,
    `<defs>${crayonFilter('cr', 1052)}</defs>\n<g filter="url(#cr)">${body.join('\n')}</g>`,
  );
}

// ---------------------------------------------------------------------------
// Stickers (die-cut vinyl: a white border round the art, a satin sheen)
// ---------------------------------------------------------------------------

function starPoints(cx: number, cy: number, ro: number, ri: number, n = 5): string {
  return Array.from({ length: n * 2 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const rr = i % 2 ? ri : ro;
    return `${r2(cx + Math.cos(a) * rr)},${r2(cy + Math.sin(a) * rr)}`;
  }).join(' ');
}

function stickerStar(w: number, h: number, px: Px): string {
  const cx = w / 2;
  const cy = h * 0.53;
  const pts = starPoints(cx, cy, w * 0.44, w * 0.2);
  return doc(
    w,
    h,
    px,
    `<defs><linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#fff2a8"/><stop offset="0.35" stop-color="#f4c430"/>
  <stop offset="0.6" stop-color="#d4961a"/><stop offset="1" stop-color="#f7d860"/></linearGradient></defs>
<polygon points="${pts}" fill="#ffffff" stroke="#ffffff" stroke-width="4.5" stroke-linejoin="round"/>
<polygon points="${pts}" fill="url(#gold)" stroke="#b77d12" stroke-width="0.5" stroke-linejoin="round"/>
<polygon points="${starPoints(cx, cy, w * 0.3, w * 0.135)}" fill="none" stroke="#fff6c8" stroke-width="0.6" opacity="0.8"/>
${text(cx, cy + 3.6, 'GREAT', { size: 6.2, weight: 700, anchor: 'middle', fill: '#8a4f06', family: FONT_CONDENSED })}
${text(cx, cy + 9.4, 'JOB!', { size: 6.2, weight: 700, anchor: 'middle', fill: '#8a4f06', family: FONT_CONDENSED })}`,
  );
}

function stickerRocket(w: number, h: number, px: Px): string {
  const rand = rng(1053);
  const cx = w / 2;
  const cy = h / 2;
  const stars = Array.from({ length: 14 }, () =>
    ellipse(
      cx + (rand() - 0.5) * w * 0.7,
      cy + (rand() - 0.5) * h * 0.7,
      0.45,
      0.45,
      '#ffffff',
      `opacity="${r2(0.5 + rand() * 0.5)}"`,
    ),
  );
  return doc(
    w,
    h,
    px,
    `<defs><clipPath id="disc">${ellipse(cx, cy, w * 0.44, h * 0.44, '#000')}</clipPath></defs>
${ellipse(cx, cy, w * 0.48, h * 0.48, '#ffffff')}
${ellipse(cx, cy, w * 0.44, h * 0.44, '#1b2a5e')}
<g clip-path="url(#disc)">${stars.join('')}
${ellipse(cx + 14, cy + 16, 12, 12, '#c64a3a')}
${ellipse(cx + 10, cy + 13, 3, 2, '#a33a2e')}
<g transform="rotate(35 ${cx} ${cy})">
  <path d="M${cx},${cy - 16} C${cx + 6},${cy - 10} ${cx + 6},${cy + 2} ${cx + 5},${cy + 8} L${cx - 5},${cy + 8} C${cx - 6},${cy + 2} ${cx - 6},${cy - 10} ${cx},${cy - 16} Z" fill="#eef1f5" stroke="#9aa4b4" stroke-width="0.4"/>
  <path d="M${cx},${cy - 16} C${cx + 3},${cy - 13} ${cx + 4.4},${cy - 11} ${cx + 4.8},${cy - 9} L${cx - 4.8},${cy - 9} C${cx - 4.4},${cy - 11} ${cx - 3},${cy - 13} ${cx},${cy - 16} Z" fill="#e0452e"/>
  ${ellipse(cx, cy - 3, 2.6, 2.6, '#5cc6f0', 'stroke="#4a5568" stroke-width="0.7"')}
  <path d="M${cx - 5},${cy + 2} L${cx - 9},${cy + 10} L${cx - 5},${cy + 8} Z" fill="#e0452e"/>
  <path d="M${cx + 5},${cy + 2} L${cx + 9},${cy + 10} L${cx + 5},${cy + 8} Z" fill="#e0452e"/>
  <path d="M${cx - 3.5},${cy + 8} Q${cx},${cy + 20} ${cx + 3.5},${cy + 8} Z" fill="#ffb42a"/>
  <path d="M${cx - 2},${cy + 8} Q${cx},${cy + 15} ${cx + 2},${cy + 8} Z" fill="#fff2a0"/>
</g></g>
${text(cx, h * 0.86, 'BLAST OFF!', { size: 4.6, weight: 700, anchor: 'middle', fill: '#ffd23a', family: FONT_CONDENSED, spacing: 0.2 })}`,
  );
}

function stickerDino(w: number, h: number, px: Px): string {
  // A chunky green dinosaur facing right, a speech bubble, all inside a white die-cut outline.
  const dino = `M6,40 C8,30 14,26 20,25 C22,18 26,12 31,11 C36,10 40,12 41,16 C42,19 40,21 37,21 L34,21 C34,24 33,27 32,29 C36,31 37,35 36,40 L32,40 L31,35 L26,36 L25,40 L21,40 L20,35 C15,35 11,38 6,40 Z`;
  return doc(
    w,
    h,
    px,
    `<path d="${dino}" fill="#ffffff" stroke="#ffffff" stroke-width="5" stroke-linejoin="round"/>
<path d="M27,2 h19 a3,3 0 0 1 3,3 v6 a3,3 0 0 1 -3,3 h-12 l-4,3 v-3 h-3 a3,3 0 0 1 -3,-3 v-6 a3,3 0 0 1 3,-3 Z" fill="#ffffff" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"/>
<path d="${dino}" fill="#57b847" stroke="#2f7d2a" stroke-width="0.6" stroke-linejoin="round"/>
<path d="M14,30 C18,28 22,29 26,30" fill="none" stroke="#9ee08a" stroke-width="1.2" opacity="0.7"/>
${[16, 21, 26].map((x, i) => `<path d="M${x},${26 - i} l2,-4 l2,${4 + i * 0.3} Z" fill="#f2c418"/>`).join('')}
${ellipse(35, 15, 1.4, 1.4, '#1c1c1c')}${ellipse(35.4, 14.6, 0.45, 0.45, '#ffffff')}
<path d="M36,19 L40,19" stroke="#1c1c1c" stroke-width="0.6"/>
<path d="M27,2 h19 a3,3 0 0 1 3,3 v6 a3,3 0 0 1 -3,3 h-12 l-4,3 v-3 h-3 a3,3 0 0 1 -3,-3 v-6 a3,3 0 0 1 3,-3 Z" fill="#fff8e0" stroke="#2f7d2a" stroke-width="0.6"/>
${text(37.5, 10.6, 'ROAR!', { size: 6.4, weight: 700, anchor: 'middle', fill: '#d2302b', family: FONT_CONDENSED })}`,
  );
}

function stickerPlanet(w: number, h: number, px: Px): string {
  const cx = w / 2;
  const cy = h / 2;
  return doc(
    w,
    h,
    px,
    `<defs><radialGradient id="pl" cx="0.38" cy="0.35" r="0.7">
  <stop offset="0" stop-color="#ffb27a"/><stop offset="0.6" stop-color="#e2643c"/><stop offset="1" stop-color="#9a2f2a"/></radialGradient></defs>
${ellipse(cx, cy, w * 0.48, h * 0.34, '#ffffff', `transform="rotate(-18 ${cx} ${cy})"`)}
${ellipse(cx, cy, w * 0.27, h * 0.27, '#ffffff', 'stroke="#ffffff" stroke-width="5"')}
<g transform="rotate(-18 ${cx} ${cy})">
  ${ellipse(cx, cy, w * 0.44, h * 0.13, 'none', 'stroke="#8e5cc8" stroke-width="3.2"')}
</g>
${ellipse(cx, cy, w * 0.25, h * 0.25, 'url(#pl)')}
<path d="M${cx - w * 0.22},${cy - 2} C${cx - 8},${cy - 6} ${cx + 8},${cy + 2} ${cx + w * 0.23},${cy - 3}" fill="none" stroke="#f6c49a" stroke-width="1.6" opacity="0.7"/>
<path d="M${cx - w * 0.2},${cy + 6} C${cx - 6},${cy + 3} ${cx + 6},${cy + 9} ${cx + w * 0.2},${cy + 5}" fill="none" stroke="#b8463a" stroke-width="1.4" opacity="0.7"/>
<g transform="rotate(-18 ${cx} ${cy})">
  <path d="M${cx - w * 0.44},${cy} A${w * 0.44},${h * 0.13} 0 0 0 ${cx + w * 0.44},${cy}" fill="none" stroke="#b48ae8" stroke-width="3.2"/>
</g>
<polygon points="${starPoints(w * 0.18, h * 0.2, 3.2, 1.3, 4)}" fill="#ffd23a"/>
<polygon points="${starPoints(w * 0.84, h * 0.78, 2.6, 1.1, 4)}" fill="#ffd23a"/>`,
  );
}

// ---------------------------------------------------------------------------
// The toy chest
// ---------------------------------------------------------------------------

/**
 * Worn paint along an edge: the paint rubbed through to the pale wood where hands and toys
 * scrape (chips and scratches dense at the top edge, which `placements` put on the corner),
 * with a grey haze of grime fading away from it.
 */
function chestEdge(w: number, h: number, px: Px): string {
  const rand = rng(1054);
  const marks: string[] = [];
  for (let i = 0; i < 90; i++) {
    const x = w * rand();
    const y = h * Math.pow(rand(), 2.2) * 0.85;
    const len = 1 + 9 * rand();
    marks.push(
      blob(
        x,
        y + 0.6,
        len,
        0.4 + 1.6 * rand() * (1 - y / h),
        0.45,
        8,
        rand,
        '#dcc39a',
        `opacity="${r2(0.55 + 0.4 * rand())}"`,
      ),
    );
  }
  for (let i = 0; i < 26; i++) {
    const x = w * rand();
    const y = h * (0.15 + 0.8 * rand());
    const len = 4 + 18 * rand();
    marks.push(
      `<path d="M${r2(x)},${r2(y)} l${r2(len)},${r2((rand() - 0.5) * 3)}" stroke="${rand() < 0.5 ? '#e6d2ae' : '#4a3a2a'}" stroke-width="${r2(0.2 + 0.3 * rand())}" opacity="0.6"/>`,
    );
  }
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1054, 0.25, 0.25, 0.3)}
  <linearGradient id="grime" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b3026" stop-opacity="0.38"/>
  <stop offset="0.6" stop-color="#3b3026" stop-opacity="0.1"/><stop offset="1" stop-color="#3b3026" stop-opacity="0"/></linearGradient>
  <linearGradient id="fade" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/>
  <stop offset="0.06" stop-color="#fff"/><stop offset="0.94" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <mask id="m"><rect width="${w}" height="${h}" fill="url(#fade)"/></mask></defs>
<g mask="url(#m)"><g filter="url(#g)">${rect(0, 0, w, h, 'url(#grime)')}
${marks.join('\n')}</g></g>`,
  );
}

/** "TOYS" stencilled in cream paint on the lid, with two stars; worn where hands push it. */
function toysPrint(w: number, h: number, px: Px): string {
  const paint = '#f3e7c8';
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1055, 0.4, 0.12, 0.18)}</defs>
<g filter="url(#g)">
  ${text(w / 2, h * 0.72, 'TOYS', { size: h * 0.62, weight: 700, anchor: 'middle', fill: paint, spacing: h * 0.04, family: FONT })}
  <polygon points="${starPoints(w * 0.07, h * 0.45, h * 0.15, h * 0.062)}" fill="#e2b23a"/>
  <polygon points="${starPoints(w * 0.93, h * 0.45, h * 0.15, h * 0.062)}" fill="#e2b23a"/>
  ${rect(w * 0.14, h * 0.86, w * 0.72, h * 0.035, paint)}
</g>`,
  );
}

// ---------------------------------------------------------------------------
// Book spines
// ---------------------------------------------------------------------------

/**
 * The hardbacks on bookshelf level 2, left to right (game meters): `[x0, x1, top]`, measured
 * from the committed `bookshelf.glb` (P102's seeded `book_row`; every book stands on y 24, its
 * spine at z -48). If the bookshelf is regenerated with another seed, re-measure: the test
 * checks each spine strip against the row's bounds, the stills show a drift.
 */
export const BOOKS_A: [number, number, number][] = [
  [32.02, 32.837, 33.862],
  [32.878, 33.766, 33.957],
  [33.807, 34.677, 33.993],
  [34.717, 35.967, 33.898],
  [36.007, 37.821, 33.911],
  [37.861, 39.694, 33.96],
  [39.734, 40.65, 33.88],
  [40.691, 42.521, 33.935],
  [42.561, 43.981, 33.933],
];
export const BOOKS_B: [number, number, number][] = [
  [47.02, 48.573, 33.939],
  [48.613, 49.906, 33.904],
  [49.946, 51.768, 33.928],
  [51.808, 52.991, 33.992],
  [53.031, 54.557, 33.977],
  [54.597, 55.768, 33.993],
  [55.808, 56.868, 33.885],
  [56.909, 58.002, 33.862],
  [58.042, 59.021, 33.915],
  [59.061, 59.837, 33.896],
  [59.877, 61.98, 33.915],
];
/** The strips' game-space frames: left edge, width; both 24..34 tall at z -48. */
const STRIP_A = { x0: 32, w: 12 };
const STRIP_B = { x0: 47, w: 15 };
const BOOK_FLOOR = 24;
const STRIP_TOP = 34;
const GAME_MM = 25; // 1 game meter = 25 mm real

/** Invented titles and authors, a cover colour and an ink each. */
const SPINES: { title: string; author: string; cover: string; ink: string; band: string }[] = [
  { title: 'The Moon Fox', author: 'R. ALDER', cover: '#24477e', ink: '#f4ecd2', band: '#e0b23a' },
  { title: 'Dragon Sums', author: 'P. QUILL', cover: '#c8402e', ink: '#fff6e0', band: '#2a2a2a' },
  {
    title: 'Pip and the Kite',
    author: 'M. ROWAN',
    cover: '#f2c94c',
    ink: '#3a2a1a',
    band: '#2f62c8',
  },
  { title: 'OCEAN SECRETS', author: 'L. MARSH', cover: '#1f7a8c', ink: '#ffffff', band: '#ffd23a' },
  { title: 'Robot Picnic', author: 'J. TINKER', cover: '#8bc34a', ink: '#1c3a12', band: '#ffffff' },
  {
    title: 'Ten Tiny Trains',
    author: 'A. BIRCH',
    cover: '#6a3d9a',
    ink: '#f8f0ff',
    band: '#f2c94c',
  },
  { title: 'Star Maps', author: 'K. VEGA', cover: '#0e1a3a', ink: '#ffe08a', band: '#ffe08a' },
  { title: 'Bug Detectives', author: 'S. FERN', cover: '#e8772e', ink: '#fffaf0', band: '#2a2a2a' },
  {
    title: 'The Lost Mitten',
    author: 'H. FROST',
    cover: '#e9e3d4',
    ink: '#7a2a2a',
    band: '#7a2a2a',
  },
  { title: 'NIGHT GARDEN', author: 'E. MOSS', cover: '#2e5d3a', ink: '#f2e6c0', band: '#c8a24a' },
  {
    title: 'Captain Puddle',
    author: 'T. RAINE',
    cover: '#3a8fd8',
    ink: '#ffffff',
    band: '#f24a4a',
  },
  {
    title: 'Giant Book of Dinosaurs',
    author: '',
    cover: '#5a4632',
    ink: '#f6d86a',
    band: '#f6d86a',
  },
  { title: 'Owl at Noon', author: 'B. WREN', cover: '#b0a4c8', ink: '#2a2440', band: '#2a2440' },
  { title: 'Snail Mail', author: 'O. SLOAN', cover: '#f4a6b8', ink: '#5a1f33', band: '#ffffff' },
  {
    title: 'The Big Sneeze',
    author: 'D. PEPPER',
    cover: '#ffd23a',
    ink: '#c8402e',
    band: '#c8402e',
  },
  { title: 'Volcano!', author: 'I. ASH', cover: '#2a2a2a', ink: '#ff7a2a', band: '#ff7a2a' },
  { title: 'Rain Boots', author: 'C. BROOK', cover: '#c62f5a', ink: '#fff0f4', band: '#ffd23a' },
  { title: 'Moss Hill', author: 'F. LARK', cover: '#7c9a5a', ink: '#ffffff', band: '#3a4a2a' },
  { title: 'Atlas', author: '', cover: '#1f3a5f', ink: '#d8c48a', band: '#d8c48a' },
  {
    title: 'Cooking with Bears',
    author: 'G. HONEY',
    cover: '#d89a4a',
    ink: '#3a2412',
    band: '#ffffff',
  },
];

/** A run of spines: each book's cover colour to its own top, bands, title down the spine. */
function spineStrip(
  books: [number, number, number][],
  strip: { x0: number; w: number },
  first: number,
): (w: number, h: number, px: Px) => string {
  return (w, h, px) => {
    const out: string[] = [];
    books.forEach(([gx0, gx1, top], i) => {
      const s = SPINES[(first + i) % SPINES.length]!;
      const x0 = (gx0 - strip.x0) * GAME_MM + 0.6;
      const x1 = (gx1 - strip.x0) * GAME_MM - 0.6;
      const bw = x1 - x0;
      const y0 = (STRIP_TOP - top) * GAME_MM + 0.8;
      const y1 = h - 0.5;
      const cx = (x0 + x1) / 2;
      out.push(rect(x0, y0, bw, y1 - y0, s.cover));
      // Rounded-spine shading: darker toward both edges, a soft highlight off centre.
      out.push(rect(x0, y0, bw, y1 - y0, `url(#roll)`));
      // Head and tail bands (a gilt rule, or a block of colour on the picture books).
      const band = (y: number, t: number): string => rect(x0 + 0.3, y, bw - 0.6, t, s.band);
      out.push(band(y0 + 7, 1.2), band(y0 + 10, 0.6), band(y1 - 16, 0.6), band(y1 - 13.6, 1.2));
      // Title runs top to bottom (English spines): turn +90° about the spine's centre line.
      // Bold DejaVu runs about 0.7 em a character; the title ends 6 mm above the author.
      const ty = y0 + 16;
      const room = (s.author ? y1 - 52 : y1 - 22) - ty;
      const size = Math.min(bw * 0.52, room / (s.title.length * 0.7));
      out.push(
        `<g transform="translate(${r2(cx)} ${r2(ty)}) rotate(90)">${text(0, size * 0.36, s.title, {
          size,
          weight: 700,
          fill: s.ink,
          family: bw > 30 ? FONT : FONT_CONDENSED,
        })}</g>`,
      );
      if (s.author) {
        out.push(
          `<g transform="translate(${r2(cx)} ${r2(y1 - 46)}) rotate(90)">${text(
            0,
            Math.min(bw * 0.3, 5) * 0.36,
            s.author,
            {
              size: Math.min(bw * 0.3, 5),
              weight: 400,
              fill: s.ink,
              family: FONT_CONDENSED,
              opacity: 0.9,
            },
          )}</g>`,
        );
      }
      // The publisher's mark at the foot: a little owl-ish roundel.
      out.push(
        ellipse(
          cx,
          y1 - 7.2,
          Math.min(bw * 0.22, 4),
          Math.min(bw * 0.22, 4),
          'none',
          `stroke="${s.ink}" stroke-width="0.6"`,
        ),
        ellipse(cx, y1 - 7.2, Math.min(bw * 0.09, 1.6), Math.min(bw * 0.09, 1.6), s.ink),
      );
    });
    return doc(
      w,
      h,
      px,
      `<defs><linearGradient id="roll" x1="0" y1="0" x2="1" y2="0">
  <stop offset="0" stop-color="#000" stop-opacity="0.32"/><stop offset="0.18" stop-color="#000" stop-opacity="0.06"/>
  <stop offset="0.42" stop-color="#fff" stop-opacity="0.12"/><stop offset="0.75" stop-color="#000" stop-opacity="0.04"/>
  <stop offset="1" stop-color="#000" stop-opacity="0.32"/></linearGradient></defs>
${out.join('\n')}`,
    );
  };
}

// ---------------------------------------------------------------------------
// The train's livery
// ---------------------------------------------------------------------------

/** The engine's hood: gilt lining, "No. 7" and the line's name. */
function engineLivery(w: number, h: number, px: Px): string {
  const gold = '#f0c64a';
  return doc(
    w,
    h,
    px,
    `${rect(0.6, 0.6, w - 1.2, h - 1.2, 'none', { rx: 1.6, stroke: gold, strokeWidth: 0.45 })}
${rect(1.4, 1.4, w - 2.8, h - 2.8, 'none', { rx: 1.2, stroke: gold, strokeWidth: 0.18 })}
${text(w * 0.3, h * 0.7, 'BRICKFIELD', { size: h * 0.46, weight: 700, anchor: 'middle', fill: gold, family: FONT_CONDENSED, spacing: 0.15 })}
${ellipse(w * 0.78, h / 2, h * 0.38, h * 0.38, gold)}
${text(w * 0.78, h * 0.67, '7', { size: h * 0.5, weight: 700, anchor: 'middle', fill: '#7a2416' })}`,
  );
}

/** The boxcar's sides either side of the sliding door (the middle stays clear). */
function boxcarLivery(w: number, h: number, px: Px): string {
  const ink = '#2a2418';
  const door = 54; // mm: the door's 2 game meters, plus a hair either side
  const left = (w - door) / 2;
  return doc(
    w,
    h,
    px,
    `${text(left / 2, h * 0.5, 'TOY LINE', { size: h * 0.36, weight: 700, anchor: 'middle', fill: ink, family: FONT_CONDENSED, spacing: 0.2 })}
${rect(left * 0.12, h * 0.62, left * 0.76, 0.35, ink)}
${text(left / 2, h * 0.88, 'CAP 40 BLOCKS', { size: h * 0.17, anchor: 'middle', fill: ink, family: FONT_CONDENSED })}
${text(w - left / 2, h * 0.62, 'No. 12', { size: h * 0.42, weight: 700, anchor: 'middle', fill: ink, family: FONT_CONDENSED })}
${ellipse(w - left * 0.14, h * 0.25, 1.1, 1.1, '#c8402e')}`,
  );
}

/** The flatcar's deck edge: a white line and its number, a strip 4 mm tall. */
function flatcarLivery(w: number, h: number, px: Px): string {
  return doc(
    w,
    h,
    px,
    `${rect(1.5, h * 0.18, w * 0.62, h * 0.14, '#f4f0e4')}
${rect(1.5, h * 0.7, w * 0.62, h * 0.12, '#f4f0e4')}
${text(w * 0.82, h * 0.82, 'BF 3', { size: h * 0.78, weight: 700, anchor: 'middle', fill: '#f4f0e4', family: FONT_CONDENSED })}`,
  );
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

const BED_RAIL = 10.6; // the side rail's face, y 8..13
const WALL_BACK = -59.94;
const WALL_FRONT = 59.94;
const WALL_RIGHT = 69.94;

export const DECALS: DecalSpec[] = [
  {
    name: 'crayon-house',
    kind: 'wear',
    size: [0.5, 0.32],
    pixels: [1024, 512],
    roughness: 0.55,
    svg: crayonHouse,
    // Knee height (y 10.6..23.4 game, 26..58 cm) on the back wall between the block stair and
    // the bookshelf, under the window.
    placements: [{ target: 'shell:wallBack', face: '+z', at: [17.5, 17, WALL_BACK], rotate: -1.5 }],
  },
  {
    name: 'crayon-scribble',
    kind: 'wear',
    size: [0.45, 0.28],
    pixels: [1024, 512],
    roughness: 0.55,
    svg: crayonScribble,
    placements: [
      { target: 'shell:wallFront', face: '-z', at: [-32, 15, WALL_FRONT], rotate: 2 },
      { target: 'shell:wallRight', face: '-x', at: [WALL_RIGHT, 13, 30], rotate: -3, scale: 0.75 },
    ],
  },
  {
    name: 'sticker-star',
    kind: 'print',
    size: [0.05, 0.05],
    pixels: [512, 512],
    roughness: 0.35,
    svg: stickerStar,
    placements: [
      { target: 'bed:headboard', face: '+z', at: [-37, 30, -57.5], rotate: 8 },
      { target: 'bed:frame', face: '+x', at: [-31, BED_RAIL, -3], rotate: -12, scale: 0.85 },
      { target: 'desk:laptopBase', face: '+y', at: [49.6, 30.41, -43.4], rotate: -80, scale: 0.6 },
    ],
  },
  {
    name: 'sticker-rocket',
    kind: 'print',
    size: [0.05, 0.05],
    pixels: [512, 512],
    roughness: 0.35,
    svg: stickerRocket,
    placements: [
      { target: 'bed:frame', face: '+x', at: [-31, BED_RAIL, -21], rotate: 6, scale: 0.9 },
      {
        target: 'desk:laptopBase',
        face: '+y',
        at: [49.6, 30.41, -38.6],
        rotate: -100,
        scale: 0.62,
      },
    ],
  },
  {
    name: 'sticker-dino',
    kind: 'print',
    size: [0.05, 0.05],
    pixels: [512, 512],
    roughness: 0.35,
    svg: stickerDino,
    placements: [
      { target: 'bed:frame', face: '+z', at: [-38, BED_RAIL, 16], rotate: -4, scale: 0.9 },
      { target: 'bed:headboard', face: '+z', at: [-66, 31, -57.5], rotate: -10 },
    ],
  },
  {
    name: 'sticker-planet',
    kind: 'print',
    size: [0.05, 0.05],
    pixels: [512, 512],
    roughness: 0.35,
    svg: stickerPlanet,
    placements: [
      { target: 'bed:frame', face: '+x', at: [-31, BED_RAIL, 9], rotate: 15, scale: 0.85 },
      { target: 'bed:headboard', face: '+z', at: [-34, 33.4, -57.5], rotate: -20, scale: 0.7 },
    ],
  },
  {
    name: 'wear-chest-edge',
    kind: 'wear',
    size: [0.4, 0.04],
    pixels: [1024, 128],
    roughness: 0.6,
    svg: chestEdge,
    // The top edge of the decal on the corner a hand or a toy scrapes: the lintel's face, its
    // top, and the two side walls' tops (turned so the worn edge is on the outside).
    placements: [
      { target: 'toy_chest:front', face: '+z', at: [-15, 19.15, -44.03] },
      { target: 'toy_chest:front', face: '+y', at: [-15, 20, -45.25], rotate: 180, scale: 0.95 },
      { target: 'toy_chest:wallL', face: '+y', at: [-29.74, 20, -52], rotate: 90, scale: 0.9 },
      { target: 'toy_chest:wallR', face: '+y', at: [-0.26, 20, -51], rotate: -90, scale: 0.7 },
    ],
  },
  {
    name: 'print-toys',
    kind: 'print',
    size: [0.3, 0.12],
    pixels: [1024, 512],
    roughness: 0.5,
    svg: toysPrint,
    placements: [{ target: 'toy_chest:lid', face: '+z', at: [-15, 29.5, -58.75] }],
  },
  {
    name: 'label-spines-a',
    kind: 'label',
    size: [(STRIP_A.w * GAME_MM) / 1000, ((STRIP_TOP - BOOK_FLOOR) * GAME_MM) / 1000],
    pixels: [1024, 1024],
    roughness: 0.6,
    svg: spineStrip(BOOKS_A, STRIP_A, 0),
    grid: [240, 6],
    placements: [
      {
        target: 'bookshelf:books',
        face: '+z',
        at: [STRIP_A.x0 + STRIP_A.w / 2, (BOOK_FLOOR + STRIP_TOP) / 2, -48],
      },
    ],
  },
  {
    name: 'label-spines-b',
    kind: 'label',
    size: [(STRIP_B.w * GAME_MM) / 1000, ((STRIP_TOP - BOOK_FLOOR) * GAME_MM) / 1000],
    pixels: [1024, 1024],
    roughness: 0.6,
    svg: spineStrip(BOOKS_B, STRIP_B, BOOKS_A.length),
    grid: [300, 6],
    placements: [
      {
        target: 'bookshelf:books',
        face: '+z',
        at: [STRIP_B.x0 + STRIP_B.w / 2, (BOOK_FLOOR + STRIP_TOP) / 2, -48],
      },
    ],
  },
  {
    name: 'print-train-engine',
    kind: 'print',
    size: [0.08, 0.011],
    pixels: [1024, 128],
    roughness: 0.4,
    svg: engineLivery,
    // The hood ahead of the cab, above the painted stripe; both sides. The cars are modelled
    // at their movers' rest pose (all three on one spot), and `detail.json` names the mover.
    placements: [
      { target: 'train:trainEngine', face: '+z', at: [-15.05, 1.43, -30.37] },
      { target: 'train:trainEngine', face: '-z', at: [-15.05, 1.43, -33.63] },
    ],
  },
  {
    name: 'print-train-boxcar',
    kind: 'print',
    size: [0.135, 0.014],
    pixels: [1024, 128],
    roughness: 0.4,
    svg: boxcarLivery,
    grid: [54, 2],
    placements: [
      { target: 'train:trainCar1', face: '+z', at: [-16, 1.32, -30.37] },
      { target: 'train:trainCar1', face: '-z', at: [-16, 1.32, -33.63] },
    ],
  },
  {
    name: 'print-train-flatcar',
    kind: 'print',
    size: [0.14, 0.004],
    pixels: [1024, 32],
    roughness: 0.4,
    svg: flatcarLivery,
    placements: [
      { target: 'train:trainCar2', face: '+z', at: [-16, 1.03, -30.3] },
      { target: 'train:trainCar2', face: '-z', at: [-16, 1.03, -33.7] },
    ],
  },
];
