/**
 * Laundry Room: the first map, grey-boxed (docs/DESIGN.md §7.1, P9).
 *
 * Real room 3.0 × 2.5 × 2.4 m at S = 40 → 120 × 100 × 96 m. Meters, +Y up,
 * floor top at y = 0, origin at the room's center. The long axis runs along
 * X; the back wall is at z = −50 and the front wall at z = +50.
 *
 * Layout (top-down):
 *
 *   back wall z = −50 ─────────────────────────────────────────────────
 *     shelf (y 72) above the machines, Redeemer         hose tunnel slot
 *     washer x 8..32   dryer x 36..60   (z −44..−20)    behind machines
 *   cross line (x −40, y 60) runs front to back over the clothes pile
 *   clothes pile (left)      drain (0,0)      clothespin pads
 *     sink (front-left)   ironing board → table + basket (front)   door
 *   front wall z = +50 ────────────────────────────────────────────────
 *
 * Conventions (shared with `src/sim/physics/shapes.ts` and the scene view):
 * boxes use full extents, cylinders stand on Y with `size.x` the diameter,
 * ramps climb toward local +Z, `yaw` rotates about +Y (positive turns +X
 * toward −Z). Poses face −Z at yaw 0, so yaw −π/2 faces +X and yaw π faces +Z;
 * positive pitch looks up. Spawn positions are feet-on-surface.
 *
 * Vertical traversal with the §4 movement numbers (jump 1.2 m, double jump
 * 2.4 m, dodge 12 m/s + 3.2 m/s up, 19 m/s² gravity): every platform is far
 * taller than a jump, so the big lifts are jump pads (clothespins on the
 * floor, detergent-cap trampolines on the machines) and the safe ways down
 * are the ironing board ramp, the hose tunnel, and short drops. Drops over
 * ~10.5 m deal fall damage and over ~32 m are lethal with the current
 * tuning, so a straight fall from a machine top, the shelf or the clothesline
 * kills; the catch ledges below the shelf end and the beam's right end (P51)
 * break those falls into ~11 m steps. Pad launches are computed from
 * `DEFAULT_MOVEMENT.gravity` so the pad apex lands exactly where the comments
 * say.
 *
 * Routes (the checklist on issue #10 is verified by simulation against this
 * file with `CharacterMover`):
 *  R1 floor → clothespin pad → washer left rim / dryer top.
 *  R2 washer rim ↔ dryer top across the 4 m gap with a running jump or dodge.
 *  R3 floor → hose tunnel (behind the washer) up the 40 m ramp → vent landing
 *     → drop 6 m onto the dryer top.
 *  R4 dryer top → cap trampoline in the back-right corner → straight up the
 *     corner → wall dodge off the right wall onto the shelf end → Redeemer.
 *     Missing the dodge drops you back onto the pad, which bounces you up
 *     again (the pad fires before the pawn lands, so no fall damage).
 *  R5 washer front rim → cap trampoline → towel draped over the clothesline,
 *     then along the 1.2 m beam at y 60.6.
 *  R6 floor → ironing board ramp (35°) → table top; double jump onto the iron
 *     body (2.3–2.9 m up); the iron burns 10 dps.
 *  R7 floor → clothespin pad → sink basin; hop 1 m out onto the rim; dodge
 *     from the right rim 8 m across and 4 m down onto the table.
 *  R8 floor → bottom-hinged dryer door ramp → drum room → Super Shield.
 *  R9 floor → clothes pile steps (1 m each) for cover and a 5 m perch.
 *  R10 clothesline → cross line (a second line strung front to back at x −40,
 *     joining the first at the same height) → translocator from its back half
 *     (x −40, z −26) onto the shelf's left end (x −26, z −45): 23.6 m across
 *     and 10.1 m above the thrower's eye, within the disc's reach (28 m/s
 *     under the 19 m/s² lob reaches about 29.5 m at that rise), with both arcs
 *     clear of the shelf lip and the detergent bottle (P54). The disc cannot reach the shelf from the main line (z 0 is
 *     40 m from the shelf's front edge).
 *  R11 Ways down (P51, `exitLinks`): shelf right end → wall bracket (y 61) →
 *     last hose rib (y 50) → hose landing (y 40) → dryer top; each hose rib
 *     roof → the ramp in the next gap; towel ↔ beam (0.6 m); beam right end →
 *     two right-wall ledges (y 49, 38) → dryer top; shelf props → shelf; lid →
 *     washer top (the one 20 m drop); pile lumps, basket rims, iron, faucet
 *     and drain pipe → whatever is under them. The wall vent plate sits inside
 *     the last rib's footprint, so no half-meter ledge is left to wedge on.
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
function jumpPad(padFeet: Vec3, apexFeet: Vec3, size: Vec3 = v(3, 1, 3)): JumpPadDef {
  const rise = apexFeet.y - padFeet.y;
  if (!(rise > 0)) throw new Error('jump pad apex must be above the pad');
  const vy = Math.sqrt(2 * GRAVITY * rise);
  const t = vy / GRAVITY;
  return {
    position: v(padFeet.x, padFeet.y + size.y / 2, padFeet.z),
    size,
    launch: v((apexFeet.x - padFeet.x) / t, vy, (apexFeet.z - padFeet.z) / t),
  };
}

const pick = (
  type: PickupPlacement['type'],
  position: Vec3,
  weapon?: PickupPlacement['weapon'],
): PickupPlacement => (weapon ? { type, weapon, position } : { type, position });

const link = (kind: NavLinkDef['kind'], from: Vec3, to: Vec3): NavLinkDef => ({ from, to, kind });

// ---------------------------------------------------------------------------
// Dimensions (meters at S = 40)
// ---------------------------------------------------------------------------

/** Room interior: x ±60, z ±50, y 0..96. */
const ROOM = { hx: 60, hz: 50, height: 96 };
const WALL = 1;

/** Washer and dryer: 24 × 24 × 34 m towers, 6 m off the back wall, 4 m apart. */
const MACHINE = { size: 24, height: 34, back: -44, front: -20 };
const WASHER = { minX: 8, maxX: 32, cx: 20 };
const DRYER = { minX: 36, maxX: 60, cx: 48 };
/** Washer drum opening (the open lid), 12 × 12 m, water below the rim. */
const DRUM = { minX: 14, maxX: 26, minZ: -38, maxZ: -26, floorY: 20, waterTop: 30 };
/**
 * The drum water drains a pawn's health (P85): §7.1's "kill volume that drains
 * over 3 s so you can escape if quick". 34 hp/s takes a 100 hp pawn in 3 s; a
 * translocator throw is the way out. Nothing walks out of the drum (no nav link
 * leaves it), so without this a bot dodged in off the rim stayed alive there.
 */
const DRUM_DRAIN_PER_SECOND = 34;
/** Dryer drum: a 12 m wide room inside the dryer, floor 6 m up, open at the front. */
const DRYER_ROOM = { minX: 42, maxX: 54, floorY: 6, ceilY: 30, backZ: -40 };

/** Shelf 72 m up along the back wall, ending 3 m short of the right wall. */
const SHELF = { minX: -30, maxX: 57, topY: 72, thick: 1.5, depth: 10 };

/** Hose tunnel: the 6 m slot behind the machines, ramp from x 10 to 58, up 40 m. */
const HOSE = { startX: 10, endX: 58, rise: 40, width: 6, cz: -47 };
const HOSE_RUN = HOSE.endX - HOSE.startX;
/** Floor height of the hose ramp at world x (clamped to the ramp). */
function hoseFloorY(x: number): number {
  const s = Math.min(Math.max(x - HOSE.startX, 0), HOSE_RUN);
  return (HOSE.rise * s) / HOSE_RUN;
}

/** Folding table: 60 × 24 m top, 30 m tall, 2 m from the front wall. */
const TABLE = { minX: -28, maxX: 32, minZ: 24, maxZ: 48, topY: 30, thick: 2 };
/** Laundry basket on the table: 20 × 16 m cage, 12 m tall, doorway on the room side. */
const BASKET = { minX: 12, maxX: 32, minZ: 28, maxZ: 44, height: 12, doorMinX: 20, doorMaxX: 24 };

/** Ironing board: a 35° ramp, 12 m wide, from the floor to the table's near edge. */
const BOARD_X = -18;
const BOARD_WIDTH = 12;
const BOARD_ANGLE = (35 * Math.PI) / 180;
const BOARD_RUN = TABLE.topY / Math.tan(BOARD_ANGLE);
const BOARD_FOOT_Z = TABLE.minZ - BOARD_RUN;
/** Surface height of the ironing board at world z. */
function boardY(z: number): number {
  return (TABLE.topY * (z - BOARD_FOOT_Z)) / BOARD_RUN;
}

/**
 * The iron on the table at the board's top (P79): a 6 × 1.5 × 9 m chrome plate
 * (`metal-iron`), and on it the plastic body, set 0.32 m in from the plate's
 * edge so the plate rim shows as the hot strip. The P67 model's body top
 * slopes from y ~33.0 at the heel (z 24.8, by the board) down to ~32.4 at the
 * nose (z 33.2, toward the room). The body brush is a box plus a 4° ramp that
 * follows that slope about 0.1 m under the shell, so the nose end is 2.3 m above
 * the table: inside a double jump's 2.43 m (6.8 m/s twice under 19 m/s²).
 * The handle arch above it stays render-only.
 */
const IRON = {
  minX: -21,
  maxX: -15,
  minZ: TABLE.minZ + 0.5,
  maxZ: TABLE.minZ + 9.5,
  plateTop: TABLE.topY + 1.5,
  bodyInset: 0.32,
  /** Body brush top at its nose (+z) and heel (−z) ends. */
  noseTop: 32.29,
  heelTop: 32.87,
};
const IRON_BODY = {
  minX: IRON.minX + IRON.bodyInset,
  maxX: IRON.maxX - IRON.bodyInset,
  minZ: IRON.minZ + IRON.bodyInset,
  maxZ: IRON.maxZ - IRON.bodyInset,
};
/**
 * Where the iron's links meet, near the nose: the double jump lands here and
 * the drop back to the table leaves from here. Bots' route lattice has no
 * walking edges inside damage areas (P84, #175), so a bot that lands on the iron
 * must be able to drop off from the same spot.
 */
const IRON_LINK_Z = 32;
/** Height of the iron body's collision top at world z. */
function ironTopY(z: number): number {
  const t = (IRON_BODY.maxZ - z) / (IRON_BODY.maxZ - IRON_BODY.minZ);
  return IRON.noseTop + (IRON.heelTop - IRON.noseTop) * Math.min(1, Math.max(0, t));
}

/** Utility sink in the front-left corner: 24 × 20 m, rim 34 m up, basin 1 m deep. */
const SINK = { minX: -60, maxX: -36, minZ: 30, maxZ: 50, rimY: 34, basinY: 33, cx: -48, cz: 40 };
const SINK_RIM = 2;
/** Drain hole in the basin floor, 4 × 4 m, dropping to a sump. */
const SUMP = { half: 2, bottomY: 20 };

/** Clothesline: a 1.2 m beam across the room at y 60. */
const LINE = { y: 60, size: 1.2 };
const LINE_TOP = LINE.y + LINE.size / 2;
/** Towel folded over the line above the washer: the 16 × 6 m landing for the cap trampoline. */
const TOWEL = { cx: 20, width: 16, depth: 6, thick: 1.2 };
const TOWEL_TOP = LINE.y + TOWEL.thick;
/**
 * Cross line: a second clothesline strung front to back at the same height,
 * crossing the first at x −40, left of the shelf's end (P54). Its back half
 * puts the shelf within the disc's reach (§7.1 translocator route).
 */
const CROSS_LINE = { x: -40, backZ: -ROOM.hz, frontZ: ROOM.hz };
/** Where the translocator link leaves the cross line, and where it lands on the shelf. */
const TL_START = v(CROSS_LINE.x, LINE_TOP, -26);
const TL_END = v(-26, SHELF.topY, -45);

// ---------------------------------------------------------------------------
// Brushes
// ---------------------------------------------------------------------------

const shell: Brush[] = [
  span(
    'floor-concrete',
    v(-ROOM.hx - WALL, -WALL, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, 0, ROOM.hz + WALL),
  ),
  span(
    'ceiling-drywall',
    v(-ROOM.hx - WALL, ROOM.height, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, ROOM.height + WALL, ROOM.hz + WALL),
  ),
  span(
    'wall-back',
    v(-ROOM.hx - WALL, 0, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, ROOM.height, -ROOM.hz),
  ),
  span(
    'wall-front',
    v(-ROOM.hx - WALL, 0, ROOM.hz),
    v(ROOM.hx + WALL, ROOM.height, ROOM.hz + WALL),
  ),
  span('wall-left', v(-ROOM.hx - WALL, 0, -ROOM.hz), v(-ROOM.hx, ROOM.height, ROOM.hz)),
  span('wall-right', v(ROOM.hx, 0, -ROOM.hz), v(ROOM.hx + WALL, ROOM.height, ROOM.hz)),
  // Closed door on the right wall (the "room entrance"), flush with the wall.
  span('wood-door', v(ROOM.hx - 0.5, 0, 10), v(ROOM.hx, 84, 46)),
];

const washer: Brush[] = [
  // Solid base up to the drum floor.
  span(
    'enamel-washer',
    v(WASHER.minX, 0, MACHINE.back),
    v(WASHER.maxX, DRUM.floorY, MACHINE.front),
  ),
  // Rim around the open drum, up to the top at 34 m.
  span(
    'enamel-washer',
    v(WASHER.minX, DRUM.floorY, MACHINE.back),
    v(DRUM.minX, MACHINE.height, MACHINE.front),
  ),
  span(
    'enamel-washer',
    v(DRUM.maxX, DRUM.floorY, MACHINE.back),
    v(WASHER.maxX, MACHINE.height, MACHINE.front),
  ),
  span(
    'enamel-washer',
    v(DRUM.minX, DRUM.floorY, MACHINE.back),
    v(DRUM.maxX, MACHINE.height, DRUM.minZ),
  ),
  span(
    'enamel-washer',
    v(DRUM.minX, DRUM.floorY, DRUM.maxZ),
    v(DRUM.maxX, MACHINE.height, MACHINE.front),
  ),
  // Open lid standing up along the back edge of the top.
  span(
    'enamel-lid',
    v(WASHER.minX, MACHINE.height, MACHINE.back),
    v(WASHER.maxX, MACHINE.height + 20, MACHINE.back + 1.5),
  ),
];

const dryer: Brush[] = [
  // Base under the drum room.
  span(
    'enamel-dryer',
    v(DRYER.minX, 0, MACHINE.back),
    v(DRYER.maxX, DRYER_ROOM.floorY, MACHINE.front),
  ),
  // Side pillars, back wall and top slab around the drum room.
  span(
    'enamel-dryer',
    v(DRYER.minX, DRYER_ROOM.floorY, MACHINE.back),
    v(DRYER_ROOM.minX, MACHINE.height, MACHINE.front),
  ),
  span(
    'enamel-dryer',
    v(DRYER_ROOM.maxX, DRYER_ROOM.floorY, MACHINE.back),
    v(DRYER.maxX, MACHINE.height, MACHINE.front),
  ),
  span(
    'enamel-dryer',
    v(DRYER_ROOM.minX, DRYER_ROOM.floorY, MACHINE.back),
    v(DRYER_ROOM.maxX, DRYER_ROOM.ceilY, DRYER_ROOM.backZ),
  ),
  span(
    'enamel-dryer',
    v(DRYER_ROOM.minX, DRYER_ROOM.ceilY, MACHINE.back),
    v(DRYER_ROOM.maxX, MACHINE.height, MACHINE.front),
  ),
  // Bottom-hinged door, sagging open to a 38.7° ramp up into the drum.
  ramp('enamel-door', v(DRYER.cx, 0, MACHINE.front + 3.75), 12, DRYER_ROOM.floorY, 7.5, Math.PI),
];

const shelf: Brush[] = [
  span(
    'wood-shelf',
    v(SHELF.minX, SHELF.topY - SHELF.thick, -ROOM.hz),
    v(SHELF.maxX, SHELF.topY, -ROOM.hz + SHELF.depth),
  ),
  // Bottles and a box of dryer sheets standing on the shelf.
  box('plastic-detergent', v(-20, SHELF.topY + 6, -45), v(6, 12, 4)),
  box('cardboard-sheets', v(-4, SHELF.topY + 4, -45), v(10, 8, 6)),
  box('plastic-bleach', v(45, SHELF.topY + 6, -45), v(6, 12, 4)),
  // Shelf brackets.
  box('metal-bracket', v(-20, SHELF.topY - SHELF.thick - 3, -47), v(1, 6, 6)),
  box('metal-bracket', v(20, SHELF.topY - SHELF.thick - 3, -47), v(1, 6, 6)),
];

/** Wall vent over the hose landing, flush with the last rib (rib 4 spans x 53..59). */
const VENT = { minX: 53, maxX: 59 };

/**
 * Catch ledges that break the long falls into drops of about 11 m (3 hp or
 * less of fall damage, §4), so nav `drop` links can walk bots down:
 *  - right-wall bracket 11 m under the shelf end, 11 m over the last hose rib;
 *  - two wall shelves below the clothesline's right end (beam 60.6 → 49 → 38 → dryer top).
 * They go last in `LAUNDRY_ROOM.brushes` (P51) so the indices of the older
 * brushes, which `src/sim/physics/rapierFailure.test.ts` pins, do not move.
 */
const LEDGE_A = { minX: 54, maxX: 60, minZ: -9, maxZ: 3, topY: 49 };
const LEDGE_B = { minX: 54, maxX: 60, minZ: -20, maxZ: -12, topY: 38 };
const SHELF_CATCH = { minX: 57.4, maxX: ROOM.hx, minZ: -50, maxZ: -45, topY: 61 };
const catchLedges: Brush[] = [
  span(
    'metal-bracket',
    v(SHELF_CATCH.minX, SHELF_CATCH.topY - 1, SHELF_CATCH.minZ),
    v(SHELF_CATCH.maxX, SHELF_CATCH.topY, SHELF_CATCH.maxZ),
  ),
  span(
    'metal-bracket',
    v(LEDGE_A.minX, LEDGE_A.topY - 1, LEDGE_A.minZ),
    v(LEDGE_A.maxX, LEDGE_A.topY, LEDGE_A.maxZ),
  ),
  span(
    'metal-bracket',
    v(LEDGE_B.minX, LEDGE_B.topY - 1, LEDGE_B.minZ),
    v(LEDGE_B.maxX, LEDGE_B.topY, LEDGE_B.maxZ),
  ),
];

/** Rib roof segments over the hose slot, with gaps between them for light. */
const hoseRibs: Brush[] = [0, 1, 2, 3, 4].map((k) => {
  const cx = 16 + 10 * k;
  const clearance = hoseFloorY(cx + 3) + 7;
  return box('metal-hose', v(cx, clearance + 1.5, HOSE.cz), v(6, 3, HOSE.width));
});

const hose: Brush[] = [
  ramp(
    'metal-hose',
    v((HOSE.startX + HOSE.endX) / 2, 0, HOSE.cz),
    HOSE.width,
    HOSE.rise,
    HOSE_RUN,
    Math.PI / 2,
  ),
  // Landing at the top, against the right wall, below the wall vent.
  span('metal-hose', v(HOSE.endX, 0, -ROOM.hz), v(ROOM.hx, HOSE.rise, MACHINE.back)),
  // The vent plate stays inside the last rib's x range (53..59) so its 0.5 m
  // top edge is buried in the rib and no ledge is left for a pawn to wedge on.
  span(
    'metal-vent',
    v(VENT.minX, HOSE.rise + 0.5, -ROOM.hz),
    v(VENT.maxX, HOSE.rise + 8, -ROOM.hz + 0.5),
  ),
  ...hoseRibs,
];

const tableLegs: Brush[] = [
  v(TABLE.minX + 3, 0, TABLE.minZ + 3),
  v(TABLE.maxX - 3, 0, TABLE.minZ + 3),
  v(TABLE.minX + 3, 0, TABLE.maxZ - 3),
  v(TABLE.maxX - 3, 0, TABLE.maxZ - 3),
].map((base) => cyl('metal-leg', base, 2, TABLE.topY - TABLE.thick));

const basketSlat = (min: Vec3, max: Vec3): Brush[] => [
  // Lower and upper slats with a 3 m weave gap between them for rockets.
  span('fabric-basket', v(min.x, TABLE.topY, min.z), v(max.x, TABLE.topY + 4, max.z)),
  span(
    'fabric-basket',
    v(min.x, TABLE.topY + 7, min.z),
    v(max.x, TABLE.topY + BASKET.height, max.z),
  ),
];

/** Slat thickness: wide enough that the rim tops are a walkable strip bots can plan across. */
const BASKET_WALL = 2.75;

const basket: Brush[] = [
  ...basketSlat(v(BASKET.minX, 0, BASKET.maxZ - BASKET_WALL), v(BASKET.maxX, 0, BASKET.maxZ)),
  ...basketSlat(v(BASKET.minX, 0, BASKET.minZ), v(BASKET.minX + BASKET_WALL, 0, BASKET.maxZ)),
  ...basketSlat(v(BASKET.maxX - BASKET_WALL, 0, BASKET.minZ), v(BASKET.maxX, 0, BASKET.maxZ)),
  // Front wall split around the doorway.
  ...basketSlat(v(BASKET.minX, 0, BASKET.minZ), v(BASKET.doorMinX, 0, BASKET.minZ + BASKET_WALL)),
  ...basketSlat(v(BASKET.doorMaxX, 0, BASKET.minZ), v(BASKET.maxX, 0, BASKET.minZ + BASKET_WALL)),
];

const table: Brush[] = [
  span(
    'wood-table',
    v(TABLE.minX, TABLE.topY - TABLE.thick, TABLE.minZ),
    v(TABLE.maxX, TABLE.topY, TABLE.maxZ),
  ),
  ...tableLegs,
  ...basket,
  // Ironing board leaning on the table's near edge, and the iron on the table at its top.
  ramp(
    'fabric-ironing-board',
    v(BOARD_X, 0, (BOARD_FOOT_Z + TABLE.minZ) / 2),
    BOARD_WIDTH,
    TABLE.topY,
    BOARD_RUN,
  ),
  span('metal-iron', v(IRON.minX, TABLE.topY, IRON.minZ), v(IRON.maxX, IRON.plateTop, IRON.maxZ)),
];

/**
 * The iron's body over its plate (P79). Last in `LAUNDRY_ROOM.brushes`, after
 * the P51 catch ledges, so no older brush index moves. `plastic-iron` like the
 * model's shell, so the art script's `metal-iron` group stays the plate alone.
 */
const ironBody: Brush[] = [
  span(
    'plastic-iron',
    v(IRON_BODY.minX, IRON.plateTop, IRON_BODY.minZ),
    v(IRON_BODY.maxX, IRON.noseTop, IRON_BODY.maxZ),
  ),
  ramp(
    'plastic-iron',
    v(BOARD_X, IRON.noseTop, (IRON_BODY.minZ + IRON_BODY.maxZ) / 2),
    IRON_BODY.maxX - IRON_BODY.minX,
    IRON.heelTop - IRON.noseTop,
    IRON_BODY.maxZ - IRON_BODY.minZ,
    Math.PI,
  ),
];

const sink: Brush[] = [
  span('porcelain-sink', v(SINK.minX, 0, SINK.minZ), v(SINK.maxX, SUMP.bottomY, SINK.maxZ)),
  // Basin floor around the drain hole.
  span(
    'porcelain-sink',
    v(SINK.minX, SUMP.bottomY, SINK.minZ),
    v(SINK.cx - SUMP.half, SINK.basinY, SINK.maxZ),
  ),
  span(
    'porcelain-sink',
    v(SINK.cx + SUMP.half, SUMP.bottomY, SINK.minZ),
    v(SINK.maxX, SINK.basinY, SINK.maxZ),
  ),
  span(
    'porcelain-sink',
    v(SINK.cx - SUMP.half, SUMP.bottomY, SINK.minZ),
    v(SINK.cx + SUMP.half, SINK.basinY, SINK.cz - SUMP.half),
  ),
  span(
    'porcelain-sink',
    v(SINK.cx - SUMP.half, SUMP.bottomY, SINK.cz + SUMP.half),
    v(SINK.cx + SUMP.half, SINK.basinY, SINK.maxZ),
  ),
  // Rim, 1 m above the basin floor.
  span(
    'porcelain-rim',
    v(SINK.minX, SINK.basinY, SINK.minZ),
    v(SINK.minX + SINK_RIM, SINK.rimY, SINK.maxZ),
  ),
  span(
    'porcelain-rim',
    v(SINK.maxX - SINK_RIM, SINK.basinY, SINK.minZ),
    v(SINK.maxX, SINK.rimY, SINK.maxZ),
  ),
  span(
    'porcelain-rim',
    v(SINK.minX, SINK.basinY, SINK.minZ),
    v(SINK.maxX, SINK.rimY, SINK.minZ + SINK_RIM),
  ),
  span(
    'porcelain-rim',
    v(SINK.minX, SINK.basinY, SINK.maxZ - SINK_RIM),
    v(SINK.maxX, SINK.rimY, SINK.maxZ),
  ),
  // Faucet on the back rim and the drain pipe at floor level in front.
  cyl('chrome-faucet', v(SINK.cx, SINK.rimY, SINK.maxZ - 1), 3, 12),
  box('metal-pipe', v(-40, 1.5, SINK.minZ - 2), v(3, 3, 4)),
];

/** Clothes pile: five lumps stepping up 1 m each toward a 5 m perch. */
const clothesPile: Brush[] = [
  box('fabric-clothes', v(-44, 0.5, -6), v(20, 1, 24), 0.15),
  box('fabric-clothes', v(-42, 1, -4), v(16, 2, 18), -0.25),
  box('fabric-clothes', v(-40, 1.5, -2), v(12, 3, 14), 0.35),
  box('fabric-clothes', v(-38, 2, 0), v(9, 4, 10), -0.1),
  box('fabric-clothes', v(-36, 2.5, 2), v(6, 5, 7), 0.4),
];

const clothesline: Brush[] = [
  box('rubber-clothesline', v(0, LINE.y, 0), v(2 * ROOM.hx, LINE.size, LINE.size)),
  span(
    'rubber-clothesline',
    v(CROSS_LINE.x - LINE.size / 2, LINE.y - LINE.size / 2, CROSS_LINE.backZ),
    v(CROSS_LINE.x + LINE.size / 2, LINE_TOP, CROSS_LINE.frontZ),
  ),
  // Hanging laundry: thin slabs below the line that block sight lines.
  box('fabric-shirt', v(-30, LINE.y - 14, 0), v(24, 28, 1)),
  box('fabric-sock', v(-10, LINE.y - 8, 0), v(6, 16, 1)),
  box('fabric-shirt', v(12, LINE.y - 14, 0), v(24, 28, 1)),
  box('fabric-sock', v(34, LINE.y - 8, 0), v(6, 16, 1)),
  box('fabric-towel', v(50, LINE.y - 16, 0), v(16, 32, 1)),
  // Towel folded over the line: the landing from the washer's cap trampoline.
  box(
    'fabric-towel',
    v(TOWEL.cx, LINE.y + TOWEL.thick / 2, 0),
    v(TOWEL.width, TOWEL.thick, TOWEL.depth),
  ),
];

const drain: Brush[] = [cyl('steel-drain', v(0, 0, 0), 6, 0.3)];

// ---------------------------------------------------------------------------
// Pads, volumes, placements
// ---------------------------------------------------------------------------

const PAD_FLOOR = 0;

const pads = {
  /** Clothespin in front of the washer → its left rim (clears the front face by 1 m). */
  washer: jumpPad(v(11, PAD_FLOOR, -8), v(11, 40, -24)),
  /** Clothespin in front of the dryer → the dryer top. */
  dryer: jumpPad(v(38, PAD_FLOOR, -8), v(38, 40, -26)),
  /** Clothespin in front of the sink → over the front rim into the basin, clear of the sump. */
  sink: jumpPad(v(-42, PAD_FLOOR, 24), v(-42, 40, 33)),
  /** Detergent cap on the washer's front rim → the towel draped over the clothesline. */
  clothesline: jumpPad(v(WASHER.cx, MACHINE.height, -22), v(WASHER.cx, TOWEL_TOP + 0.5, -2.5)),
  /**
   * Detergent cap in the dryer's back-right corner → straight up the corner to
   * just above the shelf top, beside the 3 m gap between the shelf end and the
   * right wall. Wall dodge left off the wall at the apex to land on the shelf.
   */
  shelf: jumpPad(v(59.2, MACHINE.height, -42.5), v(59.2, SHELF.topY + 0.6, -42.5), v(1.6, 1, 3)),
};

const volumes: VolumeDef[] = [
  {
    kind: 'water',
    box: { min: v(DRUM.minX, DRUM.floorY, DRUM.minZ), max: v(DRUM.maxX, DRUM.waterTop, DRUM.maxZ) },
    deathMessage: 'washed',
  },
  {
    kind: 'damage',
    box: {
      // The plate rim and the body top: anyone standing on the iron burns.
      min: v(IRON.minX, IRON.plateTop, IRON.minZ),
      max: v(IRON.maxX, IRON.heelTop + 1.5, IRON.maxZ),
    },
    damagePerSecond: 10,
  },
  {
    kind: 'kill',
    box: {
      min: v(SINK.cx - SUMP.half, SUMP.bottomY, SINK.cz - SUMP.half),
      max: v(SINK.cx + SUMP.half, SUMP.bottomY + 4, SINK.cz + SUMP.half),
    },
    deathMessage: 'sumped',
  },
  {
    // The drum water drains you (after the iron, which tests find as the first damage volume).
    kind: 'damage',
    box: { min: v(DRUM.minX, DRUM.floorY, DRUM.minZ), max: v(DRUM.maxX, DRUM.waterTop, DRUM.maxZ) },
    damagePerSecond: DRUM_DRAIN_PER_SECOND,
  },
];

const spawns: Pose[] = [
  spawn(v(-50, 0, -40), -Math.PI / 2), // back-left floor, facing +X
  spawn(v(50, 0, -8), Math.PI / 2), // in front of the dryer, facing −X
  spawn(v(-50, 0, 16), -Math.PI / 2), // left floor between the pile and the sink
  spawn(v(48, 0, 40), Math.PI / 2), // front-right floor by the door
  spawn(v(11, MACHINE.height, -32), -Math.PI / 2), // washer left rim
  spawn(v(48, MACHINE.height, -30), Math.PI), // dryer top, facing the room
  spawn(v(-8, TABLE.topY, 40), 0), // table top, facing the room
  spawn(v(30, 0, 8), Math.PI / 2), // floor, center-right
];

const pickups: PickupPlacement[] = [
  // Weapons (§7.1).
  pick('weapon', v(-44, 1, -34), 'assault'),
  pick('weapon', v(44, 1, 34), 'assault'),
  pick('weapon', v(-34, 1, 26), 'mines'),
  pick('weapon', v(22, TABLE.topY + 1, 36), 'rocket'),
  pick('weapon', v(SINK.maxX - 1, SINK.rimY + 1, SINK.cz), 'sniper'),
  pick('weapon', v(DRYER.cx, MACHINE.height + 1, -26), 'shock'),
  pick('weapon', v(0, LINE_TOP + 1, 0), 'shockScoped'),
  pick('weapon', v(54, 1, 28), 'teleporter'),
  pick('weapon', v(14, SHELF.topY + 1, -44), 'redeemer'),
  // Armor and health.
  pick('shieldPack', v(0, 1.3, 0)),
  pick('superShield', v(DRYER.cx, DRYER_ROOM.floorY + 1, -37)),
  pick('healthVial', v(-54, SINK.basinY + 1, 35)),
  pick('healthVial', v(-42, SINK.basinY + 1, 35)),
  pick('healthVial', v(-54, SINK.basinY + 1, 45)),
  pick('healthVial', v(-42, SINK.basinY + 1, 45)),
  pick('healthVial', v(BOARD_X, boardY(-10) + 1, -10)),
  pick('healthVial', v(BOARD_X, boardY(0) + 1, 0)),
  pick('healthVial', v(BOARD_X, boardY(10) + 1, 10)),
  pick('healthPack', v(0, 1, 36)),
  pick('healthPack', v(32, hoseFloorY(32) + 1, HOSE.cz)),
  // Ammo near, not at, its weapon.
  pick('ammo', v(-30, 1, -40), 'assault'),
  pick('ammo', v(36, 1, 10), 'assault'),
  pick('ammo', v(-56, 1, 26), 'mines'),
  pick('ammo', v(20, hoseFloorY(20) + 1, HOSE.cz), 'rocket'),
  pick('ammo', v(-4, TABLE.topY + 1, 44), 'rocket'),
  pick('ammo', v(44, hoseFloorY(44) + 1, HOSE.cz), 'sniper'),
  pick('ammo', v(29, MACHINE.height + 1, -32), 'sniper'),
];

/**
 * Ways down from every dead-end region (P51): one-way `drop` links whose
 * landings are 11 m or less below the takeoff (3 hp of fall damage at most)
 * unless noted, plus the 0.6 m `jump` hops from the beam back onto the towel.
 * Together they give every walking region a link route back to the main
 * floor, so a bot's route graph knows the way down instead of leaving it to
 * the controller's step-off-the-edge fallback (`pickEscape`).
 */
function exitLinks(): NavLinkDef[] {
  const out: NavLinkDef[] = [];
  // Shelf end → wall bracket → last hose rib → hose landing.
  out.push(
    link('drop', v(56.4, SHELF.topY, -47.5), v(58.3, SHELF_CATCH.topY, -47.5)),
    link('drop', v(57.9, SHELF_CATCH.topY, -47.5), v(56.5, 50, -47.5)),
    link('drop', v(58.5, 50, -46), v(59.4, HOSE.rise, -46)),
  );
  // Hose ribs 0..3: off the uphill end onto the ramp between ribs.
  for (const k of [0, 1, 2, 3]) {
    const cx = 16 + 10 * k;
    const roof = hoseFloorY(cx + 3) + 10;
    out.push(link('drop', v(cx + 2.5, roof, HOSE.cz), v(cx + 4.5, hoseFloorY(cx + 4.5), HOSE.cz)));
  }
  // Things standing on the shelf → shelf top.
  out.push(
    link('drop', v(-4, 80, -42.7), v(-4, SHELF.topY, -41)),
    link('drop', v(-20, 84, -43.6), v(-20, SHELF.topY, -41.2)),
    link('drop', v(45, 84, -43.6), v(45, SHELF.topY, -41.2)),
  );
  // Washer lid top (20 m, about 50 hp) → washer top. The drum floor below the
  // rim gets no link: its water drains a pawn in 3 s (§7.1), it is not a ledge.
  out.push(link('drop', v(20, 54, -42.8), v(20, MACHINE.height, -41)));
  // Clothes pile: one step down at a time, then the floor.
  out.push(
    link('drop', v(-52.4, 1, -1.1), v(-54.6, 0, -1.1)),
    link('drop', v(-50.3, 2, -1.1), v(-51.7, 1, -1.1)),
    link('drop', v(-45.4, 3, -1.1), v(-46.6, 2, -1.1)),
    link('drop', v(-41.9, 4, -1.1), v(-43.1, 3, -1.1)),
  );
  // Drain pipe by the sink, the iron plate, the basket rims, the faucet.
  out.push(
    link('drop', v(-40, 3, 26.6), v(-40, 0, 24.8)),
    link('drop', v(BOARD_X, ironTopY(IRON_LINK_Z), IRON_LINK_Z), v(BOARD_X, TABLE.topY, 35.8)),
    link('drop', v(12.6, 34, 36), v(9.5, TABLE.topY, 36)),
    link('drop', v(12.6, 42, 36), v(9.5, TABLE.topY, 36)),
    link('drop', v(SINK.cx, 46, 48.4), v(SINK.cx - 4, SINK.basinY, 45.5)),
  );
  // Clothesline: towel ↔ beam (0.6 m steps), beam end → ledge A → ledge B → dryer top.
  out.push(
    link('drop', v(12.6, TOWEL_TOP, 0), v(11.2, LINE_TOP, 0)),
    link('drop', v(27.4, TOWEL_TOP, 0), v(28.8, LINE_TOP, 0)),
    link('jump', v(11.4, LINE_TOP, 0), v(13, TOWEL_TOP, 0)),
    link('jump', v(28.6, LINE_TOP, 0), v(27, TOWEL_TOP, 0)),
    link('drop', v(58, LINE_TOP, 0), v(58, LEDGE_A.topY, -2.5)),
    link('drop', v(57, LEDGE_A.topY, LEDGE_A.minZ + 0.6), v(57, LEDGE_B.topY, LEDGE_B.maxZ - 0.6)),
    link('drop', v(57, LEDGE_B.topY, LEDGE_B.minZ + 0.6), v(57, MACHINE.height, -21.5)),
  );
  return out;
}

const navLinks: NavLinkDef[] = [
  link('pad', v(11, 0, -8), v(11, MACHINE.height, -28)),
  link('pad', v(38, 0, -8), v(38, MACHINE.height, -31)),
  link('pad', v(-42, 0, 24), v(-42, SINK.basinY, 37)),
  link('pad', v(WASHER.cx, MACHINE.height, -22), v(WASHER.cx, TOWEL_TOP, 0)),
  link('pad', v(59.2, MACHINE.height, -42.5), v(55, SHELF.topY, -42.5)),
  link('jump', v(30, MACHINE.height, -32), v(38, MACHINE.height, -32)),
  link('jump', v(38, MACHINE.height, -32), v(30, MACHINE.height, -32)),
  link('jump', v(SINK.maxX - 1, SINK.rimY, 40), v(TABLE.minX + 2, TABLE.topY, 40)),
  link('jump', v(SINK.cx, SINK.basinY, 36), v(SINK.cx, SINK.rimY, SINK.minZ + 1)),
  link('doubleJump', v(BOARD_X, TABLE.topY, 36), v(BOARD_X, ironTopY(IRON_LINK_Z), IRON_LINK_Z)),
  link('drop', v(59, HOSE.rise, -45), v(59, MACHINE.height, -42)),
  link('drop', v(-36, 5, 2), v(-30, 0, 2)),
  link('translocate', TL_START, TL_END),
  ...exitLinks(),
];

const cameras: CameraDef[] = [
  { name: 'overview', pose: lookAt(v(56, 88, 46), v(0, 20, -10)) },
  { name: 'machines', pose: lookAt(v(-4, 26, 22), v(30, 34, -32)) },
  { name: 'shelf', pose: lookAt(v(10, 80, -4), v(14, 72, -45)) },
  { name: 'table', pose: lookAt(v(-46, 46, 6), v(4, 30, 36)) },
  { name: 'sink', pose: lookAt(v(-20, 46, 12), v(-48, 33, 40)) },
  { name: 'hose', pose: lookAt(v(30, hoseFloorY(30) + 1.6, -47), v(4, 1, -47)) },
];

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

/** Named positions other packets and tests can refer to (feet-on-surface). */
export const LAUNDRY_LANDMARKS: Readonly<Record<string, Vec3>> = Object.freeze({
  drain: v(0, 0.3, 0),
  washerRim: v(11, MACHINE.height, -32),
  dryerTop: v(48, MACHINE.height, -32),
  dryerRoom: v(48, DRYER_ROOM.floorY, -30),
  ventLanding: v(59, HOSE.rise, -47),
  hoseEntrance: v(6, 0, HOSE.cz),
  shelf: v(14, SHELF.topY, -45),
  tableTop: v(0, TABLE.topY, 36),
  basket: v(22, TABLE.topY, 36),
  boardFoot: v(BOARD_X, 0, BOARD_FOOT_Z - 1),
  sinkBasin: v(-54, SINK.basinY, 36),
  sinkRim: v(SINK.maxX - 1, SINK.rimY, 40),
  clotheslineMid: v(0, LINE_TOP, 0),
  crossLineBack: TL_START,
  pileTop: v(-36, 5, 2),
  ironTop: v(BOARD_X, ironTopY(IRON_LINK_Z), IRON_LINK_Z),
});

export const LAUNDRY_ROOM: MapDef = {
  name: 'laundry-room',
  scale: 40,
  brushes: [
    ...shell,
    ...washer,
    ...dryer,
    ...shelf,
    ...hose,
    ...table,
    ...sink,
    ...clothesPile,
    ...clothesline,
    ...drain,
    ...catchLedges,
    ...ironBody,
  ],
  props: [],
  spawns,
  pickups,
  jumpPads: [pads.washer, pads.dryer, pads.sink, pads.clothesline, pads.shelf],
  volumes,
  lights: [
    // One bare bulb, warm, hard shadow (§7.1).
    { kind: 'point', position: v(0, 90, 0), temperatureK: 2700, intensity: 1.4, castShadow: true },
    // Daylight slit from the small window above the shelf.
    {
      kind: 'directional',
      direction: v(0.15, -0.55, 0.8),
      temperatureK: 5500,
      intensity: 1.2,
      castShadow: true,
    },
    { kind: 'ambient', temperatureK: 6500, intensity: 0.3 },
  ],
  navLinks,
  cameras,
  ambience: { loops: ['dryer-tumble', 'washer-slosh', 'pipe-tick'], reverb: 'small-room' },
  // Realistic art bundle (M5, P75): render-only; collision and nav stay on the brushes.
  art: { manifest: '/maps/laundry/art.json' },
};

export default LAUNDRY_ROOM;
