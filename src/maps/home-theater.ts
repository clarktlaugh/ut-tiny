/**
 * Home Theater: the fourth map, grey-boxed (docs/DESIGN.md §7.2, P117).
 *
 * Real room 4.5 × 3.5 × 2.5 m at S = 40 → 180 × 140 × 100 m. Meters, +Y up,
 * carpet top at y = 0, origin at the room's center. The long axis runs along
 * X; the screen wall is at z = −70 and the door wall (behind the couch) at
 * z = +70. The room is a proposal of the planner's size (the layout wanted
 * nothing larger: the couch, the table and the bench fill it with 24–32 m of
 * open carpet round them).
 *
 * Layout (top-down):
 *
 *   screen wall z = −70 ─────────────────────────────────────────────────────
 *     sub L │ cable box │ centre speaker, bezel panel x −39..39 y 20..64 │ receiver │ sub R
 *     x −68..−50  bench x −50..50 (top 18)                                         x 50..68
 *            tower L x −54..−44 (top 56) z −52..−38          tower R x 44..54
 *     floor cushion L   bean bag   console blanket (40°)        floor cushion R
 *     x −72..−54        x −50..−26 x −18..−2 → z −30            x 54..72
 *       chip bag │ table x −30..18, z −28..−4 (top 16): popcorn bowl, kernels │ soda spill
 *       x −42..−32                      4 m gap                               x 38..62
 *       couch x −44..44, z 0..38: lip (16) · cushions (22) · trenches (16, the remote) · back lane (34)
 *                                          couch blanket (40°) x 20..34 → z −19
 *                                                                        door x = 90, z 30..62
 *   front wall z = +70 ───────────────────────────────────────────────────────
 *
 * Conventions (shared with `src/sim/physics/shapes.ts` and the scene view):
 * boxes use full extents, cylinders stand on Y with `size.x` the diameter,
 * ramps climb toward local +Z, `yaw` rotates about +Y (positive turns +X
 * toward −Z). Poses face −Z at yaw 0, so yaw −π/2 faces +X and yaw π faces +Z;
 * positive pitch looks up. Spawn positions are feet-on-surface.
 *
 * Vertical traversal with the §4 movement numbers (jump 1.2 m, double jump
 * 2.4 m, dodge 12 m/s + 3.2 m/s up, 19 m/s² gravity, 0.45 m steps, 46°
 * walkable): the plain-walk ways up are two throw blankets (40°), one off
 * the couch's front onto its frame lip and one off the media bench, and the
 * middle back cushion that has slid forward onto the seat (27°) up to the
 * back lane. The remote between the cushions has three button pads; the two
 * subwoofers are scheduled pads (P98) that fire on a beat and throw whoever
 * steps on them to the speaker tower in front. The Redeemer on the top bezel
 * of the screen is reached up the hanging cable's loops from a tower top,
 * five 1 m rungs and a double jump (or the translocator). Drops over ~10.5 m deal fall damage and
 * over ~32 m are lethal, so every tall surface has a chain of drops of 10 m
 * or less back to the carpet (`exitLinks`), and pad launches are computed
 * from `DEFAULT_MOVEMENT.gravity` so each apex lands where the comments say.
 *
 * A dodge cannot climb (its 3.2 m/s gives a 0.27 m apex), so §7.2's "dodge
 * chain along a hanging cable" is built as a climb of the cable's loops: the
 * slack hangs from the mount's hook at each top corner of the panel down the
 * back of the speaker tower in five loops whose bottoms step up 1 m at a time
 * toward the wall, from the tower top (56) to a coil at 62, and a full-speed
 * double jump along the coil lands on the bezel (64). (A chain of 2 m double
 * jumps was tried first: see `LOOPS` for why it cannot be made reliable.)
 *
 * Routes (verified by simulation in `src/demos/theater-layout/routes.ts`):
 *  R1 floor → the throw blanket hanging off the couch's front (40°) → the
 *     frame lip at 16 m → the trench between the middle and right cushions,
 *     where the remote lies.
 *  R2 the remote's buttons (pads on its top): the near one throws you onto
 *     the right cushion, the middle one onto the slid back cushion, the far
 *     one up onto the back lane at 34 m.
 *  R3 the middle back cushion, slid forward off the back: a 37° ramp from
 *     the lip (16) up to the back lane (34): the sniper lane along the couch
 *     back, the Scoped Shock. Down by the armrests (24) and the throw
 *     pillow (27) on the left cushion.
 *  R4 lip → the coffee table across a 4 m gap (16 → 16) → three popcorn
 *     kernels (1 m steps) → the bowl's rim (20) → drop into the popcorn
 *     (18): the Super Shield; out over the kernel inside (19) or a double
 *     jump.
 *  R5 table → the chip bag (8) → the floor: the table's way down.
 *  R6 floor → the fleece blanket hanging off the media bench (40°) → the
 *     bench top at 18 m under the screen (shield pack); bench → bean bag
 *     (10) → floor.
 *  R7 bench → a subwoofer: the pad on its top fires 0.6 s of every 1.5 s
 *     (the two subs trade beats); hop on it until the beat throws you onto
 *     the tower in front (56): the Sniper on the left, the Shock Rifle on
 *     the right. A miss drops you onto the floor cushion in front (10).
 *  R8 tower top → the cable loops: five 1 m rungs up to the coil (62), then
 *     a double jump along it onto the top bezel (64): the Redeemer at the
 *     screen's centre.
 *  R9 the way down: bezel → the coil (2 m) → down the rungs → the tower →
 *     the cable's two long loops (46, 36) → the receiver or the cable box
 *     (26) → the bench. Nothing over 10 m.
 *  R10 translocator: a tower top → the bezel (26 m across, 10 m up); the
 *     floor in front of the bench → the bench.
 *  H1 The tealight on the bench's left end: its flame kills ("burned").
 *  H2 The receiver's vents (back half of its top): 10 hp/s.
 *  H3 The spilled soda right of the table: friction 0.2, you slide.
 *  H4 A plain drop from the back lane (34) or a tower (56) kills; from the
 *     bench or the table it only hurts. The blankets, the loops and the
 *     cushions are the ways down.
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

/** The map is symmetric about x = 0 for the screen wall; `side` is −1 (left) or +1 (right). */
type Side = -1 | 1;
const SIDES: readonly Side[] = [-1, 1];

// ---------------------------------------------------------------------------
// Dimensions (meters at S = 40)
// ---------------------------------------------------------------------------

/** Room interior: x ±90, z ±70, y 0..100. */
const ROOM = { hx: 90, hz: 70, height: 100 };
const WALL = 1;
/** Door on the right wall behind the couch. */
const DOOR = { minZ: 30, maxZ: 62, height: 84 };
/** Wall sconces on the side walls, 1.65 m up: the dim room light. */
const SCONCE = { y: 66, height: 4, z: -10, length: 4, depth: 2 };

/**
 * Media bench along the screen wall: 2.5 × 0.45 × 0.45 m → 100 × 18 × 18 m,
 * with a 0.45 m subwoofer cube flush against each end (the stereo pair, in
 * the corners where subs go), so the bench and the subs form one 18 m ledge
 * from x −68 to 68.
 */
const BENCH = { minX: -50, maxX: 50, minZ: -ROOM.hz, maxZ: -52, topY: 18 };
const SUB = { width: 18, topY: 18 };
/** The sub on `side`: x extents. */
const subX = (side: Side): { minX: number; maxX: number } =>
  side < 0
    ? { minX: BENCH.minX - SUB.width, maxX: BENCH.minX }
    : { minX: BENCH.maxX, maxX: BENCH.maxX + SUB.width };
const SUB_CX = (side: Side): number => side * (BENCH.maxX + SUB.width / 2);
/** The sub's pad: its top centre, firing 0.6 s of every 1.5 s; the right sub on the off beat. */
const SUB_PAD_Z = -61;
const SUB_SCHEDULE: ScheduleDef = { period: 1.5, active: 0.6 };
const SUB_PHASE_RIGHT = 0.75;

/**
 * Floor-standing speaker towers in front of the bench's ends: 0.25 × 0.35 ×
 * 1.4 m → 10 × 14 × 56 m, 4 m clear of the panel's edge.
 */
const TOWER = { minX: 44, maxX: 54, minZ: -52, maxZ: -38, topY: 56 };
const towerX = (side: Side): { minX: number; maxX: number } =>
  side < 0 ? { minX: -TOWER.maxX, maxX: -TOWER.minX } : { minX: TOWER.minX, maxX: TOWER.maxX };
const TOWER_CX = (side: Side): number => side * ((TOWER.minX + TOWER.maxX) / 2);
const TOWER_CZ = (TOWER.minZ + TOWER.maxZ) / 2;
/** Floor cushion in front of each sub (0.45 × 0.45 × 0.25 m): the soft step down from the sub. */
const FLOOR_CUSHION = { minX: 54, maxX: 72, minZ: -52, maxZ: -34, topY: 10 };

/**
 * The screen: a 1.95 × 1.1 m panel (about 88") on a flush wall mount, 5 m
 * deep with the mount, its bottom 0.25 m over the bench (clear of the receiver
 * and the cable box, 2 m of headroom over their tops). Its top face is the
 * bezel ledge where the Redeemer sits; the lit face is the `emissive-screen`
 * slot the renderer animates.
 */
const PANEL = { minX: -39, maxX: 39, minY: 28, topY: 64, minZ: -ROOM.hz, maxZ: -65, border: 2 };
const SCREEN_FACE = 0.5;

/**
 * On the bench: the receiver (0.44 × 0.37 × 0.2 m) at the right end with its
 * display and hot vents, a cable box of the same height at the left end, a
 * centre speaker (0.6 × 0.2 × 0.17 m) in front of the panel's middle, a
 * tealight at the far left.
 */
const RECEIVER = { minX: 26, maxX: 44, minZ: -ROOM.hz, maxZ: -55, topY: 26 };
const DISPLAY = { minX: 30, maxX: 40, minY: 21, maxY: 22.5, depth: 0.3 };
const VENTS = { minX: 27, maxX: 43, minZ: -ROOM.hz, maxZ: -63, height: 2.5 };
const CABLE_BOX = { minX: -44, maxX: -26, minZ: -ROOM.hz, maxZ: -57, topY: 26 };
const CENTRE = { minX: -12, maxX: 12, minZ: -64, maxZ: -56, topY: 25 };
const CANDLE = { x: -47, z: -60, diameter: 1.6, height: 0.8 };
const CANDLE_TOP = BENCH.topY + CANDLE.height;

/**
 * The hanging cable: the panel's cable bundle in a 1.6 m sleeve (4 cm), its
 * slack hung from the mount's hook at each top corner, down the back of the
 * speaker tower. Five loops hang one behind the other over the tower's back
 * as a stair of rungs (bottoms 1 m apart in height, touching in depth, the
 * highest at the wall), where the cable widens into a coil beside the panel
 * 2 m under the bezel: the last hop is a full-speed double jump along the
 * coil onto the bezel. Two long loops hang lower, one beside the tower's
 * inner face and one behind its back corner: the way down from the tower
 * top. Only the loop bottoms are built, as level runs of cable.
 *
 * Why rungs and one double jump, not a chain of 2 m double jumps: a 2 m hop
 * clears the next ledge's top only 0.5 s after take-off, so the ledges need
 * gaps of 2 m or more, and a pawn that walks off a ledge over such a gap
 * scrubs its speed on the edge and drops short of the one below. 1 m risers
 * with no gap are climbed by a jump at the riser (the capsule rolls over a
 * near miss) and walked down. The bezel hop runs 6.6 m along the coil to
 * the panel's side (clearing its top 0.75 s after take-off at 8.8 m/s) and
 * lands 8.2 m out, 1.5 m inside the bezel's edge.
 */
const CABLE = { thick: 1.6 };
const RUNG_COUNT = 5;
/** The coil at the top: its near edge is 13.9 m behind the tower, the rungs fill the gap. */
const COIL = { topY: 62, cx: 43.8, width: 7.6, z: -67.5, length: 3.2 };
const RUNG_LENGTH = (COIL.z + COIL.length / 2 - TOWER.minZ) / -RUNG_COUNT;
/** `cx` is the loop centre's |x|; `width` its x extent, `length` its z extent. The last is the coil. */
const LOOPS = [
  ...Array.from({ length: RUNG_COUNT }, (_, k) => ({
    topY: TOWER.topY + 1 + k,
    cx: 46,
    width: 1.6,
    z: TOWER.minZ - RUNG_LENGTH * (k + 0.5),
    length: RUNG_LENGTH,
  })),
  COIL,
] as const;
/**
 * The long loops: A beside the tower's inner face, B behind it over the
 * receiver / cable box. Each starts flush under the edge it is reached from
 * and runs 6–8 m on, so a pawn that creeps off the edge and one that walks
 * off at half speed both land on it.
 */
const LONG_LOOPS = [
  { topY: 46, cx: 40, width: 8, z: -49.5, length: 3 },
  { topY: 36, cx: 41, width: 6, z: -54, length: 6 },
] as const;
/** Feet position on the centre of loop `k` of `side` (0 is the lowest). */
const loopTop = (side: Side, k: number): Vec3 =>
  v(side * LOOPS[k]!.cx, LOOPS[k]!.topY, LOOPS[k]!.z);
const longLoopTop = (side: Side, k: number): Vec3 =>
  v(side * LONG_LOOPS[k]!.cx, LONG_LOOPS[k]!.topY, LONG_LOOPS[k]!.z);
/** The x of the hop line up the loops (over the tower's inner half). */
const HOP_X = 46;

/**
 * Three-seat couch, 2.2 × 0.95 × 0.85 m → 88 × 38 × 34 m: the frame deck at
 * 16 m (a 3 m lip at the front, the trenches between the cushions), 6 m seat
 * cushions, armrests at 24 m, the back (cushions and frame) at 34 m: the
 * sniper lane. The middle back cushion has slid forward off the back and lies
 * from the lip up to it as a 37° ramp: the walk up to the sniper lane. A throw
 * pillow lies on the left cushion.
 */
const COUCH = { minX: -36, maxX: 36, minZ: 0, maxZ: 38, deckY: 16 };
const ARM = { width: 8, topY: 24 };
const LIP = 3;
const CUSHION = { minZ: COUCH.minZ + LIP, maxZ: 27, topY: 22, width: 20 };
const TRENCH = { width: 4.5 };
/** Cushion x extents: left, middle, right, 1.5 m in from the armrests; the trenches between them. */
const CUSHION_X = [
  { minX: COUCH.minX + 1.5, maxX: COUCH.minX + 1.5 + CUSHION.width },
  { minX: -CUSHION.width / 2, maxX: CUSHION.width / 2 },
  { minX: COUCH.maxX - 1.5 - CUSHION.width, maxX: COUCH.maxX - 1.5 },
] as const;
const TRENCH_L_X = (CUSHION_X[0].maxX + CUSHION_X[1].minX) / 2;
const TRENCH_R_X = (CUSHION_X[1].maxX + CUSHION_X[2].minX) / 2;
if (CUSHION_X[1].minX - CUSHION_X[0].maxX !== TRENCH.width) throw new Error('trench width');
const BACK = { minZ: CUSHION.maxZ, maxZ: COUCH.maxZ, topY: 34 };
/**
 * Surface height of the slid back cushion at world z (clamped to the ramp): it
 * lies from the lip at deck height up to the back's top, 18 m over 24 m (37°),
 * so the back lane is a walk from the couch's front.
 */
function backRampY(z: number): number {
  const s = Math.min(Math.max(z - CUSHION.minZ, 0), CUSHION.maxZ - CUSHION.minZ);
  return COUCH.deckY + (BACK.topY - COUCH.deckY) * (s / (CUSHION.maxZ - CUSHION.minZ));
}
const PILLOW = { minX: -30, maxX: -17, minZ: 10, maxZ: 24, topY: 27 };
/** The remote lying in the right trench (0.06 × 0.25 × 0.02 m), three buttons along it. */
const REMOTE = { width: 2.4, minZ: 8, maxZ: 18, topY: COUCH.deckY + 0.8 };
const BUTTON_Z = [9, 13, 17] as const;
const BUTTON_SIZE = v(1.2, 1, 1.2);
/** The throw blanket off the couch's front: a 40° ramp onto the lip. */
const COUCH_BLANKET = { minX: 20, maxX: 34, angle: deg(40) };
const COUCH_BLANKET_RUN = COUCH.deckY / Math.tan(COUCH_BLANKET.angle);
const COUCH_BLANKET_FOOT_Z = COUCH.minZ - COUCH_BLANKET_RUN;
/** Surface height of the couch blanket at world z (clamped to the ramp). */
function couchBlanketY(z: number): number {
  const s = Math.min(Math.max(z - COUCH_BLANKET_FOOT_Z, 0), COUCH_BLANKET_RUN);
  return (COUCH.deckY * s) / COUCH_BLANKET_RUN;
}

/**
 * Coffee table 1.2 × 0.6 × 0.4 m → 48 × 24 × 16 m, 4 m in front of the couch
 * lip, with the popcorn bowl (0.3 m across, a 4 cm wall) near its left end,
 * three kernels (2.5 cm) as the stair to the rim and one kernel inside.
 */
const TABLE = { minX: -30, maxX: 18, minZ: -28, maxZ: -4, topY: 16, thick: 2, leg: 3 };
const BOWL = { x: -16, z: -16, outerRadius: 6, wall: 1.6, height: 4, bottom: 0.4 };
const BOWL_RIM_Y = TABLE.topY + BOWL.height;
const FILL = { topY: 18 };
/** Three kernels in a row, touching, 1 m taller each: a stair to the rim (5 cm popcorn). */
const KERNEL = { size: 2, z: -8.6 };
const KERNELS = [
  { x: -21, topY: 17 },
  { x: -19, topY: 18 },
  { x: -17, topY: 19 },
] as const;
const INNER_KERNEL = { x: -19, z: -16, topY: 19 };
/** Standing spots on the rim: its centre line is 5.2 m from the bowl's axis. */
const RIM_R = BOWL.outerRadius - BOWL.wall / 2;
/** The chip bag (0.25 × 0.35 × 0.2 m) on the floor off the table's left end: the table's step down. */
const CHIP_BAG = { minX: -42, maxX: -32, minZ: -26, maxZ: -12, topY: 8 };
/** A knocked-over cup and its spill right of the table. */
const CUP = { x: 64, z: -12, size: 3.2, length: 4 };
const SPILL = { minX: 38, maxX: 62, minZ: -30, maxZ: -6, friction: 0.2 };

/** The fleece blanket off the media bench: a 40° ramp from the carpet to the bench top. */
const BENCH_BLANKET = { minX: -18, maxX: -2, angle: deg(40) };
const BENCH_BLANKET_RUN = BENCH.topY / Math.tan(BENCH_BLANKET.angle);
const BENCH_BLANKET_FOOT_Z = BENCH.maxZ + BENCH_BLANKET_RUN;
function benchBlanketY(z: number): number {
  const s = Math.min(Math.max(BENCH_BLANKET_FOOT_Z - z, 0), BENCH_BLANKET_RUN);
  return (BENCH.topY * s) / BENCH_BLANKET_RUN;
}
/** The bean bag (0.6 × 0.5 × 0.25 m) in front of the bench's left half: the bench's step down. */
const BEAN_BAG = { minX: -50, maxX: -26, minZ: -50, maxZ: -30, topY: 10 };

/** Translocator links: each tower top → the bezel; the floor in front of the bench → the bench. */
const TL_TOWER_START = (side: Side): Vec3 => v(side * 47, TOWER.topY, -44);
const TL_TOWER_END = (side: Side): Vec3 => v(side * 36, PANEL.topY, -67.5);
const TL_FLOOR_START = v(-22, 0, -38);
const TL_FLOOR_END = v(-22, BENCH.topY, -54);

// ---------------------------------------------------------------------------
// Brushes
// ---------------------------------------------------------------------------

const shell: Brush[] = [
  span(
    'carpet-floor',
    v(-ROOM.hx - WALL, -WALL, -ROOM.hz - WALL),
    v(ROOM.hx + WALL, 0, ROOM.hz + WALL),
  ),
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
  // Door in the right wall behind the couch.
  span('wood-door', v(ROOM.hx - 0.5, 0, DOOR.minZ), v(ROOM.hx, DOOR.height, DOOR.maxZ)),
  // Sconces on both side walls.
  ...SIDES.map((side) =>
    span(
      'metal-sconce',
      v(side < 0 ? -ROOM.hx : ROOM.hx - SCONCE.depth, SCONCE.y, SCONCE.z - SCONCE.length / 2),
      v(
        side < 0 ? -ROOM.hx + SCONCE.depth : ROOM.hx,
        SCONCE.y + SCONCE.height,
        SCONCE.z + SCONCE.length / 2,
      ),
    ),
  ),
];

const screenWall: Brush[] = [
  // The bench and the two subs: one 18 m ledge along the screen wall.
  span('wood-console', v(BENCH.minX, 0, BENCH.minZ), v(BENCH.maxX, BENCH.topY, BENCH.maxZ)),
  ...SIDES.flatMap((side) => {
    const { minX, maxX } = subX(side);
    return [
      span('wood-subwoofer', v(minX, 0, BENCH.minZ), v(maxX, SUB.topY, BENCH.maxZ - 0.5)),
      // Grille cloth on the sub's front.
      span(
        'fabric-grille',
        v(minX + 1, 1, BENCH.maxZ - 0.5),
        v(maxX - 1, SUB.topY - 1, BENCH.maxZ),
      ),
    ];
  }),
  // The panel on its mount, the lit face in front of it.
  span(
    'plastic-bezel',
    v(PANEL.minX, PANEL.minY, PANEL.minZ),
    v(PANEL.maxX, PANEL.topY, PANEL.maxZ - SCREEN_FACE),
  ),
  span(
    'emissive-screen',
    v(PANEL.minX + PANEL.border, PANEL.minY + PANEL.border, PANEL.maxZ - SCREEN_FACE),
    v(PANEL.maxX - PANEL.border, PANEL.topY - PANEL.border, PANEL.maxZ),
  ),
  // Receiver with its display strip; cable box; centre speaker; the tealight.
  span(
    'metal-receiver',
    v(RECEIVER.minX, BENCH.topY, RECEIVER.minZ),
    v(RECEIVER.maxX, RECEIVER.topY, RECEIVER.maxZ),
  ),
  span(
    'emissive-display',
    v(DISPLAY.minX, DISPLAY.minY, RECEIVER.maxZ),
    v(DISPLAY.maxX, DISPLAY.maxY, RECEIVER.maxZ + DISPLAY.depth),
  ),
  span(
    'plastic-cablebox',
    v(CABLE_BOX.minX, BENCH.topY, CABLE_BOX.minZ),
    v(CABLE_BOX.maxX, CABLE_BOX.topY, CABLE_BOX.maxZ),
  ),
  span(
    'fabric-speaker',
    v(CENTRE.minX, BENCH.topY, CENTRE.minZ),
    v(CENTRE.maxX, CENTRE.topY, CENTRE.maxZ),
  ),
  cyl('glass-candle', v(CANDLE.x, BENCH.topY, CANDLE.z), CANDLE.diameter, CANDLE.height),
  // Speaker towers with their grille cloth, the floor cushions in front of the subs.
  ...SIDES.flatMap((side) => {
    const { minX, maxX } = towerX(side);
    const cushionMinX = side < 0 ? -FLOOR_CUSHION.maxX : FLOOR_CUSHION.minX;
    const cushionMaxX = side < 0 ? -FLOOR_CUSHION.minX : FLOOR_CUSHION.maxX;
    return [
      span('wood-speaker', v(minX, 0, TOWER.minZ), v(maxX, TOWER.topY, TOWER.maxZ - 0.3)),
      span(
        'fabric-grille',
        v(minX + 0.5, 2, TOWER.maxZ - 0.3),
        v(maxX - 0.5, TOWER.topY - 2, TOWER.maxZ),
      ),
      span(
        'fabric-floorcushion',
        v(cushionMinX, 0, FLOOR_CUSHION.minZ),
        v(cushionMaxX, FLOOR_CUSHION.topY, FLOOR_CUSHION.maxZ),
      ),
    ];
  }),
  // The hanging cable's loop bottoms, both sides.
  ...SIDES.flatMap((side) =>
    [...LOOPS, ...LONG_LOOPS].map((loop) =>
      box(
        'plastic-cable',
        v(side * loop.cx, loop.topY - CABLE.thick / 2, loop.z),
        v(loop.width, CABLE.thick, loop.length),
      ),
    ),
  ),
  // The fleece blanket off the bench and the bean bag.
  ramp(
    'fabric-throw',
    v((BENCH_BLANKET.minX + BENCH_BLANKET.maxX) / 2, 0, (BENCH.maxZ + BENCH_BLANKET_FOOT_Z) / 2),
    BENCH_BLANKET.maxX - BENCH_BLANKET.minX,
    BENCH.topY,
    BENCH_BLANKET_RUN,
    Math.PI,
  ),
  span(
    'fabric-beanbag',
    v(BEAN_BAG.minX, 0, BEAN_BAG.minZ),
    v(BEAN_BAG.maxX, BEAN_BAG.topY, BEAN_BAG.maxZ),
  ),
];

const couch: Brush[] = [
  // Frame deck (the lip and the trench floors), the armrests, the back.
  span('leather-couch', v(COUCH.minX, 0, COUCH.minZ), v(COUCH.maxX, COUCH.deckY, COUCH.maxZ)),
  span(
    'leather-couch',
    v(COUCH.minX - ARM.width, 0, COUCH.minZ),
    v(COUCH.minX, ARM.topY, COUCH.maxZ),
  ),
  span(
    'leather-couch',
    v(COUCH.maxX, 0, COUCH.minZ),
    v(COUCH.maxX + ARM.width, ARM.topY, COUCH.maxZ),
  ),
  span('leather-couch', v(COUCH.minX, COUCH.deckY, BACK.minZ), v(COUCH.maxX, BACK.topY, BACK.maxZ)),
  // Left and right seat cushions; the middle back cushion slid forward as the ramp.
  span(
    'leather-cushion',
    v(CUSHION_X[0].minX, COUCH.deckY, CUSHION.minZ),
    v(CUSHION_X[0].maxX, CUSHION.topY, CUSHION.maxZ),
  ),
  span(
    'leather-cushion',
    v(CUSHION_X[2].minX, COUCH.deckY, CUSHION.minZ),
    v(CUSHION_X[2].maxX, CUSHION.topY, CUSHION.maxZ),
  ),
  ramp(
    'leather-cushion',
    v((CUSHION_X[1].minX + CUSHION_X[1].maxX) / 2, COUCH.deckY, (CUSHION.minZ + CUSHION.maxZ) / 2),
    CUSHION_X[1].maxX - CUSHION_X[1].minX,
    BACK.topY - COUCH.deckY,
    CUSHION.maxZ - CUSHION.minZ,
    0,
  ),
  // Throw pillow on the left cushion; the remote in the right trench.
  span(
    'fabric-pillow',
    v(PILLOW.minX, CUSHION.topY, PILLOW.minZ),
    v(PILLOW.maxX, PILLOW.topY, PILLOW.maxZ),
  ),
  span(
    'plastic-remote',
    v(TRENCH_R_X - REMOTE.width / 2, COUCH.deckY, REMOTE.minZ),
    v(TRENCH_R_X + REMOTE.width / 2, REMOTE.topY, REMOTE.maxZ),
  ),
  // The throw blanket off the couch's front.
  ramp(
    'fabric-throw',
    v((COUCH_BLANKET.minX + COUCH_BLANKET.maxX) / 2, 0, (COUCH_BLANKET_FOOT_Z + COUCH.minZ) / 2),
    COUCH_BLANKET.maxX - COUCH_BLANKET.minX,
    COUCH.deckY,
    COUCH_BLANKET_RUN,
    0,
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
  // The popcorn bowl: bottom disc, wall ring, the popcorn inside, the kernels.
  cyl('porcelain-bowl', v(BOWL.x, TABLE.topY, BOWL.z), 2 * BOWL.outerRadius, BOWL.bottom),
  ...ring(
    'porcelain-bowl',
    v(BOWL.x, TABLE.topY + BOWL.bottom, BOWL.z),
    BOWL.outerRadius,
    BOWL.wall,
    BOWL.height - BOWL.bottom,
  ),
  cyl(
    'food-popcorn',
    v(BOWL.x, TABLE.topY + BOWL.bottom, BOWL.z),
    2 * (BOWL.outerRadius - BOWL.wall),
    FILL.topY - TABLE.topY - BOWL.bottom,
  ),
  ...KERNELS.map((k) =>
    span(
      'food-popcorn',
      v(k.x - KERNEL.size / 2, TABLE.topY, KERNEL.z - KERNEL.size / 2),
      v(k.x + KERNEL.size / 2, k.topY, KERNEL.z + KERNEL.size / 2),
    ),
  ),
  span(
    'food-popcorn',
    v(INNER_KERNEL.x - KERNEL.size / 2, FILL.topY, INNER_KERNEL.z - KERNEL.size / 2),
    v(INNER_KERNEL.x + KERNEL.size / 2, INNER_KERNEL.topY, INNER_KERNEL.z + KERNEL.size / 2),
  ),
  // Chip bag off the table's left end, the cup on its side and its spill on the right.
  span(
    'plastic-chipbag',
    v(CHIP_BAG.minX, 0, CHIP_BAG.minZ),
    v(CHIP_BAG.maxX, CHIP_BAG.topY, CHIP_BAG.maxZ),
  ),
  span(
    'glass-cup',
    v(CUP.x - CUP.length / 2, 0, CUP.z - CUP.size / 2),
    v(CUP.x + CUP.length / 2, CUP.size, CUP.z + CUP.size / 2),
  ),
  span('food-soda', v(SPILL.minX, 0, SPILL.minZ), v(SPILL.maxX, 0.1, SPILL.maxZ)),
];

// ---------------------------------------------------------------------------
// Pads, volumes, placements
// ---------------------------------------------------------------------------

/** Feet position on the sub pad of `side`. */
const subPadFeet = (side: Side): Vec3 => v(SUB_CX(side), SUB.topY, SUB_PAD_Z);
/**
 * Where a pawn walking in from the bench enters the sub pad: its front edge.
 * The launch is computed from here (a pad fires on entry), so an arc from any
 * point of the pad clears the tower's back edge.
 */
const SUB_PAD_SIZE = v(4, 1, 4);
const subPadEntry = (side: Side): Vec3 => v(SUB_CX(side), SUB.topY, SUB_PAD_Z + SUB_PAD_SIZE.z / 2);
/**
 * The sub pad's apex: 4 m over the tower top 2 m inside its back edge, so an
 * arc from the pad's front edge (7 m behind the tower) passes the edge 2 m
 * clear and the overshoot sets the pawn down about 3 m further in at under
 * 9 m/s.
 */
const subApex = (side: Side): Vec3 => v(TOWER_CX(side), TOWER.topY + 4, TOWER.minZ + 2);
/** Where the sub pad sets you down: the tower top, a few metres in from its back edge. */
const subLanding = (side: Side): Vec3 => v(TOWER_CX(side), TOWER.topY, TOWER.minZ + 5);
/** Feet position on button `k` of the remote. */
const buttonFeet = (k: number): Vec3 => v(TRENCH_R_X, REMOTE.topY, BUTTON_Z[k]!);

const BUTTON_LANDINGS: readonly Vec3[] = [
  // Near button → the right cushion.
  v(18, CUSHION.topY, 12),
  // Middle button → the slid back cushion (its surface at z 13).
  v(4, backRampY(13), 13),
  // Far button → the back lane.
  v(TRENCH_R_X, BACK.topY, 31),
];

const pads = {
  /** Subwoofer tops → the tower in front: 42 m up and 13 m across (see `subApex`, `subPadEntry`). */
  subLeft: {
    ...jumpPad(subPadEntry(-1), subApex(-1), SUB_PAD_SIZE, SUB_SCHEDULE),
    position: v(SUB_CX(-1), SUB.topY + SUB_PAD_SIZE.y / 2, SUB_PAD_Z),
  },
  subRight: {
    ...jumpPad(subPadEntry(1), subApex(1), SUB_PAD_SIZE, {
      ...SUB_SCHEDULE,
      phase: SUB_PHASE_RIGHT,
    }),
    position: v(SUB_CX(1), SUB.topY + SUB_PAD_SIZE.y / 2, SUB_PAD_Z),
  },
  /**
   * The remote's buttons: steep arcs whose apex sits just inside the edge of
   * the landing (the right cushion's trench face, the slid cushion's side, the
   * back's front face), so the pawn clears that edge and the little overshoot
   * sets it down 1–3 m past the apex.
   */
  buttonNear: jumpPad(buttonFeet(0), v(16, CUSHION.topY + 3, 11.5), BUTTON_SIZE),
  buttonMid: jumpPad(buttonFeet(1), v(7, backRampY(13) + 3, 13), BUTTON_SIZE),
  buttonFar: jumpPad(buttonFeet(2), v(TRENCH_R_X, BACK.topY + 2, 28.5), BUTTON_SIZE),
};

const volumes: VolumeDef[] = [
  // H1: the tealight's flame.
  {
    kind: 'kill',
    box: {
      min: v(CANDLE.x - 0.6, CANDLE_TOP, CANDLE.z - 0.6),
      max: v(CANDLE.x + 0.6, CANDLE_TOP + 2.2, CANDLE.z + 0.6),
    },
    deathMessage: 'burned',
  },
  // H2: the receiver's vents, the back half of its top.
  {
    kind: 'damage',
    box: {
      min: v(VENTS.minX, RECEIVER.topY, VENTS.minZ),
      max: v(VENTS.maxX, RECEIVER.topY + VENTS.height, VENTS.maxZ),
    },
    damagePerSecond: 10,
  },
  // H3: the spilled soda.
  {
    kind: 'slippery',
    box: { min: v(SPILL.minX, -0.5, SPILL.minZ), max: v(SPILL.maxX, 1.5, SPILL.maxZ) },
    frictionScale: SPILL.friction,
  },
];

const spawns: Pose[] = [
  spawn(v(-70, 0, 50), -Math.PI / 2), // back-left floor behind the couch, facing +X
  spawn(v(70, 0, 54), Math.PI / 2), // by the door, facing −X
  spawn(v(-60, 0, -20), -Math.PI / 2), // floor left of the table, facing +X
  spawn(v(60, 0, 20), Math.PI / 2), // floor right of the couch, facing −X
  spawn(v(-20, BACK.topY, 32), 0), // back lane, facing the screen
  spawn(v(10, BENCH.topY, -54), Math.PI), // bench front, facing the room
  spawn(v(-6, TABLE.topY, -16), Math.PI), // table top, facing the couch
  spawn(v(SUB_CX(-1), SUB.topY, -56), Math.PI), // left sub, front edge, facing the room
];

const pickups: PickupPlacement[] = [
  // Weapons (§7.2 and §7 placement logic).
  pick('weapon', v(-70, 1, 30), 'assault'),
  pick('weapon', v(70, 1, 40), 'assault'),
  pick('weapon', v(-22, 1, -42), 'mines'),
  pick('weapon', v(TRENCH_L_X, COUCH.deckY + 1, 14), 'rocket'),
  pick('weapon', v(TOWER_CX(-1), TOWER.topY + 1, TOWER_CZ), 'sniper'),
  pick('weapon', v(TOWER_CX(1), TOWER.topY + 1, TOWER_CZ), 'shock'),
  pick('weapon', v(20, BACK.topY + 1, 32), 'shockScoped'),
  pick('weapon', v(78, 1, 56), 'teleporter'),
  pick('weapon', v(0, PANEL.topY + 1, -67.5), 'redeemer'),
  // Armor and health.
  pick('shieldPack', v(0, BENCH.topY + 1, -54)),
  pick('superShield', v(BOWL.x + 1, FILL.topY + 1, BOWL.z)),
  pick('healthVial', v(TRENCH_L_X, COUCH.deckY + 1, 6)),
  pick('healthVial', v(TRENCH_L_X, COUCH.deckY + 1, 22)),
  pick('healthVial', v(TRENCH_R_X, COUCH.deckY + 1, 23)),
  pick('healthVial', v(27, couchBlanketY(-15) + 1, -15)),
  pick('healthVial', v(27, couchBlanketY(-9) + 1, -9)),
  pick('healthVial', v(27, couchBlanketY(-3) + 1, -3)),
  pick('healthVial', v(-10, benchBlanketY(-44) + 1, -44)),
  pick('healthVial', v(-10, benchBlanketY(-37) + 1, -37)),
  pick('healthVial', v(40, 1, 50)),
  pick('healthVial', v(-40, 1, 56)),
  pick('healthVial', v(-52, 1, 10)),
  pick('healthVial', v(-60, 1, 0)),
  pick('healthVial', v(70, 1, -24)),
  pick('healthVial', v(8, 1, -36)),
  pick('healthVial', v(-23, PILLOW.topY + 1, 15)),
  pick('healthPack', v(-38, BEAN_BAG.topY + 1, -40)),
  pick('healthPack', v(0, 1, 56)),
  pick('healthPack', v(35, RECEIVER.topY + 1, -58)),
  // Ammo near, not at, its weapon.
  pick('ammo', v(-60, 1, 44), 'assault'),
  pick('ammo', v(56, 1, 0), 'assault'),
  pick('ammo', v(-30, COUCH.deckY + 1, 1.5), 'rocket'),
  pick('ammo', v(0, COUCH.deckY + 1, 1.5), 'rocket'),
  pick('ammo', v(-35, CABLE_BOX.topY + 1, -62), 'sniper'),
  pick('ammo', v(-30, BACK.topY + 1, 32), 'sniper'),
  pick('ammo', v(-60, 1, -26), 'mines'),
  pick('ammo', v(50, 1, 32), 'sniper'),
  pick('ammo', v(60, FLOOR_CUSHION.topY + 1, -44), 'rocket'),
];

/**
 * Ways down from every dead-end region: one-way `drop` links whose landings
 * are 10 m or less below the takeoff (no fall damage), so a bot's route graph
 * knows the way down instead of leaving it to the controller's step-off
 * fallback (P51 lesson).
 */
function exitLinks(): NavLinkDef[] {
  const out: NavLinkDef[] = [];
  for (const side of SIDES) {
    const [longA, longB] = LONG_LOOPS;
    // Tower top (inner edge) → long loop A → (off its back) long loop B → the receiver / the
    // cable box → the bench: 10 m each.
    out.push(
      link('drop', v(side * (TOWER.minX + 0.6), TOWER.topY, longA.z), longLoopTop(side, 0)),
      link(
        'drop',
        v(side * longB.cx, longA.topY, longA.z - longA.length / 2 + 0.6),
        longLoopTop(side, 1),
      ),
      link(
        'drop',
        v(side * longB.cx, longB.topY, longB.z - longB.length / 2 + 0.6),
        v(side * longB.cx, RECEIVER.topY, -59),
      ),
    );
    // Each loop steps down to the one before (1 m; 2 m off the coil); the lowest onto the tower.
    for (let k = LOOPS.length - 1; k >= 1; k--) {
      const loop = LOOPS[k]!;
      out.push(
        link(
          'drop',
          v(side * HOP_X, loop.topY, loop.z + loop.length / 2 - 0.4),
          v(side * HOP_X, LOOPS[k - 1]!.topY, LOOPS[k - 1]!.z),
        ),
      );
    }
    out.push(
      link(
        'drop',
        v(side * HOP_X, LOOPS[0]!.topY, LOOPS[0]!.z + LOOPS[0]!.length / 2 - 0.4),
        v(side * HOP_X, TOWER.topY, TOWER.minZ + 1.5),
      ),
    );
    // Bezel end → the coil beside it (2 m down over a 1 m gap).
    out.push(link('drop', v(side * 38.5, PANEL.topY, -67.5), v(side * 41.5, COIL.topY, -67.5)));
    // Sub → the floor cushion in front → the carpet.
    out.push(
      link(
        'drop',
        v(SUB_CX(side) + side * 2, SUB.topY, BENCH.maxZ - 0.6),
        v(SUB_CX(side) + side * 2, FLOOR_CUSHION.topY, BENCH.maxZ + 2.5),
      ),
      link(
        'drop',
        v(side * 63, FLOOR_CUSHION.topY, FLOOR_CUSHION.maxZ - 0.6),
        v(side * 63, 0, FLOOR_CUSHION.maxZ + 2.5),
      ),
    );
  }
  // Receiver, cable box and centre speaker → the bench; bench → bean bag → carpet; candle → bench.
  out.push(
    link('drop', v(35, RECEIVER.topY, RECEIVER.maxZ - 0.6), v(35, BENCH.topY, RECEIVER.maxZ + 2)),
    link(
      'drop',
      v(-35, CABLE_BOX.topY, CABLE_BOX.maxZ - 0.6),
      v(-35, BENCH.topY, CABLE_BOX.maxZ + 2),
    ),
    link('drop', v(0, CENTRE.topY, CENTRE.maxZ - 0.6), v(0, BENCH.topY, CENTRE.maxZ + 2)),
    link('drop', v(-38, BENCH.topY, BENCH.maxZ + 0.6), v(-38, BEAN_BAG.topY, BEAN_BAG.minZ + 2.5)),
    link('drop', v(-38, BEAN_BAG.topY, BEAN_BAG.maxZ - 0.6), v(-38, 0, BEAN_BAG.maxZ + 2.5)),
    link('drop', v(CANDLE.x, CANDLE_TOP, CANDLE.z + 0.4), v(CANDLE.x, BENCH.topY, CANDLE.z + 2.5)),
  );
  // Couch: back lane → armrests and the pillow; armrests and pillow → cushions; cushions → trenches and lip.
  out.push(
    link('drop', v(COUCH.minX + 0.6, BACK.topY, 30), v(COUCH.minX - 3, ARM.topY, 30)),
    link('drop', v(COUCH.maxX - 0.6, BACK.topY, 30), v(COUCH.maxX + 3, ARM.topY, 30)),
    link('drop', v(-23, BACK.topY, BACK.minZ + 0.6), v(-23, PILLOW.topY, PILLOW.maxZ - 2)),
    link('drop', v(COUCH.minX - 0.6, ARM.topY, 15), v(CUSHION_X[0].minX + 2, CUSHION.topY, 15)),
    link('drop', v(COUCH.maxX + 0.6, ARM.topY, 15), v(CUSHION_X[2].maxX - 2, CUSHION.topY, 15)),
    link('drop', v(-23, PILLOW.topY, PILLOW.minZ + 0.6), v(-23, CUSHION.topY, PILLOW.minZ - 2.5)),
    link('drop', v(CUSHION_X[0].maxX - 0.6, CUSHION.topY, 6), v(TRENCH_L_X, COUCH.deckY, 6)),
    link('drop', v(CUSHION_X[2].minX + 0.6, CUSHION.topY, 22), v(TRENCH_R_X, COUCH.deckY, 22)),
    link('drop', v(-24, CUSHION.topY, CUSHION.minZ + 0.6), v(-24, COUCH.deckY, COUCH.minZ + 1.5)),
    link('drop', v(24, CUSHION.topY, CUSHION.minZ + 0.6), v(24, COUCH.deckY, COUCH.minZ + 1.5)),
  );
  // Table group: table → chip bag → carpet; rim → table; kernels → table; cup → carpet.
  out.push(
    link('drop', v(TABLE.minX + 0.6, TABLE.topY, -19), v(CHIP_BAG.maxX - 2, CHIP_BAG.topY, -19)),
    link('drop', v(CHIP_BAG.minX + 0.6, CHIP_BAG.topY, -19), v(CHIP_BAG.minX - 2.5, 0, -19)),
    link(
      'drop',
      v(BOWL.x - RIM_R, BOWL_RIM_Y, BOWL.z),
      v(BOWL.x - BOWL.outerRadius - 1.5, TABLE.topY, BOWL.z),
    ),
    link('drop', v(BOWL.x, BOWL_RIM_Y, BOWL.z - RIM_R), v(BOWL.x, FILL.topY, BOWL.z - 2.5)),
    ...KERNELS.map((k) =>
      link('drop', v(k.x, k.topY, KERNEL.z + 0.4), v(k.x, TABLE.topY, KERNEL.z + 2.5)),
    ),
    link('drop', v(CUP.x, CUP.size, CUP.z + 1.2), v(CUP.x, 0, CUP.z + 4)),
  );
  return out;
}

const navLinks: NavLinkDef[] = [
  // R7: the sub pads (scheduled) and R2: the remote's buttons.
  link('pad', subPadFeet(-1), subLanding(-1)),
  link('pad', subPadFeet(1), subLanding(1)),
  ...BUTTON_LANDINGS.map((to, k) => link('pad', buttonFeet(k), to)),
  // R1/R4: lip ↔ table across the 4 m gap; trench ↔ remote top.
  link('jump', v(-6, COUCH.deckY, COUCH.minZ + 1), v(-6, TABLE.topY, TABLE.maxZ - 1.5)),
  link('jump', v(-6, TABLE.topY, TABLE.maxZ - 1), v(-6, COUCH.deckY, COUCH.minZ + 1.5)),
  link(
    'jump',
    v(TRENCH_R_X, COUCH.deckY, REMOTE.maxZ + 1.5),
    v(TRENCH_R_X, REMOTE.topY, REMOTE.maxZ - 1),
  ),
  // R4: the kernel stair to the rim, in, over the inner kernel, out.
  link(
    'jump',
    v(KERNELS[0].x - 2.5, TABLE.topY, KERNEL.z),
    v(KERNELS[0].x, KERNELS[0].topY, KERNEL.z),
  ),
  link(
    'jump',
    v(KERNELS[0].x, KERNELS[0].topY, KERNEL.z),
    v(KERNELS[1].x, KERNELS[1].topY, KERNEL.z),
  ),
  link(
    'jump',
    v(KERNELS[1].x, KERNELS[1].topY, KERNEL.z),
    v(KERNELS[2].x, KERNELS[2].topY, KERNEL.z),
  ),
  link('jump', v(KERNELS[2].x, KERNELS[2].topY, KERNEL.z), v(BOWL.x, BOWL_RIM_Y, BOWL.z + RIM_R)),
  link(
    'jump',
    v(INNER_KERNEL.x + 2.4, FILL.topY, INNER_KERNEL.z),
    v(INNER_KERNEL.x, INNER_KERNEL.topY, INNER_KERNEL.z),
  ),
  link(
    'jump',
    v(INNER_KERNEL.x, INNER_KERNEL.topY, INNER_KERNEL.z),
    v(BOWL.x - RIM_R, BOWL_RIM_Y, BOWL.z),
  ),
  // Cushions → armrests (2 m up, 6 m across).
  link('doubleJump', v(CUSHION_X[0].minX + 1, CUSHION.topY, 15), v(COUCH.minX - 4, ARM.topY, 15)),
  link('doubleJump', v(CUSHION_X[2].maxX - 1, CUSHION.topY, 15), v(COUCH.maxX + 4, ARM.topY, 15)),
  // R8: the rungs up the cable loops (1 m jumps) and the double jump off the coil onto the
  // bezel, both sides (see `LOOPS`).
  ...SIDES.flatMap((side) => {
    const rungs = [
      v(side * HOP_X, TOWER.topY, TOWER.minZ + 1.5),
      ...LOOPS.map((_, k) => loopTop(side, k)),
    ];
    const hops = rungs
      .slice(1)
      .map((to, k) => link('jump', rungs[k]!, v(side * HOP_X, to.y, to.z)));
    hops.push(
      link('doubleJump', v(side * HOP_X, COIL.topY, COIL.z), v(side * 37.5, PANEL.topY, COIL.z)),
    );
    return hops;
  }),
  // R10: translocator.
  link('translocate', TL_TOWER_START(-1), TL_TOWER_END(-1)),
  link('translocate', TL_TOWER_START(1), TL_TOWER_END(1)),
  link('translocate', TL_FLOOR_START, TL_FLOOR_END),
  ...exitLinks(),
];

const cameras: CameraDef[] = [
  { name: 'overview', pose: lookAt(v(82, 88, 62), v(-8, 22, -20)) },
  { name: 'screen', pose: lookAt(v(0, 52, 58), v(0, 38, -60)) },
  { name: 'couch', pose: lookAt(v(-80, 62, 56), v(0, 22, 14)) },
  { name: 'table', pose: lookAt(v(-44, 38, 12), v(-12, 17, -16)) },
  { name: 'sub', pose: lookAt(v(86, 44, 10), v(59, 20, -58)) },
  { name: 'bezel', pose: lookAt(v(62, 78, -28), v(0, 62, -67)) },
];

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

/** Named positions other packets and tests can refer to (feet-on-surface). */
export const HOME_THEATER_LANDMARKS: Readonly<Record<string, Vec3>> = Object.freeze({
  center: v(0, 0, -36),
  doorFloor: v(70, 0, 54),
  behindCouch: v(0, 0, 56),
  couchBlanketFoot: v(27, 0, COUCH_BLANKET_FOOT_Z - 1),
  lip: v(16, COUCH.deckY, COUCH.minZ + 1.5),
  trenchLeft: v(TRENCH_L_X, COUCH.deckY, 14),
  trenchRight: v(TRENCH_R_X, COUCH.deckY, 22),
  remote: v(TRENCH_R_X, REMOTE.topY, 11),
  buttonNear: buttonFeet(0),
  buttonMid: buttonFeet(1),
  buttonFar: buttonFeet(2),
  cushionLeft: v(-24, CUSHION.topY, 5),
  cushionRight: v(24, CUSHION.topY, 14),
  backRampFoot: v(0, backRampY(CUSHION.minZ + 1), CUSHION.minZ + 1),
  backLane: v(0, BACK.topY, 32),
  backLaneLeft: v(-30, BACK.topY, 32),
  armLeft: v(COUCH.minX - 4, ARM.topY, 15),
  armRight: v(COUCH.maxX + 4, ARM.topY, 15),
  pillow: v(-23, PILLOW.topY, 15),
  table: v(-6, TABLE.topY, -16),
  tableEdge: v(-6, TABLE.topY, TABLE.maxZ - 1),
  kernelFoot: v(KERNELS[0].x - 2.5, TABLE.topY, KERNEL.z),
  kernelTop: v(KERNELS[2].x, KERNELS[2].topY, KERNEL.z),
  rim: v(BOWL.x, BOWL_RIM_Y, BOWL.z + RIM_R),
  rimWest: v(BOWL.x - RIM_R, BOWL_RIM_Y, BOWL.z),
  popcorn: v(BOWL.x + 1, FILL.topY, BOWL.z),
  innerKernel: v(INNER_KERNEL.x, INNER_KERNEL.topY, INNER_KERNEL.z),
  chipBag: v(-37, CHIP_BAG.topY, -19),
  spill: v(50, 0, -18),
  benchBlanketFoot: v(-10, 0, BENCH_BLANKET_FOOT_Z + 1),
  bench: v(0, BENCH.topY, -54),
  benchLeft: v(-38, BENCH.topY, -54),
  benchRight: v(36, BENCH.topY, -53),
  beanBag: v(-38, BEAN_BAG.topY, -40),
  receiver: v(35, RECEIVER.topY, -58),
  vents: v(35, RECEIVER.topY, -64),
  cableBox: v(-35, CABLE_BOX.topY, -62),
  candle: v(CANDLE.x, CANDLE_TOP, CANDLE.z),
  subLeft: subPadFeet(-1),
  subRight: subPadFeet(1),
  subLeftFront: v(SUB_CX(-1), SUB.topY, -55),
  subRightFront: v(SUB_CX(1), SUB.topY, -55),
  floorCushionRight: v(63, FLOOR_CUSHION.topY, -44),
  towerLeft: subLanding(-1),
  towerRight: subLanding(1),
  towerRightBack: v(HOP_X, TOWER.topY, TOWER.minZ + 1.5),
  towerLeftBack: v(-HOP_X, TOWER.topY, TOWER.minZ + 1.5),
  loopRight0: loopTop(1, 0),
  coilRight: v(HOP_X, COIL.topY, COIL.z),
  coilLeft: v(-HOP_X, COIL.topY, COIL.z),
  longLoopRightA: longLoopTop(1, 0),
  longLoopRightB: longLoopTop(1, 1),
  bezel: v(0, PANEL.topY, -67.5),
  bezelRight: v(37, PANEL.topY, -67),
  bezelLeft: v(-37, PANEL.topY, -67),
});

export const HOME_THEATER: MapDef = {
  name: 'home-theater',
  scale: 40,
  brushes: [...shell, ...screenWall, ...couch, ...tableGroup],
  props: [],
  spawns,
  pickups,
  jumpPads: [pads.subLeft, pads.subRight, pads.buttonNear, pads.buttonMid, pads.buttonFar],
  volumes,
  lights: [
    // The screen: the room's main light, cool and shifting (the renderer animates the slot).
    {
      kind: 'point',
      position: v(0, 42, -56),
      temperatureK: 6500,
      intensity: 1.6,
      castShadow: true,
    },
    // Wall sconces, dimmed.
    {
      kind: 'point',
      position: v(-ROOM.hx + 3, SCONCE.y + 3, SCONCE.z),
      temperatureK: 2700,
      intensity: 0.35,
    },
    {
      kind: 'point',
      position: v(ROOM.hx - 3, SCONCE.y + 3, SCONCE.z),
      temperatureK: 2700,
      intensity: 0.35,
    },
    // The receiver's display.
    { kind: 'point', position: v(35, 23, -52), temperatureK: 5000, intensity: 0.1 },
    { kind: 'ambient', temperatureK: 6500, intensity: 0.15 },
  ],
  navLinks,
  cameras,
  ambience: {
    loops: ['film-soundtrack', 'subwoofer-beat', 'receiver-fan'],
    reverb: 'soft-room',
  },
  // Realistic art bundle (M6, P123): render-only; collision and nav stay on the brushes.
  art: { manifest: '/maps/theater/art.json' },
};

export default HOME_THEATER;
