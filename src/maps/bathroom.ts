/**
 * Bathroom: the fifth map, grey-boxed (docs/DESIGN.md §7.4, P125).
 *
 * Real room 2.5 × 2.0 × 2.4 m at S = 40 → 100 × 80 × 96 m. Meters, +Y up,
 * tile top at y = 0, origin at the room's center. The long axis runs along
 * X; the tub wall is at z = −40 and the door wall at z = +40. The planner's
 * size is kept: a 2.5 × 2 m bathroom is small, and the tub,
 * the toilet and the vanity leave a 50 × 50 m tile floor in the middle with
 * the towel, the mat and the scale on it, which is what a three-bot match
 * wants (the home theater's 180 × 140 m ran a third slower than the laundry).
 *
 * Layout (top-down):
 *
 *   back wall z = −40 ───────────────────────────────────────────────────────
 *     window sill x −48..−24 (52)        tank x 23..45 z −40..−32 (30): Redeemer
 *     corner caddy A (44) · B (36) · C (28) in the back-left corner above the tub
 *     TUB x −50..8, z −40..−12: rim 20, floor 8, drain (−42, −26), duck (12) at x 1..5
 *       tray x −42..−32 across the tub (20.4)   towel x −14..−2 over the near rim
 *     spout on the left wall (29)        bowl x 25..43 z −34..−10, seat ring 17, lid up
 *     pad: shampoo bottle (z −8..−6)     toilet caddy x 13..25 (7.2)  roll (28.2) on the
 *     towel rack bar x −47..−45, z −2..22 (44.4)      right wall z −30, runway down
 *     hamper x −50..−36 z 22..36 (24), stacks (36, 30)  the right wall to z 5.8
 *       robe off its east side → floor    mat x −2..22   paper lumps x 38..44
 *     door x −28..4                       stool · drawers (29.6, 20.6) · vanity
 *     pad: lotion bottle x 16.5..26 z 35..37  counter x 27..50 z 11..40 (32), basin,
 *                                           tap, overflow; mirror and light bar
 *   front wall z = +40 ──────────────────────────────────────────────────────
 *
 * Conventions (shared with `src/sim/physics/shapes.ts` and the scene view):
 * boxes use full extents, cylinders stand on Y with `size.x` the diameter,
 * ramps climb toward local +Z, `yaw` rotates about +Y (positive turns +X
 * toward −Z). Poses face −Z at yaw 0, so yaw −π/2 faces +X and yaw π faces +Z;
 * positive pitch looks up. Spawn positions are feet-on-surface.
 *
 * Vertical traversal with the §4 movement numbers (jump 1.2 m, double jump
 * 2.4 m, dodge 12 m/s + 3.2 m/s up, 19 m/s² gravity, 0.45 m steps, 46°
 * walkable): the plain-walk ways up are three 40° fabric ramps (the bath
 * towel over the tub's side, in and out; the toilet paper unrolled from its
 * holder down the right wall; a robe slid off the hamper) and the bathroom's
 * pads are squeeze bottles: a shampoo and a lotion bottle lying on the floor
 * whose pumps throw you onto the towel rack and the vanity counter, and
 * the rubber duck in the tub, whose squeak throws you from the sunken arena
 * up to the window sill. The Redeemer on the toilet tank is reached from the
 * top of the paper roll by one double jump (1.8 m up, 6 m across; a plain
 * jump falls short), or with the translocator. Drops over ~10.5 m deal fall
 * damage and over ~32 m are lethal, so every tall surface has a chain of
 * drops of 10 m or less back to the tile (`exitLinks`); landings start flush
 * under the edge they are reached from and run on 6–9 m, or end at a wall
 * (P117 lesson), and pad launches are computed from
 * `DEFAULT_MOVEMENT.gravity` so each apex lands where the comments say.
 *
 * The tub cycle (§7.4 "fills and drains every 60 s", P98 schedules): the
 * water volume is on for the first 36 s of every minute; from 30 s to 40 s
 * the drain is open: a kill volume over the drain hole ("drained") and four
 * suction push volumes over the deep half of the tub floor, each pushing
 * toward the drain harder than ground friction holds (66 m/s² against 58.7),
 * so whoever is still in the deep end when the water goes down the drain goes
 * with it. The shallow end and the towel ramp are outside the suction.
 *
 * The shower curtain (§7.4: translucent, blocks sight and not shots) is
 * render-only and has no brush; only its rod is built. Props keep collision
 * `none` (docs/ART.md §1): every walkable surface here is a brush.
 *
 * Routes (verified by simulation in `src/demos/bathroom-layout/routes.ts`):
 *  R1 floor → the bath towel over the tub's near side (40°) → the rim (20)
 *     → down the towel's inner half → the tub floor (8): the Super Shield in
 *     the deep end by the drain, the mines at the shallow end.
 *  R2 rim → drop onto the rubber duck (12) → its squeak throws you 40 m up
 *     onto the window sill (52): the Shock Rifle.
 *  R3 the way down from the sill: off its west end onto the corner caddy's
 *     top shelf (44), off that onto the soap shelf (36), back onto the
 *     caddy's lower shelf (28), onto the bath tray across the tub (20.4), a
 *     step off the rim. Nothing over 8 m.
 *  R4 floor → the toilet paper runway up the right wall (40°, 4.4 m wide,
 *     the bowl as cover) → the roll on its holder (28.2) → a double jump
 *     onto the tank top (30): the Redeemer.
 *  R5 runway → jump onto the seat ring (17): the Scoped Shock over the bowl;
 *     down onto the toilet caddy (7.2) and the floor.
 *  R6 floor → the lotion bottle's pump → the vanity counter (32): the Sniper
 *     and the running tap; down over the open top drawer (29.6), the bottom
 *     drawer (20.6) and the two-step stool (11, 5.5).
 *  R7 floor → the shampoo bottle's pump (between the tub and the rack) → the
 *     towel rack (44.4): the Rocket Launcher on the towel's fold; down onto the
 *     folded towels stacked on the hamper (36, 30), its lid (24) and the robe
 *     slid off its side to the floor.
 *  R8 floor → the robe up to the hamper lid: the shield pack.
 *  R9 translocator: the roll → the tank; the floor → the seat ring; the tray
 *     → the soap shelf → the caddy → the sill (the caddy stair climbed).
 *  H1 The bowl inside the seat ring kills ("flushed").
 *  H2 The drain: open 30–40 s into every minute; the suction pulls the deep
 *     end in and the hole kills ("drained").
 *  H3 The tap overflows the basin: the sheet of water across the counter in
 *     front of the basin shoves you off the counter (the top drawer catches
 *     you). The basin is water; a washcloth over its rim is the way out.
 *  H4 The tile at the towel's foot is wet: friction 0.3, you slide.
 *  H5 A plain drop from the sill (52) kills; from the counter or the rack it
 *     only hurts. The caddy stair, the drawers and the stacks are the ways
 *     down.
 */
import { DEFAULT_MOVEMENT } from '../sim/movement/config';
import type {
  Brush,
  CameraDef,
  JumpPadDef,
  MapDef,
  NavLinkDef,
  PickupPlacement,
  Pose,
  ScheduleDef,
  Vec3,
  VolumeDef,
} from '../sim/types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** Box brush from center and full extents. */
function box(material: string, center: Vec3, size: Vec3, yaw?: number): Brush {
  return {
    shape: 'box',
    position: center,
    size,
    material,
    ...(yaw === undefined ? {} : { yaw }),
  };
}

/** Box brush from axis-aligned min/max corners. */
function span(material: string, min: Vec3, max: Vec3): Brush {
  return box(
    material,
    v((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2),
    v(max.x - min.x, max.y - min.y, max.z - min.z),
  );
}

/** Cylinder brush standing on Y: `base` is the center of the bottom face. */
function cyl(material: string, base: Vec3, diameter: number, height: number): Brush {
  return {
    shape: 'cylinder',
    position: v(base.x, base.y + height / 2, base.z),
    size: v(diameter, height, diameter),
    material,
  };
}

/** Ramp brush from the center of its footprint; climbs toward local +Z before `yaw`. */
function ramp(
  material: string,
  footprintCenter: Vec3,
  width: number,
  rise: number,
  run: number,
  yaw = 0,
): Brush {
  return {
    shape: 'ramp',
    position: v(footprintCenter.x, footprintCenter.y + rise / 2, footprintCenter.z),
    size: v(width, rise, run),
    material,
    yaw,
  };
}

/**
 * Four box strips round a rectangular hole: the walls of a basin or a bowl,
 * or a seat ring. `outer` and `hole` are x/z extents; `minY..maxY` the height.
 */
function frame(
  material: string,
  outer: { minX: number; maxX: number; minZ: number; maxZ: number },
  hole: { minX: number; maxX: number; minZ: number; maxZ: number },
  minY: number,
  maxY: number,
): Brush[] {
  return [
    span(material, v(outer.minX, minY, outer.minZ), v(outer.maxX, maxY, hole.minZ)),
    span(material, v(outer.minX, minY, hole.maxZ), v(outer.maxX, maxY, outer.maxZ)),
    span(material, v(outer.minX, minY, hole.minZ), v(hole.minX, maxY, hole.maxZ)),
    span(material, v(hole.maxX, minY, hole.minZ), v(outer.maxX, maxY, hole.maxZ)),
  ];
}

/** Pose at `eye` looking at `target` (same convention as the scene view's debug camera). */
function lookAt(eye: Vec3, target: Vec3): Pose {
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const dz = target.z - eye.z;
  return {
    position: eye,
    yaw: Math.atan2(-dx, -dz),
    pitch: Math.atan2(dy, Math.hypot(dx, dz)),
  };
}

/** Spawn standing at `feet`, facing along `yaw`. */
const spawn = (feet: Vec3, yaw: number): Pose => ({ position: feet, yaw, pitch: 0 });

/** Gravity the pads are tuned against (§4: 19 m/s²). */
const GRAVITY = DEFAULT_MOVEMENT.gravity;

/**
 * Jump pad whose launch is a ballistic arc from `padFeet` to `apexFeet`. The
 * pawn keeps its horizontal speed through the apex, so it lands a little past
 * `apexFeet` on whatever is just below; the apex is placed with that in mind.
 */
function jumpPad(
  padFeet: Vec3,
  apexFeet: Vec3,
  size: Vec3 = v(4, 1, 4),
  schedule?: ScheduleDef,
): JumpPadDef {
  const rise = apexFeet.y - padFeet.y;
  if (!(rise > 0)) throw new Error('jump pad apex must be above the pad');
  const vy = Math.sqrt(2 * GRAVITY * rise);
  const t = vy / GRAVITY;
  return {
    position: v(padFeet.x, padFeet.y + size.y / 2, padFeet.z),
    size,
    launch: v((apexFeet.x - padFeet.x) / t, vy, (apexFeet.z - padFeet.z) / t),
    ...(schedule ? { schedule } : {}),
  };
}

const pick = (
  type: PickupPlacement['type'],
  position: Vec3,
  weapon?: PickupPlacement['weapon'],
): PickupPlacement => (weapon ? { type, weapon, position } : { type, position });

const link = (kind: NavLinkDef['kind'], from: Vec3, to: Vec3): NavLinkDef => ({ from, to, kind });

const deg = (d: number): number => (d * Math.PI) / 180;

/** Every fabric and paper ramp in the room climbs at this angle. */
const RAMP_ANGLE = deg(40);
const rampRun = (rise: number): number => rise / Math.tan(RAMP_ANGLE);

// ---------------------------------------------------------------------------
// Dimensions (meters at S = 40)
// ---------------------------------------------------------------------------

/** Room interior: x ±50, z ±40, y 0..96. */
const ROOM = { hx: 50, hz: 40, height: 96 };
const WALL = 1;
/** Door in the front wall, left of centre. */
const DOOR = { minX: -28, maxX: 4, height: 84 };
/** The frosted window over the tub: its stool (the sill) is a 4 m ledge. */
const WINDOW = { minX: -48, maxX: -24, sillY: 52, topY: 72, depth: 4, sillThick: 1.2 };

/**
 * Alcove bathtub along the back wall: 1.45 × 0.7 × 0.5 m → 58 × 28 × 20 m,
 * 0.06 m walls, a 0.2 m base: the inside floor is at 8 m, 12 m below the
 * rim (a 0.3 m deep bath). The drain is at the left (deep) end under the
 * spout.
 */
const TUB = { minX: -50, maxX: 8, minZ: -40, maxZ: -12, rimY: 20, floorY: 8, wall: 2.4 };
const TUB_IN = {
  minX: TUB.minX + TUB.wall,
  maxX: TUB.maxX - TUB.wall,
  minZ: TUB.minZ + TUB.wall,
  maxZ: TUB.maxZ - TUB.wall,
};
const DRAIN = { x: -42, z: -26, size: 2.4 };
/** The water line, 0.22 m deep. */
const WATER_TOP = 17;
/** The cycle: a minute; the water is up for 36 s; the drain pulls from 30 s to 40 s. */
const TUB_PERIOD = 60;
const WATER_SCHEDULE: ScheduleDef = { period: TUB_PERIOD, active: 36 };
const DRAIN_SCHEDULE: ScheduleDef = { period: TUB_PERIOD, active: 10, phase: 30 };
/** Suction toward the drain, m/s²: more than ground friction (58.7) resists. */
const SUCTION = 66;
/** The suction covers the deep half of the tub floor: x up to here. */
const SUCTION_MAX_X = -20;
/** Rubber duck (0.1 m) at the shallow end, its squeak the pad to the sill. */
const DUCK = { minX: 1, maxX: 5, minZ: TUB_IN.maxZ - 4, maxZ: TUB_IN.maxZ, topY: 12 };
const DUCK_CX = (DUCK.minX + DUCK.maxX) / 2;
const DUCK_CZ = (DUCK.minZ + DUCK.maxZ) / 2;
/** The bath towel over the tub's near side: 0.3 m wide, a 40° ramp both ways. */
const TUB_TOWEL = { minX: -14, maxX: -2 };
const TUB_TOWEL_OUT_RUN = rampRun(TUB.rimY);
const TUB_TOWEL_FOOT_Z = TUB.maxZ + TUB_TOWEL_OUT_RUN;
const TUB_TOWEL_IN_RUN = rampRun(TUB.rimY - TUB.floorY);
const TUB_TOWEL_IN_FOOT_Z = TUB_IN.maxZ - TUB_TOWEL_IN_RUN;
/** Height of the towel's outer half at world z (clamped to the ramp). */
function tubTowelOutY(z: number): number {
  const s = Math.min(Math.max(TUB_TOWEL_FOOT_Z - z, 0), TUB_TOWEL_OUT_RUN);
  return (TUB.rimY * s) / TUB_TOWEL_OUT_RUN;
}
/** The wet tile at the towel's foot. */
const PUDDLE = {
  minX: TUB_TOWEL.minX - 2,
  maxX: TUB_TOWEL.maxX + 2,
  minZ: 12,
  maxZ: 18,
  friction: 0.3,
};
/** A bath tray (a board across the rims, 0.25 × 0.01 m: a step up) at the deep end. */
const TRAY = { minX: -42, maxX: -32, thick: 0.4 };
const TRAY_TOP = TUB.rimY + TRAY.thick;
/** Spout on the left wall over the deep end, 0.2 m out. */
const SPOUT = { minY: 26, topY: 29, minZ: -28, maxZ: -24, length: 8 };
/** Shower arm and head above it (cosmetic; the head is too small to stand on). */
const SHOWER = { armY: 74, headY: 72, headDiameter: 2.4, x: -44, z: -26 };
/** Curtain rod along the tub's open side; the curtain itself is render-only. */
const ROD = { y: 78, diameter: 0.6 };
/**
 * The way down from the sill, alternating walls so every landing is under the
 * edge it is reached from and ends at a wall or runs 7 m on: the corner
 * caddy's two shelves on the left wall (A at 44, C at 28) with the tiled soap
 * shelf on the back wall between them (B at 36), then the bath tray.
 */
const CADDY_A = { minX: -50, maxX: -40, minZ: -40, maxZ: -32, topY: 44, thick: 1.2 };
const SOAP_SHELF = { minX: -40, maxX: -24, minZ: -40, maxZ: -32, topY: 36, thick: 1.6 };
const CADDY_C = { minX: -50, maxX: -40, minZ: -40, maxZ: -32, topY: 28, thick: 1.2 };
/** A shampoo bottle standing on the soap shelf: cover, 0.25 m tall. */
const SHELF_BOTTLE = { x: -27, z: -37, diameter: 2.8, height: 10 };

/**
 * Toilet in the back-right corner, facing the room: the tank (0.55 × 0.2 ×
 * 0.4 m) against the back wall with its top at 30 m, the bowl (0.45 × 0.6 m)
 * in front, the seat down (its ring at 17 m, 0.11 m wide) and the lid up,
 * standing against the tank. The bowl inside the ring is the kill volume.
 */
const TANK = { minX: 23, maxX: 45, minZ: -40, maxZ: -32, minY: 14, topY: 30 };
const BOWL = { minX: 25, maxX: 43, minZ: -34, maxZ: -10, baseY: 6, rimY: 16 };
const BOWL_HOLE = { minX: 29.5, maxX: 38.5, minZ: -29, maxZ: -15 };
const SEAT = { minX: 25.5, maxX: 42.5, minZ: -33, maxZ: -10.5, topY: 17 };
const LID = { minX: 26, maxX: 42, minZ: -32, maxZ: -31.2, topY: 35 };
const LEVER = { minX: 23.5, maxX: 25, minZ: -32, maxZ: -29, minY: 26, maxY: 27 };
/** Brush and plunger in one caddy left of the bowl: the seat's step down. */
const TOILET_CADDY = { minX: 13, maxX: 25, minZ: -22, maxZ: -16, topY: 7.2 };
/**
 * The toilet paper holder on the right wall beside the tank, 0.65 m up; the
 * roll (0.11 m) hangs over it and the sheet comes off its top and down the
 * wall to the floor as a 40° runway, 4.4 m wide. The roll top is 1.8 m under
 * the tank top and 0.2 m from the tank's side: the Redeemer's double jump.
 */
const ROLL = { minX: 45.2, maxX: 49.6, minZ: -32.2, maxZ: -27.8, minY: 23.8, topY: 28.2 };
const HOLDER = { minX: 48, maxX: 50, minZ: -31, maxZ: -29, minY: 25, maxY: 27 };
const RUNWAY = { minX: 45.3, maxX: 49.7, topZ: ROLL.maxZ };
const RUNWAY_RUN = rampRun(ROLL.topY);
const RUNWAY_FOOT_Z = RUNWAY.topZ + RUNWAY_RUN;
/** Height of the runway at world z (clamped). */
function runwayY(z: number): number {
  const s = Math.min(Math.max(RUNWAY_FOOT_Z - z, 0), RUNWAY_RUN);
  return (ROLL.topY * s) / RUNWAY_RUN;
}
/** Crumpled sheets at the runway's foot: cover on the floor. */
const LUMPS = [
  { x: 39.5, z: -2, h: 2.4 },
  { x: 42.5, z: 1.5, h: 3.2 },
  { x: 39.5, z: 4.5, h: 2 },
] as const;
const LUMP_SIZE = 2.4;

/**
 * Vanity along the right wall at the front: a 0.55 × 0.7 m cabinet with a
 * stone counter at 0.8 m (32 m), the basin (0.35 m square, 0.2 m deep) with
 * its walls flush with the counter, the tap at the back, a toothbrush cup and
 * the soap dish on the counter, the mirror and the light bar above. The tap
 * runs: the basin overflows across the counter in front of it.
 */
const VANITY = { minX: 28, maxX: 50, minZ: 12, maxZ: 40, baseY: 22 };
const COUNTER = { minX: 27, maxX: 50, minZ: 11, maxZ: 40, minY: 30, topY: 32 };
const BASIN = { minX: 33, maxX: 46, minZ: 18, maxZ: 32, floorY: 24, wall: 1.2 };
const BASIN_IN = {
  minX: BASIN.minX + BASIN.wall,
  maxX: BASIN.maxX - BASIN.wall,
  minZ: BASIN.minZ + BASIN.wall,
  maxZ: BASIN.maxZ - BASIN.wall,
};
const BASIN_WATER_TOP = 29;
/** A washcloth over the basin's back rim: the way out of the water. */
const WASHCLOTH = { minX: 36, maxX: 42 };
const WASHCLOTH_RUN = rampRun(COUNTER.topY - BASIN.floorY);
const TAP = { x: 49, z: 25, diameter: 2, height: 4, armMinX: 40, armY: 36, armThick: 2 };
/** The overflow: the sheet of water from the basin's front wall to the counter's edge. */
const OVERFLOW = { minX: COUNTER.minX, maxX: BASIN.minX, minZ: 17, maxZ: 27, height: 2, push: 62 };
const SOAP_DISH = { minX: 29, maxX: 33.8, minZ: 34, maxZ: 37.6, height: 0.4 };
const SOAP = { minX: 29.6, maxX: 33.2, minZ: 34.8, maxZ: 36.8, height: 1 };
const CUP = { x: 31, z: 14, diameter: 2.8, height: 4 };
const PUMP = { x: 47.5, z: 37, diameter: 2.8, height: 6.8 };
const MIRROR = { minY: 40, maxY: 80, minZ: 12, maxZ: 40, thick: 0.5 };
const LIGHT_BAR = { minY: 80, maxY: 83, minZ: 16, maxZ: 36, thick: 0.6 };
/**
 * Two drawers pulled out of the cabinet's left end, the top one 0.25 m and
 * the bottom one all the way, each full to its rim: the stair down from the
 * counter, with the two-step stool beyond. The top drawer also catches whoever
 * the overflow shoves off the counter.
 */
const DRAWER_TOP = { minX: 18, maxX: VANITY.minX, minZ: 12, maxZ: 28, bottomY: 24, rimY: 30 };
const DRAWER_LOW = { minX: 8, maxX: VANITY.minX, minZ: 12, maxZ: 28, bottomY: 15, rimY: 21 };
const DRAWER_WALL = 1;
/** The contents stand 0.4 m under the rim: a walkable step over it. */
const FILL_BELOW_RIM = 0.4;
const DRAWER_TOP_FILL = DRAWER_TOP.rimY - FILL_BELOW_RIM;
const DRAWER_LOW_FILL = DRAWER_LOW.rimY - FILL_BELOW_RIM;
const STOOL = { minX: -2, maxX: 8, minZ: 14, midZ: 22, maxZ: 30, topY: 11, stepY: 5.5 };
/**
 * The lotion bottle lying along the front wall, pump against the cabinet:
 * standing on its bottom end squeezes it and the pump throws you onto the
 * counter (the pad). 0.05 m across: a double jump gets on top of it.
 */
const LOTION = { minX: 16.5, maxX: 26, minZ: 35, maxZ: 37, height: 2 };
const LOTION_PUMP = { minX: LOTION.maxX, maxX: VANITY.minX, minZ: 35.4, maxZ: 36.6, height: 1.6 };
const LOTION_PAD = { x: 13, z: 36, size: v(2, 1, 4) };

/**
 * Towel rack on the left wall, 1.1 m up: a 0.6 m bar with a bath towel
 * folded over it; the fold is the walkway (2.8 m wide at 44.4) and the
 * towel's halves hang 0.7 m down each side. The shampoo bottle lies on the
 * floor between the tub and the rack; its pump throws you onto the fold's
 * north end along the bar's axis.
 */
const RACK = { minX: -47.4, maxX: -45.4, minZ: -2, maxZ: 22, minY: 42, topY: 44 };
const RACK_TOWEL = { thick: 0.4, hang: 28 };
const RACK_TOP = RACK.topY + RACK_TOWEL.thick;
const RACK_FOLD = { minX: RACK.minX - RACK_TOWEL.thick, maxX: RACK.maxX + RACK_TOWEL.thick };
const RACK_CX = (RACK.minX + RACK.maxX) / 2;
const SHAMPOO = { minX: -44.4, maxX: -36.4, minZ: -8, maxZ: -6, height: 2 };
/** The pump's nozzle, a stub off the bottle's end: nothing solid stands in the pad's box. */
const SHAMPOO_PUMP = { minX: SHAMPOO.minX - 1, maxX: SHAMPOO.minX, minZ: -7.4, maxZ: -6.6 };
const SHAMPOO_PAD = { x: RACK_CX, z: -7, size: v(4, 1, 1.2) };
/**
 * Laundry hamper under the rack's south end (0.35 × 0.35 × 0.6 m) with two
 * stacks of folded towels on its lid, 0.3 and 0.15 m tall, and a robe slid
 * off its east side to the floor: the rack's way down and the lid's way up.
 */
const HAMPER = { minX: -50, maxX: -36, minZ: 22, maxZ: 36, topY: 24 };
const STACK_TALL = { minX: -50, maxX: -42, minZ: 22, maxZ: 30, topY: 36 };
const STACK_SHORT = { minX: -42, maxX: -36, minZ: 22, maxZ: 30, topY: 30 };
const ROBE = { minZ: 30, maxZ: 36 };
const ROBE_RUN = rampRun(HAMPER.topY);
const ROBE_FOOT_X = HAMPER.maxX + ROBE_RUN;
/** Height of the robe at world x (clamped). */
function robeY(x: number): number {
  const s = Math.min(Math.max(ROBE_FOOT_X - x, 0), ROBE_RUN);
  return (HAMPER.topY * s) / ROBE_RUN;
}

/** Bath mat in front of the tub (walkable, 1 cm) and the scale (2.5 cm: a hop). */
const MAT = { minX: -2, maxX: 22, minZ: -10, maxZ: 2, topY: 0.4 };
const SCALE = { minX: 6, maxX: 18, minZ: 20, maxZ: 32, topY: 1 };

// ---------------------------------------------------------------------------
// Brushes
// ---------------------------------------------------------------------------

const shell: Brush[] = [
  span(
    'tile-floor',
    v(-ROOM.hx - WALL, -WALL, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, 0, ROOM.hz + WALL),
  ),
  span(
    'ceiling-paint',
    v(-ROOM.hx - WALL, ROOM.height, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, ROOM.height + WALL, ROOM.hz + WALL),
  ),
  // Back wall in three pieces round the window opening.
  span('tile-wall', v(-ROOM.hx - WALL, 0, -ROOM.hz - WALL), v(WINDOW.minX, ROOM.height, -ROOM.hz)),
  span('tile-wall', v(WINDOW.maxX, 0, -ROOM.hz - WALL), v(ROOM.hx + WALL, ROOM.height, -ROOM.hz)),
  span('tile-wall', v(WINDOW.minX, 0, -ROOM.hz - WALL), v(WINDOW.maxX, WINDOW.sillY, -ROOM.hz)),
  span(
    'tile-wall',
    v(WINDOW.minX, WINDOW.topY, -ROOM.hz - WALL),
    v(WINDOW.maxX, ROOM.height, -ROOM.hz),
  ),
  span(
    'glass-frosted',
    v(WINDOW.minX, WINDOW.sillY, -ROOM.hz - WALL),
    v(WINDOW.maxX, WINDOW.topY, -ROOM.hz - WALL + 0.5),
  ),
  span(
    'tile-sill',
    v(WINDOW.minX, WINDOW.sillY - WINDOW.sillThick, -ROOM.hz),
    v(WINDOW.maxX, WINDOW.sillY, -ROOM.hz + WINDOW.depth),
  ),
  span('tile-wall', v(-ROOM.hx - WALL, 0, ROOM.hz), v(ROOM.hx + WALL, ROOM.height, ROOM.hz + WALL)),
  span('tile-wall', v(-ROOM.hx - WALL, 0, -ROOM.hz), v(-ROOM.hx, ROOM.height, ROOM.hz)),
  span('tile-wall', v(ROOM.hx, 0, -ROOM.hz), v(ROOM.hx + WALL, ROOM.height, ROOM.hz)),
  // Door in the front wall.
  span('wood-door', v(DOOR.minX, 0, ROOM.hz - 0.5), v(DOOR.maxX, DOOR.height, ROOM.hz)),
  // Mirror over the vanity and the light bar over it.
  span(
    'mirror-glass',
    v(ROOM.hx - MIRROR.thick, MIRROR.minY, MIRROR.minZ),
    v(ROOM.hx, MIRROR.maxY, MIRROR.maxZ),
  ),
  span(
    'emissive-vanitylight',
    v(ROOM.hx - LIGHT_BAR.thick, LIGHT_BAR.minY, LIGHT_BAR.minZ),
    v(ROOM.hx, LIGHT_BAR.maxY, LIGHT_BAR.maxZ),
  ),
];

const tub: Brush[] = [
  // Base and the four walls, the rim their tops.
  span('porcelain-tub', v(TUB.minX, 0, TUB.minZ), v(TUB.maxX, TUB.floorY, TUB.maxZ)),
  ...frame('porcelain-tub', TUB, TUB_IN, TUB.floorY, TUB.rimY),
  // The duck at the shallow end.
  span('plastic-duck', v(DUCK.minX, TUB.floorY, DUCK.minZ), v(DUCK.maxX, DUCK.topY, DUCK.maxZ)),
  // The bath towel over the near side: up from the tile, down into the tub.
  ramp(
    'fabric-towel',
    v((TUB_TOWEL.minX + TUB_TOWEL.maxX) / 2, 0, (TUB.maxZ + TUB_TOWEL_FOOT_Z) / 2),
    TUB_TOWEL.maxX - TUB_TOWEL.minX,
    TUB.rimY,
    TUB_TOWEL_OUT_RUN,
    Math.PI,
  ),
  ramp(
    'fabric-towel',
    v((TUB_TOWEL.minX + TUB_TOWEL.maxX) / 2, TUB.floorY, (TUB_TOWEL_IN_FOOT_Z + TUB_IN.maxZ) / 2),
    TUB_TOWEL.maxX - TUB_TOWEL.minX,
    TUB.rimY - TUB.floorY,
    TUB_TOWEL_IN_RUN,
    0,
  ),
  // The bath tray across the rims.
  span('wood-tray', v(TRAY.minX, TUB.rimY, TUB.minZ), v(TRAY.maxX, TRAY_TOP, TUB.maxZ)),
  // Spout, shower arm and head, the curtain rod.
  span(
    'chrome-spout',
    v(-ROOM.hx, SPOUT.minY, SPOUT.minZ),
    v(-ROOM.hx + SPOUT.length, SPOUT.topY, SPOUT.maxZ),
  ),
  span(
    'chrome-shower',
    v(-ROOM.hx, SHOWER.armY, SHOWER.z - 0.6),
    v(SHOWER.x, SHOWER.armY + 1.2, SHOWER.z + 0.6),
  ),
  cyl('chrome-shower', v(SHOWER.x, SHOWER.headY, SHOWER.z), SHOWER.headDiameter, 2),
  span(
    'chrome-rod',
    v(TUB.minX, ROD.y - ROD.diameter / 2, TUB.maxZ - ROD.diameter / 2),
    v(TUB.maxX, ROD.y + ROD.diameter / 2, TUB.maxZ + ROD.diameter / 2),
  ),
  // The corner caddy's shelves, the soap shelf and its bottle.
  ...[CADDY_A, CADDY_C].map((s) =>
    span('chrome-caddy', v(s.minX, s.topY - s.thick, s.minZ), v(s.maxX, s.topY, s.maxZ)),
  ),
  span(
    'tile-shelf',
    v(SOAP_SHELF.minX, SOAP_SHELF.topY - SOAP_SHELF.thick, SOAP_SHELF.minZ),
    v(SOAP_SHELF.maxX, SOAP_SHELF.topY, SOAP_SHELF.maxZ),
  ),
  cyl(
    'plastic-bottle',
    v(SHELF_BOTTLE.x, SOAP_SHELF.topY, SHELF_BOTTLE.z),
    SHELF_BOTTLE.diameter,
    SHELF_BOTTLE.height,
  ),
  // The caddy's hanger, from the top shelf up to the shower arm.
  span('chrome-caddy', v(-46, CADDY_A.topY, -36.4), v(-45.2, SHOWER.armY, -35.6)),
];

const toilet: Brush[] = [
  // Pedestal (solid under the bowl: its bottom is the water), the rear under the tank.
  span(
    'porcelain-toilet',
    v(BOWL.minX + 1, 0, BOWL.minZ + 1),
    v(BOWL.maxX - 1, BOWL.baseY, BOWL.maxZ - 1),
  ),
  span('porcelain-toilet', v(BOWL.minX + 1, 0, TANK.minZ), v(BOWL.maxX - 1, TANK.minY, BOWL.minZ)),
  // Bowl walls round the hole, the seat ring on them, the lid up against the tank.
  ...frame('porcelain-toilet', BOWL, BOWL_HOLE, BOWL.baseY, BOWL.rimY),
  ...frame('plastic-seat', SEAT, BOWL_HOLE, BOWL.rimY, SEAT.topY),
  span('plastic-lid', v(LID.minX, SEAT.topY, LID.minZ), v(LID.maxX, LID.topY, LID.maxZ)),
  // Tank and its lever.
  span('porcelain-tank', v(TANK.minX, TANK.minY, TANK.minZ), v(TANK.maxX, TANK.topY, TANK.maxZ)),
  span(
    'chrome-lever',
    v(LEVER.minX, LEVER.minY, LEVER.minZ),
    v(LEVER.maxX, LEVER.maxY, LEVER.maxZ),
  ),
  // The brush and plunger caddy, the handles standing in it.
  span(
    'plastic-caddy',
    v(TOILET_CADDY.minX, 0, TOILET_CADDY.minZ),
    v(TOILET_CADDY.maxX, TOILET_CADDY.topY, TOILET_CADDY.maxZ),
  ),
  cyl('plastic-brush', v(15, TOILET_CADDY.topY, -20.6), 0.8, 18.8),
  cyl('wood-plunger', v(22, TOILET_CADDY.topY, -20.6), 0.8, 16.8),
  // The holder, the roll and the runway down the wall; the crumpled sheets.
  span(
    'chrome-holder',
    v(HOLDER.minX, HOLDER.minY, HOLDER.minZ),
    v(HOLDER.maxX, HOLDER.maxY, HOLDER.maxZ),
  ),
  span('paper-roll', v(ROLL.minX, ROLL.minY, ROLL.minZ), v(ROLL.maxX, ROLL.topY, ROLL.maxZ)),
  ramp(
    'paper-sheet',
    v((RUNWAY.minX + RUNWAY.maxX) / 2, 0, (RUNWAY.topZ + RUNWAY_FOOT_Z) / 2),
    RUNWAY.maxX - RUNWAY.minX,
    ROLL.topY,
    RUNWAY_RUN,
    Math.PI,
  ),
  ...LUMPS.map((l) =>
    span(
      'paper-crumple',
      v(l.x - LUMP_SIZE / 2, 0, l.z - LUMP_SIZE / 2),
      v(l.x + LUMP_SIZE / 2, l.h, l.z + LUMP_SIZE / 2),
    ),
  ),
];

const vanity: Brush[] = [
  // Cabinet under the basin, the counter's underframe round it, the counter slabs.
  span('wood-vanity', v(VANITY.minX, 0, VANITY.minZ), v(VANITY.maxX, VANITY.baseY, VANITY.maxZ)),
  ...frame('wood-vanity', VANITY, BASIN, VANITY.baseY, COUNTER.minY),
  ...frame('stone-counter', COUNTER, BASIN, COUNTER.minY, COUNTER.topY),
  // Basin floor and walls (flush with the counter), the washcloth over its back rim.
  span(
    'porcelain-basin',
    v(BASIN.minX, VANITY.baseY, BASIN.minZ),
    v(BASIN.maxX, BASIN.floorY, BASIN.maxZ),
  ),
  ...frame('porcelain-basin', BASIN, BASIN_IN, BASIN.floorY, COUNTER.topY),
  ramp(
    'fabric-washcloth',
    v(
      (WASHCLOTH.minX + WASHCLOTH.maxX) / 2,
      BASIN.floorY,
      (BASIN_IN.minZ + BASIN_IN.minZ + WASHCLOTH_RUN) / 2,
    ),
    WASHCLOTH.maxX - WASHCLOTH.minX,
    COUNTER.topY - BASIN.floorY,
    WASHCLOTH_RUN,
    Math.PI,
  ),
  // Tap: base and arm over the basin.
  cyl('chrome-faucet', v(TAP.x, COUNTER.topY, TAP.z), TAP.diameter, TAP.height),
  span(
    'chrome-faucet',
    v(TAP.armMinX, TAP.armY, TAP.z - 0.6),
    v(TAP.x, TAP.armY + TAP.armThick, TAP.z + 0.6),
  ),
  // Soap dish with its soap, the toothbrush cup, the hand soap pump.
  span(
    'plastic-soapdish',
    v(SOAP_DISH.minX, COUNTER.topY, SOAP_DISH.minZ),
    v(SOAP_DISH.maxX, COUNTER.topY + SOAP_DISH.height, SOAP_DISH.maxZ),
  ),
  span(
    'plastic-soap',
    v(SOAP.minX, COUNTER.topY + SOAP_DISH.height, SOAP.minZ),
    v(SOAP.maxX, COUNTER.topY + SOAP_DISH.height + SOAP.height, SOAP.maxZ),
  ),
  cyl('porcelain-cup', v(CUP.x, COUNTER.topY, CUP.z), CUP.diameter, CUP.height),
  cyl('plastic-brush', v(CUP.x - 0.6, COUNTER.topY + CUP.height, CUP.z), 0.8, 7),
  cyl('plastic-brush', v(CUP.x + 0.6, COUNTER.topY + CUP.height, CUP.z + 0.5), 0.8, 6),
  cyl('plastic-pump', v(PUMP.x, COUNTER.topY, PUMP.z), PUMP.diameter, PUMP.height),
  // The two open drawers: bottom, front and sides, the contents filling them.
  ...[DRAWER_TOP, DRAWER_LOW].flatMap((d) => [
    span('wood-drawer', v(d.minX, d.bottomY, d.minZ), v(d.maxX, d.bottomY + 2, d.maxZ)),
    span('wood-drawer', v(d.minX, d.bottomY + 2, d.minZ), v(d.minX + DRAWER_WALL, d.rimY, d.maxZ)),
    span(
      'wood-drawer',
      v(d.minX + DRAWER_WALL, d.bottomY + 2, d.minZ),
      v(d.maxX, d.rimY, d.minZ + DRAWER_WALL),
    ),
    span(
      'wood-drawer',
      v(d.minX + DRAWER_WALL, d.bottomY + 2, d.maxZ - DRAWER_WALL),
      v(d.maxX, d.rimY, d.maxZ),
    ),
    span(
      'fabric-drawerfill',
      v(d.minX + DRAWER_WALL, d.bottomY + 2, d.minZ + DRAWER_WALL),
      v(d.maxX, d.rimY - FILL_BELOW_RIM, d.maxZ - DRAWER_WALL),
    ),
  ]),
  // The two-step stool.
  span('wood-stool', v(STOOL.minX, 0, STOOL.minZ), v(STOOL.maxX, STOOL.topY, STOOL.midZ)),
  span('wood-stool', v(STOOL.minX, 0, STOOL.midZ), v(STOOL.maxX, STOOL.stepY, STOOL.maxZ)),
  // The lotion bottle lying along the front wall, its pump against the cabinet.
  span(
    'plastic-bottle',
    v(LOTION.minX, 0, LOTION.minZ),
    v(LOTION.maxX, LOTION.height, LOTION.maxZ),
  ),
  span(
    'plastic-pump',
    v(LOTION_PUMP.minX, 0, LOTION_PUMP.minZ),
    v(LOTION_PUMP.maxX, LOTION_PUMP.height, LOTION_PUMP.maxZ),
  ),
];

const rackSide: Brush[] = [
  // The bar and its brackets, the towel's fold on top and its two hanging halves.
  span('chrome-rack', v(RACK.minX, RACK.minY, RACK.minZ), v(RACK.maxX, RACK.topY, RACK.maxZ)),
  ...[RACK.minZ, RACK.maxZ - 0.8].map((z) =>
    span('chrome-rack', v(-ROOM.hx, RACK.minY + 0.6, z), v(RACK.minX, RACK.topY - 0.6, z + 0.8)),
  ),
  span(
    'fabric-towel',
    v(RACK_FOLD.minX, RACK.topY, RACK.minZ),
    v(RACK_FOLD.maxX, RACK_TOP, RACK.maxZ),
  ),
  span(
    'fabric-towel',
    v(RACK_FOLD.minX, RACK.topY - RACK_TOWEL.hang, RACK.minZ),
    v(RACK.minX, RACK.topY, RACK.maxZ),
  ),
  span(
    'fabric-towel',
    v(RACK.maxX, RACK.topY - RACK_TOWEL.hang, RACK.minZ),
    v(RACK_FOLD.maxX, RACK.topY, RACK.maxZ),
  ),
  // The shampoo bottle lying between the tub and the rack; the pad is at its pump end.
  span(
    'plastic-bottle',
    v(SHAMPOO.minX, 0, SHAMPOO.minZ),
    v(SHAMPOO.maxX, SHAMPOO.height, SHAMPOO.maxZ),
  ),
  span(
    'plastic-pump',
    v(SHAMPOO_PUMP.minX, 0.6, SHAMPOO_PUMP.minZ),
    v(SHAMPOO_PUMP.maxX, 1.4, SHAMPOO_PUMP.maxZ),
  ),
  // Hamper, the two stacks on its lid, the robe down its east side.
  span('wood-hamper', v(HAMPER.minX, 0, HAMPER.minZ), v(HAMPER.maxX, HAMPER.topY, HAMPER.maxZ)),
  ...[STACK_TALL, STACK_SHORT].map((s) =>
    span('fabric-stack', v(s.minX, HAMPER.topY, s.minZ), v(s.maxX, s.topY, s.maxZ)),
  ),
  ramp(
    'fabric-robe',
    v((HAMPER.maxX + ROBE_FOOT_X) / 2, 0, (ROBE.minZ + ROBE.maxZ) / 2),
    ROBE.maxZ - ROBE.minZ,
    HAMPER.topY,
    ROBE_RUN,
    -Math.PI / 2,
  ),
];

const floorItems: Brush[] = [
  span('fabric-mat', v(MAT.minX, 0, MAT.minZ), v(MAT.maxX, MAT.topY, MAT.maxZ)),
  span('metal-scale', v(SCALE.minX, 0, SCALE.minZ), v(SCALE.maxX, SCALE.topY, SCALE.maxZ)),
];

// ---------------------------------------------------------------------------
// Pads, volumes, placements
// ---------------------------------------------------------------------------

/** Feet positions on the three pads. */
const duckPadFeet = v(DUCK_CX, DUCK.topY, DUCK_CZ);
const shampooPadFeet = v(SHAMPOO_PAD.x, 0, SHAMPOO_PAD.z);
const lotionPadFeet = v(LOTION_PAD.x, 0, LOTION_PAD.z);

/**
 * The duck's apex: 1.5 m over the sill, 10 m in from its east end and a
 * little behind its middle, so the arc clears the front edge and the
 * overshoot (about 8 m along the sill) sets the pawn down well short of the
 * west wall; the back wall stops the small drift toward it.
 */
const duckApex = v(-34, WINDOW.sillY + 1.5, -ROOM.hz + WINDOW.depth - 1.6);
const duckLanding = v(-42, WINDOW.sillY, -ROOM.hz + 1.2);
/**
 * The shampoo's apex: 6 m over the rack's fold, just inside its north end,
 * reached along the bar's axis. The arc is steep (2.2 m/s along the bar)
 * and the pad's box short (1.2 m) so that a pawn launched from anywhere in
 * it is above the fold before it reaches the fold's end face (the bar's
 * underside is open between the towel's hanging halves and catches a low
 * arc); the overshoot sets it down within a metre of the end.
 */
const shampooApex = v(RACK_CX, RACK_TOP + 6, SHAMPOO_PAD.z + 5.07);
const shampooLanding = v(RACK_CX, RACK_TOP, 0);
/**
 * The lotion's apex: 5.5 m over the counter 4.5 m in from its front edge,
 * past the basin. The pad (a 2 m box) is far enough from the cabinet that
 * the arc is above the counter's overhang with a metre to spare from any
 * point in the box, and the overshoot lands 5 to 8 m in on the dry end.
 */
const lotionApex = v(31.5, COUNTER.topY + 5.5, 36);
const lotionLanding = v(38, COUNTER.topY, 36);

const pads = {
  duck: jumpPad(duckPadFeet, duckApex, v(3, 1, 3)),
  shampoo: jumpPad(shampooPadFeet, shampooApex, SHAMPOO_PAD.size),
  lotion: jumpPad(lotionPadFeet, lotionApex, LOTION_PAD.size),
};

/** Suction toward the drain over one quadrant of the deep end. */
function suction(minX: number, maxX: number, minZ: number, maxZ: number): VolumeDef {
  const dx = Math.sign(DRAIN.x - (minX + maxX) / 2);
  const dz = Math.sign(DRAIN.z - (minZ + maxZ) / 2);
  const n = Math.hypot(dx, dz) || 1;
  return {
    kind: 'push',
    box: { min: v(minX, TUB.floorY, minZ), max: v(maxX, TUB.floorY + 5, maxZ) },
    push: v((SUCTION * dx) / n, 0, (SUCTION * dz) / n),
    schedule: DRAIN_SCHEDULE,
  };
}

const volumes: VolumeDef[] = [
  // H1: the bowl ("flushed").
  {
    kind: 'kill',
    box: {
      min: v(BOWL_HOLE.minX, BOWL.baseY, BOWL_HOLE.minZ),
      max: v(BOWL_HOLE.maxX, BOWL.rimY + 0.5, BOWL_HOLE.maxZ),
    },
    deathMessage: 'flushed',
  },
  // The tub's water, up for 36 s of every minute.
  {
    kind: 'water',
    box: {
      min: v(TUB_IN.minX, TUB.floorY, TUB_IN.minZ),
      max: v(TUB_IN.maxX, WATER_TOP, TUB_IN.maxZ),
    },
    schedule: WATER_SCHEDULE,
  },
  // H2: the drain, open from 30 s to 40 s ("drained"), and the suction round it.
  {
    kind: 'kill',
    box: {
      min: v(DRAIN.x - DRAIN.size / 2, TUB.floorY - 2, DRAIN.z - DRAIN.size / 2),
      max: v(DRAIN.x + DRAIN.size / 2, TUB.floorY + 2, DRAIN.z + DRAIN.size / 2),
    },
    deathMessage: 'drained',
    schedule: DRAIN_SCHEDULE,
  },
  suction(TUB_IN.minX, DRAIN.x, TUB_IN.minZ, DRAIN.z),
  suction(TUB_IN.minX, DRAIN.x, DRAIN.z, TUB_IN.maxZ),
  suction(DRAIN.x, SUCTION_MAX_X, TUB_IN.minZ, DRAIN.z),
  suction(DRAIN.x, SUCTION_MAX_X, DRAIN.z, TUB_IN.maxZ),
  // The basin's water.
  {
    kind: 'water',
    box: {
      min: v(BASIN_IN.minX, BASIN.floorY, BASIN_IN.minZ),
      max: v(BASIN_IN.maxX, BASIN_WATER_TOP, BASIN_IN.maxZ),
    },
  },
  // H3: the overflow across the counter in front of the basin, toward the counter's edge.
  {
    kind: 'push',
    box: {
      min: v(OVERFLOW.minX, COUNTER.topY, OVERFLOW.minZ),
      max: v(OVERFLOW.maxX, COUNTER.topY + OVERFLOW.height, OVERFLOW.maxZ),
    },
    push: v(-OVERFLOW.push, 0, 0),
  },
  // H4: the wet tile at the towel's foot.
  {
    kind: 'slippery',
    box: { min: v(PUDDLE.minX, -0.5, PUDDLE.minZ), max: v(PUDDLE.maxX, 1.5, PUDDLE.maxZ) },
    frictionScale: PUDDLE.friction,
  },
];

const spawns: Pose[] = [
  spawn(v(-18, 0, 24), 0), // between the door and the tub, facing the tub
  spawn(v(0, 0, 12), 0), // middle of the floor, facing the tub
  spawn(v(6, 0, 36), Math.PI / 2), // front-right, by the door, facing −X
  spawn(v(16, 0, -32), Math.PI), // between the tub's end and the toilet, facing the room
  spawn(v(-8, TUB.floorY, -33), Math.PI / 2), // tub floor, shallow end, facing the deep end
  spawn(v(TUB.maxX - TUB.wall / 2, TUB.rimY, -26), Math.PI / 2), // the rim's east end, facing −X
  spawn(v(40, COUNTER.topY, 36), Math.PI / 2), // counter, dry end, facing the room
  spawn(v(-43, HAMPER.topY, 33), -Math.PI / 2), // hamper lid, facing +X
];

const pickups: PickupPlacement[] = [
  // Weapons (§7.4 and §7 placement logic).
  pick('weapon', v(-26, 1, 22), 'assault'),
  pick('weapon', v(30, 1, -4), 'assault'),
  pick('weapon', v(-22, TUB.floorY + 1, -18), 'mines'),
  pick('weapon', v(RACK_CX, RACK_TOP + 1, 10), 'rocket'),
  pick('weapon', v(40, COUNTER.topY + 1, 14.5), 'sniper'),
  pick('weapon', v(-36, WINDOW.sillY + 1, -38), 'shock'),
  pick('weapon', v(34, SEAT.topY + 1, -12.75), 'shockScoped'),
  pick('weapon', v(4, 1, 36), 'teleporter'),
  pick('weapon', v(34, TANK.topY + 1, -36), 'redeemer'),
  // Armor and health.
  pick('shieldPack', v(-43, HAMPER.topY + 1, 33)),
  pick('superShield', v(-36, TUB.floorY + 1, -26)),
  pick('healthVial', v(-8, tubTowelOutY(8) + 1, 8)),
  pick('healthVial', v(-8, tubTowelOutY(3) + 1, 3)),
  pick('healthVial', v(-8, tubTowelOutY(-2) + 1, -2)),
  pick('healthVial', v(47.5, runwayY(2) + 1, 2)),
  pick('healthVial', v(47.5, runwayY(-5) + 1, -5)),
  pick('healthVial', v(47.5, runwayY(-12) + 1, -12)),
  pick('healthVial', v(-20, TUB.rimY + 1, TUB.minZ + TUB.wall / 2)),
  pick('healthVial', v(-8, TUB.rimY + 1, TUB.minZ + TUB.wall / 2)),
  pick('healthVial', v(-30, robeY(-30) + 1, 33)),
  pick('healthVial', v(-22, robeY(-22) + 1, 33)),
  pick('healthVial', v(-37, TRAY_TOP + 1, -36)),
  pick('healthVial', v(23, DRAWER_TOP_FILL + 1, 20)),
  pick('healthVial', v(13, DRAWER_LOW_FILL + 1, 20)),
  pick('healthVial', v(40, 1, 8)),
  pick('healthVial', v(-40, 1, 2)),
  pick('healthVial', v(10, MAT.topY + 1, -4)),
  pick('healthPack', v(-30, TUB.floorY + 1, -18)),
  pick('healthPack', v(3, STOOL.topY + 1, 18)),
  pick('healthPack', v(19, TOILET_CADDY.topY + 1, -18)),
  pick('healthPack', v(-36, SOAP_SHELF.topY + 1, -36)),
  // Ammo near, not at, its weapon.
  pick('ammo', v(-34, 1, 14), 'assault'),
  pick('ammo', v(20, 1, 4), 'assault'),
  pick('ammo', v(RACK_CX, RACK_TOP + 1, 20), 'rocket'),
  pick('ammo', v(-39, STACK_SHORT.topY + 1, 26), 'rocket'),
  pick('ammo', v(30, COUNTER.topY + 1, 38), 'sniper'),
  pick('ammo', v(12, SCALE.topY + 1, 26), 'sniper'),
  pick('ammo', v(-24, TUB.floorY + 1, -32), 'mines'),
  pick('ammo', v(-30, 1, 0), 'mines'),
];

/** The seat ring's right strip, where the runway's jump lands, and the runway beside it. */
const RING_RIGHT_X = (BOWL_HOLE.maxX + SEAT.maxX) / 2;
const RING_LEFT_X = (SEAT.minX + BOWL_HOLE.minX) / 2;
const RUNWAY_SEAT_Z = -15;
const RUNWAY_CX = (RUNWAY.minX + RUNWAY.maxX) / 2;

/**
 * Ways down from every dead-end region: one-way `drop` links whose landings
 * are 10 m or less below the takeoff (no fall damage), so a bot's route graph
 * knows the way down instead of leaving it to the controller's step-off
 * fallback (P51 lesson).
 */
function exitLinks(): NavLinkDef[] {
  return [
    // R3: sill → caddy A (off the west end, against the wall) → soap shelf (east) → caddy C
    // (west, against the wall) → the tray (east), which is a step off the rim.
    link('drop', v(WINDOW.minX + 0.6, WINDOW.sillY, -38), v(-46, CADDY_A.topY, -38)),
    link('drop', v(CADDY_A.maxX - 0.6, CADDY_A.topY, -36), v(-37, SOAP_SHELF.topY, -36)),
    link('drop', v(SOAP_SHELF.minX + 0.6, SOAP_SHELF.topY, -34), v(-45, CADDY_C.topY, -34)),
    link('drop', v(CADDY_C.maxX - 0.6, CADDY_C.topY, -36), v(-37, TRAY_TOP, -36)),
    // Spout → the rim's west strip under it.
    link('drop', v(-48.8, SPOUT.topY, SPOUT.maxZ - 0.6), v(-48.8, TUB.rimY, SPOUT.maxZ + 2)),
    // Rim → duck → tub floor (the rim's near strip is 8 m over the duck).
    link('drop', v(DUCK_CX, TUB.rimY, TUB_IN.maxZ + 0.6), v(DUCK_CX, DUCK.topY, DUCK.maxZ - 1)),
    link('drop', v(DUCK_CX, DUCK.topY, DUCK.minZ + 0.6), v(DUCK_CX, TUB.floorY, DUCK.minZ - 2)),
    // Tank → roll.
    link('drop', v(TANK.maxX - 0.6, TANK.topY, -34), v(ROLL.minX + 2.2, ROLL.topY, -31)),
    // Seat ring → the toilet caddy → the floor.
    link(
      'drop',
      v(SEAT.minX + 0.6, SEAT.topY, -19),
      v(TOILET_CADDY.maxX - 3, TOILET_CADDY.topY, -19),
    ),
    link(
      'drop',
      v(TOILET_CADDY.minX + 0.6, TOILET_CADDY.topY, -19),
      v(TOILET_CADDY.minX - 2, 0, -19),
    ),
    // Counter → top drawer → bottom drawer → stool → step → floor; counter → basin (water).
    link(
      'drop',
      v(COUNTER.minX + 0.6, COUNTER.topY, 14.5),
      v(DRAWER_TOP.minX + 5, DRAWER_TOP_FILL, 14.5),
    ),
    link(
      'drop',
      v(DRAWER_TOP.minX + 1.6, DRAWER_TOP_FILL, 14.5),
      v(DRAWER_LOW.minX + 4, DRAWER_LOW_FILL, 14.5),
    ),
    link('drop', v(DRAWER_LOW.minX + 1.6, DRAWER_LOW_FILL, 18), v(STOOL.maxX - 3, STOOL.topY, 18)),
    link('drop', v(3, STOOL.topY, STOOL.midZ - 0.6), v(3, STOOL.stepY, STOOL.midZ + 3)),
    link('drop', v(3, STOOL.stepY, STOOL.maxZ - 0.6), v(3, 0, STOOL.maxZ + 2)),
    link('drop', v(40, COUNTER.topY, BASIN.maxZ + 1.2), v(40, BASIN.floorY, BASIN.maxZ - 3)),
    // Scale → floor; the bottles → floor.
    link('drop', v(SCALE.maxX - 0.6, SCALE.topY, 26), v(SCALE.maxX + 1.5, 0, 26)),
    link('drop', v(22, LOTION.height, LOTION.minZ + 0.6), v(22, 0, LOTION.minZ - 2.5)),
    link('drop', v(-40, SHAMPOO.height, SHAMPOO.minZ + 0.6), v(-40, 0, SHAMPOO.minZ - 2.5)),
    // Rack fold (south end) → tall stack → short stack → lid (the robe is a walk).
    link('drop', v(RACK_CX, RACK_TOP, RACK.maxZ - 0.6), v(RACK_CX, STACK_TALL.topY, RACK.maxZ + 3)),
    link(
      'drop',
      v(STACK_TALL.maxX - 0.6, STACK_TALL.topY, 26),
      v(STACK_SHORT.minX + 3, STACK_SHORT.topY, 26),
    ),
    link(
      'drop',
      v(-39, STACK_SHORT.topY, STACK_SHORT.maxZ - 0.6),
      v(-39, HAMPER.topY, STACK_SHORT.maxZ + 3),
    ),
  ];
}

const navLinks: NavLinkDef[] = [
  // R2, R6, R7: the three pads.
  link('pad', duckPadFeet, duckLanding),
  link('pad', shampooPadFeet, shampooLanding),
  link('pad', lotionPadFeet, lotionLanding),
  // R5: runway ↔ seat ring (a running jump across the gap, both ways).
  link(
    'jump',
    v(RUNWAY_CX, runwayY(RUNWAY_SEAT_Z), RUNWAY_SEAT_Z),
    v(RING_RIGHT_X, SEAT.topY, RUNWAY_SEAT_Z - 1),
  ),
  link(
    'jump',
    v(RING_RIGHT_X, SEAT.topY, RUNWAY_SEAT_Z),
    v(RUNWAY_CX, runwayY(RUNWAY_SEAT_Z - 2), RUNWAY_SEAT_Z - 2),
  ),
  // Floor → scale (1 m up), from under the pulled-out drawer.
  link('jump', v(12, 0, SCALE.minZ - 3), v(12, SCALE.topY, SCALE.minZ + 1.5)),
  // The two bottles on their sides (2 m): a double jump up, a step off.
  link('doubleJump', v(20, 0, LOTION.minZ - 3), v(20, LOTION.height, 36)),
  link('doubleJump', v(-40, 0, SHAMPOO.maxZ + 3.5), v(-40, SHAMPOO.height, -7)),
  // R4: the roll → the tank top: one double jump, diagonally past the tank's corner.
  link('doubleJump', v(48.6, ROLL.topY, -30), v(43, TANK.topY, -35)),
  // R9: translocator (the disc reaches 17 m up from 17 m away; each throw starts outside the
  // footprint of the shelf it lands on, so the arc comes in over the shelf's front edge).
  link('translocate', v(47.4, ROLL.topY, -30), v(38, TANK.topY, -36)),
  link('translocate', v(34, 0, 2), v(34, SEAT.topY, -12.75)),
  link('translocate', v(-36, TRAY_TOP, -30), v(-32, SOAP_SHELF.topY, -34)),
  link('translocate', v(-30, SOAP_SHELF.topY, -35), v(-45, CADDY_A.topY, -35)),
  link('translocate', v(-45, CADDY_A.topY, -33), v(-40, WINDOW.sillY, -37)),
  ...exitLinks(),
];

const cameras: CameraDef[] = [
  { name: 'overview', pose: lookAt(v(44, 70, 38), v(-12, 18, -14)) },
  { name: 'tub', pose: lookAt(v(24, 46, -2), v(-26, 12, -26)) },
  { name: 'toilet', pose: lookAt(v(10, 40, 8), v(38, 20, -26)) },
  { name: 'vanity', pose: lookAt(v(-6, 48, 24), v(40, 28, 24)) },
  { name: 'rack', pose: lookAt(v(-12, 36, 30), v(-46, 30, 8)) },
  { name: 'window', pose: lookAt(v(-16, 62, 16), v(-38, 44, -36)) },
];

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

/** Named positions other packets and tests can refer to (feet-on-surface). */
export const BATHROOM_LANDMARKS: Readonly<Record<string, Vec3>> = Object.freeze({
  center: v(0, 0, 12),
  door: v(0, 0, 38),
  towelFoot: v(-8, 0, TUB_TOWEL_FOOT_Z + 1.5),
  puddle: v(-8, 0, 15),
  rimNear: v(-16, TUB.rimY, TUB.maxZ - TUB.wall / 2),
  rimEast: v(TUB.maxX - TUB.wall / 2, TUB.rimY, -26),
  rimBack: v(-34, TUB.rimY, TUB.minZ + TUB.wall / 2),
  rimWest: v(TUB.minX + TUB.wall / 2, TUB.rimY, -20),
  tubShallow: v(-14, TUB.floorY, -34),
  tubDeep: v(-36, TUB.floorY, -26),
  drain: v(DRAIN.x, TUB.floorY, DRAIN.z),
  duck: duckPadFeet,
  tray: v(-37, TRAY_TOP, -26),
  trayBack: v(-37, TRAY_TOP, -36),
  spout: v(-47, SPOUT.topY, -26),
  sill: v(-36, WINDOW.sillY, -38),
  sillWest: v(WINDOW.minX + 1.2, WINDOW.sillY, -38),
  caddyA: v(-45, CADDY_A.topY, -36),
  soapShelf: v(-32, SOAP_SHELF.topY, -36),
  caddyC: v(-45, CADDY_C.topY, -36),
  bowl: v(34, BOWL.baseY, -22),
  seatFront: v(34, SEAT.topY, -12.75),
  seatRight: v(RING_RIGHT_X, SEAT.topY, -20),
  seatLeft: v(RING_LEFT_X, SEAT.topY, -19),
  toiletCaddy: v(19, TOILET_CADDY.topY, -19),
  runwayFoot: v(RUNWAY_CX, 0, RUNWAY_FOOT_Z + 1.5),
  runwayMid: v(RUNWAY_CX, runwayY(RUNWAY_SEAT_Z), RUNWAY_SEAT_Z),
  roll: v(47.4, ROLL.topY, -30),
  rollEdge: v(48.6, ROLL.topY, -30),
  tank: v(34, TANK.topY, -36),
  tankEast: v(43, TANK.topY, -35),
  lumps: v(36, 0, 1),
  lotionEntry: v(10, 0, 36),
  lotionPad: lotionPadFeet,
  counter: v(37, COUNTER.topY, 36),
  counterNorth: v(40, COUNTER.topY, 14.5),
  counterEdge: v(30, COUNTER.topY, 30),
  overflow: v(31, COUNTER.topY, 22),
  basin: v(44, BASIN.floorY, 30),
  washclothTop: v(39, COUNTER.topY, 14),
  drawerTop: v(23, DRAWER_TOP_FILL, 20),
  drawerLow: v(13, DRAWER_LOW_FILL, 20),
  stool: v(3, STOOL.topY, 18),
  stoolStep: v(3, STOOL.stepY, 26),
  scale: v(12, SCALE.topY, 26),
  shampooEntry: v(RACK_CX, 0, -10.4),
  shampooPad: shampooPadFeet,
  rack: v(RACK_CX, RACK_TOP, 10),
  rackSouth: v(RACK_CX, RACK_TOP, RACK.maxZ - 1),
  stackTall: v(-46, STACK_TALL.topY, 26),
  stackShort: v(-39, STACK_SHORT.topY, 26),
  hamperLid: v(-43, HAMPER.topY, 33),
  robeFoot: v(ROBE_FOOT_X + 1.5, 0, 33),
  mat: v(10, MAT.topY, -4),
});

export const BATHROOM: MapDef = {
  name: 'bathroom',
  scale: 40,
  brushes: [...shell, ...tub, ...toilet, ...vanity, ...rackSide, ...floorItems],
  props: [],
  spawns,
  pickups,
  jumpPads: [pads.duck, pads.shampoo, pads.lotion],
  volumes,
  lights: [
    // The vanity light bar over the mirror: the room's main light.
    {
      kind: 'point',
      position: v(46, 82, 26),
      temperatureK: 3000,
      intensity: 1.3,
      castShadow: true,
    },
    // The ceiling fixture.
    { kind: 'point', position: v(-10, 92, 0), temperatureK: 2700, intensity: 0.9 },
    // Daylight through the frosted window.
    { kind: 'point', position: v(-36, 62, -36), temperatureK: 5500, intensity: 0.7 },
    { kind: 'ambient', temperatureK: 4500, intensity: 0.15 },
  ],
  navLinks,
  cameras,
  ambience: {
    loops: ['running-tap', 'extractor-fan', 'tub-drain'],
    reverb: 'tiled-room',
  },
};

export default BATHROOM;
