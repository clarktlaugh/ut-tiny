/**
 * Kid's Bedroom: the second map, grey-boxed (docs/DESIGN.md §7.5, P100).
 *
 * Real room 3.5 × 3.0 × 2.4 m at S = 40 → 140 × 120 × 96 m. Meters, +Y up,
 * floor top at y = 0, origin at the room's center. The long axis runs along
 * X; the back wall (window, headboard, toy chest, bookshelf) is at z = −60
 * and the front wall (door) at z = +60.
 *
 * Layout (top-down):
 *
 *   back wall z = −60 ────────────────────────────────────────────────────
 *     headboard   toy chest   blocks   window (y 36..76)  bookshelf (y 48)
  *     x −70..−31  x −31..1    x 1..5   register below     x 30..64, Redeemer
  *     (moving box in the corner behind the desk, x 64..70, z −60..−47)


 *     ┌ bed ────┐                                          lamp arm → top
 *     │ y 22    │  whoopee pad     train loop             ┌ desk y 30 ──┐
 *     │ duvet   │  (−27, −8)  ┌──────────────┐  chair     │ laptop ramp │
 *     │ pillow  │             │  rug, shield │  (36,−14)  │ lamp, cup   │
 *     └─────────┘ z 16        │  (2, 2)      │  backpack  └─────────────┘
 *       duvet ramp            └──────────────┘  foam pad   x 46..70, z −47..1
 *       x −62..−46, z 16..47    x −16..20, z −32..36  (40, −30)
 *     night-light (left wall)                 door x 24..56
 *   front wall z = +60 ─────────────────────────────────────────────────────
 *
 * Conventions (shared with `src/sim/physics/shapes.ts` and the scene view):
 * boxes use full extents, cylinders stand on Y with `size.x` the diameter,
 * ramps climb toward local +Z, `yaw` rotates about +Y (positive turns +X
 * toward −Z). Poses face −Z at yaw 0, so yaw −π/2 faces +X and yaw π faces +Z;
 * positive pitch looks up. Spawn positions are feet-on-surface.
 *
 * Vertical traversal with the §4 movement numbers (jump 1.2 m, double jump
 * 2.4 m, dodge 12 m/s + 3.2 m/s up, 19 m/s² gravity, 0.45 m steps, 46°
 * walkable): the plain-walk ways up are the duvet corner draped off the
 * foot of the bed (35°) and the laptop screen (42°); the block stairs are
 * twenty 1 m jumps; the two pads (the foam block pile and the whoopee
 * cushion) do the big lifts onto the desk and the bed; the Redeemer needs a
 * 1 m hop onto the lamp base, the long lamp arm and a 1.5 m double jump at
 * its end. Drops over ~10.5 m deal fall damage and over ~32 m are lethal, so
 * every tall surface has a chain of drops of 10 m or less back to the floor
 * (`exitLinks`), and pad launches are computed from `DEFAULT_MOVEMENT.gravity`
 * so each apex lands where the comments say.
 *
 * Routes (verified by simulation in `src/demos/bedroom-layout/routes.ts`):
 *  R1 floor → duvet corner ramp (35°) → the bed plateau, 22 m up.
 *  R2 floor → whoopee cushion pad → the bed, landing beside the duvet folds.
  *  R3 floor → the spilled building blocks: twenty 1 m hops along the right
 *     part of the toy chest's front and up its right side to the rim at 20 m.
 *  R4 chest rim → double jump onto the bed; bed → drop onto the rim.
 *  R5 chest rim → drop onto the tray (11 m) → drop to the chest floor →
 *     walk out of the drop-front: the Rocket Launcher is inside.
 *  R6 floor → foam block pile pad → the desk top at 30 m (the Sniper).
 *  R7 desk → laptop screen ramp (42°) → jump across onto bookshelf level 3
 *     (36 m) → drop onto the book tops (34) of level 2 → corridor behind
 *     the books (scoped shock at the missing-book window) → level 1 via the
 *     toy block → the picture book on the floor → floor.
  *  R8 desk → hop onto the lamp base (1 m) → walk the 2 m wide lamp arm
 *     (29°) to its end at 46.5 m → double jump onto the top shelf (48 m) →
 *     the Redeemer beside the trophy. The one route to the top shelf short
 *     of a translocator (R10).
 *  R9 desk → jump onto the chair's back rail (30, a 2 m gap) → armrest (24)
 *     → seat (18) → backpack (9) → floor: the way down from the desk.
 *  R10 laptop screen → translocator onto the top shelf: thrown from the
 *     screen's top edge over the shelf's front onto the Redeemer's end. The
 *     disc flies 28 m/s under §4 gravity, so the bed is far out of its reach.
 *  R11 Under the bed: an 8 m crawl space open on the room side and the foot
 *     end, dust bunnies blocking sight, the Super Shield in the far corner.
 *  R12 The train: three cars on a closed loop around the rug at 9 m/s, a
 *     knockback hazard (10 m/s, 15 damage once per contact); double jump onto
 *     a car (2.4 m) to ride it.
 *  H1 Floor register by the window: the slots between the slats drop you into
 *     the duct (kill volume, "ducted").
 *  H2 The laptop's exhaust strip at the back of the desk burns 10 hp/s.
 *  H3 A plain drop from the bed, the desk or a shelf is 22 to 48 m: fall
 *     damage, lethal from the shelf.
 */
import { DEFAULT_MOVEMENT } from '../sim/movement/config';
import type {
  Brush,
  CameraDef,
  JumpPadDef,
  MapDef,
  MoverDef,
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
function jumpPad(padFeet: Vec3, apexFeet: Vec3, size: Vec3 = v(4, 1, 4)): JumpPadDef {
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

const deg = (d: number): number => (d * Math.PI) / 180;

// ---------------------------------------------------------------------------
// Dimensions (meters at S = 40)
// ---------------------------------------------------------------------------

/** Room interior: x ±70, z ±60, y 0..96. */
const ROOM = { hx: 70, hz: 60, height: 96 };
const WALL = 1;

/**
 * Twin bed along the left wall, headboard on the back wall: a 0.97 × 1.9 m
 * mattress on a frame 0.2 m off the floor → 39 × 76 m plateau at 22 m with an
 * 8 m crawl space under it, open on the room side and at the foot.
 */
const BED = { minX: -70, maxX: -31, minZ: -60, maxZ: 16, topY: 22, underY: 8 };
const HEADBOARD = { thick: 2.5, topY: 36 };
/** Duvet folds on the plateau: 1 m soft steps (cover) and the 4 m pillow at the head end. */
const FOLD_A = { minX: -60, maxX: -40, minZ: -36, maxZ: -12, topY: BED.topY + 1 };
const FOLD_B = { minX: -56, maxX: -44, minZ: -30, maxZ: -18, topY: BED.topY + 2 };
const PILLOW = { minX: -62, maxX: -42, minZ: -57, maxZ: -45, topY: BED.topY + 4 };
/** The duvet corner draped off the foot of the bed: a 35° fabric ramp down to the floor. */
const DUVET_RAMP = { minX: -62, maxX: -46, angle: deg(35) };
const DUVET_RUN = BED.topY / Math.tan(DUVET_RAMP.angle);
const DUVET_FOOT_Z = BED.maxZ + DUVET_RUN;
/** Surface height of the duvet ramp at world z (clamped to the ramp). */
function duvetY(z: number): number {
  const s = Math.min(Math.max(DUVET_FOOT_Z - z, 0), DUVET_RUN);
  return (BED.topY * s) / DUVET_RUN;
}

/**
 * Toy chest against the back wall beside the bed: 0.8 × 0.4 × 0.5 m → 32 × 16
 * × 20 m, lid propped open (render-only, docs/ART.md §1). The walls are 2.5 m
 * thick so the rim is a walkable strip; the drop-front is open below 14 m, a
 * tray shelf spans the back half at 11 m, the bottom panel is a 0.4 m step.
 */
const CHEST = { minX: -31, maxX: 1, minZ: -60, maxZ: -44, topY: 20, wall: 2.5, floorY: 0.4 };
const CHEST_IN = {
  minX: CHEST.minX + CHEST.wall,
  maxX: CHEST.maxX - CHEST.wall,
  minZ: CHEST.minZ,
  maxZ: CHEST.maxZ - CHEST.wall,
};
const CHEST_FRONT_OPEN_Y = 14;
const TRAY = { topY: 10, thick: 1, maxZ: -52 };

/**
 * Building blocks spilled from the chest, stacked as a stair: 1 m risers
 * (2.5 cm wooden cubes stacked by a kid), ten along the right part of the
 * chest's front (the drop-front stays open on the left) then ten up its
 * right side to the rim. Each block is a column from the floor to its top,
 * so the stair is solid; the last front block is a wide landing in the
 * corner, so the turn up the side is a plain walk.
 */
const BLOCK_RISE = 1;
const BLOCKS_FRONT = 10;
const BLOCKS_SIDE = 10;
const BLOCK_COUNT = BLOCKS_FRONT + BLOCKS_SIDE;
const BLOCKS_MIN_X = CHEST.minX + 10;
const BLOCK_FRONT_RUN = (CHEST.maxX - BLOCKS_MIN_X) / BLOCKS_FRONT;
const BLOCK_SIDE_RUN = (CHEST.maxZ - CHEST.minZ) / BLOCKS_SIDE;
const BLOCK_DEPTH = 4;
/** Footprint (min/max corners) and top of block `k` (0-based). */
function blockBounds(k: number): { min: Vec3; max: Vec3; topY: number } {
  const topY = (k + 1) * BLOCK_RISE;
  if (k < BLOCKS_FRONT) {
    const minX = BLOCKS_MIN_X + k * BLOCK_FRONT_RUN;
    return {
      min: v(minX, 0, CHEST.maxZ),
      max: v(
        k === BLOCKS_FRONT - 1 ? CHEST.maxX + BLOCK_DEPTH : minX + BLOCK_FRONT_RUN,
        topY,
        CHEST.maxZ + BLOCK_DEPTH,
      ),
      topY,
    };
  }
  const j = k - BLOCKS_FRONT;
  const maxZ = CHEST.maxZ - j * BLOCK_SIDE_RUN;
  return {
    min: v(CHEST.maxX, 0, maxZ - BLOCK_SIDE_RUN),
    max: v(CHEST.maxX + BLOCK_DEPTH, topY, maxZ),
    topY,
  };
}
/** Feet position on the middle of block `k`'s top. */
function blockTop(k: number): Vec3 {
  const b = blockBounds(k);
  return v((b.min.x + b.max.x) / 2, b.topY, (b.min.z + b.max.z) / 2);
}

/**
 * Bookshelf on the back wall, right of the window: 0.85 × 0.3 × 1.2 m → 34 ×
 * 12 × 48 m. Shelves (1 m) at 12, 24, 36 and the top at 48; books stand along
 * the front edge of level 2 with one missing (the window); a flat picture book
 * on level 3 and a toy block on level 1 break the drops into steps.
 */
const SHELF = { minX: 30, maxX: 64, minZ: -60, maxZ: -48, side: 2, thick: 1 };
const SHELF_LEVELS = [12, 24, 36, 48] as const;
const SHELF_TOP = SHELF_LEVELS[3];
const SHELF_IN = { minX: SHELF.minX + SHELF.side, maxX: SHELF.maxX - SHELF.side };
/** Books on level 2: 6 m deep along the front edge, 10 m tall, a 3 m gap at x 44..47. */
const BOOKS = { minZ: SHELF.maxZ - 6, height: 10, gapMinX: 44, gapMaxX: 47 };
const BOOKS_TOP = SHELF_LEVELS[1] + BOOKS.height;
/** Flat picture book on level 3 (3 m thick) and the toy block on level 1 (3 m). */
const FLAT_BOOK = { minX: 34, maxX: 46, minZ: -58, maxZ: -50, thick: 3 };
const TOY_BLOCK = { minX: 42, maxX: 49, minZ: -54, maxZ: -48, size: 3 };
/** Another picture book dropped on the floor in front of the shelf. */
const FLOOR_BOOK = { minX: 44, maxX: 56, minZ: -48, maxZ: -38, thick: 3 };
const TROPHY = { x: 52, z: -54, diameter: 6, height: 10 };

/**
 * Desk along the right wall: 1.2 × 0.6 × 0.75 m → 48 × 24 × 30 m on two side
 * panels, so the space under it is a 28 m tall cave open to the room.
 */
const DESK = { minX: 46, maxX: 70, minZ: -47, maxZ: 1, topY: 30, thick: 2, panel: 2 };
/** Laptop at the back of the desk: a 0.4 m base, the half-closed screen a 42° ramp. */
const LAPTOP = { minX: 48, maxX: 62, minZ: -46, maxZ: -36, baseThick: 0.4, angle: deg(42) };
const LAPTOP_SCREEN_LEN = 10;
const LAPTOP_SCREEN_RUN = LAPTOP_SCREEN_LEN * Math.cos(LAPTOP.angle);
const LAPTOP_SCREEN_RISE = LAPTOP_SCREEN_LEN * Math.sin(LAPTOP.angle);
const LAPTOP_BASE_TOP = DESK.topY + LAPTOP.baseThick;
const LAPTOP_TOP = LAPTOP_BASE_TOP + LAPTOP_SCREEN_RISE;
const LAPTOP_HINGE_X = LAPTOP.maxX;
/** Surface height of the laptop screen at world x (clamped to the screen). */
function laptopY(x: number): number {
  const s = Math.min(Math.max(x - (LAPTOP_HINGE_X - LAPTOP_SCREEN_RUN), 0), LAPTOP_SCREEN_RUN);
  return LAPTOP_BASE_TOP + (LAPTOP_SCREEN_RISE * s) / LAPTOP_SCREEN_RUN;
}
/** Where the screen's links leave: a step back from the hinge edge, on the slope. */
const LAPTOP_LINK_X = LAPTOP_HINGE_X - 1.5;
/** The screen's hot exhaust strip behind the hinge. */
const EXHAUST = { minX: LAPTOP.maxX, maxX: DESK.maxX, minZ: LAPTOP.minZ, maxZ: LAPTOP.maxZ };
/** Pencil cup on the desk by the window side. */
const CUP = { x: 50, z: -22, diameter: 5, height: 5 };
/**
 * Desk lamp on the right of the desk, well in front of the laptop's exhaust:
 * a 1 m base and a 2 m wide arm (a chunky kids' lamp) climbing at 29° from
 * the base to the back wall, its end 1.5 m below the top shelf: a double
 * jump. The arm is a wedge brush whose flat underside is 1 m above the desk,
 * so it is a wall across the desk and passes over the exhaust strip.
 */
const LAMP = { x: 65, baseZ: -30, baseDiameter: 6, baseHeight: 1, armWidth: 2 };
/** Moving box of outgrown toys shoved into the corner behind the desk, flush with the desk top. */
const MOVING_BOX = { minX: SHELF.maxX, maxX: 70, minZ: -60, maxZ: -47, topY: 30 };
const LAMP_ARM_BASE_Y = DESK.topY + LAMP.baseHeight;
const LAMP_ARM_START_Z = LAMP.baseZ - 1;
const LAMP_ARM_END_Z = -ROOM.hz;
const LAMP_ARM_RUN = LAMP_ARM_START_Z - LAMP_ARM_END_Z;
const LAMP_ARM_TOP_Y = 46.9;
/** Where a pawn stands at the arm's end, pressed against the back wall. */
const LAMP_ARM_STAND_Z = -ROOM.hz + 0.7;
const LAMP_ARM_RISE = LAMP_ARM_TOP_Y - LAMP_ARM_BASE_Y;
/** Surface height of the lamp arm at world z (clamped to the arm). */
function lampArmY(z: number): number {
  const s = Math.min(Math.max(LAMP_ARM_START_Z - z, 0), LAMP_ARM_RUN);
  return LAMP_ARM_BASE_Y + (LAMP_ARM_RISE * s) / LAMP_ARM_RUN;
}

/**
 * Rolling chair spun to face the room, its back rail 2 m from the desk's
 * front edge at desk height: back rail 30 → armrests 24 → seat 18 → the
 * backpack dropped beside it (9) → floor, the way down from the desk.
 */
const CHAIR = { minX: 28, maxX: 44, minZ: -22, maxZ: -6, seatY: 18, seatThick: 2 };
const CHAIR_BACK = { minX: 40, maxX: 44, topY: 30 };
const ARMREST = { topY: 24, thick: 2, width: 2 };
const CHAIR_BASE = { diameter: 14, height: 2, columnDiameter: 3 };
const CHAIR_CENTER_Z = (CHAIR.minZ + CHAIR.maxZ) / 2;
const BACKPACK = { minX: 28, maxX: 44, minZ: -5, maxZ: 7, topY: 9 };

/** Round rug at the room's center, inside the train loop. */
const RUG = { x: 2, z: 2, diameter: 30, thick: 0.3 };

/**
 * Toy train on a closed loop of track around the rug (§7.5): a 0.4 m track
 * bed and three 6 × 3.6 × 2 m cars (5 cm wooden toy cars) at 9 m/s, a little
 * faster than a run. Car roofs are 1.8 m up: a double jump to ride. The cars
 * are modelled along +X, the first leg's direction, and turn to face the
 * track on the other legs (`faceTravel`, P162).
 */
const TRACK = { minX: -16, maxX: 20, minZ: -32, maxZ: 36, width: 4, thick: 0.4 };
const TRAIN = { length: 6, width: 3.6, height: 1.4, speed: 9, cars: 3, spacing: 7 };
const TRAIN_Y = TRACK.thick + TRAIN.height / 2;
const TRAIN_TOP = TRACK.thick + TRAIN.height;
const TRAIN_LOOP = 2 * (TRACK.maxX - TRACK.minX + (TRACK.maxZ - TRACK.minZ));

/** Floor heating register under the window: three slats over the duct. */
const REGISTER = { minX: 8, maxX: 20, minZ: -58, maxZ: -52, slat: 0.8, ductY: -6 };

/** Window on the back wall (blinds are art); night-light socket on the left wall. */
const WINDOW = { minX: -14, maxX: 26, minY: 36, maxY: 76 };
const NIGHT_LIGHT = v(-ROOM.hx, 12, 30);

/** Where the translocator link leaves the laptop screen, and where it lands on the top shelf. */
const TL_START = v(LAPTOP_LINK_X, laptopY(LAPTOP_LINK_X), -41);
const TL_END = v(SHELF_IN.minX + 8, SHELF_TOP, -54);

// ---------------------------------------------------------------------------
// Brushes
// ---------------------------------------------------------------------------

/** Floor in four pieces around the register's duct. */
const floor: Brush[] = [
  span(
    'carpet-floor',
    v(-ROOM.hx - WALL, -WALL, -ROOM.hz - WALL),
    v(REGISTER.minX, 0, ROOM.hz + WALL),
  ),
  span(
    'carpet-floor',
    v(REGISTER.maxX, -WALL, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, 0, ROOM.hz + WALL),
  ),
  span(
    'carpet-floor',
    v(REGISTER.minX, -WALL, -ROOM.hz - WALL),
    v(REGISTER.maxX, 0, REGISTER.minZ),
  ),
  span('carpet-floor', v(REGISTER.minX, -WALL, REGISTER.maxZ), v(REGISTER.maxX, 0, ROOM.hz + WALL)),
  // Duct floor under the register.
  span(
    'metal-duct',
    v(REGISTER.minX, REGISTER.ductY - WALL, REGISTER.minZ),
    v(REGISTER.maxX, REGISTER.ductY, REGISTER.maxZ),
  ),
];

const shell: Brush[] = [
  ...floor,
  span(
    'ceiling-drywall',
    v(-ROOM.hx - WALL, ROOM.height, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, ROOM.height + WALL, ROOM.hz + WALL),
  ),
  span(
    'wall-paint',
    v(-ROOM.hx - WALL, 0, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, ROOM.height, -ROOM.hz),
  ),
  span(
    'wall-paint',
    v(-ROOM.hx - WALL, 0, ROOM.hz),
    v(ROOM.hx + WALL, ROOM.height, ROOM.hz + WALL),
  ),
  span('wall-paint', v(-ROOM.hx - WALL, 0, -ROOM.hz), v(-ROOM.hx, ROOM.height, ROOM.hz)),
  span('wall-paint', v(ROOM.hx, 0, -ROOM.hz), v(ROOM.hx + WALL, ROOM.height, ROOM.hz)),
  // Window glass flush with the back wall (the blinds are art).
  span(
    'glass-window',
    v(WINDOW.minX, WINDOW.minY, -ROOM.hz - 0.5),
    v(WINDOW.maxX, WINDOW.maxY, -ROOM.hz),
  ),
  // Closed door on the front wall, flush with the wall.
  span('wood-door', v(24, 0, ROOM.hz - 0.5), v(56, 80, ROOM.hz)),
  // Night-light plugged into the left wall socket.
  box('emissive-nightlight', v(NIGHT_LIGHT.x + 1, NIGHT_LIGHT.y, NIGHT_LIGHT.z), v(2, 4, 4)),
];

const bedLegs: Brush[] = [
  v(BED.minX + 2, 0, BED.minZ + 2),
  v(BED.maxX - 2, 0, BED.minZ + 2),
  v(BED.minX + 2, 0, BED.maxZ - 2),
  v(BED.maxX - 2, 0, BED.maxZ - 2),
].map((base) => cyl('wood-bedleg', base, 2, BED.underY));

const bed: Brush[] = [
  // Frame and mattress: one slab from the crawl space to the plateau.
  span('fabric-mattress', v(BED.minX, BED.underY, BED.minZ), v(BED.maxX, BED.topY, BED.maxZ)),
  ...bedLegs,
  span(
    'wood-headboard',
    v(BED.minX, 0, BED.minZ),
    v(BED.maxX, HEADBOARD.topY, BED.minZ + HEADBOARD.thick),
  ),
  // Rumpled duvet: two 1 m folds and the pillow.
  span(
    'fabric-duvet',
    v(FOLD_A.minX, BED.topY, FOLD_A.minZ),
    v(FOLD_A.maxX, FOLD_A.topY, FOLD_A.maxZ),
  ),
  span(
    'fabric-duvet',
    v(FOLD_B.minX, FOLD_A.topY, FOLD_B.minZ),
    v(FOLD_B.maxX, FOLD_B.topY, FOLD_B.maxZ),
  ),
  span(
    'fabric-pillow',
    v(PILLOW.minX, BED.topY, PILLOW.minZ),
    v(PILLOW.maxX, PILLOW.topY, PILLOW.maxZ),
  ),
  // The duvet corner draped off the foot: a 35° ramp from the floor to the plateau.
  ramp(
    'fabric-duvet',
    v((DUVET_RAMP.minX + DUVET_RAMP.maxX) / 2, 0, (BED.maxZ + DUVET_FOOT_Z) / 2),
    DUVET_RAMP.maxX - DUVET_RAMP.minX,
    BED.topY,
    DUVET_RUN,
    Math.PI,
  ),
  // Dust bunnies under the bed: lumps that block sight across the crawl space.
  box('fabric-dustbunny', v(-50, 2, -40), v(8, 4, 6), 0.3),
  box('fabric-dustbunny', v(-40, 1.5, -12), v(6, 3, 8), -0.2),
  box('fabric-dustbunny', v(-60, 2.5, 0), v(10, 5, 5), 0.5),
];

const chest: Brush[] = [
  // Bottom panel.
  span('wood-chest', v(CHEST.minX, 0, CHEST.minZ), v(CHEST.maxX, CHEST.floorY, CHEST.maxZ)),
  // Left and right walls, floor to rim.
  span('wood-chest', v(CHEST.minX, 0, CHEST.minZ), v(CHEST_IN.minX, CHEST.topY, CHEST.maxZ)),
  span('wood-chest', v(CHEST_IN.maxX, 0, CHEST.minZ), v(CHEST.maxX, CHEST.topY, CHEST.maxZ)),
  // Front wall: the drop-front is open below 14 m, the lintel above carries the rim.
  span(
    'wood-chest',
    v(CHEST_IN.minX, CHEST_FRONT_OPEN_Y, CHEST_IN.maxZ),
    v(CHEST_IN.maxX, CHEST.topY, CHEST.maxZ),
  ),
  // Tray shelf across the back half.
  span(
    'wood-tray',
    v(CHEST_IN.minX, TRAY.topY - TRAY.thick, CHEST_IN.minZ),
    v(CHEST_IN.maxX, TRAY.topY, TRAY.maxZ),
  ),
];

const blocks: Brush[] = Array.from({ length: BLOCK_COUNT }, (_, k) => {
  const b = blockBounds(k);
  return span(k % 2 ? 'wood-block' : 'plastic-block', b.min, b.max);
});

const bookshelf: Brush[] = [
  span('laminate-shelf', v(SHELF.minX, 0, SHELF.minZ), v(SHELF_IN.minX, SHELF_TOP, SHELF.maxZ)),
  span('laminate-shelf', v(SHELF_IN.maxX, 0, SHELF.minZ), v(SHELF.maxX, SHELF_TOP, SHELF.maxZ)),

  ...SHELF_LEVELS.map((y) =>
    span(
      'laminate-shelf',
      v(SHELF_IN.minX, y - SHELF.thick, SHELF.minZ),
      v(SHELF_IN.maxX, y, SHELF.maxZ),
    ),
  ),
  // Books along the front edge of level 2, one missing: the window.
  span(
    'paper-book',
    v(SHELF_IN.minX, SHELF_LEVELS[1], BOOKS.minZ),
    v(BOOKS.gapMinX, BOOKS_TOP, SHELF.maxZ),
  ),
  span(
    'paper-book',
    v(BOOKS.gapMaxX, SHELF_LEVELS[1], BOOKS.minZ),
    v(SHELF_IN.maxX, BOOKS_TOP, SHELF.maxZ),
  ),
  // A picture book lying flat on level 3, a toy block on level 1, a book on the floor.
  span(
    'paper-book',
    v(FLAT_BOOK.minX, SHELF_LEVELS[2], FLAT_BOOK.minZ),
    v(FLAT_BOOK.maxX, SHELF_LEVELS[2] + FLAT_BOOK.thick, FLAT_BOOK.maxZ),
  ),
  span(
    'plastic-block',
    v(TOY_BLOCK.minX, SHELF_LEVELS[0], TOY_BLOCK.minZ),
    v(TOY_BLOCK.maxX, SHELF_LEVELS[0] + TOY_BLOCK.size, TOY_BLOCK.maxZ),
  ),
  span(
    'paper-book',
    v(FLOOR_BOOK.minX, 0, FLOOR_BOOK.minZ),
    v(FLOOR_BOOK.maxX, FLOOR_BOOK.thick, FLOOR_BOOK.maxZ),
  ),
  // The trophy on the top shelf.
  cyl('metal-trophy', v(TROPHY.x, SHELF_TOP, TROPHY.z), TROPHY.diameter, TROPHY.height),
];

const desk: Brush[] = [
  span(
    'laminate-desk',
    v(DESK.minX, DESK.topY - DESK.thick, DESK.minZ),
    v(DESK.maxX, DESK.topY, DESK.maxZ),
  ),
  span(
    'laminate-desk',
    v(DESK.minX, 0, DESK.minZ),
    v(DESK.maxX, DESK.topY - DESK.thick, DESK.minZ + DESK.panel),
  ),
  span(
    'laminate-desk',
    v(DESK.minX, 0, DESK.maxZ - DESK.panel),
    v(DESK.maxX, DESK.topY - DESK.thick, DESK.maxZ),
  ),
  // Laptop: the base, then the half-closed screen climbing to the hinge at the back.
  span(
    'plastic-laptop',
    v(LAPTOP.minX, DESK.topY, LAPTOP.minZ),
    v(LAPTOP.maxX, LAPTOP_BASE_TOP, LAPTOP.maxZ),
  ),
  ramp(
    'emissive-screen',
    v(LAPTOP.maxX - LAPTOP_SCREEN_RUN / 2, LAPTOP_BASE_TOP, (LAPTOP.minZ + LAPTOP.maxZ) / 2),
    LAPTOP.maxZ - LAPTOP.minZ,
    LAPTOP_SCREEN_RISE,
    LAPTOP_SCREEN_RUN,
    Math.PI / 2,
  ),
  cyl('plastic-cup', v(CUP.x, DESK.topY, CUP.z), CUP.diameter, CUP.height),
  span(
    'cardboard-box',
    v(MOVING_BOX.minX, 0, MOVING_BOX.minZ),
    v(MOVING_BOX.maxX, MOVING_BOX.topY, MOVING_BOX.maxZ),
  ),
  // Lamp: the base disc and the arm.
  cyl('metal-lampbase', v(LAMP.x, DESK.topY, LAMP.baseZ), LAMP.baseDiameter, LAMP.baseHeight),
  ramp(
    'metal-lamp',
    v(LAMP.x, LAMP_ARM_BASE_Y, (LAMP_ARM_START_Z + LAMP_ARM_END_Z) / 2),
    LAMP.armWidth,
    LAMP_ARM_RISE,
    LAMP_ARM_RUN,
    Math.PI,
  ),
];

const chair: Brush[] = [
  cyl(
    'plastic-chairbase',
    v((CHAIR.minX + CHAIR.maxX) / 2, 0, (CHAIR.minZ + CHAIR.maxZ) / 2),
    CHAIR_BASE.diameter,
    CHAIR_BASE.height,
  ),
  cyl(
    'metal-column',
    v((CHAIR.minX + CHAIR.maxX) / 2, CHAIR_BASE.height, (CHAIR.minZ + CHAIR.maxZ) / 2),
    CHAIR_BASE.columnDiameter,
    CHAIR.seatY - CHAIR.seatThick - CHAIR_BASE.height,
  ),
  span(
    'fabric-seat',
    v(CHAIR.minX, CHAIR.seatY - CHAIR.seatThick, CHAIR.minZ),
    v(CHAIR.maxX, CHAIR.seatY, CHAIR.maxZ),
  ),
  // Backrest facing the desk, armrests along both sides.
  span(
    'fabric-seat',
    v(CHAIR_BACK.minX, CHAIR.seatY, CHAIR.minZ),
    v(CHAIR_BACK.maxX, CHAIR_BACK.topY, CHAIR.maxZ),
  ),
  span(
    'plastic-chair',
    v(CHAIR.minX + 2, ARMREST.topY - ARMREST.thick, CHAIR.minZ),
    v(CHAIR_BACK.minX, ARMREST.topY, CHAIR.minZ + ARMREST.width),
  ),
  span(
    'plastic-chair',
    v(CHAIR.minX + 2, ARMREST.topY - ARMREST.thick, CHAIR.maxZ - ARMREST.width),
    v(CHAIR_BACK.minX, ARMREST.topY, CHAIR.maxZ),
  ),
  span(
    'fabric-backpack',
    v(BACKPACK.minX, 0, BACKPACK.minZ),
    v(BACKPACK.maxX, BACKPACK.topY, BACKPACK.maxZ),
  ),
];

const trackBed: Brush[] = [
  span(
    'wood-track',
    v(TRACK.minX - TRACK.width / 2, 0, TRACK.minZ - TRACK.width / 2),
    v(TRACK.maxX + TRACK.width / 2, TRACK.thick, TRACK.minZ + TRACK.width / 2),
  ),
  span(
    'wood-track',
    v(TRACK.minX - TRACK.width / 2, 0, TRACK.maxZ - TRACK.width / 2),
    v(TRACK.maxX + TRACK.width / 2, TRACK.thick, TRACK.maxZ + TRACK.width / 2),
  ),
  span(
    'wood-track',
    v(TRACK.minX - TRACK.width / 2, 0, TRACK.minZ + TRACK.width / 2),
    v(TRACK.minX + TRACK.width / 2, TRACK.thick, TRACK.maxZ - TRACK.width / 2),
  ),
  span(
    'wood-track',
    v(TRACK.maxX - TRACK.width / 2, 0, TRACK.minZ + TRACK.width / 2),
    v(TRACK.maxX + TRACK.width / 2, TRACK.thick, TRACK.maxZ - TRACK.width / 2),
  ),
];

const floorStuff: Brush[] = [
  cyl('carpet-rug', v(RUG.x, 0, RUG.z), RUG.diameter, RUG.thick),
  ...trackBed,
  // Register slats over the duct, flush with the floor; the slots between them are the trap.
  ...[0, 1, 2].map((i) =>
    span(
      'metal-register',
      v(REGISTER.minX, -REGISTER.slat / 2, REGISTER.minZ + 0.4 + i * 2.6 - REGISTER.slat / 2),
      v(REGISTER.maxX, 0, REGISTER.minZ + 0.4 + i * 2.6 + REGISTER.slat / 2),
    ),
  ),
  // Foam block pile beside the desk: two 6 m foam cubes as cover, the pad is a flat one.
  box('foam-block', v(28, 3, -36), v(6, 6, 6), 0.2),
  box('foam-block', v(34, 3, -42), v(6, 6, 6), -0.4),
];

// ---------------------------------------------------------------------------
// Movers, pads, volumes, placements
// ---------------------------------------------------------------------------

/** The train's loop: brush centres over the track bed, clockwise seen from above. */
const TRAIN_PATH: Vec3[] = [
  v(TRACK.minX, TRAIN_Y, TRACK.minZ),
  v(TRACK.maxX, TRAIN_Y, TRACK.minZ),
  v(TRACK.maxX, TRAIN_Y, TRACK.maxZ),
  v(TRACK.minX, TRAIN_Y, TRACK.maxZ),
];

const movers: MoverDef[] = Array.from({ length: TRAIN.cars }, (_, i) => ({
  brush: box(
    i === 0 ? 'wood-train' : 'plastic-train',
    TRAIN_PATH[0]!,
    v(TRAIN.length, TRAIN.height, TRAIN.width),
  ),
  // The cars face along the track and swing round each corner (P162).
  motion: {
    kind: 'path',
    waypoints: TRAIN_PATH,
    speed: TRAIN.speed,
    mode: 'loop',
    faceTravel: true,
  },
  // Cars follow the engine at `spacing` along the loop (the engine leads, so it has the largest phase).
  phase: ((TRAIN.cars - 1 - i) * TRAIN.spacing) / TRAIN_LOOP,
  carry: true,
  contactDamage: 15,
  knockback: 10,
}));

const PAD_FOAM_FEET = v(40, 0, -30);
const PAD_CUSHION_FEET = v(-27, 0, -8);

const pads = {
  /**
   * Foam block pile beside the desk → the desk top, clear of the laptop and
   * the cup. The arc is steep (apex 4 m over the top, 2.5 m past the edge)
   * so it clears the desk's edge instead of hitting its side.
   */
  foam: jumpPad(PAD_FOAM_FEET, v(48.5, DESK.topY + 4, -30), v(6, 1, 6)),
  /** Whoopee cushion against the bed's side → the bed, landing short of the folds. */
  cushion: jumpPad(PAD_CUSHION_FEET, v(-33, BED.topY + 5, -8), v(8, 1, 8)),
};

const volumes: VolumeDef[] = [
  {
    kind: 'kill',
    box: {
      min: v(REGISTER.minX, REGISTER.ductY, REGISTER.minZ),
      max: v(REGISTER.maxX, REGISTER.ductY + 4, REGISTER.maxZ),
    },
    deathMessage: 'ducted',
  },
  {
    kind: 'damage',
    box: {
      min: v(EXHAUST.minX, DESK.topY, EXHAUST.minZ),
      max: v(EXHAUST.maxX, DESK.topY + 3, EXHAUST.maxZ),
    },
    damagePerSecond: 10,
  },
];

const spawns: Pose[] = [
  spawn(v(-20, 0, 50), 0), // front-left floor, facing the room
  spawn(v(44, 0, 44), Math.PI / 2), // by the door, facing −X
  spawn(v(26, 0, -24), Math.PI / 2), // floor between the chair and the track, facing −X
  spawn(v(-24, 0, -36), Math.PI), // in front of the toy chest's open front, facing the room
  spawn(v(-50, BED.topY, 4), 0), // bed plateau at the foot, facing the headboard
  spawn(v(50, DESK.topY, -6), Math.PI), // desk top, facing the room
  spawn(v(38, SHELF_LEVELS[0], -54), Math.PI), // bookshelf level 1, facing the room
  spawn(v(-42, 0, 10), Math.PI), // under the bed by the foot opening, facing out
];

const pickups: PickupPlacement[] = [
  // Weapons (§7.5 and §7 placement logic).
  pick('weapon', v(-20, 1, 40), 'assault'),
  pick('weapon', v(44, 1, -4), 'assault'),
  pick('weapon', v(58, 1, -22), 'mines'),
  pick('weapon', v(-15, CHEST.floorY + 1, -50), 'rocket'),
  pick('weapon', v(50, DESK.topY + 1, 0), 'sniper'),
  pick('weapon', v(-50, FOLD_A.topY + 1, -30), 'shock'),
  pick('weapon', v(41, SHELF_LEVELS[1] + 1, -57), 'shockScoped'),
  pick('weapon', v(40, 1, 54), 'teleporter'),
  pick('weapon', v(40, SHELF_TOP + 1, -54), 'redeemer'),
  // Armor and health.
  pick('shieldPack', v(RUG.x, RUG.thick + 1, RUG.z)),
  pick('superShield', v(-64, 1, -52)),
  pick('healthVial', v(-54, duvetY(40) + 1, 40)),
  pick('healthVial', v(-54, duvetY(32) + 1, 32)),
  pick('healthVial', v(-54, duvetY(24) + 1, 24)),
  pick('healthVial', v(blockTop(5).x, blockTop(5).y + 1, blockTop(5).z)),
  pick('healthVial', v(blockTop(11).x, blockTop(11).y + 1, blockTop(11).z)),
  pick('healthVial', v(blockTop(17).x, blockTop(17).y + 1, blockTop(17).z)),
  pick('healthPack', v(60, 1, -8)),
  pick('healthPack', v(36, SHELF_LEVELS[0] + 1, -54)),
  pick('healthPack', v(36, CHAIR.seatY + 1, -14)),
  // Ammo near, not at, its weapon.
  pick('ammo', v(-40, 1, 40), 'assault'),
  pick('ammo', v(24, 1, 20), 'assault'),
  pick('ammo', v(64, 1, -40), 'mines'),
  pick('ammo', v(-20, TRAY.topY + 1, -55), 'rocket'),
  pick('ammo', v(-40, BED.topY + 1, -45), 'rocket'),
  pick('ammo', v(58, DESK.topY + 1, -30), 'sniper'),
  pick('ammo', v(54, SHELF_LEVELS[2] + 1, -54), 'sniper'),
];

/**
 * Ways down from every dead-end region: one-way `drop` links whose landings
 * are 10 m or less below the takeoff (no fall damage), so a bot's route graph
 * knows the way down instead of leaving it to the controller's step-off
 * fallback (P51 lesson).
 */
function exitLinks(): NavLinkDef[] {
  const out: NavLinkDef[] = [];
  // Bed: folds and the pillow step back down to the plateau; plateau → chest rim.
  out.push(
    link('drop', v(-50, FOLD_B.topY, FOLD_B.maxZ - 0.6), v(-50, FOLD_A.topY, FOLD_B.maxZ + 1.5)),
    link('drop', v(-50, FOLD_A.topY, FOLD_A.maxZ - 0.6), v(-50, BED.topY, FOLD_A.maxZ + 1.5)),
    link('drop', v(-52, PILLOW.topY, PILLOW.maxZ - 0.6), v(-52, BED.topY, PILLOW.maxZ + 1.5)),
    link('drop', v(BED.maxX - 0.6, BED.topY, -52), v(CHEST_IN.minX - 1.2, CHEST.topY, -52)),
  );
  // Chest: rim → tray → chest floor (then walk out of the drop-front).
  out.push(
    link('drop', v(CHEST_IN.minX - 0.8, CHEST.topY, -55), v(CHEST_IN.minX + 2.5, TRAY.topY, -55)),
    link('drop', v(-16, TRAY.topY, TRAY.maxZ + 0.6), v(-16, CHEST.floorY, TRAY.maxZ - 2)),
  );
  // Block stairs: each block steps down to the one before it, the first to the floor.
  for (let k = BLOCK_COUNT - 1; k >= 0; k--) {
    const from = blockTop(k);
    const to = k === 0 ? v(from.x, 0, from.z + BLOCK_DEPTH) : blockTop(k - 1);
    out.push(link('drop', from, to));
  }
  // Bookshelf cascade: top → flat book → level 3 → book tops → corridor; level 2 → toy block → level 1 → floor book → floor.
  out.push(
    link('drop', v(40, SHELF_TOP, -54), v(40, SHELF_LEVELS[2] + FLAT_BOOK.thick, -54)),
    link(
      'drop',
      v(40, SHELF_LEVELS[2] + FLAT_BOOK.thick, FLAT_BOOK.maxZ - 0.6),
      v(40, SHELF_LEVELS[2], FLAT_BOOK.maxZ + 1.5),
    ),
    link('drop', v(56, SHELF_LEVELS[2], SHELF.maxZ - 0.6), v(56, BOOKS_TOP, SHELF.maxZ - 2)),
    link('drop', v(56, BOOKS_TOP, BOOKS.minZ + 0.6), v(56, SHELF_LEVELS[1], BOOKS.minZ - 2)),
    link(
      'drop',
      v(45.5, SHELF_LEVELS[1], SHELF.maxZ - 0.6),
      v(45.5, SHELF_LEVELS[0] + TOY_BLOCK.size, SHELF.maxZ - 2),
    ),
    link(
      'drop',
      v(45.5, SHELF_LEVELS[0] + TOY_BLOCK.size, TOY_BLOCK.minZ + 0.6),
      v(45.5, SHELF_LEVELS[0], TOY_BLOCK.minZ - 1.5),
    ),
    // Trophy → top shelf; headboard → pillow (nothing walks there, the regions still need a way down).
    link(
      'drop',
      v(TROPHY.x, SHELF_TOP + TROPHY.height, TROPHY.z + 2.4),
      v(TROPHY.x, SHELF_TOP, TROPHY.z + 5),
    ),
    link(
      'drop',
      v(-50, HEADBOARD.topY, BED.minZ + HEADBOARD.thick - 0.6),
      v(-50, PILLOW.topY, PILLOW.minZ + 1.5),
    ),
    link('drop', v(52, SHELF_LEVELS[0], SHELF.maxZ - 0.6), v(52, FLOOR_BOOK.thick, SHELF.maxZ + 3)),
    link('drop', v(52, FLOOR_BOOK.thick, FLOOR_BOOK.maxZ - 0.6), v(52, 0, FLOOR_BOOK.maxZ + 1.5)),
    // Top shelf → lamp arm end (the way back from the Redeemer).
    link('drop', v(SHELF.maxX - 0.6, SHELF_TOP, -58), v(LAMP.x, lampArmY(-58), -58)),
  );
  // Desk: laptop top → desk; lamp base → desk; chair cascade down to the floor; foam cubes.
  out.push(
    link(
      'drop',
      v(LAPTOP_LINK_X, laptopY(LAPTOP_LINK_X), LAPTOP.maxZ - 1),
      v(LAPTOP_LINK_X, DESK.topY, LAPTOP.maxZ + 2),
    ),
    link('drop', v(CUP.x, DESK.topY + CUP.height, CUP.z + 2), v(CUP.x, DESK.topY, CUP.z + 4.5)),
    link(
      'drop',
      v(LAMP.x, LAMP_ARM_BASE_Y, LAMP.baseZ + 2.5),
      v(LAMP.x, DESK.topY, LAMP.baseZ + 5),
    ),
    link(
      'drop',
      v(CHAIR_BACK.minX + 1, CHAIR_BACK.topY, CHAIR.minZ + 1),
      v(CHAIR_BACK.minX - 3, ARMREST.topY, CHAIR.minZ + 1),
    ),
    link('drop', v(36, ARMREST.topY, CHAIR.minZ + 1), v(36, CHAIR.seatY, CHAIR.minZ + 4)),
    link('drop', v(36, ARMREST.topY, CHAIR.maxZ - 1), v(36, CHAIR.seatY, CHAIR.maxZ - 4)),
    link('drop', v(36, CHAIR.seatY, CHAIR.maxZ - 0.6), v(36, BACKPACK.topY, BACKPACK.minZ + 3)),
    link('drop', v(36, BACKPACK.topY, BACKPACK.maxZ - 0.6), v(36, 0, BACKPACK.maxZ + 2)),
    link('drop', v(28, 6, -36), v(24, 0, -36)),
    link('drop', v(34, 6, -42), v(34, 0, -47)),
    link(
      'drop',
      v(36, CHAIR_BASE.height, CHAIR_CENTER_Z + CHAIR_BASE.diameter / 2 - 1.2),
      v(36, 0, CHAIR_CENTER_Z + CHAIR_BASE.diameter / 2 + 1.5),
    ),
  );
  // Dust bunnies under the bed → the carpet.
  out.push(
    link('drop', v(-50, 4, -37.5), v(-50, 0, -35)),
    link('drop', v(-40, 3, -8.5), v(-40, 0, -6)),
    link('drop', v(-60, 5, 2), v(-60, 0, 5)),
  );
  // Train cars are movers, not brushes: no nav.
  return out;
}

/** Up links of the block stairs: a jump from each block (or the floor) onto the next. */
function stairLinks(): NavLinkDef[] {
  const out: NavLinkDef[] = [];
  for (let k = 0; k < BLOCK_COUNT; k++) {
    const to = blockTop(k);
    const from = k === 0 ? v(to.x, 0, to.z + BLOCK_DEPTH) : blockTop(k - 1);
    out.push(link('jump', from, to));
  }
  return out;
}

const navLinks: NavLinkDef[] = [
  link('pad', PAD_FOAM_FEET, v(56, DESK.topY, -30)),
  link('pad', PAD_CUSHION_FEET, v(-46, BED.topY, -8)),
  // Chest rim → bed; folds; laptop → shelf level 3; lamp base and arm → top shelf.
  link('doubleJump', v(CHEST_IN.minX - 1.2, CHEST.topY, -52), v(BED.maxX - 2, BED.topY, -52)),
  link('jump', v(-50, BED.topY, FOLD_A.maxZ + 1.5), v(-50, FOLD_A.topY, FOLD_A.maxZ - 1.5)),
  link('jump', v(-50, FOLD_A.topY, FOLD_B.maxZ + 1.5), v(-50, FOLD_B.topY, FOLD_B.maxZ - 1.5)),
  link(
    'jump',
    v(LAPTOP_LINK_X, laptopY(LAPTOP_LINK_X), LAPTOP.minZ + 1),
    v(LAPTOP_LINK_X, SHELF_LEVELS[2], SHELF.maxZ - 2),
  ),
  link('jump', v(LAMP.x, DESK.topY, LAMP.baseZ + 5), v(LAMP.x, LAMP_ARM_BASE_Y, LAMP.baseZ + 2)),
  link(
    'doubleJump',
    v(LAMP.x, lampArmY(LAMP_ARM_STAND_Z), LAMP_ARM_STAND_Z),
    v(SHELF.maxX - 2, SHELF_TOP, LAMP_ARM_STAND_Z + 0.8),
  ),
  // Desk → chair back rail.
  link('jump', v(DESK.minX + 1, DESK.topY, -14), v(CHAIR_BACK.maxX - 1, CHAIR_BACK.topY, -14)),
  // Translocator: the laptop screen's top → the top shelf.
  link('translocate', TL_START, TL_END),
  ...stairLinks(),
  ...exitLinks(),
];

const cameras: CameraDef[] = [
  { name: 'overview', pose: lookAt(v(62, 88, 54), v(-6, 18, -8)) },
  { name: 'bed', pose: lookAt(v(-10, 40, 30), v(-50, 24, -20)) },
  { name: 'chest', pose: lookAt(v(-16, 30, -8), v(-14, 14, -50)) },
  { name: 'bookshelf', pose: lookAt(v(46, 40, -8), v(48, 40, -54)) },
  { name: 'desk', pose: lookAt(v(16, 42, -26), v(56, 32, -22)) },
  { name: 'train', pose: lookAt(v(2, 3, 14), v(2, 2, -31)) },
];

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

/** Named positions other packets and tests can refer to (feet-on-surface). */
export const KIDS_BEDROOM_LANDMARKS: Readonly<Record<string, Vec3>> = Object.freeze({
  rug: v(RUG.x, RUG.thick, RUG.z),
  bedFoot: v(-50, BED.topY, 4),
  bedHead: v(-36, BED.topY, -44),
  foldTop: v(-50, FOLD_B.topY, -24),
  underBed: v(-64, 0, -52),
  duvetFoot: v(-54, 0, DUVET_FOOT_Z + 1),
  chestRim: v(CHEST_IN.minX - 1.2, CHEST.topY, -52),
  chestTray: v(-16, TRAY.topY, -55),
  chestFloor: v(-15, CHEST.floorY, -50),
  stairFoot: v(blockTop(0).x, 0, CHEST.maxZ + BLOCK_DEPTH + 2),
  movingBox: v(65, MOVING_BOX.topY, -50),
  stairTop: blockTop(BLOCK_COUNT - 1),
  deskTop: v(54, DESK.topY, -12),
  laptopTop: v(LAPTOP_LINK_X, laptopY(LAPTOP_LINK_X), -41),
  lampArmEnd: v(LAMP.x, lampArmY(LAMP_ARM_STAND_Z), LAMP_ARM_STAND_Z),
  shelfTop: v(40, SHELF_TOP, -54),
  shelf3: v(50, SHELF_LEVELS[2], -52),
  shelfCorridor: v(41, SHELF_LEVELS[1], -57),
  shelf1: v(38, SHELF_LEVELS[0], -54),
  chairSeat: v(36, CHAIR.seatY, -14),
  backpack: v(36, BACKPACK.topY, 1),
  underDesk: v(58, 0, -20),
  doorFloor: v(40, 0, 54),
  register: v(14, 0, -55),
  /** A car's roof as it passes the loop's back-left corner at tick 0. */
  trainRoof: v(TRACK.minX, TRAIN_TOP, TRACK.minZ),
});

export const KIDS_BEDROOM: MapDef = {
  name: 'kids-bedroom',
  scale: 40,
  brushes: [...shell, ...bed, ...chest, ...blocks, ...bookshelf, ...desk, ...chair, ...floorStuff],
  props: [],
  spawns,
  pickups,
  jumpPads: [pads.foam, pads.cushion],
  volumes,
  movers,
  lights: [
    // Ceiling fixture with a paper shade: warm, soft. No real-time shadow: its direct term
    // bakes (the shade makes it soft anyway; docs/ART.md §8, P160).
    { kind: 'point', position: v(0, 90, 0), temperatureK: 2700, intensity: 1.2, castShadow: false },
    // Daylight through the window blinds: the map's one real-time shadow light (the first
    // `castShadow` light, P160). Swung toward −x so the bars rake the duvet and the carpet
    // (§7.5); it travels toward +z, in through the back wall.
    {
      kind: 'directional',
      direction: v(-0.5, -0.55, 0.65),
      temperatureK: 5500,
      intensity: 1.1,
      castShadow: true,
    },
    // Night-light in the left wall socket: a dim warm glow by the bed.
    {
      kind: 'point',
      position: v(NIGHT_LIGHT.x + 3, NIGHT_LIGHT.y, NIGHT_LIGHT.z),
      temperatureK: 2200,
      intensity: 0.4,
    },
    // The laptop screen.
    { kind: 'point', position: v(56, LAPTOP_TOP + 2, -39), temperatureK: 6500, intensity: 0.5 },
    { kind: 'ambient', temperatureK: 6000, intensity: 0.3 },
  ],
  navLinks,
  cameras,
  ambience: { loops: ['tv-through-wall', 'clock-tick', 'train-clatter'], reverb: 'medium-room' },
  // Realistic art bundle (M6, P106): render-only; collision and nav stay on the brushes,
  // the train's cars ride their movers.
  art: { manifest: '/maps/bedroom/art.json' },
};

export default KIDS_BEDROOM;
