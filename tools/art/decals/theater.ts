/**
 * The Home Theater's decals (P122): rubbed, scuffed leather on the couch's armrests and on the
 * seat cushions' front edges, ring stains on the coffee table, finger smudges on the screen's
 * gloss-black border, the AV receiver's faceplate legends and the legends printed on its display
 * window, and the remote's printed top. Drawn in real millimetres (`svg.ts`), rasterised by
 * `build.ts` (`npm run art:decals -- theater`) into `public/maps/theater/decals/`, projected by
 * `tools/art/blender/detail/decals.py` from `rooms/theater_scene.py`. Types and placement
 * conventions are in `spec.ts`.
 *
 * Every brand and model is invented. Anything with print is rasterised at least 1024 px wide and
 * 3.5 px per mm both ways (P89: softer than that and type smears at 0.5 m); the receiver's
 * faceplate is 450 mm wide, so it is 2048 px.
 *
 * Smudges on gloss black and rubbed leather read pale (skin oil and wear kill the finish's
 * darkness and sheen), so they are drawn as light, low-opacity hazes, not as dark ink.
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
import type { DecalSpec } from './spec.ts';

/** The map these decals dress (`MapDef.name`), written into `index.json`. */
export const MAP = 'home-theater';

type Px = { w: number; h: number };

// ---------------------------------------------------------------------------
// Wear
// ---------------------------------------------------------------------------

/**
 * A leather armrest where hands rest and slide: the finish rubbed off into a paler, matte patch
 * (densest at the front, texture top), fine creases across the hide, a few pale scratches (a
 * watch strap, a cat), and a darker oily patch where palms sit.
 */
function leatherScuffArm(w: number, h: number, px: Px): string {
  const rand = rng(1221);
  const patch: string[] = [];
  const out: string[] = [];
  // The rubbed patch: overlapping pale blotches, crowded toward the front (y small), blurred.
  for (let i = 0; i < 46; i++) {
    const cx = w * (0.15 + rand() * 0.7);
    const cy = h * Math.pow(rand(), 1.6) * 0.75 + h * 0.04;
    const r = 8 + rand() * 26;
    patch.push(
      blob(
        cx,
        cy,
        r * (0.7 + rand() * 0.5),
        r,
        0.35,
        9,
        rand,
        i % 3 ? '#c9a184' : '#d8b89c',
        `opacity="${r2(0.08 + rand() * 0.11)}"`,
      ),
    );
  }
  // The palm's oily, darker sheen just behind the rubbed front.
  patch.push(
    blob(w * 0.5, h * 0.3, w * 0.32, h * 0.12, 0.25, 11, rand, '#3a2216', 'opacity="0.16"'),
  );
  // Creases: short, bowed dark lines across the arm, each with a pale lip.
  for (let i = 0; i < 70; i++) {
    const y = h * (0.04 + rand() * 0.84);
    const x0 = w * (0.08 + rand() * 0.7);
    const x1 = x0 + w * (0.05 + rand() * 0.16);
    const bow = (rand() - 0.5) * 4;
    const d = `M${r2(x0)},${r2(y)} Q${r2((x0 + x1) / 2)},${r2(y + bow)} ${r2(x1)},${r2(y + (rand() - 0.5) * 3)}`;
    out.push(
      `<path d="${d}" fill="none" stroke="#2a160c" stroke-width="${r2(0.3 + rand() * 0.4)}" stroke-linecap="round" opacity="${r2(0.25 + rand() * 0.25)}"/>`,
      `<path d="${d}" transform="translate(0 0.6)" fill="none" stroke="#e2c4a8" stroke-width="0.3" stroke-linecap="round" opacity="0.25"/>`,
    );
  }
  // Scratches: thin pale strokes, a few in parallel (claws), a few lone (a strap's buckle).
  for (let k = 0; k < 3; k++) {
    const x = w * (0.3 + rand() * 0.4);
    const y = h * (0.15 + rand() * 0.5);
    const a = -0.4 + rand() * 0.8;
    for (let c = 0; c < 3; c++) {
      const ox = x + c * 2.6;
      const len = 18 + rand() * 14;
      out.push(
        `<path d="M${r2(ox)},${r2(y)} l${r2(Math.sin(a) * len)},${r2(Math.cos(a) * len)}" stroke="#ecd6c0" stroke-width="${r2(0.35 + rand() * 0.25)}" stroke-linecap="round" opacity="${r2(0.45 + rand() * 0.25)}"/>`,
      );
    }
  }
  for (let k = 0; k < 6; k++) {
    const x = w * (0.1 + rand() * 0.8);
    const y = h * (0.05 + rand() * 0.85);
    out.push(
      `<path d="M${r2(x)},${r2(y)} q${r2(4 + rand() * 6)},${r2(-2 + rand() * 4)} ${r2(10 + rand() * 14)},${r2(-3 + rand() * 6)}" fill="none" stroke="#e8d0b8" stroke-width="0.3" opacity="${r2(0.35 + rand() * 0.25)}"/>`,
    );
  }
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1221, 0.06, 0.35, 0.18)}
<filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5"/></filter>
<linearGradient id="fade" x1="0" y1="0" x2="1" y2="0">
  <stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.14" stop-color="#fff" stop-opacity="1"/>
  <stop offset="0.86" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
</linearGradient>
<mask id="m"><rect width="${r2(w)}" height="${r2(h)}" fill="url(#fade)"/></mask></defs>
<g mask="url(#m)"><g filter="url(#soft)">${patch.join('\n')}</g><g filter="url(#g)">${out.join('\n')}</g></g>`,
  );
}

/**
 * A seat cushion's front edge where calves and heels rub: a pale, worn band along the top (the
 * piping, texture top), scuffs from shoes lower down, the hide's creases fanning from the corners.
 */
function leatherScuffEdge(w: number, h: number, px: Px): string {
  const rand = rng(1222);
  const out: string[] = [];
  // The rubbed band under the piping.
  for (let i = 0; i < 60; i++) {
    const cx = w * (0.05 + rand() * 0.9);
    const cy = h * (0.08 + rand() * rand() * 0.35);
    const r = 5 + rand() * 14;
    out.push(
      blob(
        cx,
        cy,
        r * 1.8,
        r * 0.6,
        0.3,
        9,
        rand,
        '#cfa888',
        `opacity="${r2(0.1 + rand() * 0.14)}"`,
      ),
    );
  }
  // Shoe scuffs: dark grey-black streaks, short and roughly horizontal, low on the face.
  for (let i = 0; i < 9; i++) {
    const cx = w * (0.15 + rand() * 0.7);
    const cy = h * (0.55 + rand() * 0.35);
    out.push(
      `<g transform="rotate(${r2(-12 + rand() * 24)} ${r2(cx)} ${r2(cy)})">${blob(cx, cy, 10 + rand() * 18, 1.4 + rand() * 2, 0.4, 9, rand, '#1a1614', `opacity="${r2(0.18 + rand() * 0.2)}"`)}</g>`,
    );
  }
  // Creases fanning from the two corners, where the cover is pulled round the foam.
  for (const side of [0, 1]) {
    const x0 = side ? w - 4 : 4;
    for (let k = 0; k < 7; k++) {
      const a = (side ? Math.PI : 0) + (side ? 1 : -1) * (-0.5 + k * 0.14);
      const len = 20 + rand() * 30;
      out.push(
        `<path d="M${r2(x0)},${r2(h * 0.15)} q${r2(Math.cos(a) * len * 0.5)},${r2(-Math.sin(a) * len * 0.5 + 4)} ${r2(Math.cos(a) * len)},${r2(-Math.sin(a) * len)}" fill="none" stroke="#2a160c" stroke-width="${r2(0.35 + rand() * 0.3)}" opacity="${r2(0.2 + rand() * 0.2)}"/>`,
      );
    }
  }
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1222, 0.07, 0.35, 0.15)}</defs><g filter="url(#g)">${out.join('\n')}</g>`,
  );
}

/**
 * Rings on the coffee table's finish: a white water blush where a cold can sweated through
 * (doubled where it was set down twice), a sticky brown soda ring with a dried drip, and the
 * faint ghost of a mug's foot.
 */
function ringStains(w: number, h: number, px: Px): string {
  const rand = rng(1223);
  const blush = '#f2ece2';
  const soda = '#5a2e12';
  const ring = (
    cx: number,
    cy: number,
    r: number,
    color: string,
    width: number,
    o: number,
  ): string => {
    // A ring is never even: thicker where the drip pooled, broken where the can's rim lifted.
    const segs: string[] = [];
    const n = 48;
    for (let i = 0; i < n; i++) {
      if (rand() < 0.06) continue;
      const a0 = (2 * Math.PI * i) / n;
      const a1 = (2 * Math.PI * (i + 1.08)) / n;
      const rr = r + (rand() - 0.5) * 0.5;
      const wgt = width * (0.6 + 0.8 * Math.pow(Math.max(0, Math.cos(a0 - 0.9)), 2) + rand() * 0.3);
      segs.push(
        `<path d="M${r2(cx + Math.cos(a0) * rr)},${r2(cy + Math.sin(a0) * rr)} A${r2(rr)},${r2(rr)} 0 0 1 ${r2(cx + Math.cos(a1) * rr)},${r2(cy + Math.sin(a1) * rr)}" fill="none" stroke="${color}" stroke-width="${r2(wgt)}" stroke-linecap="round"/>`,
      );
    }
    return `<g opacity="${r2(o)}">${segs.join('')}</g>`;
  };
  const out: string[] = [];
  // The can: 66 mm, a blush with a soft halo inside it, twice.
  const c1 = [w * 0.3, h * 0.42] as const;
  out.push(
    ellipse(c1[0], c1[1], 33, 33, blush, 'opacity="0.07"'),
    ring(c1[0], c1[1], 33, blush, 2.2, 0.55),
    ring(c1[0] + 11, c1[1] + 7, 33, blush, 1.6, 0.32),
  );
  // The soda: a sticky brown ring, a drip run off its low side and dried beads.
  const c2 = [w * 0.7, h * 0.55] as const;
  out.push(
    ring(c2[0], c2[1], 32, soda, 1.3, 0.55),
    ring(c2[0], c2[1], 30.6, soda, 0.5, 0.35),
    blob(c2[0] + 22, c2[1] + 30, 7, 5, 0.3, 9, rand, soda, 'opacity="0.35"'),
    blob(c2[0] + 27, c2[1] + 39, 3, 2.4, 0.3, 8, rand, soda, 'opacity="0.4"'),
  );
  for (let i = 0; i < 9; i++) {
    const a = rand() * Math.PI * 2;
    const d = 34 + rand() * 18;
    const r = 0.6 + rand() * 1.6;
    out.push(
      blob(
        c2[0] + Math.cos(a) * d,
        c2[1] + Math.sin(a) * d,
        r,
        r,
        0.2,
        8,
        rand,
        soda,
        'opacity="0.4"',
      ),
    );
  }
  // A mug's foot, 85 mm, old and nearly polished out.
  out.push(ring(w * 0.52, h * 0.24, 42, blush, 3, 0.14));
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1223, 0.12, 0.3, 0.12)}</defs><g filter="url(#g)">${out.join('\n')}</g>`,
  );
}

/** Skin oil on gloss black: a pale haze that kills the shine. */
const SMUDGE = '#c8ccd2';

/** One fingertip print: ridges in an oval, a faint fill; `id` keeps clip ids unique. */
function tip(
  id: string,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  o: number,
): string {
  const ridges: string[] = [];
  for (let k = 1; k <= 11; k++) {
    const f = k / 11;
    ridges.push(
      ellipse(
        cx,
        cy + f * ry * 0.15,
        rx * f,
        ry * f,
        'none',
        `stroke="${SMUDGE}" stroke-width="0.24" opacity="0.6"`,
      ),
    );
  }
  return `<g transform="rotate(${r2(rot)} ${r2(cx)} ${r2(cy)})" opacity="${r2(o)}">
  <clipPath id="${id}">${ellipse(cx, cy, rx, ry, '#000')}</clipPath>
  <g clip-path="url(#${id})">${ellipse(cx, cy, rx, ry, SMUDGE, 'opacity="0.35"')}${ridges.join('')}</g>
</g>`;
}

/**
 * Fingers on the border where people feel for the power button under the chin and grab the panel
 * to straighten it: tip prints in pairs and threes, a thumb, and a cloth's wipe that moved the
 * oil around instead of taking it off. A strip 300 x 50 mm, long side along the border.
 */
function bezelSmudges(w: number, h: number, px: Px): string {
  const rand = rng(1224);
  const out: string[] = [];
  const groups = [
    [w * 0.78, 0.5, 0],
    [w * 0.88, 0.45, 12],
    [w * 0.42, 0.55, -8],
    [w * 0.14, 0.5, 6],
  ] as const;
  let id = 0;
  for (const [gx, gy, rot] of groups) {
    const n = 2 + Math.floor(rand() * 2);
    for (let k = 0; k < n; k++) {
      out.push(
        tip(
          `t${id++}`,
          gx + (k - (n - 1) / 2) * 17,
          h * gy + (rand() - 0.5) * 6,
          6.5,
          8.5,
          rot + 90 + (rand() - 0.5) * 20,
          0.55 + rand() * 0.35,
        ),
      );
    }
  }
  out.push(tip(`t${id}`, w * 0.6, h * 0.42, 8.5, 11, 70, 0.5));
  // The wipe: long low-opacity arcs across the strip.
  for (let k = 0; k < 9; k++) {
    const y = h * (0.2 + rand() * 0.6);
    out.push(
      `<path d="M${r2(w * (0.05 + rand() * 0.2))},${r2(y)} q${r2(w * 0.25)},${r2(-5 + rand() * 10)} ${r2(w * (0.4 + rand() * 0.3))},${r2(-3 + rand() * 6)}" fill="none" stroke="${SMUDGE}" stroke-width="${r2(1.2 + rand() * 2.4)}" stroke-linecap="round" opacity="${r2(0.05 + rand() * 0.06)}"/>`,
    );
  }
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1224, 0.3, 0.45, 0.15)}</defs><g filter="url(#g)" opacity="0.75">${out.join('\n')}</g>`,
  );
}

// ---------------------------------------------------------------------------
// Labels and print
// ---------------------------------------------------------------------------

/** Receiver faceplate geometry, game meters (console.py `receiver`): x 26..44, y 18.4..26. */
const RX = { x0: 26, x1: 44, y0: 18.4, y1: 26 };
/** Game meters to the faceplate decal's millimetres (decal centred on the faceplate). */
const rxMm = (gx: number, gy: number): [number, number] => [(gx - RX.x0) * 25, (RX.y1 - gy) * 25];

/**
 * The AV receiver's faceplate, "Auralis AVR-X7", 450 x 190 mm over the brushed aluminium: the
 * brand top left, the model line top right, a tick scale and legend round the volume knob, the
 * input knob's legend, the six buttons' legends under them, a power ring and the phones jack. The
 * knobs, buttons and display are geometry in front; what lies under them is transparent.
 */
function receiverFace(w: number, h: number, px: Px): string {
  const ink = '#24262a';
  const pale = '#6a6e76';
  const out: string[] = [];
  const [bx, by] = rxMm(26.7, 24.9);
  out.push(text(bx, by, 'AURALIS', { size: 9, weight: 700, fill: ink, spacing: 2.6 }));
  const [mx, my] = rxMm(43.3, 24.9);
  out.push(
    text(mx, my - 2.5, 'AVR-X7', {
      size: 6.5,
      weight: 700,
      fill: ink,
      anchor: 'end',
      spacing: 0.6,
    }),
    text(mx, my + 3.6, '7.2 CH NETWORK AV RECEIVER', {
      size: 3.1,
      fill: pale,
      anchor: 'end',
      family: FONT_CONDENSED,
      spacing: 0.3,
    }),
  );
  // The volume knob (41.4, 22.2, r 1.4 = 35 mm): a 270° scale of ticks and "MASTER VOLUME".
  const [vx, vy] = rxMm(41.4, 22.2);
  for (let k = 0; k <= 30; k++) {
    const a = ((-225 + (270 * k) / 30) * Math.PI) / 180;
    const r0 = 38.5;
    const r1 = k % 5 === 0 ? 42.5 : 40.5;
    out.push(
      `<path d="M${r2(vx + Math.cos(a) * r0)},${r2(vy + Math.sin(a) * r0)} L${r2(vx + Math.cos(a) * r1)},${r2(vy + Math.sin(a) * r1)}" stroke="${ink}" stroke-width="${k % 5 === 0 ? 0.6 : 0.35}"/>`,
    );
  }
  out.push(
    text(vx, vy + 49, 'MASTER VOLUME', {
      size: 3.2,
      weight: 700,
      fill: ink,
      anchor: 'middle',
      spacing: 0.4,
    }),
    text(vx - 34, vy + 36, 'MIN', { size: 2.6, fill: pale, anchor: 'middle' }),
    text(vx + 34, vy + 36, 'MAX', { size: 2.6, fill: pale, anchor: 'middle' }),
  );
  // The input knob (28.4, 22.2, r 0.9 = 22.5 mm).
  const [ix, iy] = rxMm(28.4, 22.2);
  out.push(
    ellipse(ix, iy, 25.5, 25.5, 'none', `stroke="${pale}" stroke-width="0.4"`),
    text(ix, iy + 33, 'INPUT SELECTOR', {
      size: 3.1,
      weight: 700,
      fill: ink,
      anchor: 'middle',
      spacing: 0.3,
    }),
  );
  ['HDMI', 'TV', 'BT', 'NET', 'TUNER', 'AUX'].forEach((s, k) => {
    const a = ((-210 + k * 48) * Math.PI) / 180;
    out.push(
      text(ix + Math.cos(a) * 31, iy + Math.sin(a) * 31 + 1, s, {
        size: 2.4,
        fill: pale,
        anchor: 'middle',
        family: FONT_CONDENSED,
      }),
    );
  });
  // Button legends: under each of the six buttons (y 19.3..19.8 at x 31..39).
  ['ZONE 2', 'MODE', 'TUNE', 'INFO', 'SETUP', 'BACK'].forEach((s, k) => {
    const [x, y] = rxMm(31 + k * 1.6, 19.3);
    out.push(
      text(x, y + 4.2, s, {
        size: 2.7,
        weight: 700,
        fill: ink,
        anchor: 'middle',
        family: FONT_CONDENSED,
      }),
    );
  });
  // Over the display: the input it shows; under it, the decoders it can show.
  const [dx, dy] = rxMm(35, 22.5);
  out.push(
    text(dx, dy - 3, 'DOLBY ATMOS · DTS:X · AURO-3D · eARC', {
      size: 2.6,
      fill: pale,
      anchor: 'middle',
      family: FONT_CONDENSED,
      spacing: 0.4,
    }),
  );
  // The standby button ring and the phones jack, bottom left.
  const [px0, py0] = rxMm(27.2, 19.4);
  out.push(
    ellipse(px0, py0, 6, 6, 'none', `stroke="${ink}" stroke-width="0.6"`),
    `<path d="M${r2(px0 - 2.4)},${r2(py0 - 2.2)} A3.3,3.3 0 1 0 ${r2(px0 + 2.4)},${r2(py0 - 2.2)}" fill="none" stroke="${ink}" stroke-width="0.6"/>`,
    rect(px0 - 0.3, py0 - 4.2, 0.6, 3.6, ink),
    text(px0, py0 + 10.5, 'ON / STANDBY', {
      size: 2.3,
      fill: pale,
      anchor: 'middle',
      family: FONT_CONDENSED,
    }),
  );
  const [jx, jy] = rxMm(29.5, 19.4);
  out.push(
    ellipse(jx, jy, 3.2, 3.2, '#111214'),
    ellipse(jx, jy, 4.6, 4.6, 'none', `stroke="${pale}" stroke-width="0.5"`),
    text(jx, jy + 10.5, 'PHONES', {
      size: 2.3,
      fill: pale,
      anchor: 'middle',
      family: FONT_CONDENSED,
    }),
  );
  // The regulatory line along the bottom edge.
  out.push(finePrint(w * 0.62, h - 6, w * 0.3, 1, 2, '#8a8e96', 1225));
  return doc(w, h, px, out.join('\n'));
}

/**
 * Legends printed on the display window (250 x 37.5 mm), the way a receiver's tinted window
 * carries the names of its indicators: small white caps along the top and bottom edges, a thin
 * frame, and a faint dot-matrix grid where the characters light. The glow itself is the
 * `emissive-display` slot behind; everything else is transparent.
 */
function receiverDisplay(w: number, h: number, px: Px): string {
  const ink = '#e8f0f4';
  const top = ['HDMI', 'eARC', 'DIGITAL', 'ANALOG', 'NET', 'BT', 'ZONE 2', 'SLEEP', 'MUTE'];
  const bottom = ['DOLBY', 'DTS:X', 'PCM', 'MULTI', 'AUTO', 'DIRECT', 'STEREO', 'Dyn EQ'];
  const out: string[] = [
    rect(1.2, 1.2, w - 2.4, h - 2.4, 'none', {
      rx: 1.4,
      stroke: ink,
      strokeWidth: 0.35,
      opacity: 0.45,
    }),
  ];
  top.forEach((s, k) =>
    out.push(
      text(10 + (k * (w - 20)) / (top.length - 1), 6.6, s, {
        size: 2.6,
        fill: ink,
        anchor: 'middle',
        family: FONT_CONDENSED,
        opacity: 0.75,
      }),
    ),
  );
  bottom.forEach((s, k) =>
    out.push(
      text(12 + (k * (w - 24)) / (bottom.length - 1), h - 3.4, s, {
        size: 2.6,
        fill: ink,
        anchor: 'middle',
        family: FONT_CONDENSED,
        opacity: 0.75,
      }),
    ),
  );
  // The dot grid of 14 characters, 5 x 7 dots each, across the middle.
  const dots: string[] = [];
  const cw = 13.2;
  const x0 = (w - 14 * cw) / 2;
  for (let c = 0; c < 14; c++) {
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 7; j++) {
        dots.push(ellipse(x0 + c * cw + 2.6 + i * 1.9, 11 + j * 2.25, 0.55, 0.55, '#0c1012'));
      }
    }
  }
  out.push(`<g opacity="0.35">${dots.join('')}</g>`);
  return doc(w, h, px, out.join('\n'));
}

/**
 * The remote's printed top, 55 x 245 mm, long side along game z (texture up is the far end, game
 * -z, so it reads from the couch): brand and an IR window at the far end, a legend ring round each
 * of the three buttons (z 9, 13, 17; their caps are geometry on top), small rubber-key legends in
 * between, and the battery cover's seam at the near end.
 */
function remoteTop(w: number, h: number, px: Px): string {
  const ink = '#d8dade';
  const pale = '#8c9096';
  const out: string[] = [];
  // Rows of the remote in game z from its far end (8): mm from the texture top.
  const at = (gz: number): number => (gz - 8) * 25 - (250 - h) / 2;
  out.push(rect(w * 0.3, at(8.12), w * 0.4, 2.2, '#3a1010', { rx: 1 }));
  [
    [9, 'POWER', '#c2382c'],
    [13, 'INPUT', ink],
    [17, 'MUTE', ink],
  ].forEach(([gz, label, color]) => {
    const y = at(gz as number);
    out.push(
      ellipse(
        w / 2,
        y,
        17,
        17,
        'none',
        `stroke="${color as string}" stroke-width="0.7" opacity="0.85"`,
      ),
      text(w / 2, gz === 17 ? y - 20 : y + 23, label as string, {
        size: 3.6,
        weight: 700,
        fill: color as string,
        anchor: 'middle',
        spacing: 0.5,
      }),
    );
  });
  // Between the big buttons: printed legends of the small keys.
  const row = (y: number, labels: string[]): void => {
    labels.forEach((s, k) => {
      const x = w * (0.2 + (k * 0.6) / Math.max(1, labels.length - 1));
      out.push(
        rect(x - 6, y - 4, 12, 6.4, 'none', { rx: 2, stroke: pale, strokeWidth: 0.35 }),
        text(x, y + 0.6, s, { size: 2.4, fill: ink, anchor: 'middle', family: FONT_CONDENSED }),
      );
    });
  };
  row(at(11.1), ['VOL+', 'MENU', 'CH+']);
  row(at(11.6), ['VOL−', 'BACK', 'CH−']);
  row(at(15.1), ['REW', 'PLAY', 'FWD']);
  row(at(15.6), ['1', '2', '3']);
  // The battery cover's seam, near end.
  out.push(rect(w * 0.12, at(17.9), w * 0.76, 0.5, '#0a0a0c', { opacity: 0.8 }));
  out.push(
    text(w / 2, at(10.3) + 1.5, 'STREAMLINE', {
      size: 3.2,
      weight: 700,
      fill: ink,
      anchor: 'middle',
      spacing: 1.2,
    }),
  );
  return doc(w, h, px, out.join('\n'));
}

// ---------------------------------------------------------------------------
// The list (game-meter placements; 1 game meter = 25 mm)
// ---------------------------------------------------------------------------

/** The couch's armrest tops (couch.py, flat at 24) and its seat cushions' front faces (z 2.86). */
const ARM_TOP = 24;
const SEAT_FRONT_Z = 2.9;
/** The coffee table's top (16) and the screen panel's border face (z -65.45). */
const TABLE_TOP = 16;
const BORDER_Z = -65.45;
/** The receiver's faceplate (z -55) and display window (z -54.7). */
const FACE_Z = -55;
const DISPLAY_Z = -54.7;

export const DECALS: DecalSpec[] = [
  {
    name: 'wear-leather-arm',
    kind: 'wear',
    size: [0.18, 0.5],
    pixels: [512, 1024],
    roughness: 0.75,
    svg: leatherScuffArm,
    // The two armrests' tops from their front ends back; texture up is the front (game -z).
    placements: [
      { target: 'couch:armLeft', face: '+y', at: [-40, ARM_TOP, 9.5] },
      { target: 'couch:armRight', face: '+y', at: [40, ARM_TOP, 9], scale: 0.9 },
    ],
  },
  {
    name: 'wear-leather-edge',
    kind: 'wear',
    size: [0.5, 0.13],
    pixels: [1024, 256],
    roughness: 0.7,
    svg: leatherScuffEdge,
    // The two outer seat cushions' fronts, where calves rub (the middle one is the slid ramp).
    placements: [
      { target: 'couch:seatLeft', face: '-z', at: [-24.5, 19.2, SEAT_FRONT_Z] },
      { target: 'couch:seatRight', face: '-z', at: [24.5, 19.2, SEAT_FRONT_Z], scale: 0.92 },
    ],
  },
  {
    name: 'wear-ring-stains',
    kind: 'wear',
    size: [0.3, 0.2],
    pixels: [1024, 1024],
    roughness: 0.4,
    svg: ringStains,
    // The right half of the table top, where the cans go (the coaster at (8, -10.5) is ignored).
    placements: [
      { target: 'coffee_table:tableTop', face: '+y', at: [5, TABLE_TOP, -20] },
      {
        target: 'coffee_table:tableTop',
        face: '+y',
        at: [-25, TABLE_TOP, -7.5],
        rotate: 200,
        scale: 0.7,
      },
    ],
  },
  {
    name: 'wear-bezel-smudges',
    kind: 'wear',
    size: [0.3, 0.05],
    pixels: [1024, 256],
    roughness: 0.3,
    svg: bezelSmudges,
    // The chin by the standby LED (x 30) where the power button is felt for, and the right
    // border at hand height, turned to run up it.
    placements: [
      { target: 'screen:panel', face: '+z', at: [32.5, 29.1, BORDER_Z] },
      { target: 'screen:panel', face: '+z', at: [38, 38, BORDER_Z], rotate: 90 },
      { target: 'screen:panel', face: '+z', at: [-32, 29, BORDER_Z], rotate: 180, scale: 0.8 },
    ],
  },
  {
    name: 'label-receiver-face',
    kind: 'label',
    size: [0.45, 0.19],
    pixels: [2048, 1024],
    roughness: 0.35,
    svg: receiverFace,
    placements: [{ target: 'console:receiver', face: '+z', at: [35, (RX.y0 + RX.y1) / 2, FACE_Z] }],
  },
  {
    name: 'label-receiver-display',
    kind: 'label',
    size: [0.25, 0.0375],
    pixels: [1024, 256],
    roughness: 0.1,
    svg: receiverDisplay,
    placements: [{ target: 'console:receiverDisplay', face: '+z', at: [35, 21.75, DISPLAY_Z] }],
  },
  {
    name: 'print-remote',
    kind: 'print',
    size: [0.055, 0.245],
    pixels: [1024, 1024],
    roughness: 0.5,
    svg: remoteTop,
    placements: [{ target: 'couch:remote', face: '+y', at: [12.25, 16.9, 13] }],
  },
];
