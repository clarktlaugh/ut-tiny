/**
 * The §7.4 routes of the Bathroom as the layout demo presents them (P125):
 * where to stand to try each one, what to do, and a script that does it
 * headlessly so `routes.test.ts` can prove every route is reachable with the
 * live movement tuning. Types and step helpers are the layout module's
 * (`src/demos/layout/`, P99); the route list is in `src/maps/bathroom.ts`.
 * R9 (the translocator) is not scripted: the disc is the bots' and the
 * player's to throw.
 *
 * Coordinates are the map's (meters, +Y up, tile at y = 0, feet-on-surface
 * positions), taken from `BATHROOM_LANDMARKS` where the map names them.
 */
import { BATHROOM, BATHROOM_LANDMARKS as L } from '../../maps/bathroom';
import { Buttons, type PawnState, type Pose, type Vec3 } from '../../sim/types';
import {
  feetY,
  hold,
  horizontalSpeed,
  runAndJump,
  waitLanding,
  waitUntil,
  walkTo,
  yawToward,
  type RouteStep,
} from '../layout/routeDriver';
import { FACE_NEG_X, FACE_NEG_Z, FACE_POS_X, FACE_POS_Z, type RouteDef } from '../layout/routes';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const pose = (position: Vec3, yaw: number, pitch = 0): Pose => ({ position, yaw, pitch });
const at = (name: string): Vec3 => {
  const p = L[name];
  if (!p) throw new Error(`bathroom has no landmark ${name}`);
  return p;
};

// Dimensions from src/maps/bathroom.ts.
const RIM_TOP = 20;
const TUB_FLOOR = 8;
const SILL_TOP = 52;
const CADDY_A_TOP = 44;
const SOAP_SHELF_TOP = 36;
const CADDY_C_TOP = 28;
const TRAY_TOP = 20.4;
const ROLL_TOP = 28.2;
const TANK_TOP = 30;
const SEAT_TOP = 17;
const TOILET_CADDY_TOP = 7.2;
const COUNTER_TOP = 32;
const DRAWER_TOP_FILL = 29.6;
const DRAWER_LOW_FILL = 20.6;
const STOOL_TOP = 11;
const STOOL_STEP = 5.5;
const STACK_TALL_TOP = 36;
const STACK_SHORT_TOP = 30;
const HAMPER_TOP = 24;

/** Feet position on a map jump pad (pads are listed duck, shampoo, lotion). */
function padFeet(index: number): Vec3 {
  const pad = BATHROOM.jumpPads[index];
  if (!pad) throw new Error(`bathroom has no jump pad ${index}`);
  return v(pad.position.x, pad.position.y - pad.size.y / 2, pad.position.z);
}
const PAD = { duck: padFeet(0), shampoo: padFeet(1), lotion: padFeet(2) };

const SECOND = 60;

/** The tub cycle (`src/maps/bathroom.ts`): the drain is open from 30 s to 40 s of every minute. */
const TUB_PERIOD = 60;
const DRAIN_OPEN = 30;
const DRAIN_CLOSE = 40;
const cycleSeconds = (tick: number): number => (tick / SECOND) % TUB_PERIOD;

/**
 * Walk toward a pad and let it throw you: done on the first tick airborne
 * with the pad's upward speed, which no jump of your own reaches (the
 * squeeze bottles launch at 36 m/s or more, the duck at 40).
 */
function rideOnto(pad: Vec3, name: string, launchSpeed = 12): RouteStep {
  const walk = walkTo(pad, { radius: 0.3, maxTicks: 20 * SECOND, name });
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
 * Stand still until the tub's cycle gives at least `need` seconds before the
 * drain next opens (a route into the deep end must not run into the suction).
 */
function waitForTheDrain(need: number): RouteStep {
  return {
    name: 'wait for the drain to be shut',
    maxTicks: (TUB_PERIOD + 1) * SECOND,
    next({ tick }) {
      const t = cycleSeconds(tick);
      const safe = t >= DRAIN_CLOSE || t + need <= DRAIN_OPEN;
      return { moveY: 0, done: safe };
    },
  };
}

/**
 * Run toward `to`, jump the first tick `jumpWhen` holds, press Jump again
 * near the apex and steer toward `to` until landing: the double jump from
 * the paper roll onto the tank (see `R4` in the map).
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
 * edge; the map's landings start flush under their edges and run on 6–9 m
 * or end at a wall, so half speed lands in their middle.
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

/** Walk toward `into` until shoved off the counter and standing lower down. */
function shovedOff(into: Vec3, name: string): RouteStep {
  return {
    name,
    maxTicks: 10 * SECOND,
    next({ pawn }) {
      const yaw = yawToward(pawn.position, into);
      const off = pawn.grounded && feetY(pawn) < COUNTER_TOP - 1;
      return { yaw, moveY: off ? 0 : 1, done: off };
    },
  };
}

/** Sliding: no input, done when stopped (speed under 0.2 m/s). */
function coast(name: string): RouteStep {
  return waitUntil(name, (p) => p.grounded && horizontalSpeed(p.velocity) < 0.2, 6 * SECOND);
}

export const ROUTES: readonly RouteDef[] = [
  {
    id: 'R1',
    group: 'route',
    title: 'Bath towel into the tub: the Super Shield',
    start: pose(at('towelFoot'), FACE_NEG_Z),
    howTo:
      'Walk up the bath towel hanging over the tub’s near side (40°) onto the rim, and down its inner half to the tub floor. The Super Shield is in the deep end by the drain; keep clear of it when the drain opens (30 s to 40 s of every minute).',
    steps: [
      walkTo(v(-8, RIM_TOP, -13.2), { radius: 1.5, maxTicks: 25 * SECOND, name: 'up the towel' }),
      walkTo(v(-8, TUB_FLOOR, -31), {
        radius: 1.5,
        maxTicks: 15 * SECOND,
        name: 'down into the tub',
      }),
      waitForTheDrain(14),
      walkTo(at('tubDeep'), { radius: 1, maxTicks: 10 * SECOND, name: 'to the Super Shield' }),
    ],
    expect: {
      arrive: { near: at('tubDeep'), radius: 2.5, feetY: TUB_FLOOR },
      alive: true,
      noFallDamage: true,
      pickup: 'superShield',
    },
  },
  {
    id: 'R2',
    group: 'route',
    title: 'Rubber duck’s squeak up to the window sill',
    start: pose(v(3, RIM_TOP, -13.2), FACE_NEG_Z),
    howTo:
      'From the rim’s near side step down onto the rubber duck (8 m): its squeak throws you 40 m up onto the window sill at the back-left corner. The Shock Rifle is on the sill.',
    steps: [
      rideOnto(PAD.duck, 'onto the duck'),
      waitLanding('ride the squeak', 10 * SECOND),
      walkTo(at('sill'), { radius: 1, maxTicks: 10 * SECOND, name: 'to the Shock Rifle' }),
    ],
    expect: {
      arrive: { near: at('sill'), radius: 2.5, feetY: SILL_TOP },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R3',
    group: 'route',
    title: 'Caddy stair down from the sill',
    start: pose(at('sillWest'), FACE_NEG_X),
    howTo:
      'Step off the sill’s west end through the gap at the wall onto the corner caddy’s top shelf (8 m), off its east edge onto the soap shelf, back west onto the caddy’s lower shelf, east again onto the bath tray across the tub, and down to the rim. Nothing over 8 m.',
    steps: [
      ...dropTo(v(-49, CADDY_A_TOP, -38), 'onto the top shelf', 0.5),
      walkTo(v(-41, CADDY_A_TOP, -36), { radius: 0.6, name: 'to its east edge' }),
      ...dropTo(v(-36, SOAP_SHELF_TOP, -36), 'onto the soap shelf', 0.5),
      walkTo(v(-39, SOAP_SHELF_TOP, -35), { radius: 0.6, name: 'to its west edge' }),
      ...dropTo(v(-45, CADDY_C_TOP, -35), 'onto the lower shelf', 0.5),
      walkTo(v(-41, CADDY_C_TOP, -36), { radius: 0.6, name: 'to its east edge' }),
      ...dropTo(v(-37, TRAY_TOP, -36), 'onto the tray', 0.5),
      walkTo(at('rimBack'), { radius: 1, maxTicks: 10 * SECOND, name: 'down to the rim' }),
    ],
    expect: {
      arrive: { near: at('rimBack'), radius: 3, feetY: RIM_TOP },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'R4',
    group: 'route',
    title: 'Paper runway to the roll, double jump to the Redeemer',
    start: pose(at('runwayFoot'), FACE_NEG_Z),
    howTo:
      'Run up the toilet paper unrolled down the right wall (40°) onto the roll on its holder. From the roll’s outer corner sprint diagonally at the tank and double-jump: 1.8 m up past the tank’s corner onto its top. The Redeemer sits behind the raised lid.',
    steps: [
      walkTo(at('roll'), { radius: 1, maxTicks: 30 * SECOND, name: 'up the runway' }),
      walkTo(v(49, ROLL_TOP, -28.6), { radius: 0.3, name: 'to the roll’s outer corner' }),
      runAndDoubleJump(
        v(43, TANK_TOP, -35),
        (p) => p.position.z <= -29.2,
        'double jump onto the tank',
      ),
      walkTo(at('tank'), { radius: 1, maxTicks: 15 * SECOND, name: 'to the Redeemer' }),
    ],
    expect: {
      arrive: { near: at('tank'), radius: 2.5, feetY: TANK_TOP },
      alive: true,
      noFallDamage: true,
      doubleJump: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R5',
    group: 'route',
    title: 'Runway jump onto the seat ring, caddy down',
    start: pose(at('runwayFoot'), FACE_NEG_Z),
    howTo:
      'Halfway up the runway, where it is level with the seat, jump the 3 m gap onto the seat ring’s front (the hole is right behind it: do not overshoot). The Scoped Shock is on the ring’s front over the bowl. Off the ring’s left side onto the toilet caddy and the floor.',
    steps: [
      walkTo(at('runwayMid'), {
        radius: 0.6,
        maxTicks: 20 * SECOND,
        name: 'halfway up the runway',
      }),
      runAndJump(v(38, SEAT_TOP, -12.5), (p) => p.position.x <= 46.3, 'jump the gap'),
      walkTo(at('seatFront'), { radius: 1, maxTicks: 10 * SECOND, name: 'to the Scoped Shock' }),
      walkTo(v(27.5, SEAT_TOP, -12.75), { radius: 0.6, name: 'along the front to the left' }),
      walkTo(at('seatLeft'), { radius: 0.6, maxTicks: 10 * SECOND, name: 'to the left side' }),
      ...dropTo(v(21, TOILET_CADDY_TOP, -19), 'onto the toilet caddy', 0.5),
      ...dropTo(v(10, 0, -19), 'to the floor', 0.5),
    ],
    expect: {
      arrive: { near: v(10, 0, -19), radius: 4, feetY: 0 },
      alive: true,
      noFallDamage: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R6',
    group: 'route',
    title: 'Lotion pump up to the counter, drawers and stool down',
    start: pose(at('lotionEntry'), FACE_POS_X),
    howTo:
      'Step onto the bottom of the lotion bottle lying by the front wall: its pump throws you onto the vanity counter. Round the basin on the tap’s side to the Sniper at the north end (the sheet of water in front of the basin shoves you off). Down over the open top drawer, the bottom drawer and the two-step stool.',
    steps: [
      rideOnto(PAD.lotion, 'onto the lotion bottle'),
      waitLanding('ride the pump', 10 * SECOND),
      walkTo(v(47, COUNTER_TOP, 33.5), { radius: 0.6, name: 'to the tap’s side' }),
      walkTo(v(47, COUNTER_TOP, 16), { radius: 0.6, maxTicks: 10 * SECOND, name: 'past the tap' }),
      walkTo(at('counterNorth'), { radius: 1, maxTicks: 10 * SECOND, name: 'to the Sniper' }),
      walkTo(v(28, COUNTER_TOP, 14.5), { radius: 0.6, name: 'to the counter’s edge' }),
      ...dropTo(v(23, DRAWER_TOP_FILL, 14.5), 'onto the top drawer', 0.5),
      walkTo(v(19.5, DRAWER_TOP_FILL, 14.5), { radius: 0.6, jump: 'single', name: 'to its end' }),
      ...dropTo(v(13, DRAWER_LOW_FILL, 14.5), 'onto the bottom drawer', 0.5),
      walkTo(v(9.5, DRAWER_LOW_FILL, 18), { radius: 0.6, jump: 'single', name: 'to its end' }),
      ...dropTo(v(4, STOOL_TOP, 18), 'onto the stool', 0.5),
      ...dropTo(v(3, STOOL_STEP, 26), 'onto the step', 0.5),
      ...dropTo(v(3, 0, 34), 'to the floor', 0.5),
    ],
    expect: {
      arrive: { near: v(3, 0, 33), radius: 4, feetY: 0 },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R7',
    group: 'route',
    title: 'Shampoo pump up to the towel rack, stacks down',
    start: pose(at('shampooEntry'), FACE_POS_Z),
    howTo:
      'Walk onto the pump end of the shampoo bottle lying between the tub and the rack: it throws you up along the bar onto the towel’s fold. The Rocket Launcher is on the fold. Off its south end onto the stacked towels on the hamper, the lid, and the robe to the floor.',
    steps: [
      rideOnto(PAD.shampoo, 'onto the shampoo pump'),
      waitLanding('ride the pump', 10 * SECOND),
      walkTo(at('rack'), { radius: 1, maxTicks: 10 * SECOND, name: 'to the Rocket Launcher' }),
      walkTo(at('rackSouth'), { radius: 0.6, maxTicks: 10 * SECOND, name: 'to the south end' }),
      ...dropTo(v(-46, STACK_TALL_TOP, 26), 'onto the tall stack', 0.5),
      ...dropTo(v(-39, STACK_SHORT_TOP, 26), 'onto the short stack', 0.5),
      ...dropTo(v(-39, HAMPER_TOP, 33), 'onto the lid', 0.5),
      walkTo(at('robeFoot'), { radius: 1.5, maxTicks: 20 * SECOND, name: 'down the robe' }),
    ],
    expect: {
      arrive: { near: at('robeFoot'), radius: 3, feetY: 0 },
      alive: true,
      noFallDamage: true,
      jumpPad: true,
      pickup: 'weapon',
    },
  },
  {
    id: 'R8',
    group: 'route',
    title: 'Robe up to the hamper lid: the shield pack',
    start: pose(at('robeFoot'), FACE_NEG_X),
    howTo:
      'Walk up the robe slid off the hamper’s side (40°) onto its lid: the shield pack, between the stacked towels and the front wall.',
    steps: [walkTo(at('hamperLid'), { radius: 1, maxTicks: 25 * SECOND, name: 'up the robe' })],
    expect: {
      arrive: { near: at('hamperLid'), radius: 2.5, feetY: HAMPER_TOP },
      alive: true,
      noFallDamage: true,
      pickup: 'shieldPack',
    },
  },
  {
    id: 'H1',
    group: 'hazard',
    title: 'Toilet bowl (kill volume)',
    start: pose(at('seatFront'), FACE_NEG_Z),
    howTo:
      'The bowl inside the seat ring: step in and you are flushed ("flushed"); you respawn. The Scoped Shock sits on the ring’s front edge over it.',
    steps: [walkTo(at('bowl'), { radius: 1, maxTicks: 8 * SECOND, name: 'into the bowl' })],
    expect: { alive: false, death: { damageType: 'killVolume', message: 'flushed' } },
  },
  {
    id: 'H2',
    group: 'hazard',
    title: 'Drain (scheduled suction and kill volume)',
    start: pose(at('tubDeep'), FACE_NEG_X),
    howTo:
      'Stand in the deep end. The water is up for 36 s of every minute; from 30 s to 40 s the drain is open: the deep half of the floor pulls you toward the hole harder than you can run against, and the hole kills ("drained"). The shallow end and the towel are outside the pull.',
    steps: [hold(0, (TUB_PERIOD + 2) * SECOND)],
    expect: { alive: false, death: { damageType: 'killVolume', message: 'drained' } },
  },
  {
    id: 'H3',
    group: 'hazard',
    title: 'Overflowing tap (push volume)',
    start: pose(v(31, COUNTER_TOP, 32), FACE_NEG_Z),
    howTo:
      'The tap runs over the basin’s front wall: a sheet of water across the counter in front of the basin shoves you west off the counter. The open top drawer catches you (2.4 m down).',
    steps: [shovedOff(v(31, COUNTER_TOP, 22), 'into the overflow')],
    expect: {
      arrive: { near: v(24.5, DRAWER_TOP_FILL, 22), radius: 4, feetY: DRAWER_TOP_FILL },
      alive: true,
      noFallDamage: true,
    },
  },
  {
    id: 'H4',
    group: 'hazard',
    title: 'Wet tile (slippery)',
    start: pose(v(-8, 0, 26), FACE_NEG_Z),
    howTo:
      'Run onto the wet tile at the bath towel’s foot and let go: at 0.3 friction you slide on about two metres before you stop (half a metre on dry tile).',
    steps: [walkTo(v(-8, 0, 17), { radius: 0.8, name: 'run onto the wet tile' }), coast('slide')],
    expect: { arrive: { near: v(-8, 0, 15.5), radius: 2.5, feetY: 0 }, alive: true },
  },
  {
    id: 'H5',
    group: 'hazard',
    title: 'Drop off the sill (lethal fall)',
    start: pose(v(-28, SILL_TOP, -37), FACE_POS_Z),
    howTo:
      'Run off the 52 m sill: with the §4 numbers you land in the tub at over 40 m/s, far past the lethal 35. Take the caddy stair down; the counter (32) and the rack (44) only hurt.',
    steps: dropTo(v(-28, TUB_FLOOR, -18), 'off the front'),
    expect: { alive: false, death: { damageType: 'fall' } },
  },
];
