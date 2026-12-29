/**
 * Kitchen: the third map, grey-boxed (docs/DESIGN.md §7.8, P108).
 *
 * Real room 4.0 × 3.5 × 2.6 m at S = 40 → 160 × 140 × 104 m. Meters, +Y up,
 * tile tops at y = 0 (grout lines 0.3 m below), origin at the room's center.
 * The long axis runs along X; the back wall (counter, window, stove, fridge)
 * is at z = −70 and the front wall (door) at z = +70; the counter returns
 * along the west wall (x = −80).
 *
 * Layout (top-down):
 *
 *   back wall z = −70 ──────────────────────────────────────────────────────
 *     cabinets │ rack │ sink (window, sill 46) │ board │ bowl │ stove, hood │ toaster │ fridge
 *     x −80..−56│−56..−43│ −42..−26 (knife bridge) │−24..−8│ −8..4│ 14..44   │ 44..52  │ 52..80 (top 72)
 *     counter top y 36, front edge z −46                                       door ajar x 48..52,
 *   west                                                                        z −42..−14 (top 50)
 *   counter      flour pad (−49, −3)        shield pack (−10, 0)
 *   x −80..−56
 *   z −70..10        ┌ fallen chair ramp ─┐┌ table y 30 ────┐  chair (cushion 20)
 *                    │ x −33..0, z 16..32 ││ x 0..48, z 8..40│  x 50..66   kibble bag (top 10)
 *                    └────────────────────┘└─────────────────┘             dog bowl (68, 56)
 *                                  juice spill x 20..50, z 44..66
 *     door x 20..52
 *   front wall z = +70 ─────────────────────────────────────────────────────
 *
 * Conventions (shared with `src/sim/physics/shapes.ts` and the scene view):
 * boxes use full extents, cylinders stand on Y with `size.x` the diameter,
 * ramps climb toward local +Z, `yaw` rotates about +Y (positive turns +X
 * toward −Z). Poses face −Z at yaw 0, so yaw −π/2 faces +X and yaw π faces +Z;
 * positive pitch looks up. Spawn positions are feet-on-surface.
 *
 * Vertical traversal with the §4 movement numbers (jump 1.2 m, double jump
 * 2.4 m, dodge 12 m/s + 3.2 m/s up, 19 m/s² gravity, 0.45 m steps, 46°
 * walkable): the plain-walk ways up are the dish towel hanging off the oven
 * door (40°) to the counter and the knocked-over chair (42°) to the table; the
 * drying rack's ribs and the fridge door's egg tray are 1 m hops; the pads
 * (a spilled bag of flour, the sponge in the sink, the toaster) do the big
 * lifts and a broom leaning on the west run is its ramp; the steam over the pot lifts you to the range hood; the Redeemer on
 * the fridge top needs the 8 m double jump across from the hood (or the
 * translocator). Drops over ~10.5 m deal fall damage and over ~32 m are
 * lethal, so every tall surface has a chain of drops of 10 m or less back to
 * the tiles (`exitLinks`: magnets down the fridge, the chair cushion and the
 * kibble bag), and pad launches are computed from
 * `DEFAULT_MOVEMENT.gravity` so each apex lands where the comments say.
 *
 * Routes (verified by simulation in `src/demos/kitchen-layout/routes.ts`):
 *  R1 floor → dish towel hanging off the oven door (40°) → the counter at 36 m.
 *  R2 floor → spilled flour bag pad → the west counter run (puff of dust).
 *  R3 counter → drying rack: ten 1 m hops up the ribs to the window sill at
 *     46 m, the Sniper over the sink.
 *  R4 counter → the knife lying across the sink: a 1.4 m blade bridge from
 *     the west rim to the cutting board side; the basin under it is water
 *     with the disposal's hole (kill) at its centre.
 *  R5 sink basin → the sponge pad → out onto the cutting board.
 *  R6 cooktop → the pot lid leaning on the pot (42°) → step over the rim →
 *     drop 10 m into the pot: a round room with the Super Shield.
 *  R7 pot → the steam vent at the pot's centre: a puff (a 5 m/s pad kick)
 *     then the steam column's lift (5 m/s² net) carry you straight up out
 *     of the pot; above the hood the draft under the ceiling blows you north
 *     and you come down on the hood's top at 72 m.
 *  R8 counter → wooden spoon leaning on the toaster (42°) → the slot: when the
 *     toaster pops (every 6 s, up for 3 s) it throws you onto the hood.
 *  R9 hood → double jump the 8 m gap east onto the fridge top: the Redeemer
 *     beside the cereal box. The one route short of a translocator (R13).
 *  R10 fridge top → magnet → notepad → the open fridge door's top (50 m) →
 *     a drawing held by a magnet → the counter: the way down, no drop over
 *     10 m. Hood → two magnets on the fridge's side → the drawing → counter.
 *     West run → a broom leaning on the counter (42°) → the floor.
 *  R11 floor → the egg tray on the inside of the fridge door: twelve 1 m hops
 *     to the top cup, then a jump onto the glass shelf inside the fridge: the
 *     Shock Rifle in the cold; down over the milk jug and a crisper drawer.
 *  R12 floor → knocked-over chair (42°) → the table top at 30 m (the Rocket
 *     Launcher) → the chair cushion (20) → the kibble bag (10) → floor.
 *  R13 hood → translocator across to the fridge top; counter → translocator
 *     onto the fridge door's top.
 *  H1 Burners: the two back burners take turns (8 s, 4 s on each): 20 hp/s
 *     while on. The pot sits on the front-right one, the lid covers the other.
 *  H2 The disposal: the hole in the sink floor kills ("disposed").
 *  H3 The juice spill by the door: friction 0.15, you slide.
 *  H4 A plain drop from the table or the cushion costs health; from the
 *     counter (36 m) or anything higher it kills (§4: lethal past 35 m/s).
 *     The towel, the broom, the lid, the magnets and the chairs are the ways down.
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
 * A round room: `segments` box brushes standing tangent round a circle of
 * `outerRadius` about `center` (the center of the bottom face), `wall` thick
 * and `height` tall. Each segment is a little longer than its chord so the
 * ring closes without gaps.
 */
function ring(
  material: string,
  center: Vec3,
  outerRadius: number,
  wall: number,
  height: number,
  segments = 12,
): Brush[] {
  const mid = outerRadius - wall / 2;
  const length = 2 * mid * Math.tan(Math.PI / segments) + wall * 0.6;
  return Array.from({ length: segments }, (_, i) => {
    const t = (i * 2 * Math.PI) / segments;
    // Long axis along the tangent: local +X after `yaw` is (cos yaw, −sin yaw) in (x, z).
    const yaw = Math.atan2(-Math.cos(t), -Math.sin(t));
    return box(
      material,
      v(center.x + mid * Math.cos(t), center.y + height / 2, center.z + mid * Math.sin(t)),
      v(length, height, wall),
      yaw,
    );
  });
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

// ---------------------------------------------------------------------------
// Dimensions (meters at S = 40)
// ---------------------------------------------------------------------------

/** Room interior: x ±80, z ±70, y 0..104. */
const ROOM = { hx: 80, hz: 70, height: 104 };
const WALL = 1;

/**
 * Floor: 0.5 m ceramic tiles (20 m) on a 1.5 cm grout grid (0.6 m), the grout
 * 0.3 m below the tile tops. Tile tops are y = 0; everything stands on them.
 */
const TILE = { pitch: 20, gap: 0.6, thick: 0.3 };
const GROUT_Y = -TILE.thick;

/**
 * Counter run along the back wall and the west wall: 0.6 m deep, 0.9 m high
 * → 24 m deep, top at 36 m on cabinet boxes with a 0.1 m toe kick.
 */
const COUNTER = { topY: 36, thick: 2, depth: 24, kickY: 4, kickIn: 4, bodyIn: 2 };
/** The back run's front edge and the west run's front edge. */
const BACK_FRONT_Z = -ROOM.hz + COUNTER.depth;
const WEST_FRONT_X = -ROOM.hx + COUNTER.depth;
/** The west run ends short of the front wall. */
const WEST_END_Z = 10;
/** Upper cabinets: 0.35 m deep from 1.4 m up to the ceiling (a soffit, so no dusty tops). */
const UPPER = { bottomY: 56, depth: 14 };

/**
 * The window over the sink: glass flush with the back wall, a stone sill
 * 0.1 m deep at 1.15 m (46 m), the top rib of the drying rack reaches it.
 */
const WINDOW = { minX: -46, maxX: -14, minY: 46, maxY: 90 };
const SILL = { minX: -48, maxX: -12, topY: 46, thick: 2, depth: 4 };

/**
 * Farmhouse sink: a 0.4 × 0.55 m basin, 0.2 m deep → 16 × 22 m, floor at
 * 28 m, with 1 m rims (too narrow to walk) and the disposal's 4 m hole in the
 * middle of its floor. Water fills it to 34 m.
 */
const BASIN = { minX: -42, maxX: -26, minZ: -69, maxZ: -47, floorY: 28, waterTop: 34 };
const DISPOSAL = { half: 2, bottomY: 20 };
const BASIN_CX = (BASIN.minX + BASIN.maxX) / 2;
const BASIN_CZ = (BASIN.minZ + BASIN.maxZ) / 2;
/** Faucet standing in the basin's back-west corner (off the sill, out of the sponge's flight), spout toward the middle. */
const FAUCET = { x: -40, z: -64.5, diameter: 2.5, height: 22 };
/** The sponge in the back of the basin: a 4 m foam block, the pad on its top. */
const SPONGE = { minX: -37, maxX: -33, minZ: -66, maxZ: -62, topY: BASIN.floorY + 1 };

/**
 * Drying rack west of the sink: ten wire ribs, 1 m apart in height, each a
 * 2 m bar 12 m long, stepping back from 3 m behind the counter's front edge to
 * the sill.
 */
const RACK = { minX: -56, maxX: -44, ribs: 10, rise: 1, bar: 2, run: 2, frontZ: -49 };
/** Footprint and top of rib `k` (0-based). */
function ribBounds(k: number): { min: Vec3; max: Vec3; topY: number } {
  const topY = COUNTER.topY + (k + 1) * RACK.rise;
  const maxZ = RACK.frontZ - k * RACK.run;
  return {
    min: v(RACK.minX, COUNTER.topY, maxZ - RACK.bar),
    max: v(RACK.maxX, topY, maxZ),
    topY,
  };
}
/** Feet position on the middle of rib `k`. */
function ribTop(k: number): Vec3 {
  const b = ribBounds(k);
  return v((b.min.x + b.max.x) / 2, b.topY, (b.min.z + b.max.z) / 2);
}

/** Cutting board east of the sink (4 cm thick) and the knife lying across the basin beside it. */
const BOARD = { minX: -24, maxX: -8, minZ: -66, maxZ: -52, topY: COUNTER.topY + 1.6 };
const KNIFE = {
  minX: -43.5,
  handleX: -32,
  maxX: -24.5,
  z: -53,
  width: 1.4,
  bladeTop: COUNTER.topY + 0.4,
  handleTop: COUNTER.topY + 0.4,
};
/** Fruit bowl with four oranges on the counter east of the board. */
const BOWL = { x: -2, z: -58, diameter: 12, height: 4 };
const ORANGE = { diameter: 3.6, height: 3.6, offset: 3 };
const BOWL_TOP = COUNTER.topY + BOWL.height;
/** Orange centres on the bowl (x, z). */
const ORANGES = [-1, 1].flatMap((sx) =>
  [-1, 1].map((sz) => ({ x: BOWL.x + sx * ORANGE.offset, z: BOWL.z + sz * ORANGE.offset })),
);

/**
 * Slide-in range: 0.75 m wide, cooktop at counter height, an 8 m back panel,
 * four burners; the stock pot (0.4 m, 16 m) on the front-right burner.
 */
const STOVE = { minX: 14, maxX: 44, panelDepth: 3, panelTop: 44 };
const BURNER = { diameter: 8, height: 0.4 };
/** The two back burners cycle; the front-left one is under the lid, the pot sits on the front-right. */
const BURNERS = [v(21, 0, -64), v(36, 0, -64), v(21, 0, -52)];
const HOT_BURNERS = BURNERS.slice(0, 2);
const POT = { x: 36, z: -52, outerRadius: 8, wall: 1, height: 12, bottom: 2 };
const POT_FLOOR_Y = COUNTER.topY + POT.bottom;
/** The range hood's top (the hood itself is defined with the stove below). */
const HOOD_TOP_Y = 72;
const POT_RIM_Y = COUNTER.topY + POT.height;
/**
 * The steam over the pot: a 10 × 7 m column over the pot's centre, up to 70 m,
 * with 24 m/s² of straight lift (5 m/s² net); above the hood's top, where no
 * standing pawn reaches, a draft blows north at `DRAFT.push` m/s² so the lift
 * sets you down on the hood. The column is straight so nobody drifts under
 * the hood on the way up, whatever height they start from; the draft starts
 * above the hood's top so the crossing of its face happens above it. A small
 * pad on the pot floor at the column's centre (the vent's puff) kicks a pawn
 * straight up at `kick` m/s, replacing its run so it does not carry out of
 * the column's side; the column then lifts it. `steamPad`, `STEAM_LANDING` and
 * `steamLandingFrom` are solved from these numbers.
 */
const STEAM = {
  minX: POT.x - 5,
  maxX: POT.x + 5,
  minZ: POT.z - 3,
  maxZ: POT.z + 4,
  topY: 70,
  push: 24,
  kick: 5,
  padSize: v(3, 1, 2),
};
/** The draft over the hood: a horizontal push toward the back wall, above any standing pawn. */
const DRAFT = { minY: HOOD_TOP_Y + 2.2, maxY: 95, minZ: -ROOM.hz, maxZ: POT.z + 8, push: 11 };
/** Where the steam sets down a pawn that starts at rest at `startZ`, `kick` m/s up. */
function steamLandingFrom(startZ: number, kick: number): Vec3 {
  const net = STEAM.push - GRAVITY;
  const exit = Math.sqrt(kick ** 2 + 2 * net * (STEAM.topY - POT_FLOOR_Y));
  const toDraft = DRAFT.minY - STEAM.topY;
  const vd = Math.sqrt(exit ** 2 - 2 * GRAVITY * toDraft);
  const dwell = (2 * vd) / GRAVITY;
  const vz = DRAFT.push * dwell;
  const toHood = (-vd + Math.sqrt(vd ** 2 + 2 * GRAVITY * (DRAFT.minY - HOOD_TOP_Y))) / GRAVITY;
  return v(POT.x, HOOD_TOP_Y, startZ - (0.5 * DRAFT.push * dwell ** 2 + vz * toHood));
}
/** Where the steam sets a pawn down on the hood (launched from the pad's centre). */
const STEAM_LANDING: Vec3 = steamLandingFrom(POT.z, STEAM.kick);
/** The pot lid leaning on the pot's west side: a 42° ramp from the cooktop to the rim. */
const LID = { width: 8, angle: deg(42) };
const LID_RISE = POT_RIM_Y - COUNTER.topY;
const LID_RUN = LID_RISE / Math.tan(LID.angle);
const LID_TOP_X = POT.x - POT.outerRadius;
/**
 * Range hood over the back of the stove: 0.75 × 0.35 m, bottom at 1.5 m, top at
 * 1.8 m. It reaches 4 m past the steam column's north side, so the hood's east
 * face carries the side magnets clear of the toaster's arc (z −61 .. −65).
 */
const HOOD = {
  minX: STOVE.minX,
  maxX: STOVE.maxX,
  minZ: -ROOM.hz,
  maxZ: -56,
  minY: 60,
  topY: HOOD_TOP_Y,
};
/** The dish towel hanging from the oven door handle to the floor: a 40° ramp, 16 m wide. */
const TOWEL = { minX: 20, maxX: 36, angle: deg(40) };
const TOWEL_RUN = COUNTER.topY / Math.tan(TOWEL.angle);
const TOWEL_FOOT_Z = BACK_FRONT_Z + TOWEL_RUN;
/** Surface height of the towel at world z (clamped to the ramp). */
function towelY(z: number): number {
  const s = Math.min(Math.max(TOWEL_FOOT_Z - z, 0), TOWEL_RUN);
  return (COUNTER.topY * s) / TOWEL_RUN;
}

/**
 * Toaster on the counter stub between the stove and the fridge: 0.18 × 0.28
 * × 0.2 m → 7 × 11 × 8 m, the slot on top. A wooden spoon leans on its front
 * (42°) from the counter to the top.
 */
const TOASTER = { minX: 44.5, maxX: 51.5, minZ: -69.5, maxZ: -58.5, topY: COUNTER.topY + 8 };
const SLOT = { minX: 46, maxX: 50, minZ: -67, maxZ: -61 };
const SPOON = { x: 48, width: 3, angle: deg(42) };
const SPOON_RISE = TOASTER.topY - COUNTER.topY;
const SPOON_RUN = SPOON_RISE / Math.tan(SPOON.angle);
/** The toaster pops every 6 s and the slice stays up for 3 s. */
const TOASTER_SCHEDULE: ScheduleDef = { period: 6, active: 3 };

/**
 * Top-freezer fridge in the back-right corner: 0.7 × 0.7 × 1.8 m → 28 × 28 ×
 * 72 m. The fresh-food door is swung open 90° along the fridge's west front
 * corner; the freezer door is closed. Inside: a glass shelf, a milk jug and
 * two crisper drawers; on the doors: magnets, a notepad and a drawing.
 */
const FRIDGE = { minX: 52, maxX: 80, minZ: -ROOM.hz, maxZ: -42, topY: 72, wall: 2 };
const FRESH = {
  minX: FRIDGE.minX + FRIDGE.wall,
  maxX: FRIDGE.maxX - FRIDGE.wall,
  minZ: FRIDGE.minZ + FRIDGE.wall,
  maxZ: FRIDGE.maxZ,
  floorY: 1,
  topY: 48,
};
const FREEZER_BOTTOM_Y = 52;
const DOOR = { minX: 48, maxX: 52, minZ: FRIDGE.maxZ, maxZ: -14, minY: 2, topY: 50 };
const SHELF = { minZ: -56, maxZ: FRESH.maxZ - 1, topY: 13, thick: 1 };
const JUG = { minX: 57, maxX: 63, minZ: -59, maxZ: -53, topY: 12 };
const CRISPER = { minZ: FRESH.minZ, maxZ: -58, topY: 11, gap: 1 };
const CRISPER_MID_X = (FRESH.minX + FRESH.maxX) / 2;
/** Egg tray on the inside of the open door: twelve cups, 1 m risers, from the floor to the hinge end. */
const EGG = { minX: DOOR.maxX, maxX: DOOR.maxX + 4, cups: 12, rise: 1 };
const EGG_RUN = (DOOR.maxZ - DOOR.minZ) / EGG.cups;
/** Footprint and top of egg cup `k` (0-based): cup 0 at the door's far end, the last at the hinge. */
function cupBounds(k: number): { min: Vec3; max: Vec3; topY: number } {
  const topY = (k + 1) * EGG.rise;
  const maxZ = DOOR.maxZ - k * EGG_RUN;
  return { min: v(EGG.minX, 0, maxZ - EGG_RUN), max: v(EGG.maxX, topY, maxZ), topY };
}
function cupTop(k: number): Vec3 {
  const b = cupBounds(k);
  return v((b.min.x + b.max.x) / 2, b.topY, (b.min.z + b.max.z) / 2);
}
/**
 * Magnets, a notepad and a drawing on the fridge: platforms down from the top
 * (R10). Each lies right under the edge above it (a pawn stepping off an
 * edge barely carries speed) and is 12 m deep, so a running jump lands too.
 */
const MAGNET_1 = { minX: 54, maxX: 62, minZ: FRIDGE.maxZ, maxZ: -30, topY: 62, thick: 1 };
const NOTEPAD = { minX: 52, maxX: 68, minZ: FRIDGE.maxZ, maxZ: -30, topY: 56, thick: 1 };
/** A cookbook on the counter stub, overhanging the front edge under the drawing: the last step down. */
const COOKBOOK = { minX: 44, maxX: 52, minZ: -47, maxZ: -40, topY: COUNTER.topY + 2 };
const DRAWING = { minX: 36, maxX: 48, minZ: DOOR.minZ, maxZ: -30, topY: 43, thick: 1 };
/**
 * Two magnets on the fridge's west side, reaching to the hood's east face,
 * south of the toaster (clear of its arc): the way down from the hood, 9 and
 * 10 m steps to the drawing.
 */
const SIDE_MAGNET_A = { minX: HOOD.maxX, maxX: 52, minZ: -57, maxZ: -48, topY: 63, thick: 1 };
const SIDE_MAGNET_B = { minX: HOOD.maxX, maxX: 52, minZ: -50, maxZ: -42, topY: 53, thick: 1 };
/** Cereal box at the back of the fridge top. */
const CEREAL = { minX: 70, maxX: 78, minZ: -69, maxZ: -66.2, height: 10 };

/**
 * Kitchen table (1.2 × 0.8 × 0.75 m → 48 × 32 × 30 m) right of centre with
 * three chairs: one pushed in on the north side (its back rail 4 m off the
 * table edge), one on the east side tucked 2 m under the table's edge with a
 * tied cushion, and a tall ladder-back knocked over on the west side as a
 * 42° ramp to the top.
 */
const TABLE = { minX: 0, maxX: 48, minZ: 8, maxZ: 40, topY: 30, thick: 2, leg: 3 };
const CHAIR = { seatY: 18, seatThick: 2, railTop: 30, leg: 2 };
/** East chair: seat, cushion, back rail (east side), stretcher rung. */
const CHAIR_E = { minX: 46, maxX: 62, minZ: 16, maxZ: 32 };
const CUSHION = { thick: 2 };
const CUSHION_TOP = CHAIR.seatY + CUSHION.thick;
const RUNG = { minX: 44, maxX: 48, topY: 10, thick: 1 };
/**
 * North chair, pushed in: its seat under the table top with a kid's booster
 * seat on it (1.5 m under the top, so nothing stands there), its back rail
 * just off the table's edge.
 */
const CHAIR_N = { minX: 12, maxX: 28, minZ: 6, maxZ: 22, railDepth: 2 };
const BOOSTER_TOP = TABLE.topY - TABLE.thick - 1.5;
/** The knocked-over chair: a 42° ramp from the floor to the table's west edge. */
const FALLEN = { angle: deg(42), minZ: 16, maxZ: 32 };
const FALLEN_RUN = TABLE.topY / Math.tan(FALLEN.angle);
const FALLEN_FOOT_X = TABLE.minX - FALLEN_RUN;
/** Surface height of the fallen chair at world x (clamped to the ramp). */
function fallenY(x: number): number {
  const s = Math.min(Math.max(x - FALLEN_FOOT_X, 0), FALLEN_RUN);
  return (TABLE.topY * s) / FALLEN_RUN;
}

/** Bag of kibble lying flat against the chair's south side (0.4 × 0.4 × 0.25 m), the dog bowl and kibble beside it. */
const KIBBLE_BAG = { minX: 52, maxX: 68, minZ: 32, maxZ: 48, topY: 10 };
const DOG_BOWL = { x: 68, z: 56, diameter: 10, height: 1.4 };
const KIBBLE = { diameter: 2.4, height: 1.6 };
const KIBBLE_SPOTS = [
  v(60, 0, 54),
  v(62, 0, 60),
  v(74, 0, 62),
  v(76, 0, 54),
  v(66, 0, 64),
  v(50, 0, 54),
];
/** The juice spill by the door. */
const SPILL = { minX: 20, maxX: 50, minZ: 44, maxZ: 66, friction: 0.15 };
/** Spilled bag of flour on the floor in front of the west counter: a low (0.4 m, walkable) mound, the pad on top. */
const FLOUR = { minX: -52, maxX: -46, minZ: -6, maxZ: 0, topY: 0.4 };
/** A broom leaning on the west counter's front edge: a 3 m wide 42° ramp to the floor. */
const BROOM = { z: -30, width: 3, angle: deg(42) };
const BROOM_RUN = COUNTER.topY / Math.tan(BROOM.angle);
const BROOM_FOOT_X = WEST_FRONT_X + BROOM_RUN;

/** Front-wall door. */
const FRONT_DOOR = { minX: 20, maxX: 52, height: 84 };

/** Translocator links: hood → fridge top, counter stub → fridge door top. */
const TL_HOOD_START = v(40, HOOD.topY, -65);
const TL_HOOD_END = v(58, FRIDGE.topY, -60);
const TL_DOOR_START = v(44, COUNTER.topY, -48);
const TL_DOOR_END = v(50, DOOR.topY, -30);

// ---------------------------------------------------------------------------
// Brushes
// ---------------------------------------------------------------------------

/** Grout slab under everything, then the tiles on a 20 m grid. */
const floor: Brush[] = [
  span(
    'tile-grout',
    v(-ROOM.hx - WALL, GROUT_Y - WALL, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, GROUT_Y, ROOM.hz + WALL),
  ),
];
for (let ix = 0; ix < (2 * ROOM.hx) / TILE.pitch; ix++) {
  for (let iz = 0; iz < (2 * ROOM.hz) / TILE.pitch; iz++) {
    const x0 = -ROOM.hx + ix * TILE.pitch;
    const z0 = -ROOM.hz + iz * TILE.pitch;
    floor.push(
      span(
        'tile-floor',
        v(x0 + TILE.gap / 2, GROUT_Y, z0 + TILE.gap / 2),
        v(x0 + TILE.pitch - TILE.gap / 2, 0, z0 + TILE.pitch - TILE.gap / 2),
      ),
    );
  }
}

const shell: Brush[] = [
  ...floor,
  span(
    'ceiling-drywall',
    v(-ROOM.hx - WALL, ROOM.height, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, ROOM.height + WALL, ROOM.hz + WALL),
  ),
  span(
    'wall-paint',
    v(-ROOM.hx - WALL, GROUT_Y, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, ROOM.height, -ROOM.hz),
  ),
  span(
    'wall-paint',
    v(-ROOM.hx - WALL, GROUT_Y, ROOM.hz),
    v(ROOM.hx + WALL, ROOM.height, ROOM.hz + WALL),
  ),
  span('wall-paint', v(-ROOM.hx - WALL, GROUT_Y, -ROOM.hz), v(-ROOM.hx, ROOM.height, ROOM.hz)),
  span('wall-paint', v(ROOM.hx, GROUT_Y, -ROOM.hz), v(ROOM.hx + WALL, ROOM.height, ROOM.hz)),
  // Window glass flush with the back wall over the sink.
  span(
    'glass-window',
    v(WINDOW.minX, WINDOW.minY, -ROOM.hz - 0.5),
    v(WINDOW.maxX, WINDOW.maxY, -ROOM.hz),
  ),
  // Closed door on the front wall.
  span(
    'wood-door',
    v(FRONT_DOOR.minX, 0, ROOM.hz - 0.5),
    v(FRONT_DOOR.maxX, FRONT_DOOR.height, ROOM.hz),
  ),
  // Tile backsplash between the counter and the upper cabinets (under the window only to the sill).
  span(
    'tile-backsplash',
    v(-ROOM.hx, COUNTER.topY, -ROOM.hz),
    v(WINDOW.minX, UPPER.bottomY, -ROOM.hz + 0.5),
  ),
  span(
    'tile-backsplash',
    v(WINDOW.minX, COUNTER.topY, -ROOM.hz),
    v(WINDOW.maxX, WINDOW.minY, -ROOM.hz + 0.5),
  ),
  span(
    'tile-backsplash',
    v(WINDOW.maxX, COUNTER.topY, -ROOM.hz),
    v(FRIDGE.minX, UPPER.bottomY, -ROOM.hz + 0.5),
  ),
  span(
    'tile-backsplash',
    v(-ROOM.hx, COUNTER.topY, -ROOM.hz),
    v(-ROOM.hx + 0.5, UPPER.bottomY, WEST_END_Z),
  ),
  // Window sill: stone, 0.1 m deep, the top rib of the rack meets it.
  span(
    'stone-sill',
    v(SILL.minX, SILL.topY - SILL.thick, -ROOM.hz),
    v(SILL.maxX, SILL.topY, -ROOM.hz + SILL.depth),
  ),
  // Upper cabinets to the ceiling: the west run, and the back run either side of the window (the hood takes the stove).
  span(
    'wood-cabinet',
    v(-ROOM.hx, UPPER.bottomY, -ROOM.hz),
    v(-ROOM.hx + UPPER.depth, ROOM.height, 0),
  ),
  span(
    'wood-cabinet',
    v(-ROOM.hx + UPPER.depth, UPPER.bottomY, -ROOM.hz),
    v(WINDOW.minX, ROOM.height, -ROOM.hz + UPPER.depth),
  ),
  span(
    'wood-cabinet',
    v(WINDOW.maxX, UPPER.bottomY, -ROOM.hz),
    v(STOVE.minX, ROOM.height, -ROOM.hz + UPPER.depth),
  ),
];

/** Cabinet boxes and counter top for a run along the back wall between `minX` and `maxX`. */
function backCounter(minX: number, maxX: number): Brush[] {
  return [
    span(
      'wood-cabinet',
      v(minX, GROUT_Y, -ROOM.hz),
      v(maxX, COUNTER.kickY, BACK_FRONT_Z - COUNTER.kickIn),
    ),
    span(
      'wood-cabinet',
      v(minX, COUNTER.kickY, -ROOM.hz),
      v(maxX, COUNTER.topY - COUNTER.thick, BACK_FRONT_Z - COUNTER.bodyIn),
    ),
    span(
      'stone-counter',
      v(minX, COUNTER.topY - COUNTER.thick, -ROOM.hz),
      v(maxX, COUNTER.topY, BACK_FRONT_Z),
    ),
  ];
}

const counters: Brush[] = [
  // Back run west of the sink, between the sink and the stove, and the stub east of the stove.
  ...backCounter(-ROOM.hx, BASIN.minX),
  ...backCounter(BASIN.maxX, STOVE.minX),
  ...backCounter(STOVE.maxX, FRIDGE.minX),
  // Sink: 1 m rims, the basin's floor in four pieces round the disposal's hole, the hole's bottom.
  span(
    'stone-counter',
    v(BASIN.minX, BASIN.floorY, -ROOM.hz),
    v(BASIN.maxX, COUNTER.topY, BASIN.minZ),
  ),
  span(
    'stone-counter',
    v(BASIN.minX, BASIN.floorY, BASIN.maxZ),
    v(BASIN.maxX, COUNTER.topY, BACK_FRONT_Z),
  ),
  span(
    'wood-cabinet',
    v(BASIN.minX, GROUT_Y, -ROOM.hz),
    v(BASIN.maxX, COUNTER.kickY, BACK_FRONT_Z - COUNTER.kickIn),
  ),
  span(
    'wood-cabinet',
    v(BASIN.minX, COUNTER.kickY, -ROOM.hz),
    v(BASIN_CX - DISPOSAL.half, BASIN.floorY, BACK_FRONT_Z - COUNTER.bodyIn),
  ),
  span(
    'wood-cabinet',
    v(BASIN_CX + DISPOSAL.half, COUNTER.kickY, -ROOM.hz),
    v(BASIN.maxX, BASIN.floorY, BACK_FRONT_Z - COUNTER.bodyIn),
  ),
  span(
    'wood-cabinet',
    v(BASIN_CX - DISPOSAL.half, COUNTER.kickY, -ROOM.hz),
    v(BASIN_CX + DISPOSAL.half, BASIN.floorY, BASIN_CZ - DISPOSAL.half),
  ),
  span(
    'wood-cabinet',
    v(BASIN_CX - DISPOSAL.half, COUNTER.kickY, BASIN_CZ + DISPOSAL.half),
    v(BASIN_CX + DISPOSAL.half, BASIN.floorY, BACK_FRONT_Z - COUNTER.bodyIn),
  ),
  span(
    'steel-disposal',
    v(BASIN_CX - DISPOSAL.half, COUNTER.kickY, BASIN_CZ - DISPOSAL.half),
    v(BASIN_CX + DISPOSAL.half, DISPOSAL.bottomY, BASIN_CZ + DISPOSAL.half),
  ),
  // Steel basin walls inside the stone (render-only thickness, a 0.5 m lip under the rim).
  span(
    'steel-sink',
    v(BASIN.minX, BASIN.floorY - 0.5, BASIN.minZ),
    v(BASIN.minX + 0.5, COUNTER.topY, BASIN.maxZ),
  ),
  span(
    'steel-sink',
    v(BASIN.maxX - 0.5, BASIN.floorY - 0.5, BASIN.minZ),
    v(BASIN.maxX, COUNTER.topY, BASIN.maxZ),
  ),
  // Faucet and spout.
  cyl('steel-faucet', v(FAUCET.x, BASIN.floorY, FAUCET.z), FAUCET.diameter, FAUCET.height),
  span(
    'steel-faucet',
    v(FAUCET.x - 0.5, BASIN.floorY + FAUCET.height - 2, FAUCET.z),
    v(FAUCET.x + 0.5, BASIN.floorY + FAUCET.height, FAUCET.z + 8),
  ),
  // Sponge in the back of the basin.
  span(
    'foam-sponge',
    v(SPONGE.minX, BASIN.floorY, SPONGE.minZ),
    v(SPONGE.maxX, SPONGE.topY, SPONGE.maxZ),
  ),
  // West run: toe kick, body, top.
  span(
    'wood-cabinet',
    v(-ROOM.hx, GROUT_Y, BACK_FRONT_Z),
    v(WEST_FRONT_X - COUNTER.kickIn, COUNTER.kickY, WEST_END_Z),
  ),
  span(
    'wood-cabinet',
    v(-ROOM.hx, COUNTER.kickY, BACK_FRONT_Z),
    v(WEST_FRONT_X - COUNTER.bodyIn, COUNTER.topY - COUNTER.thick, WEST_END_Z),
  ),
  span(
    'stone-counter',
    v(-ROOM.hx, COUNTER.topY - COUNTER.thick, BACK_FRONT_Z),
    v(WEST_FRONT_X, COUNTER.topY, WEST_END_Z),
  ),
  // Drying rack ribs.
  ...Array.from({ length: RACK.ribs }, (_, k) => {
    const b = ribBounds(k);
    return span('steel-rack', b.min, b.max);
  }),
  // Cutting board, the knife across the sink (blade and handle), the fruit bowl and its oranges.
  span(
    'wood-board',
    v(BOARD.minX, COUNTER.topY, BOARD.minZ),
    v(BOARD.maxX, BOARD.topY, BOARD.maxZ),
  ),
  span(
    'steel-knife',
    v(KNIFE.minX, COUNTER.topY, KNIFE.z - KNIFE.width / 2),
    v(KNIFE.handleX, KNIFE.bladeTop, KNIFE.z + KNIFE.width / 2),
  ),
  span(
    'wood-knifehandle',
    v(KNIFE.handleX, COUNTER.topY, KNIFE.z - KNIFE.width / 2),
    v(KNIFE.maxX, KNIFE.handleTop, KNIFE.z + KNIFE.width / 2),
  ),
  cyl('porcelain-bowl', v(BOWL.x, COUNTER.topY, BOWL.z), BOWL.diameter, BOWL.height),
  ...ORANGES.map((o) => cyl('food-orange', v(o.x, BOWL_TOP, o.z), ORANGE.diameter, ORANGE.height)),
];

const stove: Brush[] = [
  // Range body up to the cooktop, the back panel, the burners.
  span('enamel-stove', v(STOVE.minX, GROUT_Y, -ROOM.hz), v(STOVE.maxX, COUNTER.topY, BACK_FRONT_Z)),
  span(
    'enamel-stove',
    v(STOVE.minX, COUNTER.topY, -ROOM.hz),
    v(STOVE.maxX, STOVE.panelTop, -ROOM.hz + STOVE.panelDepth),
  ),
  ...BURNERS.map((b) =>
    cyl('steel-burner', v(b.x, COUNTER.topY, b.z), BURNER.diameter, BURNER.height),
  ),
  // The pot: bottom disc and the wall ring; the lid leaning on its west side.
  cyl('steel-pot', v(POT.x, COUNTER.topY, POT.z), 2 * POT.outerRadius, POT.bottom),
  ...ring(
    'steel-pot',
    v(POT.x, POT_FLOOR_Y, POT.z),
    POT.outerRadius,
    POT.wall,
    POT.height - POT.bottom,
  ),
  ramp(
    'steel-lid',
    v(LID_TOP_X - LID_RUN / 2, COUNTER.topY, POT.z),
    LID.width,
    LID_RISE,
    LID_RUN,
    Math.PI / 2,
  ),
  // Range hood over the back burners.
  span('steel-hood', v(HOOD.minX, HOOD.minY, HOOD.minZ), v(HOOD.maxX, HOOD.topY, HOOD.maxZ)),
  // The dish towel from the oven handle to the floor.
  ramp(
    'fabric-towel',
    v((TOWEL.minX + TOWEL.maxX) / 2, 0, (BACK_FRONT_Z + TOWEL_FOOT_Z) / 2),
    TOWEL.maxX - TOWEL.minX,
    COUNTER.topY,
    TOWEL_RUN,
    Math.PI,
  ),
  // Toaster and the spoon leaning on its front.
  span(
    'plastic-toaster',
    v(TOASTER.minX, COUNTER.topY, TOASTER.minZ),
    v(TOASTER.maxX, TOASTER.topY, TOASTER.maxZ),
  ),
  ramp(
    'wood-spoon',
    v(SPOON.x, COUNTER.topY, TOASTER.maxZ + SPOON_RUN / 2),
    SPOON.width,
    SPOON_RISE,
    SPOON_RUN,
    Math.PI,
  ),
  // Cookbook overhanging the counter stub's front edge.
  span(
    'paper-cookbook',
    v(COOKBOOK.minX, COUNTER.topY, COOKBOOK.minZ),
    v(COOKBOOK.maxX, COOKBOOK.topY, COOKBOOK.maxZ),
  ),
];

const fridge: Brush[] = [
  // Body: west and east walls, back wall, floor, the slab between fresh and freezer, the closed freezer.
  span(
    'steel-fridge',
    v(FRIDGE.minX, GROUT_Y, FRIDGE.minZ),
    v(FRESH.minX, FRIDGE.topY, FRIDGE.maxZ),
  ),
  span(
    'steel-fridge',
    v(FRESH.maxX, GROUT_Y, FRIDGE.minZ),
    v(FRIDGE.maxX, FRIDGE.topY, FRIDGE.maxZ),
  ),
  span('steel-fridge', v(FRESH.minX, GROUT_Y, FRIDGE.minZ), v(FRESH.maxX, FRIDGE.topY, FRESH.minZ)),
  span(
    'plastic-fridgeliner',
    v(FRESH.minX, GROUT_Y, FRESH.minZ),
    v(FRESH.maxX, FRESH.floorY, FRESH.maxZ),
  ),
  span(
    'plastic-fridgeliner',
    v(FRESH.minX, FRESH.topY, FRESH.minZ),
    v(FRESH.maxX, FREEZER_BOTTOM_Y, FRESH.maxZ),
  ),
  span(
    'steel-fridge',
    v(FRESH.minX, FREEZER_BOTTOM_Y, FRESH.minZ),
    v(FRESH.maxX, FRIDGE.topY, FRIDGE.maxZ),
  ),
  // Open fresh-food door.
  span('steel-fridgedoor', v(DOOR.minX, DOOR.minY, DOOR.minZ), v(DOOR.maxX, DOOR.topY, DOOR.maxZ)),
  // Inside: the glass shelf over the front half, the milk jug, two crisper drawers.
  span(
    'glass-shelf',
    v(FRESH.minX, SHELF.topY - SHELF.thick, SHELF.minZ),
    v(FRESH.maxX, SHELF.topY, SHELF.maxZ),
  ),
  span('plastic-jug', v(JUG.minX, FRESH.floorY, JUG.minZ), v(JUG.maxX, JUG.topY, JUG.maxZ)),
  span(
    'plastic-crisper',
    v(FRESH.minX, FRESH.floorY, CRISPER.minZ),
    v(CRISPER_MID_X - CRISPER.gap / 2, CRISPER.topY, CRISPER.maxZ),
  ),
  span(
    'plastic-crisper',
    v(CRISPER_MID_X + CRISPER.gap / 2, FRESH.floorY, CRISPER.minZ),
    v(FRESH.maxX, CRISPER.topY, CRISPER.maxZ),
  ),
  // Egg tray cups up the inside of the door.
  ...Array.from({ length: EGG.cups }, (_, k) => {
    const b = cupBounds(k);
    return span(k % 2 ? 'plastic-eggtray' : 'food-egg', b.min, b.max);
  }),
  // Magnets, the notepad and the drawing on the doors; two magnets on the west side.
  span(
    'plastic-magnet',
    v(MAGNET_1.minX, MAGNET_1.topY - MAGNET_1.thick, MAGNET_1.minZ),
    v(MAGNET_1.maxX, MAGNET_1.topY, MAGNET_1.maxZ),
  ),
  span(
    'paper-notepad',
    v(NOTEPAD.minX, NOTEPAD.topY - NOTEPAD.thick, NOTEPAD.minZ),
    v(NOTEPAD.maxX, NOTEPAD.topY, NOTEPAD.maxZ),
  ),
  span(
    'paper-drawing',
    v(DRAWING.minX, DRAWING.topY - DRAWING.thick, DRAWING.minZ),
    v(DRAWING.maxX, DRAWING.topY, DRAWING.maxZ),
  ),
  span(
    'plastic-magnet',
    v(SIDE_MAGNET_A.minX, SIDE_MAGNET_A.topY - SIDE_MAGNET_A.thick, SIDE_MAGNET_A.minZ),
    v(SIDE_MAGNET_A.maxX, SIDE_MAGNET_A.topY, SIDE_MAGNET_A.maxZ),
  ),
  span(
    'plastic-magnet',
    v(SIDE_MAGNET_B.minX, SIDE_MAGNET_B.topY - SIDE_MAGNET_B.thick, SIDE_MAGNET_B.minZ),
    v(SIDE_MAGNET_B.maxX, SIDE_MAGNET_B.topY, SIDE_MAGNET_B.maxZ),
  ),
  // Cereal box on top.
  span(
    'cardboard-cereal',
    v(CEREAL.minX, FRIDGE.topY, CEREAL.minZ),
    v(CEREAL.maxX, FRIDGE.topY + CEREAL.height, CEREAL.maxZ),
  ),
];

const tableGroup: Brush[] = [
  span(
    'wood-table',
    v(TABLE.minX, TABLE.topY - TABLE.thick, TABLE.minZ),
    v(TABLE.maxX, TABLE.topY, TABLE.maxZ),
  ),
  ...[
    v(TABLE.minX + 3, 0, TABLE.minZ + 3),
    v(TABLE.maxX - 3, 0, TABLE.minZ + 3),
    v(TABLE.minX + 3, 0, TABLE.maxZ - 3),
    v(TABLE.maxX - 3, 0, TABLE.maxZ - 3),
  ].map((base) => cyl('wood-table', base, TABLE.leg, TABLE.topY - TABLE.thick)),
  // East chair: legs, seat, cushion, back rail, stretcher rung.
  ...[
    v(CHAIR_E.minX + 1, 0, CHAIR_E.minZ + 1),
    v(CHAIR_E.maxX - 1, 0, CHAIR_E.minZ + 1),
    v(CHAIR_E.minX + 1, 0, CHAIR_E.maxZ - 1),
    v(CHAIR_E.maxX - 1, 0, CHAIR_E.maxZ - 1),
  ].map((base) => cyl('wood-chair', base, CHAIR.leg, CHAIR.seatY - CHAIR.seatThick)),
  span(
    'wood-chair',
    v(CHAIR_E.minX, CHAIR.seatY - CHAIR.seatThick, CHAIR_E.minZ),
    v(CHAIR_E.maxX, CHAIR.seatY, CHAIR_E.maxZ),
  ),
  span(
    'fabric-cushion',
    v(CHAIR_E.minX, CHAIR.seatY, CHAIR_E.minZ),
    v(CHAIR_E.maxX - 2, CUSHION_TOP, CHAIR_E.maxZ),
  ),
  span(
    'wood-chair',
    v(CHAIR_E.maxX - 2, CHAIR.seatY, CHAIR_E.minZ),
    v(CHAIR_E.maxX, CHAIR.railTop, CHAIR_E.maxZ),
  ),
  span(
    'wood-chair',
    v(RUNG.minX, RUNG.topY - RUNG.thick, CHAIR_E.minZ),
    v(RUNG.maxX, RUNG.topY, CHAIR_E.maxZ),
  ),
  // North chair pushed in: legs, seat under the table top, back rail.
  ...[
    v(CHAIR_N.minX + 1, 0, CHAIR_N.minZ + 1),
    v(CHAIR_N.maxX - 1, 0, CHAIR_N.minZ + 1),
    v(CHAIR_N.minX + 1, 0, CHAIR_N.maxZ - 1),
    v(CHAIR_N.maxX - 1, 0, CHAIR_N.maxZ - 1),
  ].map((base) => cyl('wood-chair', base, CHAIR.leg, CHAIR.seatY - CHAIR.seatThick)),
  span(
    'wood-chair',
    v(CHAIR_N.minX, CHAIR.seatY - CHAIR.seatThick, CHAIR_N.minZ),
    v(CHAIR_N.maxX, CHAIR.seatY, CHAIR_N.maxZ),
  ),
  span(
    'wood-chair',
    v(CHAIR_N.minX, CHAIR.seatY, CHAIR_N.minZ),
    v(CHAIR_N.maxX, CHAIR.railTop, CHAIR_N.minZ + CHAIR_N.railDepth),
  ),
  span(
    'plastic-booster',
    v(CHAIR_N.minX, CHAIR.seatY, CHAIR_N.minZ + CHAIR_N.railDepth),
    v(CHAIR_N.maxX, BOOSTER_TOP, CHAIR_N.maxZ),
  ),
  // The knocked-over chair: its back is the ramp up to the table.
  ramp(
    'wood-chair',
    v((FALLEN_FOOT_X + TABLE.minX) / 2, 0, (FALLEN.minZ + FALLEN.maxZ) / 2),
    FALLEN.maxZ - FALLEN.minZ,
    TABLE.topY,
    FALLEN_RUN,
    Math.PI / 2,
  ),
];

const floorStuff: Brush[] = [
  span(
    'paper-kibblebag',
    v(KIBBLE_BAG.minX, 0, KIBBLE_BAG.minZ),
    v(KIBBLE_BAG.maxX, KIBBLE_BAG.topY, KIBBLE_BAG.maxZ),
  ),
  cyl('steel-dogbowl', v(DOG_BOWL.x, 0, DOG_BOWL.z), DOG_BOWL.diameter, DOG_BOWL.height),
  ...KIBBLE_SPOTS.map((base) => cyl('food-kibble', base, KIBBLE.diameter, KIBBLE.height)),
  // The juice: a film on the tiles (the slippery volume sits over it).
  span('food-juice', v(SPILL.minX, 0, SPILL.minZ), v(SPILL.maxX, 0.1, SPILL.maxZ)),
  span('paper-flourbag', v(FLOUR.minX, 0, FLOUR.minZ), v(FLOUR.maxX, FLOUR.topY, FLOUR.maxZ)),
  // The broom leaning on the west counter.
  ramp(
    'wood-broom',
    v(WEST_FRONT_X + BROOM_RUN / 2, 0, BROOM.z),
    BROOM.width,
    COUNTER.topY,
    BROOM_RUN,
    -Math.PI / 2,
  ),
];

// ---------------------------------------------------------------------------
// Pads, volumes, placements
// ---------------------------------------------------------------------------

const PAD_FLOUR_FEET = v((FLOUR.minX + FLOUR.maxX) / 2, FLOUR.topY, (FLOUR.minZ + FLOUR.maxZ) / 2);
const PAD_SPONGE_FEET = v(
  (SPONGE.minX + SPONGE.maxX) / 2,
  SPONGE.topY,
  (SPONGE.minZ + SPONGE.maxZ) / 2,
);
const PAD_TOASTER_FEET = v((SLOT.minX + SLOT.maxX) / 2, TOASTER.topY, (SLOT.minZ + SLOT.maxZ) / 2);

/** The steam vent's pad: a straight-up kick of `STEAM.kick` m/s; the column does the rest. */
function steamPad(): JumpPadDef {
  return {
    position: v(POT.x, POT_FLOOR_Y + STEAM.padSize.y / 2, POT.z),
    size: STEAM.padSize,
    launch: v(0, STEAM.kick, 0),
  };
}

const pads = {
  /**
   * Spilled flour in front of the west counter → the counter top. The arc is
   * steep (apex 6 m over the top, 2.5 m past the edge) so it clears the
   * counter's front by 2 m instead of hitting it, and lands at 15 m/s.
   */
  flour: jumpPad(
    PAD_FLOUR_FEET,
    v(WEST_FRONT_X - 2.5, COUNTER.topY + 6, PAD_FLOUR_FEET.z),
    v(6, 1, 6),
  ),
  /**
   * The sponge in the basin → out over the east rim onto the cutting board:
   * steep (apex 10 m over the board), so the pawn is 8 m over the rim when it
   * passes it, and the fall onto the board stays under the fall-damage speed.
   */
  sponge: jumpPad(PAD_SPONGE_FEET, v(-25, BOARD.topY + 10, PAD_SPONGE_FEET.z), v(4, 1, 4)),
  /**
   * The toaster's slot → the hood top: near vertical (3 m/s sideways), so the
   * pawn clears the hood's east face at 75 m, tops out 9.5 m over the hood and
   * lands 5 m in from its end at 19 m/s.
   */
  toaster: jumpPad(
    PAD_TOASTER_FEET,
    v(42, HOOD.topY + 9.5, -65),
    v(SLOT.maxX - SLOT.minX, 1, SLOT.maxZ - SLOT.minZ),
    TOASTER_SCHEDULE,
  ),
  /** The steam vent in the pot (see `steamPad`). */
  steam: steamPad(),
};

/** The two back burners take turns: 4 s on each, so one is always hot. */
const BURNER_PERIOD = 8;
const BURNER_ACTIVE = 4;

const volumes: VolumeDef[] = [
  // H2: the disposal.
  {
    kind: 'kill',
    box: {
      min: v(BASIN_CX - DISPOSAL.half, DISPOSAL.bottomY, BASIN_CZ - DISPOSAL.half),
      max: v(BASIN_CX + DISPOSAL.half, DISPOSAL.bottomY + 4, BASIN_CZ + DISPOSAL.half),
    },
    deathMessage: 'disposed',
  },
  // Water in the sink basin and the dog bowl.
  {
    kind: 'water',
    box: {
      min: v(BASIN.minX, BASIN.floorY, BASIN.minZ),
      max: v(BASIN.maxX, BASIN.waterTop, BASIN.maxZ),
    },
  },
  {
    kind: 'water',
    box: {
      min: v(
        DOG_BOWL.x - DOG_BOWL.diameter / 2,
        DOG_BOWL.height,
        DOG_BOWL.z - DOG_BOWL.diameter / 2,
      ),
      max: v(
        DOG_BOWL.x + DOG_BOWL.diameter / 2,
        DOG_BOWL.height + 1,
        DOG_BOWL.z + DOG_BOWL.diameter / 2,
      ),
    },
  },
  // H1: the burners, in turn.
  ...HOT_BURNERS.map((b, i): VolumeDef => ({
    kind: 'damage',
    box: {
      min: v(b.x - BURNER.diameter / 2, COUNTER.topY + BURNER.height, b.z - BURNER.diameter / 2),
      max: v(
        b.x + BURNER.diameter / 2,
        COUNTER.topY + BURNER.height + 3,
        b.z + BURNER.diameter / 2,
      ),
    },
    damagePerSecond: 20,
    schedule: { period: BURNER_PERIOD, active: BURNER_ACTIVE, phase: i * BURNER_ACTIVE },
  })),
  // R7: the steam over the pot, and the draft over the hood that lands it.
  {
    kind: 'push',
    box: {
      min: v(STEAM.minX, POT_FLOOR_Y, STEAM.minZ),
      max: v(STEAM.maxX, STEAM.topY, STEAM.maxZ),
    },
    push: v(0, STEAM.push, 0),
  },
  {
    kind: 'push',
    box: { min: v(STEAM.minX, DRAFT.minY, DRAFT.minZ), max: v(STEAM.maxX, DRAFT.maxY, DRAFT.maxZ) },
    push: v(0, 0, -DRAFT.push),
  },
  // H3: the juice spill.
  {
    kind: 'slippery',
    box: { min: v(SPILL.minX, GROUT_Y - 0.2, SPILL.minZ), max: v(SPILL.maxX, 1.5, SPILL.maxZ) },
    frictionScale: SPILL.friction,
  },
];

const spawns: Pose[] = [
  spawn(v(-64, 0, 50), -Math.PI / 2), // south-west floor, facing +X along the room
  spawn(v(36, 0, 56), 0), // by the door, facing the room
  spawn(v(-20, 0, -40), 0), // floor in front of the sink, facing the counter
  spawn(v(62, 0, 20), Math.PI / 2), // east floor by the chair, facing −X
  spawn(v(-66, COUNTER.topY, -60), -Math.PI / 2), // counter corner by the rack, facing +X
  spawn(v(8, COUNTER.topY, -52), Math.PI / 2), // counter by the fruit bowl, facing −X
  spawn(v(12, TABLE.topY, 20), -Math.PI / 2), // table top, facing +X
  spawn(v(66, FRESH.floorY, -50), Math.PI), // fridge floor, facing out
];

const pickups: PickupPlacement[] = [
  // Weapons (§7.8 and §7 placement logic).
  pick('weapon', v(-40, 1, 50), 'assault'),
  pick('weapon', v(74, 1, 40), 'assault'),
  pick('weapon', v(24, 1, 24), 'mines'),
  pick('weapon', v(24, TABLE.topY + 1, 24), 'rocket'),
  pick('weapon', v(-30, SILL.topY + 1, -68), 'sniper'),
  pick('weapon', v(66, SHELF.topY + 1, -50), 'shock'),
  pick('weapon', v(-68, COUNTER.topY + 1, 4), 'shockScoped'),
  pick('weapon', v(36, 1, 62), 'teleporter'),
  pick('weapon', v(60, FRIDGE.topY + 1, -56), 'redeemer'),
  // Armor and health.
  pick('shieldPack', v(-10, 1, 0)),
  pick('superShield', v(29.5, POT_FLOOR_Y + 1, POT.z)),
  pick('healthVial', v(-26, fallenY(-26) + 1, 24)),
  pick('healthVial', v(-18, fallenY(-18) + 1, 24)),
  pick('healthVial', v(-10, fallenY(-10) + 1, 24)),
  pick('healthVial', v(cupTop(3).x, cupTop(3).y + 1, cupTop(3).z)),
  pick('healthVial', v(cupTop(7).x, cupTop(7).y + 1, cupTop(7).z)),
  // Vials at the feet of the ways up, to draw the floor traffic toward them.
  pick('healthVial', v(28, 1, 2)),
  pick('healthVial', v(-12, 1, -30)),
  pick('healthVial', v(-38, 1, 24)),
  pick('healthVial', v(54, 1, -8)),
  pick('healthVial', v(28, towelY(-30) + 1, -30)),
  pick('healthVial', v(28, towelY(-18) + 1, -18)),
  pick('healthPack', v(70, FRESH.floorY + 1, -50)),
  pick('healthPack', v(-50, 1, -44)),
  pick('healthPack', v(54, CUSHION_TOP + 1, 24)),
  // Ammo near, not at, its weapon.
  pick('ammo', v(-60, 1, 36), 'assault'),
  pick('ammo', v(10, 1, 50), 'rocket'),
  pick('ammo', v(66, 1, -20), 'assault'),
  pick('ammo', v(40, 1, 36), 'assault'),
  pick('ammo', v(-2, 1, 62), 'mines'),
  pick('ammo', v(54, CUSHION_TOP + 1, 20), 'rocket'),
  pick('ammo', v(-60, COUNTER.topY + 1, -56), 'rocket'),
  pick('ammo', v(-16, SILL.topY + 1, -68), 'sniper'),
  pick('ammo', v(29, HOOD.topY + 1, -65), 'sniper'),
];

/**
 * Ways down from every dead-end region: one-way `drop` links whose landings
 * are 10 m or less below the takeoff (no fall damage), so a bot's route graph
 * knows the way down instead of leaving it to the controller's step-off
 * fallback (P51 lesson).
 */
function exitLinks(): NavLinkDef[] {
  const out: NavLinkDef[] = [];
  // Drying rack: each rib steps down to the one before it, the first to the counter.
  for (let k = RACK.ribs - 1; k >= 0; k--) {
    const from = ribTop(k);
    const to = k === 0 ? v(from.x, COUNTER.topY, RACK.frontZ + 1.5) : ribTop(k - 1);
    out.push(link('drop', from, to));
  }
  // Sill → the cutting board (east of the basin); board → counter; bowl → counter; oranges → bowl.
  out.push(
    link('drop', v(-18, SILL.topY, -ROOM.hz + SILL.depth - 0.6), v(-18, BOARD.topY, -64)),
    link('drop', v(-16, BOARD.topY, BOARD.maxZ - 0.6), v(-16, COUNTER.topY, BOARD.maxZ + 1.5)),
    link(
      'drop',
      v(BOWL.x, BOWL_TOP, BOWL.z + BOWL.diameter / 2 - 1.2),
      v(BOWL.x, COUNTER.topY, BOWL.z + 8),
    ),
    ...ORANGES.map((o) =>
      link('drop', v(o.x, BOWL_TOP + ORANGE.height, o.z), v(o.x, BOWL_TOP, o.z + 2.4)),
    ),
  );
  // Knife → the basin floor (then the sponge pad out); stove back panel → cooktop; lid top → pot floor.
  out.push(
    link('drop', v(-36, KNIFE.bladeTop, KNIFE.z - 0.5), v(-36, BASIN.floorY, KNIFE.z - 4)),
    link(
      'drop',
      v(29, STOVE.panelTop, -ROOM.hz + STOVE.panelDepth - 0.6),
      v(29, COUNTER.topY, -64),
    ),
    link('drop', v(LID_TOP_X - 0.8, POT_RIM_Y, POT.z), v(POT.x - 6, POT_FLOOR_Y, POT.z)),
  );
  // Hood → side magnet A → side magnet B → the drawing; toaster → counter.
  out.push(
    link('drop', v(HOOD.maxX - 0.6, HOOD.topY, -55), v(HOOD.maxX + 2.5, SIDE_MAGNET_A.topY, -53)),
    link(
      'drop',
      v(48, SIDE_MAGNET_A.topY, SIDE_MAGNET_A.maxZ - 0.6),
      v(48, SIDE_MAGNET_B.topY, SIDE_MAGNET_B.minZ + 2.5),
    ),
    link(
      'drop',
      v(46, SIDE_MAGNET_B.topY, SIDE_MAGNET_B.maxZ - 0.6),
      v(46, DRAWING.topY, DRAWING.minZ + 2.5),
    ),
    link(
      'drop',
      v(45.5, TOASTER.topY, TOASTER.maxZ - 0.6),
      v(45.5, COUNTER.topY, TOASTER.maxZ + 5),
    ),
  );
  // Fridge top → magnet → notepad → door top → drawing → cookbook → counter; cereal → fridge top.
  out.push(
    link('drop', v(57, FRIDGE.topY, FRIDGE.maxZ + 0.6), v(57, MAGNET_1.topY, FRIDGE.maxZ + 2.5)),
    link(
      'drop',
      v(MAGNET_1.maxX - 0.6, MAGNET_1.topY, -36),
      v(MAGNET_1.maxX + 2.5, NOTEPAD.topY, -36),
    ),
    link('drop', v(NOTEPAD.minX + 0.6, NOTEPAD.topY, -36), v(DOOR.maxX - 2, DOOR.topY, -36)),
    link('drop', v(DOOR.minX + 0.6, DOOR.topY, -36), v(DOOR.minX - 2.5, DRAWING.topY, -36)),
    link('drop', v(47, DRAWING.topY, DRAWING.minZ + 0.6), v(47, COOKBOOK.topY, DRAWING.minZ - 2.5)),
    link(
      'drop',
      v(47, COOKBOOK.topY, COOKBOOK.minZ + 0.6),
      v(47, COUNTER.topY, COOKBOOK.minZ - 2.5),
    ),
    link(
      'drop',
      v(74, FRIDGE.topY + CEREAL.height, CEREAL.maxZ - 0.6),
      v(74, FRIDGE.topY, CEREAL.maxZ + 2),
    ),
  );
  // Inside the fridge: shelf → jug → crisper → fridge floor → tiles; egg cups step down.
  out.push(
    link('drop', v(60, SHELF.topY, SHELF.minZ + 0.6), v(60, JUG.topY, JUG.minZ + 1.5)),
    link('drop', v(JUG.minX + 0.6, JUG.topY, -57.5), v(FRESH.minX + 3, CRISPER.topY, -60)),
    link('drop', v(56, CRISPER.topY, CRISPER.maxZ - 0.6), v(56, FRESH.floorY, CRISPER.maxZ + 2)),
    link('drop', v(72, CRISPER.topY, CRISPER.maxZ - 0.6), v(72, FRESH.floorY, CRISPER.maxZ + 2)),
    link('drop', v(66, FRESH.floorY, FRESH.maxZ - 0.6), v(66, 0, FRESH.maxZ + 2)),
  );
  for (let k = EGG.cups - 1; k >= 0; k--) {
    const from = cupTop(k);
    const to = k === 0 ? v(from.x, 0, from.z + EGG_RUN + 1) : cupTop(k - 1);
    out.push(link('drop', from, to));
  }
  // Table group: table → cushion → kibble bag → floor; north rail → table; east rail → cushion; rung → floor.
  out.push(
    link('drop', v(TABLE.maxX - 0.6, TABLE.topY, 24), v(TABLE.maxX + 2.5, CUSHION_TOP, 24)),
    link(
      'drop',
      v(56, CUSHION_TOP, CHAIR_E.maxZ - 0.6),
      v(56, KIBBLE_BAG.topY, CHAIR_E.maxZ + 2.5),
    ),
    link('drop', v(60, KIBBLE_BAG.topY, KIBBLE_BAG.maxZ - 0.6), v(60, 0, KIBBLE_BAG.maxZ + 2.5)),
    link(
      'drop',
      v(20, CHAIR.railTop, CHAIR_N.minZ + CHAIR_N.railDepth - 0.6),
      v(20, TABLE.topY, TABLE.minZ + 2),
    ),
    link('drop', v(CHAIR_E.maxX - 1.4, CHAIR.railTop, 24), v(CHAIR_E.maxX - 4, CUSHION_TOP, 24)),
    link('drop', v(RUNG.minX + 1, RUNG.topY, 24), v(RUNG.minX - 2, 0, 24)),
  );
  // Dog bowl and flour mound → the tiles.
  out.push(
    link(
      'drop',
      v(DOG_BOWL.x, DOG_BOWL.height, DOG_BOWL.z + DOG_BOWL.diameter / 2 - 1.2),
      v(DOG_BOWL.x, 0, DOG_BOWL.z + 8),
    ),
  );
  return out;
}

/** Up links of the two 1 m stairs: the rack ribs and the egg cups. */
function stairLinks(): NavLinkDef[] {
  const out: NavLinkDef[] = [];
  for (let k = 0; k < RACK.ribs; k++) {
    const to = ribTop(k);
    const from = k === 0 ? v(to.x, COUNTER.topY, RACK.frontZ + 1.5) : ribTop(k - 1);
    out.push(link('jump', from, to));
  }
  for (let k = 0; k < EGG.cups; k++) {
    const to = cupTop(k);
    const from = k === 0 ? v(to.x, 0, to.z + EGG_RUN + 1) : cupTop(k - 1);
    out.push(link('jump', from, to));
  }
  return out;
}

const navLinks: NavLinkDef[] = [
  link('pad', PAD_FLOUR_FEET, v(WEST_FRONT_X - 6, COUNTER.topY, PAD_FLOUR_FEET.z)),
  link('pad', PAD_SPONGE_FEET, v(-14, BOARD.topY, PAD_SPONGE_FEET.z)),
  // Basin floor → the sponge (1 m), the way out of the sink.
  link(
    'jump',
    v(PAD_SPONGE_FEET.x, BASIN.floorY, SPONGE.minZ - 2),
    v(PAD_SPONGE_FEET.x, SPONGE.topY, PAD_SPONGE_FEET.z),
  ),
  link('pad', PAD_TOASTER_FEET, v(39, HOOD.topY, -65)),
  // The steam vent: the pad's kick and the column's lift land on the hood.
  link('pad', v(POT.x, POT_FLOOR_Y, POT.z), STEAM_LANDING),
  // Top egg cup → the glass shelf; crisper → jug → shelf; tiles → fridge floor; dog bowl.
  link('jump', cupTop(EGG.cups - 1), v(58, SHELF.topY, SHELF.maxZ - 1.5)),
  link('jump', v(FRESH.minX + 3, CRISPER.topY, -60), v(JUG.minX + 1.2, JUG.topY, -57.5)),
  link('jump', v(60, JUG.topY, JUG.minZ + 1.5), v(60, SHELF.topY, SHELF.minZ + 1.5)),
  link('jump', v(66, 0, FRESH.maxZ + 2), v(66, FRESH.floorY, FRESH.maxZ - 1)),
  link('jump', v(DOG_BOWL.x, 0, DOG_BOWL.z + 8), v(DOG_BOWL.x, DOG_BOWL.height, DOG_BOWL.z + 2)),
  // Table ↔ the north chair's back rail (a 4 m gap at the same height).
  link('jump', v(20, TABLE.topY, TABLE.minZ + 1), v(20, CHAIR.railTop, CHAIR_N.minZ + 1)),
  link('jump', v(20, CHAIR.railTop, CHAIR_N.minZ + 1), v(20, TABLE.topY, TABLE.minZ + 1)),
  // R9: the 8 m gap between the hood and the fridge top, both ways.
  link('doubleJump', v(HOOD.maxX - 1, HOOD.topY, -65), v(FRIDGE.minX + 1.5, FRIDGE.topY, -65)),
  link('doubleJump', v(FRIDGE.minX + 1, FRIDGE.topY, -65), v(HOOD.maxX - 1.5, HOOD.topY, -65)),
  // Translocator: hood → fridge top; counter stub → the fridge door's top.
  link('translocate', TL_HOOD_START, TL_HOOD_END),
  link('translocate', TL_DOOR_START, TL_DOOR_END),
  ...stairLinks(),
  ...exitLinks(),
];

const cameras: CameraDef[] = [
  { name: 'overview', pose: lookAt(v(72, 92, 62), v(-8, 20, -16)) },
  { name: 'sink', pose: lookAt(v(-30, 56, -18), v(-34, 36, -60)) },
  { name: 'stove', pose: lookAt(v(42, 52, -16), v(30, 44, -56)) },
  { name: 'fridge', pose: lookAt(v(74, 50, 12), v(62, 26, -50)) },
  { name: 'table', pose: lookAt(v(-44, 44, 62), v(24, 26, 22)) },
  { name: 'floor', pose: lookAt(v(44, 2, 44), v(-40, 1, -24)) },
];

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

/** Named positions other packets and tests can refer to (feet-on-surface). */
export const KITCHEN_LANDMARKS: Readonly<Record<string, Vec3>> = Object.freeze({
  center: v(-10, 0, 0),
  doorFloor: v(36, 0, 56),
  towelFoot: v(28, 0, TOWEL_FOOT_Z + 1),
  counterStove: v(28, COUNTER.topY, -47),
  counterWest: v(-68, COUNTER.topY, -20),
  counterCorner: v(-66, COUNTER.topY, -60),
  rackFoot: v(ribTop(0).x, COUNTER.topY, RACK.frontZ + 1.5),
  rackTop: ribTop(RACK.ribs - 1),
  sill: v(-30, SILL.topY, -68),
  knifeWest: v(KNIFE.minX + 0.8, KNIFE.bladeTop, KNIFE.z),
  knifeEast: v(KNIFE.maxX - 0.8, KNIFE.handleTop, KNIFE.z),
  basin: v(-36, BASIN.floorY, -52),
  sponge: PAD_SPONGE_FEET,
  board: v(-16, BOARD.topY, -58),
  bowlTop: v(BOWL.x, BOWL_TOP, BOWL.z),
  cooktop: v(19, COUNTER.topY, -58),
  lidFoot: v(LID_TOP_X - LID_RUN - 1, COUNTER.topY, POT.z),
  lidTop: v(LID_TOP_X - 0.8, POT_RIM_Y, POT.z),
  potFloor: v(POT.x - 6, POT_FLOOR_Y, POT.z),
  steam: v(POT.x, POT_FLOOR_Y, POT.z),
  hood: v(34, HOOD.topY, -65),
  hoodEast: v(HOOD.maxX - 1, HOOD.topY, -65),
  spoonFoot: v(SPOON.x, COUNTER.topY, TOASTER.maxZ + SPOON_RUN + 1),
  toasterTop: v(45.5, TOASTER.topY, -61),
  slot: PAD_TOASTER_FEET,
  fridgeTop: v(60, FRIDGE.topY, -56),
  fridgeTopWest: v(FRIDGE.minX + 1.5, FRIDGE.topY, -65),
  magnet: v(57, MAGNET_1.topY, -36),
  notepad: v(62, NOTEPAD.topY, -36),
  cookbook: v(47, COOKBOOK.topY, -43),
  doorTop: v(50, DOOR.topY, -30),
  drawing: v(44, DRAWING.topY, -36),
  sideMagnetA: v(48, SIDE_MAGNET_A.topY, -53),
  sideMagnetB: v(48, SIDE_MAGNET_B.topY, -46),
  eggFoot: v(cupTop(0).x, 0, cupTop(0).z + EGG_RUN + 1),
  eggTop: cupTop(EGG.cups - 1),
  fridgeShelf: v(66, SHELF.topY, -50),
  fridgeFloor: v(66, FRESH.floorY, -50),
  jug: v(60, JUG.topY, -57.5),
  crisper: v(58, CRISPER.topY, -62),
  fallenFoot: v(FALLEN_FOOT_X - 1, 0, 24),
  table: v(24, TABLE.topY, 24),
  cushion: v(54, CUSHION_TOP, 24),
  kibbleBag: v(60, KIBBLE_BAG.topY, 40),
  northRail: v(20, CHAIR.railTop, CHAIR_N.minZ + 1),
  flour: PAD_FLOUR_FEET,
  broomFoot: v(BROOM_FOOT_X + 2, 0, BROOM.z),
  spill: v(35, 0, 55),
  dogBowl: v(DOG_BOWL.x, DOG_BOWL.height, DOG_BOWL.z),
  disposal: v(BASIN_CX, DISPOSAL.bottomY, BASIN_CZ),
  burner: v(BURNERS[0]!.x, COUNTER.topY + BURNER.height, BURNERS[0]!.z),
});

export const KITCHEN: MapDef = {
  name: 'kitchen',
  scale: 40,
  brushes: [...shell, ...counters, ...stove, ...fridge, ...tableGroup, ...floorStuff],
  props: [],
  spawns,
  pickups,
  jumpPads: [pads.flour, pads.sponge, pads.toaster, pads.steam],
  volumes,
  lights: [
    // Daylight through the window over the sink.
    {
      kind: 'directional',
      direction: v(0.25, -0.7, 0.65),
      temperatureK: 5500,
      intensity: 1.2,
      castShadow: true,
    },
    // Ceiling fixture.
    {
      kind: 'point',
      position: v(0, 100, 10),
      temperatureK: 3000,
      intensity: 1.0,
      castShadow: true,
    },
    // Under-cabinet LED strips: west run, west of the window, east of the window.
    { kind: 'point', position: v(-70, UPPER.bottomY - 1, -30), temperatureK: 4000, intensity: 0.6 },
    { kind: 'point', position: v(-56, UPPER.bottomY - 1, -58), temperatureK: 4000, intensity: 0.6 },
    { kind: 'point', position: v(0, UPPER.bottomY - 1, -58), temperatureK: 4000, intensity: 0.6 },
    // The fridge's interior lamp.
    { kind: 'point', position: v(66, FRESH.topY - 3, -55), temperatureK: 6500, intensity: 0.7 },
    { kind: 'ambient', temperatureK: 5000, intensity: 0.3 },
  ],
  navLinks,
  cameras,
  ambience: { loops: ['fridge-hum', 'range-hood-fan', 'faucet-drip'], reverb: 'tiled-room' },
  // Realistic art bundle (M6, P115): render-only; collision and nav stay on the brushes.
  art: { manifest: '/maps/kitchen/art.json' },
};

export default KITCHEN;
