/**
 * The Kitchen's decals (P114): grout stains seen through the grout lines in front of the sink,
 * the stove and the fridge, dried water marks on the granite round the sink and on the sill,
 * the dried juice round the spill, scorch rings round the two back burners, greasy fingerprints
 * on the fridge's open door and the freezer door, the cereal box's front panel, the flour bag's
 * label, and the prints on the three novelty magnets. Drawn in real millimetres (`svg.ts`),
 * rasterised by `build.ts` (`npm run art:decals -- kitchen`) into `public/maps/kitchen/decals/`,
 * projected by `tools/art/blender/detail/decals.py` from `rooms/kitchen_scene.py`. Types and
 * placement conventions are in `spec.ts`.
 *
 * Every brand, phone number and character is invented (555 numbers). Anything with print is
 * rasterised 1024 px wide (P89: softer than that and type smears at 0.5 m).
 *
 * The grout stains sit on the grout bed (`shell:floor`, 7.5 mm under the tile tops): the tiles
 * cover all but the 15 mm lines, so the stain shows only in the grout, the way dirt sits in it.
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
export const MAP = 'kitchen';

type Px = { w: number; h: number };

/** A soft radial fade: opaque inside `inner` of the radius, gone at the edge. */
function radialFade(id: string, inner: number): string {
  return `<radialGradient id="${id}" cx="50%" cy="50%" r="50%">
  <stop offset="0" stop-color="#fff" stop-opacity="1"/>
  <stop offset="${r2(inner)}" stop-color="#fff" stop-opacity="1"/>
  <stop offset="1" stop-color="#fff" stop-opacity="0"/>
</radialGradient>`;
}

// ---------------------------------------------------------------------------
// Wear
// ---------------------------------------------------------------------------

/** Grime in the grout: overlapping brown-grey blotches, densest at the centre, eroded by noise. */
function groutStain(w: number, h: number, px: Px): string {
  const rand = rng(1141);
  const blots: string[] = [];
  for (let i = 0; i < 70; i++) {
    const a = rand() * Math.PI * 2;
    const d = Math.sqrt(rand()) * 0.42;
    const cx = w * (0.5 + Math.cos(a) * d);
    const cy = h * (0.5 + Math.sin(a) * d);
    const r = 25 + rand() * 70;
    const shade = ['#4a3c2c', '#5b4a36', '#3e3a33', '#6a5a44'][i % 4]!;
    blots.push(
      blob(
        cx,
        cy,
        r,
        r * (0.6 + rand() * 0.6),
        0.35,
        9,
        rand,
        shade,
        `opacity="${r2(0.25 + rand() * 0.35)}"`,
      ),
    );
  }
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1141, 0.02, 2.5, 0.35)}
<mask id="m"><rect width="${r2(w)}" height="${r2(h)}" fill="url(#f)"/></mask>
${radialFade('f', 0.35)}</defs>
<g mask="url(#m)"><g filter="url(#g)">${blots.join('\n')}</g></g>`,
  );
}

/**
 * Dried water on granite: the mineral rim a drop leaves (pale, sharp edged), a glass's ring, a
 * wiped arc, and faint darker spots where it is still damp.
 */
function waterMarks(w: number, h: number, px: Px): string {
  const rand = rng(1142);
  const out: string[] = [];
  const rim = '#efece4';
  // Drops: each a pale ring with a faint fill.
  for (let i = 0; i < 46; i++) {
    const cx = w * (0.04 + rand() * 0.92);
    const cy = h * (0.12 + rand() * 0.76);
    const r = 1.5 + rand() * rand() * 9;
    out.push(
      blob(cx, cy, r, r * (0.75 + rand() * 0.3), 0.2, 9, rand, rim, `opacity="0.12"`),
      blob(
        cx,
        cy,
        r,
        r * (0.75 + rand() * 0.3),
        0.12,
        10,
        rand,
        'none',
        `stroke="${rim}" stroke-width="${r2(0.35 + rand() * 0.4)}" opacity="${r2(0.45 + rand() * 0.35)}"`,
      ),
    );
  }
  // Two glass rings, one doubled where the glass was set down twice.
  const ring = (cx: number, cy: number, r: number, o: number): string =>
    ellipse(cx, cy, r, r, 'none', `stroke="${rim}" stroke-width="1.6" opacity="${r2(o)}"`) +
    ellipse(
      cx,
      cy,
      r - 1.4,
      r - 1.4,
      'none',
      `stroke="${rim}" stroke-width="0.4" opacity="${r2(o * 0.8)}"`,
    );
  out.push(
    ring(w * 0.7, h * 0.5, 33, 0.55),
    ring(w * 0.7 + 9, h * 0.5 - 4, 33, 0.3),
    ring(w * 0.2, h * 0.45, 27, 0.4),
  );
  // A wiped arc: a sponge's sweep, streaky.
  for (let k = 0; k < 7; k++) {
    const y = h * 0.3 + k * 4.2;
    out.push(
      `<path d="M${r2(w * 0.32)},${r2(y + 12)} Q${r2(w * 0.45)},${r2(y - 10)} ${r2(w * 0.58)},${r2(y + 8)}" fill="none" stroke="${rim}" stroke-width="${r2(0.6 + rand())}" opacity="${r2(0.12 + rand() * 0.14)}"/>`,
    );
  }
  // Damp spots: darker.
  for (let i = 0; i < 8; i++) {
    out.push(
      blob(
        w * (0.1 + rand() * 0.8),
        h * (0.2 + rand() * 0.6),
        4 + rand() * 6,
        4 + rand() * 5,
        0.25,
        9,
        rand,
        '#1a1c20',
        'opacity="0.18"',
      ),
    );
  }
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1142, 0.25, 0.15, 0.2)}</defs><g filter="url(#g)">${out.join('\n')}</g>`,
  );
}

/**
 * The juice puddle's outline in game meters, as `floor_props.py` `juice` draws it: 72 points of
 * a radius 0.86 + five harmonics (its `random.Random(225)` draws, copied here), stretched to
 * the `food-juice` brush (x 20..50, z 44..66) less 0.6 m, times 0.97.
 */
const SPILL = { cx: 35, cz: 55, ax: 14.4, az: 10.4 };
const PUDDLE_HARMONICS: [number, number, number][] = [
  [2, 0.067885, 1.504728],
  [3, 0.056718, 5.759469],
  [4, 0.048066, 1.190815],
  [5, 0.049455, 4.798289],
  [6, 0.020977, 0.053582],
];
function puddleOutline(): [number, number][] {
  const raw = Array.from({ length: 72 }, (_, i) => {
    const a = (2 * Math.PI * i) / 72;
    const r =
      0.86 + PUDDLE_HARMONICS.reduce((acc, [k, amp, ph]) => acc + amp * Math.cos(k * a + ph), 0);
    return [Math.cos(a) * r, Math.sin(a) * r] as [number, number];
  });
  const sx = Math.max(...raw.map((p) => Math.abs(p[0])));
  const sz = Math.max(...raw.map((p) => Math.abs(p[1])));
  return raw.map(([x, z]) => [
    SPILL.cx + ((SPILL.ax * x) / sx) * 0.97,
    SPILL.cz + ((SPILL.az * z) / sz) * 0.97,
  ]);
}

/**
 * Dried orange juice round the puddle: a tacky halo just outside its edge (the outline above,
 * pushed out), splash drops thrown outward (a dark, sticky rim each), and two scuffs where a
 * sock skated out of it toward the door (+x). The decal is centred on the spill, so texture x
 * is game x and texture y is game z (a top's "up" is -z); one game meter is 25 mm.
 */
function juiceDrips(w: number, h: number, px: Px): string {
  const rand = rng(1143);
  const toMm = ([gx, gz]: [number, number]): [number, number] => [
    w / 2 + (gx - SPILL.cx) * 25,
    h / 2 + (gz - SPILL.cz) * 25,
  ];
  const outline = puddleOutline();
  const ring = (grow: number): string =>
    'M' +
    outline
      .map(([gx, gz]) => {
        const [x, y] = toMm([SPILL.cx + (gx - SPILL.cx) * grow, SPILL.cz + (gz - SPILL.cz) * grow]);
        return `${r2(x)},${r2(y)}`;
      })
      .join(' L') +
    ' Z';
  const out: string[] = [
    `<path d="${ring(1.06)}" fill="none" stroke="#c9861c" stroke-width="30" stroke-linejoin="round" opacity="0.2"/>`,
    `<path d="${ring(1.015)}" fill="none" stroke="#9a5a0c" stroke-width="3" stroke-linejoin="round" opacity="0.28"/>`,
  ];
  for (let i = 0; i < 110; i++) {
    const [gx, gz] = outline[Math.floor(rand() * outline.length)]!;
    const d = 1.04 + rand() * rand() * 0.3;
    const [x, y] = toMm([SPILL.cx + (gx - SPILL.cx) * d, SPILL.cz + (gz - SPILL.cz) * d]);
    if (x < 8 || y < 8 || x > w - 8 || y > h - 8) continue;
    const r = 1.2 + rand() * rand() * 9;
    const stretch = 1 + rand() * 1.2;
    const rot = (Math.atan2(y - h / 2, x - w / 2) * 180) / Math.PI;
    out.push(
      `<g transform="rotate(${r2(rot)} ${r2(x)} ${r2(y)})">${blob(x, y, r * stretch, r, 0.25, 9, rand, '#e09424', 'opacity="0.7"')}${blob(x, y, r * stretch, r, 0.2, 9, rand, 'none', 'stroke="#8a4d08" stroke-width="0.5" opacity="0.6"')}</g>`,
    );
  }
  // Sock scuffs leaving the puddle's east edge toward the door, smeared and fading.
  const east = Math.max(...outline.map((p) => toMm(p)[0]));
  for (const [y0, len] of [
    [h / 2 + 40, 150],
    [h / 2 + 110, 110],
  ] as const) {
    for (let k = 0; k < 9; k++) {
      const yy = y0 + (k - 4) * 3.5;
      out.push(
        `<path d="M${r2(east - 30)},${r2(yy)} q${r2(len * 0.5)},${r2((rand() - 0.5) * 6)} ${r2(len * (0.7 + rand() * 0.3))},${r2((rand() - 0.5) * 8)}" fill="none" stroke="#c07a14" stroke-width="${r2(0.8 + rand() * 1.6)}" stroke-linecap="round" opacity="${r2(0.18 + rand() * 0.2)}"/>`,
      );
    }
  }
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1143, 0.05, 0.4, 0.15)}</defs><g filter="url(#g)">${out.join('\n')}</g>`,
  );
}

/**
 * Burnt-on enamel round a drip pan: a browned halo darkest at the pan's chrome rim and fading out,
 * baked-on boil-over spots, and the clean pan itself left transparent (radius `PAN_R`).
 */
const SCORCH_PAN_R = 107; // mm, the drip pan's rim (stove.py: pan 4.22 game m = 105 mm)
function scorchRing(w: number, h: number, px: Px): string {
  const rand = rng(1144);
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) / 2;
  const t0 = SCORCH_PAN_R / R;
  const spots: string[] = [];
  for (let i = 0; i < 34; i++) {
    const a = rand() * Math.PI * 2;
    const d = SCORCH_PAN_R + 2 + rand() * rand() * 34;
    const r = 0.8 + rand() * 3.2;
    spots.push(
      blob(
        cx + Math.cos(a) * d,
        cy + Math.sin(a) * d,
        r * 1.4,
        r,
        0.3,
        8,
        rand,
        i % 3 ? '#4a2a10' : '#2a1608',
        `opacity="${r2(0.4 + rand() * 0.4)}"`,
      ),
    );
  }
  // One boil-over tongue running out toward the front (down in the texture).
  spots.push(
    blob(cx + 12, cy + SCORCH_PAN_R + 14, 9, 16, 0.3, 10, rand, '#5a3410', 'opacity="0.45"'),
  );
  return doc(
    w,
    h,
    px,
    `<defs>
<radialGradient id="s" cx="50%" cy="50%" r="50%">
  <stop offset="0" stop-color="#3a220e" stop-opacity="0"/>
  <stop offset="${r2(t0 - 0.005)}" stop-color="#3a220e" stop-opacity="0"/>
  <stop offset="${r2(t0)}" stop-color="#2e1a0a" stop-opacity="0.85"/>
  <stop offset="${r2(t0 + 0.06)}" stop-color="#5a3816" stop-opacity="0.55"/>
  <stop offset="${r2(t0 + 0.16)}" stop-color="#8a6436" stop-opacity="0.22"/>
  <stop offset="1" stop-color="#a88a5a" stop-opacity="0"/>
</radialGradient>
${grungeFilter('g', 1144, 0.08, 0.3, 0.1)}
<clipPath id="out"><path d="M0,0 H${r2(w)} V${r2(h)} H0 Z M${r2(cx + SCORCH_PAN_R)},${r2(cy)} A${SCORCH_PAN_R},${SCORCH_PAN_R} 0 1 0 ${r2(cx - SCORCH_PAN_R)},${r2(cy)} A${SCORCH_PAN_R},${SCORCH_PAN_R} 0 1 0 ${r2(cx + SCORCH_PAN_R)},${r2(cy)} Z" clip-rule="evenodd"/></clipPath>
</defs>
<g clip-path="url(#out)"><g filter="url(#g)">
${ellipse(cx, cy, R, R, 'url(#s)')}
${spots.join('\n')}
</g></g>`,
  );
}

/**
 * Skin oil on brushed steel reads as a pale haze (it kills the brushing's sheen), not as ink:
 * a light warm grey, blurred, the ridges barely there.
 */
const GREASE = '#d4d0c6';

/** One greasy print: ridges inside an oval, a faint fill; `id` keeps clip ids unique. */
function print(
  id: string,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  rand: () => number,
  o = 1,
): string {
  const ridges: string[] = [];
  const loopX = (rand() - 0.5) * rx * 0.4;
  for (let k = 1; k <= 13; k++) {
    const f = k / 13;
    ridges.push(
      ellipse(
        cx + loopX * (1 - f),
        cy + f * ry * 0.18,
        rx * f,
        ry * f,
        'none',
        `stroke="${GREASE}" stroke-width="${r2(0.22 + rand() * 0.06)}" opacity="0.55"`,
      ),
    );
  }
  return `<g transform="rotate(${r2(rot)} ${r2(cx)} ${r2(cy)})" opacity="${r2(o)}">
  <clipPath id="${id}">${ellipse(cx, cy, rx, ry, '#000')}</clipPath>
  <g clip-path="url(#${id})">${ellipse(cx, cy, rx, ry, GREASE, 'opacity="0.35"')}${ridges.join('')}</g>
</g>`;
}

/**
 * Hands on brushed steel round a handle: four fingertips and a thumb where the door is pulled,
 * a smeared palm print and two small (child's) prints lower down, faint, with a wipe through them.
 */
function fridgePrints(w: number, h: number, px: Px): string {
  const rand = rng(1145);
  const out: string[] = [];
  // Four fingertips in an arc on the right (toward the handle) and the thumb opposite.
  const tips: [number, number, number][] = [
    [w * 0.78, h * 0.26, -12],
    [w * 0.82, h * 0.36, -4],
    [w * 0.81, h * 0.46, 6],
    [w * 0.76, h * 0.55, 16],
  ];
  tips.forEach(([x, y, r], i) => out.push(print(`t${i}`, x, y, 7.5, 10, r + 80, rand, 0.9)));
  out.push(print('th', w * 0.52, h * 0.42, 9, 12.5, 30, rand, 0.75));
  // Palm smear.
  out.push(blob(w * 0.5, h * 0.62, 26, 36, 0.3, 11, rand, GREASE, 'opacity="0.16"'));
  // A child's two small prints, low.
  out.push(
    print('c0', w * 0.3, h * 0.86, 4.8, 6.2, -20, rand, 0.8),
    print('c1', w * 0.38, h * 0.9, 4.6, 6, 8, rand, 0.7),
  );
  // A dry wipe: streaks across the lot.
  for (let k = 0; k < 10; k++) {
    const y = h * 0.2 + k * 7;
    out.push(
      `<path d="M${r2(w * 0.1)},${r2(y)} q${r2(w * 0.4)},${r2(-6 + rand() * 12)} ${r2(w * 0.8)},${r2(-4 + rand() * 8)}" fill="none" stroke="${GREASE}" stroke-width="${r2(1.2 + rand() * 2)}" opacity="${r2(0.06 + rand() * 0.06)}"/>`,
    );
  }
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1145, 0.3, 0.7, 0.15)}</defs><g filter="url(#g)" opacity="0.7">${out.join('\n')}</g>`,
  );
}

// ---------------------------------------------------------------------------
// Labels and print
// ---------------------------------------------------------------------------

/** "Honey Hoops" by Meadowfield: the cereal box's whole front panel, 195 x 245 mm. */
function cerealLabel(w: number, h: number, px: Px): string {
  const rand = rng(1146);
  const loops: string[] = [];
  // The bowl's heap of loops: tori seen at an angle, honey brown with a lighter hole rim.
  const bx = w * 0.5;
  const by = h * 0.64;
  for (let i = 0; i < 70; i++) {
    const a = rand() * Math.PI;
    const d = Math.sqrt(rand());
    const x = bx + Math.cos(a) * d * 72 * (rand() < 0.5 ? -1 : 1);
    const y = by - Math.sin(a) * d * 22 - rand() * 6;
    const r = 6 + rand() * 1.5;
    const rot = rand() * 180;
    loops.push(
      `<g transform="rotate(${r2(rot)} ${r2(x)} ${r2(y)})">${ellipse(x, y, r, r * 0.62, '#c9782a', 'stroke="#8a4c16" stroke-width="0.5"')}${ellipse(x, y, r * 0.38, r * 0.22, '#f4d79a')}</g>`,
    );
  }
  // A couple of drops of milk splash.
  const splash = [0, 1, 2, 3, 4]
    .map((k) =>
      ellipse(
        bx - 60 + k * 30 + rand() * 6,
        by - 18 - rand() * 8,
        2.5 + rand() * 2,
        3.5 + rand() * 2,
        '#fffdf6',
      ),
    )
    .join('');
  const bee = (x: number, y: number): string =>
    `${ellipse(x - 5, y - 9, 6, 4, '#e8f2ff', 'opacity="0.9" stroke="#2a2a2a" stroke-width="0.6"')}${ellipse(x + 5, y - 9, 6, 4, '#e8f2ff', 'opacity="0.9" stroke="#2a2a2a" stroke-width="0.6"')}
${ellipse(x, y, 11, 8, '#f6c416', 'stroke="#2a2a2a" stroke-width="0.8"')}
${rect(x - 3.5, y - 7.7, 2.6, 15.4, '#2a2a2a')}${rect(x + 2, y - 7.4, 2.6, 14.8, '#2a2a2a')}
${ellipse(x + 9, y - 1.5, 1.2, 1.2, '#2a2a2a')}<path d="M${r2(x + 6)},${r2(y + 3)} q3,2 5,-1" fill="none" stroke="#2a2a2a" stroke-width="0.7"/>`;
  return doc(
    w,
    h,
    px,
    `<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#ffb21e"/><stop offset="0.55" stop-color="#f58a12"/><stop offset="1" stop-color="#e2611a"/>
</linearGradient>
<radialGradient id="sun" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff3b0" stop-opacity="0.95"/><stop offset="1" stop-color="#fff3b0" stop-opacity="0"/></radialGradient>
</defs>
${rect(0, 0, w, h, 'url(#bg)')}
${ellipse(w * 0.5, h * 0.58, 110, 90, 'url(#sun)')}
${rect(0, 0, w, 30, '#1d5a3a')}
${text(w / 2, 20, 'Meadowfield', { size: 15, weight: 700, fill: '#fff6d8', anchor: 'middle', italic: true })}
${text(w / 2, 66, 'HONEY', { size: 34, weight: 800, fill: '#7a2a08', anchor: 'middle', spacing: 1 })}
${text(w / 2, 64.5, 'HONEY', { size: 34, weight: 800, fill: '#fff4cf', anchor: 'middle', spacing: 1 })}
${text(w / 2, 102, 'HOOPS', { size: 38, weight: 800, fill: '#7a2a08', anchor: 'middle', spacing: 1 })}
${text(w / 2, 100.5, 'HOOPS', { size: 38, weight: 800, fill: '#fff4cf', anchor: 'middle', spacing: 1 })}
${text(w / 2, 116, 'toasted whole grain oat hoops with real honey', { size: 6.2, fill: '#3a1a06', anchor: 'middle', italic: true })}
${bee(w * 0.84, 132)}
<path d="M${r2(bx - 80)},${r2(by - 4)} Q${r2(bx)},${r2(by + 8)} ${r2(bx + 80)},${r2(by - 4)} L${r2(bx + 66)},${r2(by + 46)} Q${r2(bx)},${r2(by + 62)} ${r2(bx - 66)},${r2(by + 46)} Z" fill="#2f6fb5" stroke="#1d4a80" stroke-width="1"/>
<path d="M${r2(bx - 66)},${r2(by + 18)} Q${r2(bx)},${r2(by + 32)} ${r2(bx + 66)},${r2(by + 18)}" fill="none" stroke="#ffffff" stroke-width="2.4" opacity="0.8"/>
${ellipse(bx, by - 4, 80, 12, '#fbf6ea')}
${loops.join('\n')}
${splash}
<g transform="rotate(-12 ${r2(w * 0.18)} ${r2(h * 0.53)})">${ellipse(w * 0.18, h * 0.53, 20, 20, '#1d5a3a', 'stroke="#fff6d8" stroke-width="1.6"')}
${text(w * 0.18, h * 0.53 - 4, 'WHOLE', { size: 7, weight: 700, fill: '#fff6d8', anchor: 'middle' })}
${text(w * 0.18, h * 0.53 + 5, 'GRAIN', { size: 7, weight: 700, fill: '#fff6d8', anchor: 'middle' })}
${text(w * 0.18, h * 0.53 + 13, '16g', { size: 6, weight: 400, fill: '#fff6d8', anchor: 'middle' })}</g>
${rect(0, h - 22, w, 22, '#1d5a3a')}
${text(10, h - 8, 'NET WT 12 OZ (340 g)', { size: 7.5, weight: 700, fill: '#fff6d8', family: FONT_CONDENSED })}
${finePrint(w - 70, h - 15, 60, 2, 3.2, '#cfe3d4', 1146)}
${rect(w - 40, h - 60, 32, 32, '#ffffff', { rx: 3, opacity: 0.92 })}
${text(w - 24, h - 46, '110', { size: 11, weight: 800, fill: '#2a2a2a', anchor: 'middle' })}
${text(w - 24, h - 38, 'CALORIES', { size: 4.6, weight: 700, fill: '#2a2a2a', anchor: 'middle' })}
${text(w - 24, h - 32, 'per cup', { size: 4.4, fill: '#2a2a2a', anchor: 'middle' })}`,
  );
}

/** Millbrook Farms all-purpose flour: the paper bag's printed face, 110 x 75 mm. */
function flourLabel(w: number, h: number, px: Px): string {
  const sheaf: string[] = [];
  const sx = w * 0.85;
  const sy = h * 0.78;
  for (let k = -3; k <= 3; k++) {
    const a = (k * 7 * Math.PI) / 180;
    const tx = sx + Math.sin(a) * 34;
    const ty = sy - Math.cos(a) * 34;
    sheaf.push(
      `<path d="M${r2(sx)},${r2(sy)} L${r2(tx)},${r2(ty)}" stroke="#b07a2a" stroke-width="0.9"/>`,
    );
    for (let g = 0; g < 6; g++) {
      const f = 0.62 + g * 0.065;
      const gx = sx + Math.sin(a) * 34 * f;
      const gy = sy - Math.cos(a) * 34 * f;
      for (const side of [-1, 1]) {
        sheaf.push(
          `<g transform="rotate(${r2((a * 180) / Math.PI + side * 28)} ${r2(gx)} ${r2(gy)})">${ellipse(gx, gy, 1.2, 2.6, '#d9a441', 'stroke="#9a6a22" stroke-width="0.3"')}</g>`,
        );
      }
    }
  }
  sheaf.push(rect(sx - 5, sy - 10, 10, 3, '#3060a8', { rx: 1 }));
  return doc(
    w,
    h,
    px,
    `<defs>${grungeFilter('g', 1147, 0.05, 0.08, 0.02)}</defs>
<g filter="url(#g)">
${rect(0, 0, w, h, '#f7f3ea', { rx: 4 })}
${rect(0, 0, w, 15, '#2f5ea6', { rx: 4 })}${rect(0, 9, w, 6, '#2f5ea6')}
${text(6, 11, 'MILLBROOK FARMS', { size: 8.2, weight: 700, fill: '#ffffff', spacing: 0.6 })}
${text(6, 30, 'ALL-PURPOSE', { size: 8.6, weight: 800, fill: '#b5231e' })}
${text(6, 48, 'FLOUR', { size: 16, weight: 800, fill: '#2a2a2a', spacing: 0.5 })}
${text(6, 58, 'enriched · bleached · pre-sifted', { size: 3.6, fill: '#444', italic: true })}
${rect(0, h - 12, w, 12, '#b5231e')}
${text(6, h - 3.6, '5 LB (2.26 kg)', { size: 6, weight: 700, fill: '#ffffff' })}
${finePrint(w * 0.5, h - 9, w * 0.2, 2, 2, '#f3c7c4', 1147)}
${sheaf.join('\n')}
</g>`,
  );
}

/** A fridge magnet's printed face: a rounded tile (transparent corners clear the magnet's own rounding). */
function magnetTile(w: number, h: number, fill: string, body: string, stroke = '#ffffff'): string {
  const r = Math.min(w, h) * 0.2;
  return `${rect(3, 3, w - 6, h - 6, fill, { rx: r })}
${rect(7, 7, w - 14, h - 14, 'none', { rx: r * 0.8, stroke, strokeWidth: 1.6 })}
${body}`;
}

/** Tony's Pizzeria: a delivery magnet, the slice and the number. 170 x 260 mm (up is the door). */
function pizzaMagnet(w: number, h: number, px: Px): string {
  const checks: string[] = [];
  const cs = 11;
  for (let i = 0; i * cs < w - 14; i++) {
    for (let j = 0; j < 2; j++) {
      if ((i + j) % 2 === 0) checks.push(rect(8 + i * cs, 22 + j * cs, cs, cs, '#c8201c'));
    }
  }
  const sx = w / 2;
  const sy = h * 0.36;
  const slice = `<path d="M${r2(sx - 48)},${r2(sy - 30)} Q${r2(sx)},${r2(sy - 46)} ${r2(sx + 48)},${r2(sy - 30)} L${r2(sx)},${r2(sy + 52)} Z" fill="#f2c14e" stroke="#9a5a16" stroke-width="2"/>
<path d="M${r2(sx - 50)},${r2(sy - 30)} Q${r2(sx)},${r2(sy - 48)} ${r2(sx + 50)},${r2(sy - 30)} L${r2(sx + 46)},${r2(sy - 22)} Q${r2(sx)},${r2(sy - 38)} ${r2(sx - 46)},${r2(sy - 22)} Z" fill="#c98632"/>
${[
  [-22, -12],
  [16, -16],
  [-4, 8],
  [10, 30],
  [-14, 22],
]
  .map(([dx, dy]) =>
    ellipse(sx + dx!, sy + dy!, 8, 8, '#b0281c', 'stroke="#7a1810" stroke-width="0.8"'),
  )
  .join('')}
<path d="M${r2(sx + 3)},${r2(sy + 44)} q-3,8 2,13 q3,4 -1,8" fill="none" stroke="#f2c14e" stroke-width="3" stroke-linecap="round"/>`;
  return doc(
    w,
    h,
    px,
    magnetTile(
      w,
      h,
      '#fbf4e4',
      `<clipPath id="top"><rect x="8" y="8" width="${r2(w - 16)}" height="44" rx="${r2(Math.min(w, h) * 0.16)}"/></clipPath>
<g clip-path="url(#top)">${rect(8, 8, w - 16, 44, '#ffffff')}${checks.join('')}${rect(8, 8, w - 16, 14, '#c8201c')}</g>
${slice}
${text(w / 2, h * 0.73, "TONY'S", { size: 30, weight: 800, fill: '#c8201c', anchor: 'middle', spacing: 1 })}
${text(w / 2, h * 0.73 + 15, 'PIZZERIA', { size: 13, weight: 700, fill: '#1f6b34', anchor: 'middle', spacing: 3 })}
${rect(18, h * 0.73 + 22, w - 36, 22, '#1f6b34', { rx: 4 })}
${text(w / 2, h * 0.73 + 38, '555-0142', { size: 15, weight: 800, fill: '#ffffff', anchor: 'middle', spacing: 1 })}
${text(w / 2, h - 20, 'WE DELIVER · OPEN LATE', { size: 7.5, weight: 700, fill: '#c8201c', anchor: 'middle' })}`,
      '#c8201c',
    ),
  );
}

/** Maple Street Animal Clinic: a vet's reminder magnet with a paw. 190 x 170 mm. */
function vetMagnet(w: number, h: number, px: Px): string {
  const pawX = w * 0.24;
  const pawY = h * 0.42;
  const paw = `${blob(pawX, pawY + 8, 15, 12, 0.08, 10, rng(1148), '#ffffff')}
${ellipse(pawX - 15, pawY - 8, 5.5, 7, '#ffffff')}${ellipse(pawX - 5, pawY - 16, 5.5, 7.5, '#ffffff')}
${ellipse(pawX + 6, pawY - 16, 5.5, 7.5, '#ffffff')}${ellipse(pawX + 16, pawY - 7, 5.5, 7, '#ffffff')}`;
  return doc(
    w,
    h,
    px,
    magnetTile(
      w,
      h,
      '#2a73b8',
      `${ellipse(pawX, pawY, 34, 34, '#1d5590')}
${paw}
${text(w * 0.47, h * 0.32, 'MAPLE ST.', { size: 15, weight: 800, fill: '#ffffff' })}
${text(w * 0.47, h * 0.32 + 15, 'ANIMAL', { size: 13, weight: 700, fill: '#cfe6ff' })}
${text(w * 0.47, h * 0.32 + 29, 'CLINIC', { size: 13, weight: 700, fill: '#cfe6ff' })}
${rect(14, h * 0.66, w - 28, 24, '#ffffff', { rx: 5 })}
${text(w / 2, h * 0.66 + 17, '555-0177', { size: 16, weight: 800, fill: '#1d5590', anchor: 'middle', spacing: 1 })}
${text(w / 2, h - 18, 'Next check-up: ________', { size: 7.5, fill: '#ffffff', anchor: 'middle', italic: true })}`,
    ),
  );
}

/** A lemon with a face: "squeeze the day". 170 x 170 mm. */
function lemonMagnet(w: number, h: number, px: Px): string {
  const cx = w / 2;
  const cy = h * 0.42;
  return doc(
    w,
    h,
    px,
    magnetTile(
      w,
      h,
      '#ffe14a',
      `${ellipse(cx, cy, 52, 38, '#f7c81a', 'stroke="#b98a0a" stroke-width="2"')}
${ellipse(cx - 56, cy, 7, 5, '#f7c81a', 'stroke="#b98a0a" stroke-width="1.6"')}${ellipse(cx + 56, cy, 7, 5, '#f7c81a', 'stroke="#b98a0a" stroke-width="1.6"')}
<path d="M${r2(cx + 6)},${r2(cy - 38)} q10,-16 26,-14 q-8,14 -26,14 Z" fill="#4c9a2a" stroke="#2f6a18" stroke-width="1"/>
${ellipse(cx - 16, cy - 6, 4.5, 6, '#2a2a2a')}${ellipse(cx + 16, cy - 6, 4.5, 6, '#2a2a2a')}
${ellipse(cx - 14.5, cy - 8, 1.4, 1.8, '#ffffff')}${ellipse(cx + 17.5, cy - 8, 1.4, 1.8, '#ffffff')}
<path d="M${r2(cx - 14)},${r2(cy + 10)} q14,14 28,0" fill="none" stroke="#2a2a2a" stroke-width="2.6" stroke-linecap="round"/>
${ellipse(cx - 28, cy + 6, 6, 3.5, '#f08a4a', 'opacity="0.6"')}${ellipse(cx + 28, cy + 6, 6, 3.5, '#f08a4a', 'opacity="0.6"')}
${text(cx, h * 0.8, 'SQUEEZE', { size: 17, weight: 800, fill: '#2f6a18', anchor: 'middle', spacing: 1 })}
${text(cx, h * 0.8 + 15, 'THE DAY!', { size: 13, weight: 700, fill: '#2f6a18', anchor: 'middle', spacing: 2 })}`,
      '#ffffff',
    ),
  );
}

// ---------------------------------------------------------------------------
// The list (game-meter placements; 1 game meter = 25 mm)
// ---------------------------------------------------------------------------

/** The grout bed's top (`shell:floor`), 0.3 game meters under the tile tops. */
const GROUT_TOP = -0.3;
const COUNTER_TOP = 36;
/** The fridge's open door's outer skin (x 48, facing the room's west) and the freezer door's front. */
const FRIDGE_DOOR_X = 48;
const FREEZER_FRONT_Z = -42;

export const DECALS: DecalSpec[] = [
  {
    name: 'wear-grout-stain',
    kind: 'wear',
    size: [0.8, 0.8],
    pixels: [512, 512],
    roughness: 0.9,
    svg: groutStain,
    // Where feet stand and things drip: in front of the sink, the stove, the fridge door and
    // the dog bowl. Seen only through the grout lines.
    placements: [
      { target: 'shell:floor', face: '+y', at: [-34, GROUT_TOP, -36] },
      { target: 'shell:floor', face: '+y', at: [29, GROUT_TOP, -34], rotate: 70, scale: 0.9 },
      { target: 'shell:floor', face: '+y', at: [40, GROUT_TOP, -22], rotate: 150, scale: 0.8 },
      { target: 'shell:floor', face: '+y', at: [66, GROUT_TOP, 48], rotate: 30, scale: 0.85 },
    ],
  },
  {
    name: 'wear-water-marks',
    kind: 'wear',
    size: [0.4, 0.14],
    pixels: [1024, 512],
    roughness: 0.35,
    svg: waterMarks,
    // On the granite in front of the cutting board, by the basin's right rim; in front of the
    // drying rack's drip tray; and along the sill under the window.
    placements: [
      { target: 'cabinets:counterTop', face: '+y', at: [-17, COUNTER_TOP, -48.9] },
      {
        target: 'cabinets:counterTop',
        face: '+y',
        at: [-50, COUNTER_TOP, -47.6],
        rotate: 180,
        scale: 0.55,
      },
      { target: 'shell:sill', face: '+y', at: [-30, 46, -68], rotate: 180, scale: 0.6 },
    ],
  },
  {
    name: 'wear-juice-drips',
    kind: 'wear',
    size: [0.9, 0.7],
    pixels: [1024, 1024],
    roughness: 0.25,
    svg: juiceDrips,
    // Centred on the puddle (floor_props.py `juice`, x 21..49, z 45..65), unturned, so the
    // halo follows its outline; the sock scuffs run toward the door (+x).
    placements: [{ target: 'shell:tiles', face: '+y', at: [SPILL.cx, 0, SPILL.cz] }],
  },
  {
    name: 'wear-scorch-ring',
    kind: 'wear',
    size: [0.3, 0.3],
    pixels: [1024, 1024],
    roughness: 0.55,
    svg: scorchRing,
    // The cooktop is cut out under each drip pan and ends 78 mm behind the burner's centre:
    // about 40 % of the rays hit; the rest fall in the pan (transparent) or the backguard.
    minHitShare: 0.3,
    // The two back burners, the ones the schedule keeps hot (stove.py `burnerBackLeft/Right`).
    placements: [
      { target: 'stove:cooktop', face: '+y', at: [21.27, 36, -64.08] },
      { target: 'stove:cooktop', face: '+y', at: [36.27, 36, -64.08], rotate: 140 },
    ],
  },
  {
    name: 'wear-fridge-prints',
    kind: 'wear',
    size: [0.2, 0.3],
    pixels: [1024, 1024],
    roughness: 0.3,
    svg: fridgePrints,
    // The open door's skin beside its handle (z -16.4): the door faces -x, so the texture's
    // right is game +z, the handle side, where the fingertips are. And the freezer door by its
    // free edge, turned so the fingers point along the door.
    placements: [
      { target: 'fridge:door', face: '-x', at: [FRIDGE_DOOR_X, 30, -21.5] },
      { target: 'fridge:freezerDoor', face: '+z', at: [74, 61, FREEZER_FRONT_Z], rotate: -90 },
    ],
  },
  {
    name: 'label-cereal',
    kind: 'label',
    size: [0.195, 0.245],
    pixels: [1024, 1024],
    roughness: 0.45,
    svg: cerealLabel,
    // The box's front panel on top of the fridge, facing the room.
    placements: [{ target: 'fridge:cereal', face: '+z', at: [74, 77, -66.2] }],
  },
  {
    name: 'label-flour',
    kind: 'label',
    size: [0.11, 0.075],
    pixels: [1024, 512],
    roughness: 0.75,
    svg: flourLabel,
    // The slumped bag's top; its open end is toward +x, so the print's "up" points there.
    placements: [
      { target: 'counter_props:flourBag', face: '+y', at: [-50.1, 0.2, -3], rotate: -90 },
    ],
  },
  {
    name: 'print-magnet-pizza',
    kind: 'print',
    size: [0.17, 0.26],
    pixels: [1024, 1024],
    roughness: 0.35,
    svg: pizzaMagnet,
    // The big magnet's top (8 x 12 game m), standing out from the freezer door; it reads for
    // someone in front of it (the print's up is the door, game -z).
    placements: [{ target: 'fridge:magnet1', face: '+y', at: [58, 62, -36.3] }],
  },
  {
    name: 'print-magnet-vet',
    kind: 'print',
    size: [0.19, 0.17],
    pixels: [1024, 1024],
    roughness: 0.35,
    svg: vetMagnet,
    // The blue magnet on the fridge's west side; read from the west, up toward the fridge (+x).
    placements: [{ target: 'fridge:sideMagnetA', face: '+y', at: [48.3, 63, -52.5], rotate: -90 }],
  },
  {
    name: 'print-magnet-lemon',
    kind: 'print',
    size: [0.17, 0.17],
    pixels: [1024, 1024],
    roughness: 0.35,
    svg: lemonMagnet,
    placements: [{ target: 'fridge:sideMagnetB', face: '+y', at: [48.3, 53, -46], rotate: -90 }],
  },
];
