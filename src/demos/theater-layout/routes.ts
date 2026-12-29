/**
 * The §7.2 routes of the Home Theater as the layout demo presents them
 * (P117): where to stand to try each one, what to do, and a script that does
 * it headlessly so `routes.test.ts` can prove every route is reachable with
 * the live movement tuning. Types and step helpers are the layout module's
 * (`src/demos/layout/`, P99); the route list is in `src/maps/home-theater.ts`.
 * R10 (the translocator) is not scripted: the disc is the bots' and the
 * player's to throw.
 *
 * Coordinates are the map's (meters, +Y up, carpet at y = 0, feet-on-surface
 * positions), taken from `HOME_THEATER_LANDMARKS` where the map names them.
 */
import { HOME_THEATER, HOME_THEATER_LANDMARKS as L } from '../../maps/home-theater';
import { Buttons, type PawnState, type Pose, type Vec3 } from '../../sim/types';
import {
  hold,
  horizontalSpeed,
  runAndJump,
  waitLanding,
  waitUntil,
  walkTo,
  yawToward,
  type RouteStep,
} from '../layout/routeDriver';
import { FACE_NEG_X, FACE_NEG_Z, FACE_POS_Z, type RouteDef } from '../layout/routes';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const pose = (position: Vec3, yaw: number, pitch = 0): Pose => ({ position, yaw, pitch });
const at = (name: string): Vec3 => {
  const p = L[name];
  if (!p) throw new Error(`home theater has no landmark ${name}`);
  return p;
};

// Dimensions from src/maps/home-theater.ts.
const DECK_TOP = 16;
const CUSHION_TOP = 22;
const BACK_TOP = 34;
const ARM_TOP = 24;
const TABLE_TOP = 16;
const FILL_TOP = 18;
const BAG_TOP = 8;
const BENCH_TOP = 18;
const BEAN_BAG_TOP = 10;
const BOX_TOP = 26;
const TOWER_TOP = 56;
const TOP_RUNG_TOP = 61;
const COIL_TOP = 62;
const BEZEL_TOP = 64;
/** The hop line up the cable loops; the top rung's and the coil's centres. */
const HOP_X = 46;
const TOP_RUNG_Z = -64.5;
const COIL_Z = -67.5;
const LONG_LOOP_A = v(-40, 46, -49.5);
const LONG_LOOP_B = v(-41, 36, -54);

/** Feet position on a map jump pad (pads are listed sub left, sub right, near, middle, far button). */
function padFeet(index: number): Vec3 {
  const pad = HOME_THEATER.jumpPads[index];
  if (!pad) throw new Error(`home theater has no jump pad ${index}`);
  return v(pad.position.x, pad.position.y - pad.size.y / 2, pad.position.z);
}
const PAD = { subLeft: padFeet(0), buttonNear: padFeet(2), buttonFar: padFeet(4) };

const SECOND = 60;

/**
 * Walk (hopping when blocked) toward a pad that sits on a step, and let it
 * throw you: done on the first tick airborne with the pad's upward speed,
 * which no jump of your own reaches (the buttons launch at 17 m/s or more).
 */
function climbOntoPad(pad: Vec3, name: string, launchSpeed = 12): RouteStep {
  const walk = walkTo(pad, { radius: 0.3, jump: 'single', maxTicks: 20 * SECOND, name });
  return {
    name,
    maxTicks: 20 * SECOND,
    next(view) {
      if (!view.pawn.grounded && view.pawn.velocity.y > launchSpeed)
        return { moveY: 0, done: true };
      return { ...walk.next(view), done: false };
    },
  };
}

/** The left sub's schedule (`src/maps/home-theater.ts`): on for 0.6 s of every 1.5, phase 0. */
const SUB_PERIOD = 1.5;
const SUB_ACTIVE = 0.6;
const subOn = (tick: number): boolean => (tick / SECOND) % SUB_PERIOD < SUB_ACTIVE;

const GROUND_SPEED = 8.8;
const ACCEL_SECONDS = 0.15;
const PAWN_RADIUS = 0.4;

/** Ticks a pawn at rest needs to cover `d` metres (§4: 0.15 s to top speed). */
function ticksToCover(d: number): number {
  const accel = GROUND_SPEED / ACCEL_SECONDS;
  const accelDistance = (GROUND_SPEED * ACCEL_SECONDS) / 2;
  const seconds =
    d <= accelDistance
      ? Math.sqrt((2 * d) / accel)
      : ACCEL_SECONDS + (d - accelDistance) / GROUND_SPEED;
  return Math.ceil(seconds * SECOND);
}

/**
 * Stand short of the sub pad (facing −Z, the pad ahead) until its beat is as
 * many ticks away as the walk to its edge takes, then walk in and keep going
 * (a pad fires on entry only, so the pawn must not already be touching it):
 * done once airborne with the pad's speed.
 */
function stepInOnBeat(into: Vec3, padHalfLength = 2): RouteStep {
  let going = false;
  return {
    name: 'step onto the sub on the beat',
    maxTicks: 8 * SECOND,
    next({ pawn, tick }) {
      if (!pawn.grounded && pawn.velocity.y > 12) return { moveY: 0, done: true };
      const yaw = yawToward(pawn.position, into);
      if (!going) {
        // Enter 4–6 ticks into the beat: the pad fires only if the entry tick itself is on.
        const edge = into.z + padHalfLength;
        const entry = tick + ticksToCover(Math.max(0, pawn.position.z - PAWN_RADIUS - edge));
        going = subOn(entry - 4) && !subOn(entry - 7);
      }
      return { yaw, moveY: going ? 1 : 0 };
    },
  };
}

/**
 * Run toward `to`, jump the first tick `jumpWhen` holds, press Jump again
 * near the apex and steer toward `to` until landing: the full-speed double
 * jump along the coil onto the bezel (see `LOOPS` in the map).
 */
function runAndDoubleJump(
  to: Vec3,
  jumpWhen: (pawn: Readonly<PawnState>) => boolean,
  name: string,
): RouteStep {
  let jumpTick = -1;
  let doubled = false;
  return {
    name,
    maxTicks: 10 * SECOND,
    next({ pawn, tick }) {
      const yaw = yawToward(pawn.position, to);
      if (jumpTick < 0) {
        if (pawn.grounded && jumpWhen(pawn)) {
          jumpTick = tick;
          return { yaw, moveY: 1, buttons: Buttons.Jump };
        }
        return { yaw, moveY: 1 };
      }
      if (!doubled && !pawn.grounded && pawn.velocity.y <= 2) {
        doubled = true;
        return { yaw, moveY: 1, buttons: Buttons.Jump };
      }
      const landed = tick > jumpTick + 2 && pawn.grounded;
      return { yaw, moveY: landed ? 0 : 1, done: landed };
    },
  };
}

/**
 * Walk off an edge toward `to` at `speed` (a fraction of top speed), keep
 * steering that way in the air and land. The long drops go at half speed:
 * a 10 m fall takes a second, in which a full-speed pawn flies 9 m past the
 * edge, and a pawn that only creeps off an edge rolls over it and drops
 * nearly straight down; the map's landings start flush under their edges and
 * run on 6–8 m, so half speed lands in their middle.
 */
function dropTo(to: Vec3, name: string, speed = 1): RouteStep[] {
  let stood = false;
  let flew = false;
  return [
    {
      name,
      maxTicks: 12 * SECOND,
      next({ pawn }) {
        const yaw = yawToward(pawn.position, to);
        if (pawn.grounded && !flew) stood = true;
        else if (stood && !pawn.grounded) flew = true;
        if (flew && pawn.grounded) return { yaw, moveY: 0, done: true };
        return { yaw, moveY: speed };
      },
    },
  ];
}

/** Sliding: no input, done when stopped (speed under 0.2 m/s). */
function coast(name: string): RouteStep {
  return waitUntil(name, (p) => p.grounded && horizontalSpeed(p.velocity) < 0.2, 6 * SECOND);
}

export const ROUTES: readonly RouteDef[] = [
  {
    id: 'R1',
    group: 'route',
    title: 'Throw blanket up to the couch',
    start: pose(at('couchBlanketFoot'), FACE_POS_Z),
    howTo:
      'Walk up the blanket hanging off the couch’s front (40°) onto the frame lip, then along it into the trench between the middle and right cushions, where the remote lies.',
    steps: [
      walkTo(v(27, DECK_TOP, 1.5), { radius: 1.5, maxTicks: 25 * SECOND, name: 'up the blanket' }),
      walkTo(v(12.25, DECK_TOP, 5.5), {
        radius: 0.6,
        maxTicks: 15 * SECOND,
        name: 'to the remote',
      }),
    ],
    expect: {
      arrive: { near: v(12.25, DECK_TOP, 5.5), radius: 2, feetY: DECK_TOP },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R2',
    group: 'route',
    title: 'Remote’s near button onto the right cushion',
    start: pose(v(12.25, DECK_TOP, 4), FACE_POS_Z),
    howTo:
      'Hop onto the near end of the remote: its first button is a pad that throws you up onto the right cushion.',
    steps: [climbOntoPad(PAD.buttonNear, 'onto the near button'), waitLanding()],
    expect: {
      arrive: { near: v(18, CUSHION_TOP, 12), radius: 4, feetY: CUSHION_TOP },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
    },
  },
  {
    id: 'R2b',
    group: 'route',
    title: 'Remote’s far button up to the back lane',
    start: pose(at('trenchRight'), FACE_NEG_Z),
    howTo:
      'From the back of the trench hop onto the far end of the remote: the far button throws you 17 m up onto the back lane.',
    steps: [climbOntoPad(PAD.buttonFar, 'onto the far button'), waitLanding()],
    expect: {
      arrive: { near: v(12.25, BACK_TOP, 31), radius: 4, feetY: BACK_TOP },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
    },
  },
  {
    id: 'R3',
    group: 'route',
    title: 'Slid cushion up to the back lane, armrest down',
    start: pose(v(0, DECK_TOP, 1.5), FACE_POS_Z),
    howTo:
      'Walk up the middle back cushion, slid forward off the back (37°), to the sniper lane along the couch back. Down at the end onto the left armrest, then the left cushion.',
    steps: [
      walkTo(at('backLane'), { radius: 2, maxTicks: 25 * SECOND, name: 'up the slid cushion' }),
      walkTo(v(-33, BACK_TOP, 30), { radius: 1, maxTicks: 15 * SECOND, name: 'to the left end' }),
      ...dropTo(v(-40, ARM_TOP, 30), 'onto the left armrest'),
      walkTo(v(-40, ARM_TOP, 15), { radius: 1, maxTicks: 10 * SECOND, name: 'along the arm' }),
      ...dropTo(v(-32.5, CUSHION_TOP, 15), 'onto the left cushion'),
    ],
    expect: {
      arrive: { near: v(-32, CUSHION_TOP, 15), radius: 3, feetY: CUSHION_TOP },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R4',
    group: 'route',
    title: 'Lip to the table, kernels to the popcorn bowl',
    start: pose(v(-6, DECK_TOP, 1.5), FACE_NEG_Z),
    howTo:
      'Jump the 4 m gap from the couch’s lip to the coffee table, hop up the three popcorn kernels (1 m a step) to the bowl’s rim and drop into the popcorn: the Super Shield.',
    steps: [
      runAndJump(v(-6, TABLE_TOP, -8), (p) => p.position.z <= 0.6, 'jump the gap'),
      walkTo(v(-23.5, TABLE_TOP, -5.5), {
        radius: 0.6,
        maxTicks: 15 * SECOND,
        name: 'round the kernels',
      }),
      walkTo(at('kernelFoot'), { radius: 0.6, maxTicks: 10 * SECOND, name: 'to the first kernel' }),
      walkTo(at('kernelTop'), {
        radius: 0.7,
        jump: 'single',
        maxTicks: 30 * SECOND,
        name: 'up the kernels',
      }),
      walkTo(at('rim'), {
        radius: 0.6,
        jump: 'single',
        maxTicks: 15 * SECOND,
        name: 'onto the rim',
      }),
      ...dropTo(v(-16, FILL_TOP, -14), 'into the popcorn'),
      walkTo(at('popcorn'), { radius: 1, maxTicks: 10 * SECOND, name: 'to the Super Shield' }),
    ],
    expect: {
      arrive: { near: at('popcorn'), radius: 2.5, feetY: FILL_TOP },
      alive: true,
      noFallDamage: true,
      pickup: 'superShield',
    },
  },
  {
    id: 'R4b',
    group: 'route',
    title: 'Out of the bowl over the kernel inside',
    start: pose(at('popcorn'), FACE_NEG_X),
    howTo:
      'Hop onto the kernel standing in the popcorn, from it onto the west rim, and drop to the table.',
    steps: [
      walkTo(at('innerKernel'), {
        radius: 0.6,
        jump: 'single',
        maxTicks: 15 * SECOND,
        name: 'onto the kernel inside',
      }),
      walkTo(at('rimWest'), {
        radius: 0.6,
        jump: 'single',
        maxTicks: 15 * SECOND,
        name: 'onto the rim',
      }),
      ...dropTo(v(-23.5, TABLE_TOP, -16), 'down to the table'),
    ],
    expect: {
      arrive: { near: v(-24, TABLE_TOP, -16), radius: 3, feetY: TABLE_TOP },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R5',
    group: 'route',
    title: 'Chip bag down from the table',
    start: pose(v(-26, TABLE_TOP, -22), FACE_NEG_X),
    howTo:
      'Step off the table’s west edge onto the chip bag (8 m) and off the bag to the carpet: the table’s way down.',
    steps: [
      ...dropTo(v(-34, BAG_TOP, -22), 'onto the chip bag'),
      ...dropTo(v(-44.5, 0, -22), 'to the carpet'),
    ],
    expect: {
      arrive: { near: v(-44.5, 0, -22), radius: 4, feetY: 0 },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R6',
    group: 'route',
    title: 'Fleece blanket up to the media bench, bean bag down',
    start: pose(at('benchBlanketFoot'), FACE_NEG_Z),
    howTo:
      'Walk up the blanket hanging off the media bench (40°) under the screen: the shield pack. Off the bench’s left end onto the bean bag, then the carpet.',
    steps: [
      walkTo(v(-10, BENCH_TOP, -54), {
        radius: 1.5,
        maxTicks: 25 * SECOND,
        name: 'up the blanket',
      }),
      walkTo(at('bench'), { radius: 1, maxTicks: 10 * SECOND, name: 'to the shield pack' }),
      walkTo(v(-38, BENCH_TOP, -53), { radius: 1, maxTicks: 15 * SECOND, name: 'to the left end' }),
      ...dropTo(v(-38, BEAN_BAG_TOP, -47.5), 'onto the bean bag'),
      ...dropTo(v(-38, 0, -27.5), 'to the carpet'),
    ],
    expect: {
      arrive: { near: v(-38, 0, -28), radius: 4, feetY: 0 },
      alive: true,
      noFallDamage: true,
      pickup: 'shieldPack',
    },
  },
  {
    id: 'R7',
    group: 'route',
    title: 'Subwoofer beat onto the speaker tower',
    start: pose(at('subLeftFront'), FACE_NEG_Z),
    howTo:
      'Stand on the left sub by its pad and step on when it thumps (0.6 s of every 1.5; the two subs trade beats): it throws you 40 m up onto the tower in front. The Sniper is on top.',
    steps: [
      walkTo(v(-59, BENCH_TOP, -56.5), { radius: 0.3, name: 'to two strides short of the pad' }),
      hold(0, SECOND / 2),
      stepInOnBeat(PAD.subLeft),
      waitLanding('ride the beat', 10 * SECOND),
      walkTo(v(-49, TOWER_TOP, -45), { radius: 1, maxTicks: 10 * SECOND, name: 'to the Sniper' }),
    ],
    expect: {
      arrive: { near: at('towerLeft'), radius: 2.5, feetY: TOWER_TOP },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R8',
    group: 'route',
    title: 'Cable loops up to the bezel: the Redeemer',
    start: pose(at('towerLeftBack'), FACE_NEG_Z),
    howTo:
      'Hop up the five loops of cable hanging down the tower’s back, a metre a rung, onto the coil at the top; sprint along the coil toward the screen and double-jump onto its bezel. The Redeemer sits in the middle.',
    steps: [
      walkTo(v(-HOP_X, TOP_RUNG_TOP, TOP_RUNG_Z), {
        radius: 0.5,
        jump: 'single',
        maxTicks: 30 * SECOND,
        name: 'up the rungs',
      }),
      walkTo(v(-HOP_X, COIL_TOP, COIL_Z), {
        radius: 0.5,
        jump: 'single',
        maxTicks: 15 * SECOND,
        name: 'onto the coil',
      }),
      runAndDoubleJump(
        v(-37.5, BEZEL_TOP, COIL_Z),
        (p) => p.position.x >= -HOP_X + 0.5,
        'double jump onto the bezel',
      ),
      walkTo(at('bezel'), { radius: 1, maxTicks: 15 * SECOND, name: 'to the Redeemer' }),
    ],
    expect: {
      arrive: { near: at('bezel'), radius: 2.5, feetY: BEZEL_TOP },
      alive: true,
      noFallDamage: true,
      doubleJump: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R9',
    group: 'route',
    title: 'Down from the bezel by the loops and the cable box',
    start: pose(at('bezelLeft'), FACE_NEG_X),
    howTo:
      'Step off the bezel’s end onto the coil, walk down the rungs to the tower, off its inner edge onto the two long loops of cable, the cable box and the bench. No drop over 10 m.',
    steps: [
      ...dropTo(v(-41.5, COIL_TOP, COIL_Z), 'onto the coil'),
      walkTo(v(-HOP_X, COIL_TOP, COIL_Z), { radius: 0.5, name: 'to the rungs' }),
      walkTo(v(-46, TOWER_TOP, -49.5), {
        radius: 0.6,
        maxTicks: 20 * SECOND,
        name: 'down the rungs to the tower',
      }),
      ...dropTo(LONG_LOOP_A, 'off the inner edge onto the long loop', 0.5),
      ...dropTo(LONG_LOOP_B, 'off its back onto the lower loop', 0.5),
      ...dropTo(v(-41, BOX_TOP, -60), 'onto the cable box', 0.5),
      ...dropTo(v(-41, BENCH_TOP, -54), 'onto the bench', 0.4),
    ],
    expect: {
      arrive: { near: v(-41, BENCH_TOP, -55), radius: 4, feetY: BENCH_TOP },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'H1',
    group: 'hazard',
    title: 'Tealight (kill volume)',
    start: pose(at('benchLeft'), FACE_NEG_X),
    howTo:
      'The candle at the bench’s left end: hop onto it and the flame kills ("burned"); you respawn.',
    steps: [
      walkTo(at('candle'), {
        radius: 0.4,
        jump: 'single',
        maxTicks: 8 * SECOND,
        name: 'into the flame',
      }),
    ],
    expect: { alive: false, death: { damageType: 'killVolume', message: 'burned' } },
  },
  {
    id: 'H2',
    group: 'hazard',
    title: 'Receiver vents (damage volume)',
    start: pose(at('receiver'), FACE_NEG_Z),
    howTo:
      'The back of the receiver’s top is its hot vents: standing there costs 10 health a second. The front, with the health pack, is cool.',
    steps: [
      walkTo(v(35, BOX_TOP, -64.5), { radius: 0.6, name: 'onto the vents' }),
      hold(0, 3 * SECOND),
    ],
    expect: { alive: true, hurtBy: 'damageVolume' },
  },
  {
    id: 'H3',
    group: 'hazard',
    title: 'Soda spill (slippery)',
    start: pose(v(66, 0, -18), FACE_NEG_X),
    howTo:
      'Run into the spilled soda right of the table and let go: at 0.2 friction you slide on for metres before you stop.',
    steps: [walkTo(v(50, 0, -18), { radius: 0.8, name: 'run into the spill' }), coast('slide')],
    expect: { arrive: { near: v(46.5, 0, -18), radius: 2.5, feetY: 0 }, alive: true },
  },
  {
    id: 'H4',
    group: 'hazard',
    title: 'Drop off a tower (lethal fall)',
    start: pose(at('towerRight'), FACE_POS_Z),
    howTo:
      'Step off the 56 m tower: with the §4 numbers you land at 46 m/s, far past the lethal 35. Take the cable loops down; the bench (18) and the table (16) only hurt.',
    steps: dropTo(v(49, 0, -30), 'off the front'),
    expect: { alive: false, death: { damageType: 'fall' } },
  },
];
