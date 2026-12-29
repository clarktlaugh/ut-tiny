/**
 * The §7.5 routes of the Kid's Bedroom as the layout demo presents them
 * (P100): where to stand to try each one, what to do, and a script that does
 * it headlessly so `routes.test.ts` can prove every route is reachable with
 * the live movement tuning. Types and step helpers are the layout module's
 * (`src/demos/layout/`, P99); route list in `src/maps/kids-bedroom.ts`.
 *
 * Coordinates are the map's (meters, +Y up, floor at y = 0, feet-on-surface
 * positions), taken from `KIDS_BEDROOM_LANDMARKS` where the map names them.
 */
import { KIDS_BEDROOM, KIDS_BEDROOM_LANDMARKS as L } from '../../maps/kids-bedroom';
import { MoverSystem } from '../../sim/movers';
import { Buttons, type PawnState, type Pose, type Vec3 } from '../../sim/types';
import {
  feetY,
  hold,
  horizontalDistance,
  runAndJump,
  waitLanding,
  waitUntil,
  walkTo,
  walkUntilAirborne,
  yawToward,
  type RouteStep,
} from '../layout/routeDriver';
import { FACE_NEG_X, FACE_NEG_Z, FACE_POS_X, FACE_POS_Z, type RouteDef } from '../layout/routes';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const pose = (position: Vec3, yaw: number, pitch = 0): Pose => ({ position, yaw, pitch });
const at = (name: string): Vec3 => {
  const p = L[name];
  if (!p) throw new Error(`kids bedroom has no landmark ${name}`);
  return p;
};

// Dimensions from src/maps/kids-bedroom.ts.
const BED_TOP = 22;
const CHEST_RIM = 20;
const TRAY_TOP = 10;
const CHEST_FLOOR = 0.4;
const DESK_TOP = 30;
const SHELF_3 = 36;
const SHELF_TOP = 48;
const CHAIR_BACK = 30;
const TRAIN_ROOF = 1.8;
const LAMP_BASE_TOP = 31;
const LAPTOP_BASE_TOP = 30.4;

/** Feet position on a map jump pad (pads are listed foam pile, whoopee cushion). */
function padFeet(index: number): Vec3 {
  const pad = KIDS_BEDROOM.jumpPads[index];
  if (!pad) throw new Error(`kids bedroom has no jump pad ${index}`);
  return v(pad.position.x, pad.position.y - pad.size.y / 2, pad.position.z);
}
const PAD = { foam: padFeet(0), cushion: padFeet(1) };

const SECOND = 60;

/** The train's motion, to time a jump onto a passing car from the tick alone. */
const trains = new MoverSystem(KIDS_BEDROOM.movers ?? []);
/** Where the engine (mover 0) stands at `tick`, brush centre. */
const engineAt = (tick: number): Vec3 => trains.poseAt(0, tick).position;

/**
 * Standing on the west rail facing the oncoming engine (it runs −z along
 * x = −16 at 9 m/s), jump straight up, and again at the top, when the
 * engine's centre is 9.2 m away: its nose reaches you 0.65 s later, by
 * which time you are 2 m up, and you come down on the middle of its roof.
 */
function boardTrain(): RouteStep {
  let jumpTick = -1;
  return {
    name: 'double jump as the engine arrives',
    maxTicks: 30 * SECOND,
    next({ pawn, tick }) {
      if (jumpTick < 0) {
        const e = engineAt(tick + 1);
        const gap = e.z - pawn.position.z;
        if (gap > 0 && gap <= 9.2 && Math.abs(e.x + 16) < 0.5) {
          jumpTick = tick;
          return { moveY: 0, buttons: Buttons.Jump };
        }
        return { moveY: 0 };
      }
      // Second press once the first jump is near its apex.
      if (tick === jumpTick + 20) return { moveY: 0, buttons: Buttons.Jump };
      const landed = tick > jumpTick + 25 && pawn.grounded;
      return { moveY: 0, done: landed };
    },
  };
}

/**
 * Jump toward `to` at once, press Jump again near the first jump's apex, and
 * keep pushing toward `to` until landing: a double jump from a standstill
 * over a lip the run-up cannot reach (the lamp arm's end is against a wall).
 */
function jumpTwiceToward(to: Vec3, name: string): RouteStep {
  let jumpTick = -1;
  let doubled = false;
  return {
    name,
    maxTicks: 10 * SECOND,
    next({ pawn, tick }) {
      const yaw = yawToward(pawn.position, to);
      if (jumpTick < 0) {
        jumpTick = tick;
        return { yaw, moveY: 1, buttons: Buttons.Jump };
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

const onTrainRoof = (p: Readonly<PawnState>): boolean =>
  p.grounded && Math.abs(feetY(p) - TRAIN_ROOF) < 0.3;

export const ROUTES: readonly RouteDef[] = [
  {
    id: 'R1',
    group: 'route',
    title: 'Duvet corner up to the bed',
    start: pose(v(-54, 0, 54), FACE_NEG_Z),
    howTo: 'Walk up the duvet corner draped off the foot of the bed (35°) onto the plateau.',
    steps: [walkTo(v(-54, BED_TOP, 8), { radius: 2, maxTicks: 25 * SECOND, name: 'up the duvet' })],
    expect: {
      arrive: { near: v(-54, BED_TOP, 8), radius: 3, feetY: BED_TOP },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R2',
    group: 'route',
    title: 'Whoopee cushion to the bed',
    start: pose(v(-27, 0, 6), FACE_NEG_Z),
    howTo:
      'Walk onto the whoopee cushion against the bed; it throws you up onto the bed with no fall damage.',
    steps: [walkUntilAirborne(PAD.cushion, 'walk onto the cushion'), waitLanding()],
    expect: {
      arrive: { near: v(-36, BED_TOP, -8), radius: 6, feetY: BED_TOP },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
    },
  },
  {
    id: 'R3',
    group: 'route',
    title: 'Block stairs to the chest rim',
    start: pose(at('stairFoot'), FACE_NEG_Z),
    howTo:
      'Jump up the spilled building blocks, one metre a step, along the chest front; turn on the corner landing and jump on up its side to the rim.',
    steps: [
      walkTo(v(-19.9, 1, -42), { radius: 0.8, jump: 'single', name: 'onto the first block' }),
      walkTo(v(3, 10, -42), {
        radius: 1,
        jump: 'single',
        maxTicks: 20 * SECOND,
        name: 'along the front',
      }),
      walkTo(at('stairTop'), {
        radius: 1,
        jump: 'single',
        maxTicks: 20 * SECOND,
        name: 'up the side',
      }),
      walkTo(v(-0.3, CHEST_RIM, -58), { radius: 1, name: 'onto the rim' }),
    ],
    expect: {
      arrive: { near: v(-0.3, CHEST_RIM, -58), radius: 2, feetY: CHEST_RIM },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R4',
    group: 'route',
    title: 'Chest rim, double jump onto the bed',
    start: pose(at('chestRim'), FACE_NEG_X),
    howTo:
      'From the chest rim beside the bed, jump and jump again at the top to get up the 2 m onto the mattress.',
    steps: [walkTo(v(-36, BED_TOP, -52), { radius: 1.5, jump: 'double', name: 'onto the bed' })],
    expect: {
      arrive: { near: v(-36, BED_TOP, -52), radius: 2.5, feetY: BED_TOP },
      alive: true,
      noFallDamage: true,
      doubleJump: true,
    },
  },
  {
    id: 'R5',
    group: 'route',
    title: 'Into the toy chest and out the front',
    start: pose(v(-29.75, CHEST_RIM, -55), FACE_POS_X),
    howTo:
      'Step off the rim onto the tray, then off the tray to the chest floor; the Rocket Launcher is there. Walk out through the open front.',
    steps: [
      walkUntilAirborne(v(-24, TRAY_TOP, -55), 'off the rim onto the tray'),
      waitLanding(),
      walkTo(v(-16, TRAY_TOP, -52.8), { radius: 0.6, name: 'to the tray edge' }),
      walkUntilAirborne(v(-16, CHEST_FLOOR, -48), 'off the tray'),
      waitLanding(),
      walkTo(at('chestFloor'), { radius: 1, name: 'to the rockets' }),
      walkTo(v(-24, 0, -36), { radius: 1.5, name: 'out the front' }),
    ],
    expect: {
      arrive: { near: v(-24, 0, -36), radius: 3, feetY: 0 },
      alive: true,
      noFallDamage: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R6',
    group: 'route',
    title: 'Foam block pile to the desk',
    start: pose(v(28, 0, -30), FACE_POS_X),
    howTo: 'Walk onto the flat foam block by the desk; it launches you onto the desk top.',
    steps: [walkUntilAirborne(PAD.foam, 'walk onto the foam pad'), waitLanding()],
    expect: {
      arrive: { near: v(50, DESK_TOP, -30), radius: 6, feetY: DESK_TOP },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
    },
  },
  {
    id: 'R7',
    group: 'route',
    title: 'Laptop screen to the bookshelf',
    start: pose(v(54, DESK_TOP, -30), FACE_NEG_Z),
    howTo:
      'Step onto the laptop, walk up its half-closed screen and jump off the back edge onto bookshelf level 3; the shelves cascade down from there.',
    steps: [
      walkTo(v(51, LAPTOP_BASE_TOP, -41), { radius: 0.8, name: 'onto the laptop' }),
      walkTo(v(60.5, 35.7, -41), { radius: 0.8, maxTicks: 10 * SECOND, name: 'up the screen' }),
      runAndJump(v(60.5, SHELF_3, -54), (p) => p.position.z <= -45.4, 'jump onto level 3'),
    ],
    expect: {
      arrive: { near: v(60.5, SHELF_3, -52), radius: 4, feetY: SHELF_3 },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R8',
    group: 'route',
    title: 'Lamp arm to the Redeemer',
    start: pose(v(65, DESK_TOP, -23), FACE_NEG_Z),
    howTo:
      'Hop onto the lamp base, walk the arm all the way up to the wall, then double jump left onto the top shelf: the Redeemer sits beside the trophy.',
    steps: [
      walkTo(v(65, LAMP_BASE_TOP, -29.5), {
        radius: 0.6,
        jump: 'single',
        name: 'onto the lamp base',
      }),
      walkTo(at('lampArmEnd'), { radius: 0.5, maxTicks: 15 * SECOND, name: 'up the arm' }),
      jumpTwiceToward(v(61, SHELF_TOP, -58.5), 'double jump onto the top shelf'),
      walkTo(v(40, SHELF_TOP, -54), { radius: 1, maxTicks: 10 * SECOND, name: 'to the Redeemer' }),
    ],
    expect: {
      arrive: { near: v(40, SHELF_TOP, -54), radius: 2, feetY: SHELF_TOP },
      alive: true,
      noFallDamage: true,
      doubleJump: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R9',
    group: 'route',
    title: 'Chair down from the desk',
    start: pose(v(49, DESK_TOP, -14), FACE_NEG_X),
    howTo:
      'Jump the 2 m gap onto the chair’s back rail, then step down: armrest, seat, the backpack on the floor. No fall damage all the way.',
    steps: [
      runAndJump(v(40, CHAIR_BACK, -14), (p) => p.position.x <= 47.4, 'jump onto the back rail'),
      walkTo(v(42, CHAIR_BACK, -20.6), { radius: 0.4, name: 'along the rail' }),
      walkUntilAirborne(v(38, 24, -21), 'onto the armrest'),
      waitLanding(),
      walkUntilAirborne(v(36, 18, -16), 'onto the seat'),
      waitLanding(),
      walkTo(v(36, 18, -7), { radius: 0.6, name: 'to the seat edge' }),
      walkUntilAirborne(v(36, 9, 2), 'onto the backpack'),
      waitLanding(),
      walkUntilAirborne(v(36, 0, 12), 'off the backpack'),
      waitLanding(),
    ],
    expect: {
      arrive: { near: v(36, 0, 11), radius: 4, feetY: 0 },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R10',
    group: 'route',
    title: 'Under the bed to the Super Shield',
    start: pose(v(-36, 0, 8), FACE_NEG_X),
    howTo:
      'Duck into the crawl space under the bed and feel your way past the dust bunnies to the far corner: the Super Shield.',
    steps: [
      walkTo(at('underBed'), { radius: 0.5, maxTicks: 20 * SECOND, name: 'to the far corner' }),
    ],
    expect: {
      arrive: { near: at('underBed'), radius: 2.5, feetY: 0 },
      alive: true,
      noFallDamage: true,
      pickup: 'superShield',
    },
  },
  {
    id: 'R11',
    group: 'route',
    title: 'Ride the train',
    start: pose(v(-16, 0.4, 0), FACE_POS_Z),
    howTo:
      'Stand on the west rail facing the oncoming engine. When it is about a car length away, jump and jump again at the top: it runs under you and you land on its roof. Ride the loop.',
    steps: [
      boardTrain(),
      waitUntil('standing on the roof', onTrainRoof, 3 * SECOND),
      hold(0, 4 * SECOND),
    ],
    expect: {
      arrive: { near: v(2, TRAIN_ROOF, 2), radius: 60, feetY: TRAIN_ROOF },
      alive: true,
      noFallDamage: true,
      doubleJump: true,
    },
  },
  {
    id: 'H1',
    group: 'hazard',
    title: 'Floor register (kill volume)',
    start: pose(v(14, 0, -48), FACE_NEG_Z),
    howTo:
      'The slots of the heating register under the window drop you into the duct. It kills; you respawn.',
    steps: [walkTo(v(14, -6, -57), { radius: 0.5, maxTicks: 5 * SECOND, name: 'into the duct' })],
    expect: { alive: false, death: { damageType: 'killVolume', message: 'ducted' } },
  },
  {
    id: 'H2',
    group: 'hazard',
    title: 'Laptop exhaust (burns)',
    start: pose(v(68, DESK_TOP, -34), FACE_NEG_Z),
    howTo:
      'The strip behind the laptop hinge is its exhaust: standing there costs 10 health a second.',
    steps: [walkTo(v(68, DESK_TOP, -41), { radius: 0.5, name: 'behind the laptop' }), hold(0, 90)],
    expect: { alive: true, hurtBy: 'damageVolume' },
  },
  {
    id: 'H3',
    group: 'hazard',
    title: 'Train strike (knockback)',
    start: pose(v(-16, 0.4, 0), FACE_POS_X),
    howTo:
      'Stand on the track. The next car hits for 15 and knocks you flying; one hit per contact.',
    steps: [
      waitUntil(
        'wait for the train',
        (p) => horizontalDistance(p.position, v(-16, 0, 0)) > 2 || !p.alive,
        25 * SECOND,
      ),
      waitLanding('land after the hit', 6 * SECOND),
    ],
    expect: { alive: true, hurtBy: 'mover' },
  },
  {
    id: 'H4',
    group: 'hazard',
    title: 'Drop off the bed (fall damage)',
    start: pose(v(-34, BED_TOP, -30), FACE_POS_X),
    howTo:
      'Step off the 22 m plateau: with the §4 numbers that costs about 60 health. Use the duvet corner, the chest rim or the pads instead.',
    steps: [walkUntilAirborne(v(-26, 0, -30), 'off the edge'), waitLanding()],
    expect: { alive: true, hurtBy: 'fall' },
  },
];
