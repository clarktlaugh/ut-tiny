/**
 * The §7.8 routes of the Kitchen as the layout demo presents them (P108):
 * where to stand to try each one, what to do, and a script that does it
 * headlessly so `routes.test.ts` can prove every route is reachable with the
 * live movement tuning. Types and step helpers are the layout module's
 * (`src/demos/layout/`, P99); the route list is in `src/maps/kitchen.ts`.
 *
 * Coordinates are the map's (meters, +Y up, tile tops at y = 0,
 * feet-on-surface positions), taken from `KITCHEN_LANDMARKS` where the map
 * names them.
 */
import { KITCHEN, KITCHEN_LANDMARKS as L } from '../../maps/kitchen';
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
import { FACE_NEG_Z, FACE_POS_X, FACE_POS_Z, type RouteDef } from '../layout/routes';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const pose = (position: Vec3, yaw: number, pitch = 0): Pose => ({ position, yaw, pitch });
const at = (name: string): Vec3 => {
  const p = L[name];
  if (!p) throw new Error(`kitchen has no landmark ${name}`);
  return p;
};

// Dimensions from src/maps/kitchen.ts.
const COUNTER_TOP = 36;
const BOARD_TOP = 37.6;
const SILL_TOP = 46;
const BASIN_FLOOR = 28;
const POT_FLOOR = 38;
const HOOD_TOP = 72;
const TOASTER_TOP = 44;
const FRIDGE_TOP = 72;
const MAGNET_TOP = 62;
const NOTEPAD_TOP = 56;
const DOOR_TOP = 50;
const DRAWING_TOP = 43;
const COOKBOOK_TOP = 38;
const SIDE_A_TOP = 63;
const SIDE_B_TOP = 53;
const CRISPER_TOP = 11;
const FRIDGE_FLOOR = 1;
const CUSHION_TOP = 20;
const BAG_TOP = 10;

/** Feet position on a map jump pad (pads are listed flour, sponge, toaster, steam). */
function padFeet(index: number): Vec3 {
  const pad = KITCHEN.jumpPads[index];
  if (!pad) throw new Error(`kitchen has no jump pad ${index}`);
  return v(pad.position.x, pad.position.y - pad.size.y / 2, pad.position.z);
}
const PAD = { flour: padFeet(0), sponge: padFeet(1), toaster: padFeet(2), steam: padFeet(3) };

const SECOND = 60;

/**
 * Walk (hopping when blocked) toward a pad that sits on a step, and let it
 * throw you: done on the first tick airborne with the pad's upward speed,
 * which no jump of your own reaches (pads here launch at 15 m/s or more).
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

/**
 * Run toward `to`, jump the first tick `jumpWhen` holds, press Jump again
 * near the apex and keep running until landing: a double jump across a gap.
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

/** The toaster's schedule (`src/maps/kitchen.ts`): up for 3 s of every 6. */
const TOASTER_PERIOD = 6;
const TOASTER_ACTIVE = 3;
const toasterUp = (tick: number): boolean => (tick / SECOND) % TOASTER_PERIOD < TOASTER_ACTIVE;

/**
 * Stand at the slot's edge until the toaster is up, then step in (a pad fires
 * on entry only): done once airborne with the pad's speed.
 */
function stepInWhenUp(into: Vec3): RouteStep {
  return {
    name: 'step into the slot when it pops',
    maxTicks: 12 * SECOND,
    next({ pawn, tick }) {
      if (!pawn.grounded && pawn.velocity.y > 12) return { moveY: 0, done: true };
      const yaw = yawToward(pawn.position, into);
      // Enter early in the window, so the pad is still up on arrival.
      return { yaw, moveY: toasterUp(tick + 2) && !toasterUp(tick - 30) ? 1 : 0 };
    },
  };
}

/**
 * Walk off an edge toward `to`, keep pushing that way in the air and land.
 * (The platforms below the kitchen's edges start right under them: a pawn
 * stepping off an edge keeps little of its speed.)
 */
function dropTo(to: Vec3, name: string): RouteStep[] {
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
        return { yaw, moveY: 1 };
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
    title: 'Dish towel up to the counter',
    start: pose(at('towelFoot'), FACE_NEG_Z),
    howTo:
      'Walk up the dish towel hanging off the oven door (40°) onto the counter beside the stove.',
    steps: [walkTo(at('counterStove'), { radius: 2, maxTicks: 25 * SECOND, name: 'up the towel' })],
    expect: {
      arrive: { near: at('counterStove'), radius: 3, feetY: COUNTER_TOP },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R2',
    group: 'route',
    title: 'Flour bag to the west counter',
    start: pose(v(-49, 0, 14), FACE_NEG_Z),
    howTo:
      'Walk onto the spilled bag of flour in front of the west counter; the puff throws you up onto the counter top.',
    steps: [climbOntoPad(PAD.flour, 'onto the flour'), waitLanding()],
    expect: {
      arrive: { near: v(-66, COUNTER_TOP, -3), radius: 7, feetY: COUNTER_TOP },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
    },
  },
  {
    id: 'R2b',
    group: 'route',
    title: 'Broom down from the west counter',
    start: pose(v(-66, COUNTER_TOP, -30), FACE_POS_X),
    howTo:
      'Walk down the broom leaning on the west counter (42°) to the floor: the west run’s way down.',
    steps: [walkTo(at('broomFoot'), { radius: 2, maxTicks: 25 * SECOND, name: 'down the broom' })],
    expect: {
      arrive: { near: at('broomFoot'), radius: 3, feetY: 0 },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R3',
    group: 'route',
    title: 'Drying rack to the window sill',
    start: pose(at('rackFoot'), FACE_NEG_Z),
    howTo:
      'Hop up the drying rack’s ribs, one metre a step, to the window sill: the Sniper Rifle is over the sink.',
    steps: [
      walkTo(v(-50, COUNTER_TOP + 1, -50), {
        radius: 0.6,
        jump: 'single',
        name: 'onto the first rib',
      }),
      walkTo(at('rackTop'), {
        radius: 0.8,
        jump: 'single',
        maxTicks: 30 * SECOND,
        name: 'up the ribs',
      }),
      walkTo(at('sill'), {
        radius: 1,
        jump: 'single',
        maxTicks: 15 * SECOND,
        name: 'onto the sill',
      }),
    ],
    expect: {
      arrive: { near: at('sill'), radius: 2, feetY: SILL_TOP },
      alive: true,
      noFallDamage: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R4',
    group: 'route',
    title: 'Knife bridge over the sink',
    start: pose(at('knifeWest'), FACE_POS_X),
    howTo:
      'Walk the knife lying across the basin: a 1.4 m blade from the west rim to the cutting board. Water (and the disposal) below.',
    steps: [
      walkTo(at('knifeEast'), { radius: 0.5, maxTicks: 15 * SECOND, name: 'along the blade' }),
      walkTo(v(-20, COUNTER_TOP, -49), { radius: 1, jump: 'single', name: 'onto the counter' }),
    ],
    expect: {
      arrive: { near: v(-20, COUNTER_TOP, -49), radius: 2, feetY: COUNTER_TOP },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R5',
    group: 'route',
    title: 'Sponge out of the sink',
    start: pose(at('basin'), FACE_NEG_Z),
    howTo:
      'In the basin, go round the disposal and hop onto the sponge at the back; it throws you out over the rim onto the cutting board.',
    steps: [
      walkTo(v(-29, BASIN_FLOOR, -56), { radius: 0.6, name: 'round the disposal' }),
      walkTo(v(-29, BASIN_FLOOR, -64), { radius: 0.6, name: 'to the sponge' }),
      climbOntoPad(PAD.sponge, 'onto the sponge'),
      waitLanding(),
    ],
    expect: {
      arrive: { near: at('board'), radius: 7, feetY: BOARD_TOP },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
    },
  },
  {
    id: 'R6',
    group: 'route',
    title: 'Pot lid into the pot',
    start: pose(at('cooktop'), FACE_POS_X),
    howTo:
      'Walk up the lid leaning on the pot (42°), step over the rim and drop 10 m to the pot floor: the Super Shield simmers there.',
    steps: [
      walkTo(at('lidFoot'), { radius: 1, name: 'to the lid' }),
      walkTo(at('lidTop'), { radius: 0.6, maxTicks: 15 * SECOND, name: 'up the lid' }),
      ...dropTo(at('potFloor'), 'over the rim'),
      walkTo(v(29.5, POT_FLOOR, -52), { radius: 0.8, name: 'to the Super Shield' }),
    ],
    expect: {
      arrive: { near: v(29.5, POT_FLOOR, -52), radius: 2.5, feetY: POT_FLOOR },
      alive: true,
      noFallDamage: true,
      pickup: 'superShield',
    },
  },
  {
    id: 'R7',
    group: 'route',
    title: 'Steam up to the range hood',
    start: pose(at('potFloor'), FACE_POS_X),
    howTo:
      'Step into the steam over the pot’s centre: the vent puffs you up and the steam carries you straight out of the pot. Above the hood the draft blows you back and you come down on the hood top.',
    steps: [
      climbOntoPad(PAD.steam, 'into the steam', 3),
      waitLanding('ride the steam up', 10 * SECOND),
    ],
    expect: {
      arrive: { near: v(36, HOOD_TOP, -66), radius: 4, feetY: HOOD_TOP },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
    },
  },
  {
    id: 'R8',
    group: 'route',
    title: 'Toaster pops you onto the hood',
    start: pose(at('spoonFoot'), FACE_NEG_Z),
    howTo:
      'Walk up the wooden spoon onto the toaster and stand in the slot. When it pops (every 6 s, up for 3 s) it throws you onto the hood.',
    steps: [
      walkTo(v(48, TOASTER_TOP, -59.3), {
        radius: 0.4,
        maxTicks: 15 * SECOND,
        name: 'up the spoon',
      }),
      stepInWhenUp(PAD.toaster),
      waitLanding(),
    ],
    expect: {
      arrive: { near: at('hood'), radius: 9, feetY: HOOD_TOP },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
    },
  },
  {
    id: 'R9',
    group: 'route',
    title: 'Hood to the fridge top: the Redeemer',
    start: pose(v(36, HOOD_TOP, -65), FACE_POS_X),
    howTo:
      'Run east along the hood, jump off its end and jump again at the top of the jump: 8 m across onto the fridge. The Redeemer sits beside the cereal box.',
    steps: [
      runAndDoubleJump(v(56, FRIDGE_TOP, -65), (p) => p.position.x >= 43.3, 'double jump across'),
      walkTo(at('fridgeTop'), { radius: 1, maxTicks: 10 * SECOND, name: 'to the Redeemer' }),
    ],
    expect: {
      arrive: { near: at('fridgeTop'), radius: 2.5, feetY: FRIDGE_TOP },
      alive: true,
      noFallDamage: true,
      doubleJump: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R10',
    group: 'route',
    title: 'Magnets down the fridge',
    start: pose(v(57, FRIDGE_TOP, -46), FACE_POS_Z),
    howTo:
      'Step off the fridge’s front onto the big magnet, east onto the notepad, west onto the open door’s top, then the drawing, the cookbook and the counter. No drop over 10 m.',
    steps: [
      ...dropTo(v(57, MAGNET_TOP, -38), 'onto the magnet'),
      ...dropTo(v(65, NOTEPAD_TOP, -36), 'east onto the notepad'),
      ...dropTo(v(50, DOOR_TOP, -36), 'west onto the door top'),
      ...dropTo(v(45, DRAWING_TOP, -36), 'onto the drawing'),
      ...dropTo(v(47, COOKBOOK_TOP, -44), 'onto the cookbook'),
      ...dropTo(v(47, COUNTER_TOP, -52), 'onto the counter'),
    ],
    expect: {
      arrive: { near: v(47, COUNTER_TOP, -51), radius: 4, feetY: COUNTER_TOP },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R10b',
    group: 'route',
    title: 'Magnets down from the hood',
    start: pose(v(40, HOOD_TOP, -58), FACE_POS_X),
    howTo:
      'Step off the hood’s east end onto the magnet on the fridge’s side, then the lower magnet, the drawing on the door, the cookbook and the counter.',
    steps: [
      ...dropTo(v(48, SIDE_A_TOP, -53), 'onto the upper magnet'),
      ...dropTo(v(48, SIDE_B_TOP, -46), 'onto the lower magnet'),
      ...dropTo(v(46, DRAWING_TOP, -38), 'onto the drawing'),
      ...dropTo(v(47, COOKBOOK_TOP, -44), 'onto the cookbook'),
      ...dropTo(v(47, COUNTER_TOP, -52), 'onto the counter'),
    ],
    expect: {
      arrive: { near: v(47, COUNTER_TOP, -51), radius: 4, feetY: COUNTER_TOP },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R11',
    group: 'route',
    title: 'Egg tray into the fridge',
    start: pose(at('eggFoot'), FACE_NEG_Z),
    howTo:
      'Hop up the egg tray on the inside of the open door, twelve cups to the hinge, and jump onto the glass shelf: the Shock Rifle in the cold. Down over the milk jug and a crisper drawer.',
    steps: [
      walkTo(at('eggTop'), {
        radius: 0.8,
        jump: 'single',
        maxTicks: 30 * SECOND,
        name: 'up the cups',
      }),
      runAndJump(at('fridgeShelf'), (p) => p.position.z <= -41.4, 'jump onto the shelf'),
      walkTo(at('fridgeShelf'), { radius: 1, name: 'to the Shock Rifle' }),
      walkTo(at('jug'), { radius: 1, maxTicks: 10 * SECOND, name: 'onto the jug' }),
      walkTo(at('crisper'), { radius: 1, maxTicks: 10 * SECOND, name: 'onto the crisper' }),
      walkTo(v(56, CRISPER_TOP, -62), { radius: 0.5, name: 'west of the jug' }),
      ...dropTo(v(56, FRIDGE_FLOOR, -54), 'to the fridge floor'),
      walkTo(v(66, 0, -36), { radius: 1.5, maxTicks: 15 * SECOND, name: 'out of the fridge' }),
    ],
    expect: {
      arrive: { near: v(66, 0, -36), radius: 3, feetY: 0 },
      alive: true,
      noFallDamage: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R12',
    group: 'route',
    title: 'Fallen chair to the table and down',
    start: pose(at('fallenFoot'), FACE_POS_X),
    howTo:
      'Walk up the knocked-over chair (42°) onto the table: the Rocket Launcher. Drop onto the east chair’s cushion, then the kibble bag, then the floor, no damage.',
    steps: [
      walkTo(at('table'), { radius: 1.5, maxTicks: 25 * SECOND, name: 'up the chair' }),
      ...dropTo(v(52, CUSHION_TOP, 24), 'off the east edge onto the cushion'),
      ...dropTo(v(56, BAG_TOP, 36), 'onto the kibble bag'),
      ...dropTo(v(56, 0, 52), 'to the floor'),
    ],
    expect: {
      arrive: { near: v(56, 0, 51), radius: 4, feetY: 0 },
      alive: true,
      noFallDamage: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'H1',
    group: 'hazard',
    title: 'Burners (timed damage)',
    start: pose(at('cooktop'), FACE_NEG_Z),
    howTo:
      'The two back burners take turns, 4 s each: standing on a lit one costs 20 health a second. The pot sits on a cold one.',
    steps: [walkTo(at('burner'), { radius: 0.6, name: 'onto the burner' }), hold(0, 5 * SECOND)],
    expect: { alive: true, hurtBy: 'damageVolume' },
  },
  {
    id: 'H2',
    group: 'hazard',
    title: 'Disposal (kill volume)',
    start: pose(at('basin'), FACE_NEG_Z),
    howTo: 'The hole in the middle of the sink floor is the disposal. It kills; you respawn.',
    steps: [
      walkTo(at('disposal'), { radius: 0.5, maxTicks: 6 * SECOND, name: 'into the disposal' }),
    ],
    expect: { alive: false, death: { damageType: 'killVolume', message: 'disposed' } },
  },
  {
    id: 'H3',
    group: 'hazard',
    title: 'Juice spill (slippery)',
    start: pose(v(35, 0, 36), FACE_POS_Z),
    howTo:
      'Run into the juice by the door and let go: at 0.15 friction you slide on for metres before you stop.',
    steps: [walkTo(v(35, 0, 48), { radius: 0.8, name: 'run into the spill' }), coast('slide')],
    expect: { arrive: { near: v(35, 0, 51.5), radius: 2, feetY: 0 }, alive: true },
  },
  {
    id: 'H4',
    group: 'hazard',
    title: 'Drop off the counter (lethal fall)',
    start: pose(at('counterWest'), FACE_POS_X),
    howTo:
      'Step off the 36 m counter: with the §4 numbers you land at 37 m/s, past the lethal 35. Take the towel, the broom, the lid or the magnets down; the table (30 m) only hurts.',
    steps: dropTo(v(-50, 0, -20), 'off the edge'),
    expect: { alive: false, death: { damageType: 'fall' } },
  },
];
