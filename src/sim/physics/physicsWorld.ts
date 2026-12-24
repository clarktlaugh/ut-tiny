/**
 * Rapier glue for the simulation (docs/DESIGN.md §8.1, P6).
 *
 * `PhysicsWorld` owns a Rapier world that holds:
 * - static colliders built from `MapDef` brushes (and props, when geometry is supplied),
 * - one kinematic capsule per actor (pawns, and anything else that should be hit by
 *   traces or trip sensors),
 * - sensor boxes for volumes, jump pads, and anything else added with `addSensor`,
 * - one kinematic body per `MapDef.movers` entry (P97), carrying the mover's
 *   brush collider. The world places it every tick with `setMoverPose`; it is
 *   in the `World` group (traces, sweeps and the ground probe hit it where it
 *   is now) and also in `Movers`, so a query can ask for movers alone.
 *
 * Rapier does not integrate anything here: gravity is zero, there are no dynamic
 * bodies, and movement code sets actor positions directly. `step()` exists to
 * refresh Rapier's query structures after colliders move and to report sensor
 * enter/exit transitions in a deterministic order.
 *
 * Coordinates are meters, +Y up (§3). Brush conventions are in `shapes.ts`.
 *
 * Rapier failures (P55): a Rust panic inside Rapier surfaces as a
 * `WebAssembly.RuntimeError` and leaves the Rapier objects it was using
 * borrowed for good, so later calls on that world fail with wasm-bindgen
 * borrow errors. Every call this class makes into Rapier goes through
 * `guard()`, which on such an error throws the poisoned world away, rebuilds
 * a fresh one from the records kept here (static colliders, sensors, actors
 * and their positions) and, for queries and steps, retries once. A failure
 * that survives the rebuild is fatal: it is kept in `failure`, rethrown, and
 * rethrown again by `dispose()` in place of the borrow error that freeing
 * the poisoned world would raise.
 *
 * Queries that keep failing (P60): Rapier 0.21 panics deterministically on
 * some rays (a numerical edge case in its broad-phase ray traversal), so a
 * fresh world fails the same way. Queries (`raycast`, `castShape`, `overlap`)
 * therefore do not turn such a failure fatal: after the rebuilt world fails
 * the identical query too, the query is retried with its origin nudged by
 * 0.1-1 mm (rebuilding after each failure) and, if every nudge fails, answers
 * no hit. Both outcomes are counted (`queryFailures`, `droppedQueries`), and
 * the answer is remembered per exact query so a repeated bad query skips
 * straight to it instead of panicking (and leaking a poisoned world) again.
 * Steps and changes stay fatal as before.
 */
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { Box3, Brush, EntityId, MapDef, MoverDef, PropRef, Quat, Vec3 } from '../types';
import { initPhysics, type Rapier } from './rapier';
import {
  brushIsValid,
  rampLocalVertices,
  rotateVec,
  scaleVertices,
  vertexBounds,
  yawQuat,
  type PropGeometry,
} from './shapes';

type RWorld = RAPIER_NS.World;
type RCollider = RAPIER_NS.Collider;
type RColliderDesc = RAPIER_NS.ColliderDesc;
type RRigidBody = RAPIER_NS.RigidBody;
type RShape = RAPIER_NS.Shape;

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Bit mask selecting which collider categories a query can hit. */
export const HitMask = {
  /** Map geometry: brushes, props and movers. */
  World: 1 << 0,
  /** Actor capsules. */
  Actors: 1 << 1,
  /** Sensor volumes. Excluded by default. */
  Sensors: 1 << 2,
  /** Moving brushes only (P97). Movers are in `World` too, so `HIT_SOLID` hits them. */
  Movers: 1 << 3,
} as const;

/** Default query mask: map geometry and actors, not sensors. */
export const HIT_SOLID = HitMask.World | HitMask.Actors;

/** Identifier of a sensor, allocated by `PhysicsWorld.addSensor`. Never reused. */
export type SensorId = number;

/** What a sensor stands for. `placementIndex` indexes the matching `MapDef` array. */
export type SensorTag =
  | { kind: 'volume'; placementIndex: number }
  | { kind: 'jumpPad'; placementIndex: number }
  | { kind: 'custom'; name: string; entity?: EntityId };

/** What a collider stands for. Returned with every hit. */
export type ColliderTag =
  | { kind: 'brush'; index: number }
  | { kind: 'prop'; index: number }
  /** `index` into `MapDef.movers` (P97). */
  | { kind: 'mover'; index: number }
  | { kind: 'actor'; entity: EntityId }
  | { kind: 'sensor'; sensor: SensorId; tag: SensorTag };

/** Vertical capsule; `halfHeight` is half the straight section, so total height = 2·(halfHeight + radius). */
export interface CapsuleDims {
  radius: number;
  halfHeight: number;
}

/** Pawn capsule from §3: 1.8 m tall, radius 0.4 m. */
export const PAWN_CAPSULE: Readonly<CapsuleDims> = Object.freeze({ radius: 0.4, halfHeight: 0.5 });

/** Shapes accepted by `castShape` and `overlap`. */
export type QueryShape =
  | { type: 'sphere'; radius: number }
  | { type: 'capsule'; radius: number; halfHeight: number }
  | { type: 'box'; halfExtents: Vec3 };

export interface QueryOptions {
  /** `HitMask` bits; defaults to `HIT_SOLID`. */
  mask?: number;
  /** Actor to ignore (usually the shooter or the mover itself). */
  ignoreActor?: EntityId;
}

export interface RayHit {
  /** Distance from the origin along the normalised direction. */
  distance: number;
  point: Vec3;
  /** Surface normal at the hit, pointing out of the hit collider. Zero if the ray started inside. */
  normal: Vec3;
  collider: ColliderTag;
}

export interface ShapeHit {
  /** Distance the shape travelled along the normalised direction before touching. 0 if it started overlapping. */
  distance: number;
  /** Center of the cast shape at the time of impact. */
  position: Vec3;
  /** Contact point on the hit collider, world space. */
  point: Vec3;
  /** Normal at the contact point, pointing out of the hit collider. */
  normal: Vec3;
  /** True when the shape already overlapped the collider at its start position. */
  startedInside: boolean;
  collider: ColliderTag;
}

/** One collider near a shape, from `contacts()`. */
export interface Contact {
  collider: ColliderTag;
  /** Signed distance between the shape and the collider; negative when they overlap. */
  distance: number;
  /** Unit normal pointing out of the collider, toward the shape. */
  normal: Vec3;
  /** Closest point on the collider, world space. */
  point: Vec3;
}

/** A transition reported by `step()`. */
export interface SensorEvent {
  type: 'enter' | 'exit';
  actor: EntityId;
  sensor: SensorId;
  tag: SensorTag;
}

export interface LoadMapOptions {
  /**
   * Geometry for props whose collision mode is not `none`. Props without
   * geometry are skipped (procedural props are expected to be brushes).
   */
  propGeometry?: (prop: PropRef, index: number) => PropGeometry | undefined;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

const GROUP_WORLD = HitMask.World;
const GROUP_ACTOR = HitMask.Actors;
const GROUP_SENSOR = HitMask.Sensors;
const GROUP_MOVER = HitMask.Movers;

/** Rapier interaction groups: memberships in the high 16 bits, filter in the low 16. */
function groups(memberships: number, filter: number): number {
  return ((memberships << 16) | (filter & 0xffff)) >>> 0;
}

const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };

/** Overlap shallower than this (meters) counts as touching, not starting inside. */
const PENETRATION_EPSILON = 1e-3;

function v3(v: { x: number; y: number; z: number }): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

function normalize(v: Vec3): Vec3 | null {
  const len = Math.hypot(v.x, v.y, v.z);
  if (!(len > 0) || !Number.isFinite(len)) return null;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

interface ActorRecord {
  body: RRigidBody;
  collider: RCollider;
  /** Sensors the actor was inside after the last `step()`. Sorted ascending. */
  inside: SensorId[];
  /** Last position set from JS, kept so a rebuild can restore the capsule. */
  position: Vec3;
  /** Capsule the actor was created with; a rebuild prefers the collider's current shape. */
  capsule: CapsuleDims;
}

interface SensorRecord {
  collider: RCollider;
  tag: SensorTag;
  /** Builds the sensor's collider again for a rebuild. */
  make: () => RColliderDesc;
}

interface MoverRecord {
  body: RRigidBody;
  collider: RCollider;
  brush: Brush;
  /** Last pose set from JS, kept so a rebuild can restore the body. */
  position: Vec3;
  rotation: Quat;
}

interface StaticRecord {
  collider: RCollider;
  tag: ColliderTag;
  /** Builds the collider again for a rebuild. */
  make: () => RColliderDesc;
}

/**
 * True for errors that mean the Rapier world can no longer be trusted: a Rust
 * panic (`RuntimeError: unreachable`) or one of wasm-bindgen's borrow errors
 * left behind by an earlier panic.
 */
export function isRapierFailure(error: unknown): boolean {
  if (typeof WebAssembly !== 'undefined' && error instanceof WebAssembly.RuntimeError) return true;
  if (!(error instanceof Error)) return false;
  return (
    error.message.includes('recursive use of an object detected') ||
    error.message.includes('attempted to take ownership of Rust value while it was borrowed') ||
    error.message.includes('null pointer passed to rust')
  );
}

/**
 * Origin offsets for a query that a fresh world still fails (P60): the plain
 * query twice (the first try may have failed only because an earlier panic
 * poisoned the world), then nudges large enough to change the f32 value of
 * coordinates up to a few hundred meters and small enough not to matter.
 */
const QUERY_OFFSETS: readonly Vec3[] = [
  { x: 0, y: 0, z: 0 },
  { x: 0, y: 0, z: 0 },
  { x: 1e-4, y: 0, z: 0 },
  { x: 0, y: 1e-4, z: 0 },
  { x: 0, y: 0, z: 1e-4 },
  { x: -1e-3, y: 1e-3, z: -1e-3 },
];

/** Index past `QUERY_OFFSETS`: the query is answered with its miss value. */
const DROP_QUERY = QUERY_OFFSETS.length;

/** Most remembered bad queries; the memo is cleared when it fills. */
const QUERY_MEMO_LIMIT = 256;

function offset(v: Vec3, by: Vec3): Vec3 {
  return { x: v.x + by.x, y: v.y + by.y, z: v.z + by.z };
}

function vecKey(v: Vec3): string {
  return `${v.x},${v.y},${v.z}`;
}

function optionsKey(options: QueryOptions & { rotation?: Quat }): string {
  const r = options.rotation;
  return `${options.mask ?? ''}|${options.ignoreActor ?? ''}|${r ? `${r.x},${r.y},${r.z},${r.w}` : ''}`;
}

function shapeKey(shape: QueryShape): string {
  switch (shape.type) {
    case 'sphere':
      return `s${shape.radius}`;
    case 'capsule':
      return `c${shape.radius},${shape.halfHeight}`;
    case 'box':
      return `b${vecKey(shape.halfExtents)}`;
  }
}

// ---------------------------------------------------------------------------
// PhysicsWorld
// ---------------------------------------------------------------------------

export class PhysicsWorld {
  readonly rapier: Rapier;

  private rawWorld: RWorld;
  private readonly tags = new Map<number, ColliderTag>();
  private readonly statics: StaticRecord[] = [];
  private readonly actors = new Map<EntityId, ActorRecord>();
  private readonly sensors = new Map<SensorId, SensorRecord>();
  private readonly movers = new Map<number, MoverRecord>();
  private nextSensorId: SensorId = 1;
  /** Exits owed for actors or sensors removed since the last step. */
  private pendingExits: SensorEvent[] = [];
  private disposed = false;
  private fatal: unknown = undefined;
  private rebuildCount = 0;
  private queryFailureCount = 0;
  private droppedQueryCount = 0;
  /** Bad queries by key: the index in `QUERY_OFFSETS` that answered, or `DROP_QUERY`. */
  private readonly queryMemo = new Map<string, number>();

  private constructor(rapier: Rapier) {
    this.rapier = rapier;
    this.rawWorld = new rapier.World({ x: 0, y: 0, z: 0 });
  }

  /**
   * The underlying Rapier world, for packets that need raw access. It is
   * replaced when the world is rebuilt after a Rapier failure, so do not keep it.
   */
  get world(): RWorld {
    return this.rawWorld;
  }

  /** How many times the Rapier world was rebuilt after a failure. */
  get rebuilds(): number {
    return this.rebuildCount;
  }

  /**
   * Queries that failed even on a rebuilt world and were answered with a
   * nudged origin or no hit (P60), including repeats answered from the memo.
   */
  get queryFailures(): number {
    return this.queryFailureCount;
  }

  /** Of `queryFailures`, those where every nudge failed too, answered with no hit. */
  get droppedQueries(): number {
    return this.droppedQueryCount;
  }

  /** The Rapier failure that a rebuild could not get past, if any. The world is unusable then. */
  get failure(): unknown {
    return this.fatal;
  }

  /** Create an empty physics world. */
  static async create(): Promise<PhysicsWorld> {
    return new PhysicsWorld(await initPhysics());
  }

  /** Create a physics world with the map's static geometry, volumes and jump pads loaded. */
  static async fromMap(map: MapDef, options: LoadMapOptions = {}): Promise<PhysicsWorld> {
    const pw = await PhysicsWorld.create();
    pw.loadMap(map, options);
    return pw;
  }

  // -- Map loading ----------------------------------------------------------

  /**
   * Add the map's brushes and props as static colliders, its volumes and
   * jump pads as sensors, and its movers as kinematic bodies at their brush
   * pose. Call once per world; queries see the result after `step()`.
   */
  loadMap(map: MapDef, options: LoadMapOptions = {}): void {
    map.brushes.forEach((brush, index) => this.addBrush(brush, index));
    if (options.propGeometry) {
      const resolve = options.propGeometry;
      map.props.forEach((prop, index) => {
        if (prop.collision === 'none') return;
        const geometry = resolve(prop, index);
        if (geometry) this.addProp(prop, geometry, index);
      });
    }
    map.volumes.forEach((volume, placementIndex) => {
      this.addSensor(volume.box, { kind: 'volume', placementIndex });
    });
    map.jumpPads.forEach((pad, placementIndex) => {
      const half = { x: pad.size.x / 2, y: pad.size.y / 2, z: pad.size.z / 2 };
      const box: Box3 = {
        min: { x: pad.position.x - half.x, y: pad.position.y - half.y, z: pad.position.z - half.z },
        max: { x: pad.position.x + half.x, y: pad.position.y + half.y, z: pad.position.z + half.z },
      };
      this.addSensor(box, { kind: 'jumpPad', placementIndex });
    });
    (map.movers ?? []).forEach((mover, index) => this.addMover(mover, index));
  }

  /** Add one brush as a static collider. `index` is its position in `MapDef.brushes`. */
  addBrush(brush: Brush, index: number): void {
    if (!brushIsValid(brush)) {
      throw new Error(`Brush ${index} (${brush.shape}) has non-positive size`);
    }
    const make = () => this.brushDesc(brush, index);
    this.addStatic(make(), make, { kind: 'brush', index });
  }

  /** Add one prop as a static collider using its asset-space geometry. */
  addProp(prop: PropRef, geometry: PropGeometry, index: number): void {
    if (prop.collision === 'none') return;
    const make = () => this.propDesc(prop, geometry, index);
    this.addStatic(make(), make, { kind: 'prop', index });
  }

  private brushDesc(brush: Brush, index: number): RColliderDesc {
    return this.brushShapeDesc(brush, index)
      .setTranslation(brush.position.x, brush.position.y, brush.position.z)
      .setRotation(yawQuat(brush.yaw ?? 0))
      .setCollisionGroups(groups(GROUP_WORLD, 0xffff));
  }

  /** A brush's collider shape in brush-local space (centred, before yaw). */
  private brushShapeDesc(brush: Brush, index: number): RColliderDesc {
    const R = this.rapier;
    const { size } = brush;
    let desc: RColliderDesc | null;
    switch (brush.shape) {
      case 'box':
        desc = R.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2);
        break;
      case 'cylinder':
        desc = R.ColliderDesc.cylinder(size.y / 2, size.x / 2);
        break;
      case 'ramp':
        desc = R.ColliderDesc.convexHull(rampLocalVertices(size));
        break;
    }
    if (!desc) throw new Error(`Brush ${index} (${brush.shape}) produced no collider`);
    return desc;
  }

  private propDesc(prop: PropRef, geometry: PropGeometry, index: number): RColliderDesc {
    const R = this.rapier;
    const verts = scaleVertices(geometry.vertices, prop.scale);
    let desc: RColliderDesc | null = null;
    let offset: Vec3 = { x: 0, y: 0, z: 0 };
    switch (prop.collision) {
      case 'box': {
        const { center, half } = vertexBounds(verts);
        desc = R.ColliderDesc.cuboid(half.x, half.y, half.z);
        offset = rotateVec(prop.rotation, center);
        break;
      }
      case 'convex':
        desc = R.ColliderDesc.convexHull(verts);
        break;
      case 'trimesh':
        desc = R.ColliderDesc.trimesh(verts, geometry.indices);
        break;
      case 'none':
        break;
    }
    if (!desc) throw new Error(`Prop ${index} (${prop.asset}) produced no collider`);
    return desc
      .setTranslation(
        prop.position.x + offset.x,
        prop.position.y + offset.y,
        prop.position.z + offset.z,
      )
      .setRotation(prop.rotation)
      .setCollisionGroups(groups(GROUP_WORLD, 0xffff));
  }

  private addStatic(desc: RColliderDesc, make: () => RColliderDesc, tag: ColliderTag): void {
    const collider = this.guard(() => this.rawWorld.createCollider(desc));
    const rec: StaticRecord = { collider, tag, make };
    this.statics.push(rec);
    this.track(collider, tag);
  }

  // -- Movers ---------------------------------------------------------------

  /**
   * Add a mover's brush as a kinematic body at the brush pose (`index` is its
   * place in `MapDef.movers`). `setMoverPose` moves it; queries see it after `step()`.
   */
  addMover(mover: MoverDef, index: number): void {
    if (this.movers.has(index)) throw new Error(`Mover ${index} already exists`);
    if (!brushIsValid(mover.brush)) {
      throw new Error(`Mover ${index} (${mover.brush.shape}) has non-positive size`);
    }
    const rec = {
      brush: mover.brush,
      position: v3(mover.brush.position),
      rotation: yawQuat(mover.brush.yaw ?? 0),
    };
    const made = this.guard(() => this.createMoverBody(rec, index));
    this.movers.set(index, { ...rec, ...made });
    this.track(made.collider, { kind: 'mover', index });
  }

  private createMoverBody(
    rec: { brush: Brush; position: Vec3; rotation: Quat },
    index: number,
  ): { body: RRigidBody; collider: RCollider } {
    const R = this.rapier;
    const body = this.rawWorld.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(rec.position.x, rec.position.y, rec.position.z)
        .setRotation(rec.rotation),
    );
    const collider = this.rawWorld.createCollider(
      this.brushShapeDesc(rec.brush, index).setCollisionGroups(
        groups(GROUP_WORLD | GROUP_MOVER, 0xffff),
      ),
      body,
    );
    return { body, collider };
  }

  /** Place a mover's body. Queries and sensors see it after `step()`. */
  setMoverPose(index: number, position: Vec3, rotation: Quat): void {
    const rec = this.movers.get(index);
    if (!rec) throw new Error(`Unknown mover ${index}`);
    rec.position = v3(position);
    rec.rotation = { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w };
    // A rebuild places the body at the recorded pose, so no retry.
    this.guard(() => {
      rec.body.setTranslation(rec.position, false);
      rec.body.setRotation(rec.rotation, false);
    }, false);
  }

  /** Last pose set for a mover, or undefined. */
  moverPose(index: number): { position: Vec3; rotation: Quat } | undefined {
    const rec = this.movers.get(index);
    return rec ? { position: v3(rec.position), rotation: { ...rec.rotation } } : undefined;
  }

  /** Number of movers loaded. */
  get moverCount(): number {
    return this.movers.size;
  }

  // -- Sensors --------------------------------------------------------------

  /** Add an axis-aligned sensor box. Actors entering or leaving it are reported by `step()`. */
  addSensor(box: Box3, tag: SensorTag): SensorId {
    const R = this.rapier;
    const hx = (box.max.x - box.min.x) / 2;
    const hy = (box.max.y - box.min.y) / 2;
    const hz = (box.max.z - box.min.z) / 2;
    if (!(hx > 0 && hy > 0 && hz > 0)) throw new Error('Sensor box must have positive extents');
    const make = () =>
      R.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(box.min.x + hx, box.min.y + hy, box.min.z + hz)
        .setSensor(true)
        .setCollisionGroups(groups(GROUP_SENSOR, 0xffff));
    const desc = make();
    const collider = this.guard(() => this.rawWorld.createCollider(desc));
    const id = this.nextSensorId++;
    this.sensors.set(id, { collider, tag, make });
    this.track(collider, { kind: 'sensor', sensor: id, tag });
    return id;
  }

  /** Remove a sensor. Actors inside it get an `exit` on the next `step()`. */
  removeSensor(id: SensorId): void {
    const rec = this.sensors.get(id);
    if (!rec) return;
    const actorIds = [...this.actors.keys()].sort((a, b) => a - b);
    for (const actorId of actorIds) {
      const actor = this.actors.get(actorId);
      if (!actor) continue;
      const at = actor.inside.indexOf(id);
      if (at >= 0) {
        actor.inside.splice(at, 1);
        this.pendingExits.push({ type: 'exit', actor: actorId, sensor: id, tag: rec.tag });
      }
    }
    this.untrack(rec.collider);
    this.sensors.delete(id);
    // A rebuild already leaves the sensor out, so no retry.
    this.guard(() => this.rawWorld.removeCollider(rec.collider, false), false);
  }

  /** Tag of a sensor, or undefined. */
  sensorTag(id: SensorId): SensorTag | undefined {
    return this.sensors.get(id)?.tag;
  }

  /** Sensors the actor was inside as of the last `step()`, ascending. */
  sensorsContaining(actor: EntityId): readonly SensorId[] {
    return this.actors.get(actor)?.inside ?? [];
  }

  // -- Actors ---------------------------------------------------------------

  /** Add an actor capsule centered at `position`. Throws if the id is already present. */
  addActor(id: EntityId, position: Vec3, capsule: CapsuleDims = PAWN_CAPSULE): void {
    if (this.actors.has(id)) throw new Error(`Actor ${id} already exists`);
    const at = v3(position);
    const dims = { radius: capsule.radius, halfHeight: capsule.halfHeight };
    const { body, collider } = this.guard(() => this.createActorBody(at, dims));
    this.actors.set(id, { body, collider, inside: [], position: at, capsule: dims });
    this.track(collider, { kind: 'actor', entity: id });
  }

  private createActorBody(
    position: Vec3,
    capsule: CapsuleDims,
  ): { body: RRigidBody; collider: RCollider } {
    const R = this.rapier;
    const body = this.rawWorld.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(position.x, position.y, position.z),
    );
    const collider = this.rawWorld.createCollider(
      R.ColliderDesc.capsule(capsule.halfHeight, capsule.radius).setCollisionGroups(
        groups(GROUP_ACTOR, 0xffff),
      ),
      body,
    );
    return { body, collider };
  }

  /** Teleport an actor's capsule center. Queries and sensors see it after `step()`. */
  setActorPosition(id: EntityId, position: Vec3): void {
    const rec = this.actors.get(id);
    if (!rec) throw new Error(`Unknown actor ${id}`);
    rec.position = v3(position);
    // A rebuild places the capsule at `rec.position`, so no retry.
    this.guard(() => rec.body.setTranslation(position, false), false);
  }

  /** Current capsule center of an actor, or undefined. */
  actorPosition(id: EntityId): Vec3 | undefined {
    const rec = this.actors.get(id);
    return rec ? this.guard(() => v3(rec.body.translation())) : undefined;
  }

  /** The actor's Rapier collider, for the character controller. */
  actorCollider(id: EntityId): RCollider | undefined {
    return this.actors.get(id)?.collider;
  }

  /** Remove an actor. It gets `exit` events for every sensor it was in on the next `step()`. */
  removeActor(id: EntityId): void {
    const rec = this.actors.get(id);
    if (!rec) return;
    for (const sensor of rec.inside) {
      const tag = this.sensors.get(sensor)?.tag;
      if (tag) this.pendingExits.push({ type: 'exit', actor: id, sensor, tag });
    }
    this.untrack(rec.collider);
    this.actors.delete(id);
    // A rebuild already leaves the actor out, so no retry.
    this.guard(() => this.rawWorld.removeRigidBody(rec.body), false);
  }

  // -- Step -----------------------------------------------------------------

  /**
   * Refresh query structures after colliders were added or moved, then report
   * sensor transitions since the previous step.
   *
   * Order: exits owed by removals (in removal order), then for each actor in
   * ascending id: its exits, then its enters, each by ascending sensor id.
   */
  step(): SensorEvent[] {
    this.guard(() => this.rawWorld.step());
    const events = this.pendingExits;
    this.pendingExits = [];
    const actorIds = [...this.actors.keys()].sort((a, b) => a - b);
    for (const actorId of actorIds) {
      const actor = this.actors.get(actorId);
      if (!actor) continue;
      const now = this.guard(() => this.sensorsOverlapping(actor.collider));
      const before = actor.inside;
      for (const s of before) {
        if (!now.includes(s)) events.push(this.sensorEvent('exit', actorId, s));
      }
      for (const s of now) {
        if (!before.includes(s)) events.push(this.sensorEvent('enter', actorId, s));
      }
      actor.inside = now;
    }
    return events;
  }

  // -- Queries --------------------------------------------------------------

  /** First collider hit by a ray, or null. `direction` need not be normalised. */
  raycast(
    origin: Vec3,
    direction: Vec3,
    maxDistance: number,
    options: QueryOptions = {},
  ): RayHit | null {
    return this.query(
      (by) => this.raycastOnce(offset(origin, by), direction, maxDistance, options),
      null,
      () => `r|${vecKey(origin)}|${vecKey(direction)}|${maxDistance}|${optionsKey(options)}`,
    );
  }

  /**
   * Sweep `shape` from `origin` along `direction` up to `maxDistance` and return
   * the first hit, or null. Used for projectile motion and movement sweeps.
   */
  castShape(
    shape: QueryShape,
    origin: Vec3,
    direction: Vec3,
    maxDistance: number,
    options: QueryOptions & { rotation?: Quat } = {},
  ): ShapeHit | null {
    return this.query(
      (by) => this.castShapeOnce(shape, offset(origin, by), direction, maxDistance, options),
      null,
      () =>
        `c|${shapeKey(shape)}|${vecKey(origin)}|${vecKey(direction)}|${maxDistance}|${optionsKey(options)}`,
    );
  }

  /**
   * Colliders within `margin` of `shape` at `position` (overlapping ones
   * included, with a negative distance), in a stable order (by kind, then
   * id). Used to push pawns out of movers and to tell when a contact ends.
   */
  contacts(
    shape: QueryShape,
    position: Vec3,
    options: QueryOptions & { rotation?: Quat; margin?: number } = {},
  ): Contact[] {
    return this.query(
      (by) => this.contactsOnce(shape, offset(position, by), options),
      [],
      () =>
        `k|${shapeKey(shape)}|${vecKey(position)}|${options.margin ?? 0}|${optionsKey(options)}`,
    );
  }

  /** Every collider overlapping `shape` at `position`, in a stable order (by kind, then id). */
  overlap(
    shape: QueryShape,
    position: Vec3,
    options: QueryOptions & { rotation?: Quat } = {},
  ): ColliderTag[] {
    return this.query(
      (by) => this.overlapOnce(shape, offset(position, by), options),
      [],
      () => `o|${shapeKey(shape)}|${vecKey(position)}|${optionsKey(options)}`,
    );
  }

  private raycastOnce(
    origin: Vec3,
    direction: Vec3,
    maxDistance: number,
    options: QueryOptions,
  ): RayHit | null {
    const dir = normalize(direction);
    if (!dir || !(maxDistance > 0)) return null;
    const ray = new this.rapier.Ray(origin, dir);
    const hit = this.rawWorld.castRayAndGetNormal(
      ray,
      maxDistance,
      true,
      undefined,
      this.queryGroups(options),
      undefined,
      this.ignoredBody(options),
    );
    if (!hit) return null;
    const tag = this.tags.get(hit.collider.handle);
    if (!tag) return null;
    const d = hit.timeOfImpact;
    return {
      distance: d,
      point: { x: origin.x + dir.x * d, y: origin.y + dir.y * d, z: origin.z + dir.z * d },
      normal: v3(hit.normal),
      collider: tag,
    };
  }

  private castShapeOnce(
    shape: QueryShape,
    origin: Vec3,
    direction: Vec3,
    maxDistance: number,
    options: QueryOptions & { rotation?: Quat },
  ): ShapeHit | null {
    const dir = normalize(direction);
    if (!dir || !(maxDistance >= 0)) return null;
    const rotation = options.rotation ?? IDENTITY;
    const rshape = this.makeShape(shape);

    // Rapier's sweep is unreliable when the shape starts inside a collider (it
    // can return no hit when moving deeper) and stops at once on surfaces it
    // only grazes, so classify start contacts first.
    const { deepest: inside, grazing } = this.startContacts(rshape, origin, rotation, dir, options);
    if (inside) {
      return {
        distance: 0,
        position: v3(origin),
        point: inside.point,
        normal: inside.normal,
        startedInside: true,
        collider: inside.tag,
      };
    }

    const hit = this.rawWorld.castShape(
      origin,
      rotation,
      dir,
      rshape,
      0,
      maxDistance,
      false,
      undefined,
      this.queryGroups(options),
      undefined,
      this.ignoredBody(options),
      grazing.size > 0 ? (collider) => !grazing.has(collider.handle) : undefined,
    );
    if (!hit) return null;
    const tag = this.tags.get(hit.collider.handle);
    if (!tag) return null;
    const d = hit.time_of_impact;
    return {
      distance: d,
      position: { x: origin.x + dir.x * d, y: origin.y + dir.y * d, z: origin.z + dir.z * d },
      point: v3(hit.witness1),
      normal: v3(hit.normal1),
      startedInside: false,
      collider: tag,
    };
  }

  private overlapOnce(
    shape: QueryShape,
    position: Vec3,
    options: QueryOptions & { rotation?: Quat },
  ): ColliderTag[] {
    const found: ColliderTag[] = [];
    this.rawWorld.intersectionsWithShape(
      position,
      options.rotation ?? IDENTITY,
      this.makeShape(shape),
      (collider) => {
        const tag = this.tags.get(collider.handle);
        if (tag) found.push(tag);
        return true;
      },
      undefined,
      this.queryGroups(options),
      undefined,
      this.ignoredBody(options),
    );
    return found.sort(compareTags);
  }

  private contactsOnce(
    shape: QueryShape,
    position: Vec3,
    options: QueryOptions & { rotation?: Quat; margin?: number },
  ): Contact[] {
    const margin = Math.max(0, options.margin ?? 0);
    const rotation = options.rotation ?? IDENTITY;
    const rshape = this.makeShape(shape);
    const found: Contact[] = [];
    this.rawWorld.intersectionsWithShape(
      position,
      rotation,
      this.makeShape(inflate(shape, margin)),
      (collider) => {
        const tag = this.tags.get(collider.handle);
        const contact = tag && collider.contactShape(rshape, position, rotation, margin);
        if (!tag || !contact || contact.distance > margin) return true;
        found.push({
          collider: tag,
          distance: contact.distance,
          normal: v3(contact.normal1),
          point: v3(contact.point1),
        });
        return true;
      },
      undefined,
      this.queryGroups(options),
      undefined,
      this.ignoredBody(options),
    );
    return found.sort((a, b) => compareTags(a.collider, b.collider));
  }

  /** Tag for a raw Rapier collider, or undefined (e.g. for results of raw-world queries). */
  colliderTag(collider: RCollider): ColliderTag | undefined {
    return this.tags.get(collider.handle);
  }

  /**
   * Free the Rapier world. The instance is unusable afterwards. If the world
   * died of a Rapier failure, freeing it fails with a borrow error; the
   * original failure is thrown instead, so it is not hidden.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.tags.clear();
    this.statics.length = 0;
    this.movers.clear();
    this.actors.clear();
    this.sensors.clear();
    try {
      this.rawWorld.free();
    } catch (error) {
      throw this.fatal ?? error;
    }
  }

  // -- Failure handling -----------------------------------------------------

  /**
   * Run `op`, which calls into Rapier. On a Rapier failure, rebuild the world
   * and, if `retry`, run `op` once more. Ops must read `rawWorld`, bodies and
   * colliders when they run, not before, so a retry sees the rebuilt world.
   * Pass `retry = false` for changes the records already reflect, which the
   * rebuild has applied.
   */
  private guard<T>(op: () => T, retry: true): T;
  private guard(op: () => void, retry: false): void;
  private guard<T>(op: () => T): T;
  private guard<T>(op: () => T, retry = true): T | undefined {
    this.assertLive();
    try {
      return op();
    } catch (error) {
      if (!isRapierFailure(error)) throw error;
      let rebuilt = false;
      try {
        this.rebuild();
        rebuilt = true;
        return retry ? op() : undefined;
      } catch (again) {
        // A half-built world, or Rapier failing again on a fresh one: give up.
        if (!rebuilt || isRapierFailure(again)) {
          this.fatal = error;
          throw error;
        }
        throw again;
      }
    }
  }

  /**
   * Run a query, `attempt(offset)` with its origin moved by `offset`. On a
   * Rapier failure, rebuild and retry it as is; if the rebuilt world fails it
   * too, go through the nudged origins in `QUERY_OFFSETS` (rebuilding after
   * each failure) and finally answer `miss`. A query that needed a nudge or
   * the miss is remembered by `key()`, so the same query later starts there.
   * Only a failed rebuild is fatal.
   */
  private query<T>(attempt: (offset: Vec3) => T, miss: T, key: () => string): T {
    this.assertLive();
    let memoKey: string | undefined;
    let start = 0;
    if (this.queryMemo.size > 0) {
      memoKey = key();
      start = this.queryMemo.get(memoKey) ?? 0;
    }
    let answered = DROP_QUERY;
    let result = miss;
    for (let i = start; i < DROP_QUERY; i++) {
      try {
        result = attempt(QUERY_OFFSETS[i] as Vec3);
        answered = i;
        break;
      } catch (error) {
        if (!isRapierFailure(error)) throw error;
        try {
          this.rebuild();
        } catch {
          // A half-built world: give up, as `guard()` does.
          this.fatal = error;
          throw error;
        }
      }
    }
    if (answered >= 2) {
      this.queryFailureCount++;
      if (answered === DROP_QUERY) this.droppedQueryCount++;
      if (start !== answered) {
        if (this.queryMemo.size >= QUERY_MEMO_LIMIT) this.queryMemo.clear();
        this.queryMemo.set(memoKey ?? key(), answered);
      }
    }
    return result;
  }

  /**
   * Replace the Rapier world with a fresh one holding the same colliders:
   * statics in insertion order, then movers by index at their last pose,
   * then sensors and actors by ascending id.
   * Actors keep their last JS-set position and their collider's current
   * capsule (the mover swaps it when crouching). The old world is freed if
   * Rapier still allows it; otherwise it is left to leak.
   */
  private rebuild(): void {
    const R = this.rapier;
    const old = this.rawWorld;
    const world = new R.World({ x: 0, y: 0, z: 0 });
    this.rawWorld = world;
    this.tags.clear();
    for (const rec of this.statics) {
      rec.collider = world.createCollider(rec.make());
      this.track(rec.collider, rec.tag);
    }
    for (const index of [...this.movers.keys()].sort((a, b) => a - b)) {
      const rec = this.movers.get(index) as MoverRecord;
      const made = this.createMoverBody(rec, index);
      rec.body = made.body;
      rec.collider = made.collider;
      this.track(rec.collider, { kind: 'mover', index });
    }
    for (const id of [...this.sensors.keys()].sort((a, b) => a - b)) {
      const rec = this.sensors.get(id) as SensorRecord;
      rec.collider = world.createCollider(rec.make());
      this.track(rec.collider, { kind: 'sensor', sensor: id, tag: rec.tag });
    }
    for (const id of [...this.actors.keys()].sort((a, b) => a - b)) {
      const rec = this.actors.get(id) as ActorRecord;
      const made = this.createActorBody(rec.position, currentCapsule(rec));
      rec.body = made.body;
      rec.collider = made.collider;
      this.track(rec.collider, { kind: 'actor', entity: id });
    }
    world.step();
    this.rebuildCount++;
    try {
      old.free();
    } catch {
      // Still borrowed by the failed call: leak it rather than fail again.
    }
  }

  // -- Helpers --------------------------------------------------------------

  private track(collider: RCollider, tag: ColliderTag): void {
    this.tags.set(collider.handle, tag);
  }

  private untrack(collider: RCollider): void {
    this.tags.delete(collider.handle);
  }

  private assertLive(): void {
    if (this.disposed) throw new Error('PhysicsWorld used after dispose()');
    if (this.fatal !== undefined) {
      throw new Error('PhysicsWorld is unusable after a Rapier failure', { cause: this.fatal });
    }
  }

  private queryGroups(options: QueryOptions): number {
    return groups(0xffff, options.mask ?? HIT_SOLID);
  }

  private ignoredBody(options: QueryOptions): RRigidBody | undefined {
    return options.ignoreActor === undefined
      ? undefined
      : this.actors.get(options.ignoreActor)?.body;
  }

  private makeShape(shape: QueryShape): RShape {
    const R = this.rapier;
    switch (shape.type) {
      case 'sphere':
        return new R.Ball(shape.radius);
      case 'capsule':
        return new R.Capsule(shape.halfHeight, shape.radius);
      case 'box':
        return new R.Cuboid(shape.halfExtents.x, shape.halfExtents.y, shape.halfExtents.z);
    }
  }

  /**
   * Classify what `shape` touches at its start position:
   * - `deepest`: the collider it penetrates most deeply (beyond `PENETRATION_EPSILON`),
   *   ties broken by `compareTags`; null if it only touches or is clear.
   * - `grazing`: handles of colliders it merely touches without moving into them
   *   along `dir`. The sweep ignores these so a sphere resting on a floor can slide.
   */
  private startContacts(
    shape: RShape,
    position: Vec3,
    rotation: Quat,
    dir: Vec3,
    options: QueryOptions,
  ): {
    deepest: { tag: ColliderTag; point: Vec3; normal: Vec3 } | null;
    grazing: Set<number>;
  } {
    let best: { tag: ColliderTag; point: Vec3; normal: Vec3; depth: number } | null = null;
    const grazing = new Set<number>();
    this.rawWorld.intersectionsWithShape(
      position,
      rotation,
      shape,
      (collider) => {
        const tag = this.tags.get(collider.handle);
        const contact = tag && collider.contactShape(shape, position, rotation, 0);
        if (!tag || !contact) return true;
        const depth = -contact.distance;
        if (depth <= PENETRATION_EPSILON) {
          const n = contact.normal1;
          // normal1 points out of the collider; a negative dot means moving into it.
          if (n.x * dir.x + n.y * dir.y + n.z * dir.z > -1e-6) grazing.add(collider.handle);
          return true;
        }
        if (
          !best ||
          depth > best.depth ||
          (depth === best.depth && compareTags(tag, best.tag) < 0)
        ) {
          best = { tag, point: v3(contact.point1), normal: v3(contact.normal1), depth };
        }
        return true;
      },
      undefined,
      this.queryGroups(options),
      undefined,
      this.ignoredBody(options),
    );
    return { deepest: best, grazing };
  }

  private sensorsOverlapping(actorCollider: RCollider): SensorId[] {
    const ids: SensorId[] = [];
    this.rawWorld.intersectionsWithShape(
      actorCollider.translation(),
      actorCollider.rotation(),
      actorCollider.shape,
      (collider) => {
        const tag = this.tags.get(collider.handle);
        if (tag?.kind === 'sensor') ids.push(tag.sensor);
        return true;
      },
      this.rapier.QueryFilterFlags.EXCLUDE_SOLIDS,
      groups(0xffff, GROUP_SENSOR),
    );
    return ids.sort((a, b) => a - b);
  }

  private sensorEvent(type: 'enter' | 'exit', actor: EntityId, sensor: SensorId): SensorEvent {
    const tag = this.sensors.get(sensor)?.tag;
    if (!tag) throw new Error(`Unknown sensor ${sensor}`);
    return { type, actor, sensor, tag };
  }
}

/**
 * The capsule an actor's collider has now (the mover swaps it when crouching),
 * or the one it was created with if Rapier will not say.
 */
function currentCapsule(rec: ActorRecord): CapsuleDims {
  try {
    const shape = rec.collider.shape;
    if (shape instanceof Object && 'halfHeight' in shape && 'radius' in shape) {
      const { halfHeight, radius } = shape as { halfHeight: number; radius: number };
      if (halfHeight > 0 && radius > 0) return { halfHeight, radius };
    }
  } catch {
    // Fall through to the recorded capsule.
  }
  return rec.capsule;
}

const KIND_ORDER: Record<ColliderTag['kind'], number> = {
  brush: 0,
  prop: 1,
  mover: 2,
  actor: 3,
  sensor: 4,
};

/** `shape` grown by `margin` on every side. */
function inflate(shape: QueryShape, margin: number): QueryShape {
  if (!(margin > 0)) return shape;
  switch (shape.type) {
    case 'sphere':
      return { type: 'sphere', radius: shape.radius + margin };
    case 'capsule':
      return { type: 'capsule', radius: shape.radius + margin, halfHeight: shape.halfHeight };
    case 'box': {
      const h = shape.halfExtents;
      return { type: 'box', halfExtents: { x: h.x + margin, y: h.y + margin, z: h.z + margin } };
    }
  }
}

function tagKey(tag: ColliderTag): number {
  switch (tag.kind) {
    case 'brush':
    case 'prop':
    case 'mover':
      return tag.index;
    case 'actor':
      return tag.entity;
    case 'sensor':
      return tag.sensor;
  }
}

function compareTags(a: ColliderTag, b: ColliderTag): number {
  return KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || tagKey(a) - tagKey(b);
}
