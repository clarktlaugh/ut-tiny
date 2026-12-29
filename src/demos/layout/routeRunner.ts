/**
 * Runs a map's scripted routes headlessly (P31, shared by P99): one world,
 * one pawn, teleported to each route's start with the demo's own
 * teleporter, then stepped by the route's `RouteDriver` while the events
 * that matter are logged. `routeFailures` compares a run with the route's
 * `expect`; a map's `routes.test.ts` asserts it is empty. Vitest-free.
 */
import { HitMask } from '../../sim/physics';
import {
  NULL_INPUT,
  Buttons,
  TICK_RATE,
  type DamageType,
  type InputCommand,
  type PawnId,
  type PawnState,
  type Pose,
  type SimEvent,
  type Vec3,
} from '../../sim/types';
import type { SimWorld } from '../../sim/world';
import type { GroundProbe } from './places';
import { RouteDriver, describe as whereIs, feetY, horizontalDistance } from './routeDriver';
import type { RouteDef } from './routes';
import type { Teleporter } from './teleport';

export interface RunLog {
  ticks: number;
  landings: number[];
  damage: { type: DamageType; amount: number }[];
  death: Extract<SimEvent, { type: 'death' }> | null;
  jumpPads: number;
  wallDodges: number;
  doubleJumps: number;
  pickups: string[];
}

export interface RouteRunnerOptions {
  world: SimWorld;
  pawn: PawnId;
  teleporter: Teleporter;
  /** Feet position inside a kill volume, used to start every route with a fresh pawn. */
  killAt: Vec3;
}

export interface RouteRunner {
  pawnState(): Readonly<PawnState>;
  step(input?: InputCommand): readonly SimEvent[];
  /** Kill, respawn, teleport to `start` and wait until standing there. */
  settleAt(start: Readonly<Pose>): void;
  run(route: RouteDef): RunLog;
  readonly ground: GroundProbe;
}

export function createRouteRunner(o: RouteRunnerOptions): RouteRunner {
  const { world, pawn, teleporter } = o;

  const pawnState = (): Readonly<PawnState> => {
    const found = world.getState().entities.find((e) => e.kind === 'pawn' && e.id === pawn);
    if (!found || found.kind !== 'pawn') throw new Error('local pawn missing');
    return found;
  };
  const step = (input: InputCommand = NULL_INPUT): readonly SimEvent[] =>
    world.step(new Map([[pawn, { ...input, seq: world.tick + 1 }]]));

  const killPawn = (): void => {
    if (!pawnState().alive) return;
    teleporter.request(pawn, { position: o.killAt, yaw: 0, pitch: 0 });
    for (let i = 0; i < TICK_RATE && pawnState().alive; i++) step();
    if (pawnState().alive) throw new Error(`no kill volume at ${JSON.stringify(o.killAt)}`);
  };

  const settleAt = (start: Readonly<Pose>): void => {
    killPawn();
    teleporter.request(pawn, start);
    for (let i = 0; i < 6 * TICK_RATE; i++) {
      const p = pawnState();
      const fire = p.alive || i % 2 === 0 ? 0 : Buttons.Fire;
      step({ ...NULL_INPUT, yaw: start.yaw, pitch: start.pitch, buttons: fire });
      const q = pawnState();
      if (
        q.alive &&
        q.grounded &&
        horizontalDistance(q.position, start.position) <= 1 &&
        Math.abs(feetY(q) - start.position.y) <= 0.5
      ) {
        return;
      }
    }
    throw new Error(
      `could not settle at ${JSON.stringify(start.position)}: ${whereIs(pawnState())}`,
    );
  };

  const run = (route: RouteDef): RunLog => {
    settleAt(route.start);
    const driver = new RouteDriver(route.steps, route.start.yaw);
    const log: RunLog = {
      ticks: 0,
      landings: [],
      damage: [],
      death: null,
      jumpPads: 0,
      wallDodges: 0,
      doubleJumps: 0,
      pickups: [],
    };
    const budget = route.steps.reduce((sum, s) => sum + s.maxTicks, 0) + TICK_RATE;
    for (let i = 0; i < budget && !driver.status.finished; i++) {
      const input = driver.next(pawnState(), world.tick + 1);
      const events = step(input);
      log.ticks++;
      for (const e of events) {
        if (e.type === 'land' && e.pawn === pawn) log.landings.push(e.impactSpeed);
        if (e.type === 'damage' && e.target === pawn) {
          log.damage.push({ type: e.damageType, amount: e.amount });
        }
        if (e.type === 'death' && e.victim === pawn) log.death = e;
        if (e.type === 'jumpPad' && e.pawn === pawn) log.jumpPads++;
        if (e.type === 'dodge' && e.pawn === pawn && e.wall) log.wallDodges++;
        if (e.type === 'jump' && e.pawn === pawn && e.double) log.doubleJumps++;
        if (e.type === 'pickupTaken' && e.pawn === pawn) log.pickups.push(e.pickupType);
      }
      if (log.death) break;
    }
    // A hazard run keeps going until the death it expects (or gives up).
    for (let i = 0; route.expect.death && !log.death && i < 6 * TICK_RATE; i++) {
      for (const e of step()) {
        if (e.type === 'death' && e.victim === pawn) log.death = e;
        if (e.type === 'damage' && e.target === pawn) {
          log.damage.push({ type: e.damageType, amount: e.amount });
        }
      }
      log.ticks++;
    }
    return log;
  };

  const ground: GroundProbe = (from, maxDrop) =>
    world.physics.raycast(from, { x: 0, y: -1, z: 0 }, maxDrop, { mask: HitMask.World })?.point ??
    null;

  return { pawnState, step, settleAt, run, ground };
}

export function fallDamage(log: Readonly<RunLog>): number {
  return log.damage.filter((d) => d.type === 'fall').reduce((s, d) => s + d.amount, 0);
}

/** Where a run ended, for failure messages. */
export function runSummary(route: RouteDef, log: Readonly<RunLog>, p: Readonly<PawnState>): string {
  return `${route.id} ended after ${log.ticks} ticks at ${whereIs(p)}; landings ${log.landings
    .map((s) => s.toFixed(1))
    .join(', ')}`;
}

/** Every way the run missed the route's `expect`; empty when it passed. */
export function routeFailures(
  route: RouteDef,
  log: Readonly<RunLog>,
  p: Readonly<PawnState>,
  inWater: boolean,
): string[] {
  const out: string[] = [];
  const ex = route.expect;
  if (p.alive !== ex.alive) out.push(`alive ${p.alive}, expected ${ex.alive}`);
  if (ex.arrive) {
    const d = horizontalDistance(p.position, ex.arrive.near);
    if (d > ex.arrive.radius)
      out.push(`${d.toFixed(2)} m from the goal (radius ${ex.arrive.radius})`);
    const dy = Math.abs(feetY(p) - ex.arrive.feetY);
    if (dy > 0.6) out.push(`feet ${dy.toFixed(2)} m off the goal height ${ex.arrive.feetY}`);
    if (!p.grounded) out.push('not grounded');
  }
  if (ex.noFallDamage && fallDamage(log) !== 0) out.push(`fall damage ${fallDamage(log)}`);
  if (ex.death) {
    if (log.death?.damageType !== ex.death.damageType) {
      out.push(`death by ${log.death?.damageType ?? 'nothing'}, expected ${ex.death.damageType}`);
    }
    if (ex.death.message && log.death?.message !== ex.death.message) {
      out.push(`death message ${JSON.stringify(log.death?.message)}, expected ${ex.death.message}`);
    }
  } else if (log.death) {
    out.push(`died of ${log.death.damageType}`);
  }
  if (ex.jumpPad && log.jumpPads === 0) out.push('no jump pad');
  if (ex.wallDodge && log.wallDodges === 0) out.push('no wall dodge');
  if (ex.doubleJump && log.doubleJumps === 0) out.push('no double jump');
  if (ex.pickup && !log.pickups.includes(ex.pickup)) out.push(`no ${ex.pickup} pickup`);
  if (ex.hurtBy) {
    if (!log.damage.some((d) => d.type === ex.hurtBy)) out.push(`not hurt by ${ex.hurtBy}`);
    if (p.health >= 100) out.push(`health ${p.health}, expected under 100`);
  }
  if (ex.inWater !== undefined && inWater !== ex.inWater) {
    out.push(`in water ${inWater}, expected ${ex.inWater}`);
  }
  return out;
}
