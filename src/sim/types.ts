/**
 * Contracts v1 for the ut-tiny simulation.
 *
 * This file is the shared vocabulary that every other packet codes against:
 * inputs, weapon and pickup data, map descriptions, entity state, simulation
 * events, match state, and the `World` interface itself. It contains types and
 * constants only; behavior lives in the packets that implement it.
 *
 * Rules (docs/DESIGN.md §8.1, §10, §18.2):
 * - Nothing in here may reference Three.js, the DOM, or wall-clock time.
 * - Changing a contract is its own packet; implementation PRs never edit this
 *   file as a side effect.
 * - Section references (§n) point at docs/DESIGN.md.
 *
 * History: v1 by P2 (M0); `MapDef.art` by P62 (M5); movers, schedules and the
 * `push` and `slippery` volumes by P95 (M6); `MoverPathMotion.faceTravel` by
 * P162. Every M6 addition is optional on `MapDef`, so a map without them (the
 * laundry room) is unchanged.
 */

// ---------------------------------------------------------------------------
// Scalars and math
// ---------------------------------------------------------------------------

/** Simulation tick index. Starts at 0 when a match begins. */
export type Tick = number;

/** Seconds of simulation time (not wall-clock). */
export type Seconds = number;

/** Simulation runs at a fixed 60 Hz (§8.1). */
export const TICK_RATE = 60;

/** Duration of one tick in seconds. */
export const TICK_DT: Seconds = 1 / TICK_RATE;

/**
 * Identifier for any entity in the world. Allocated by the `World`, never by
 * the renderer or a controller. `0` is reserved and means "no entity".
 */
export type EntityId = number;

/** The null entity id. */
export const NO_ENTITY: EntityId = 0;

/** Entity id of a pawn (a player- or bot-controlled body). */
export type PawnId = EntityId;

/**
 * Stable identity of a participant across respawns: `'local'` for the local
 * player in single-player, `'bot:<n>'` for bots, or the transport's player id
 * in multiplayer (§10).
 */
export type PlayerId = string;

/** Plain vector, 1 unit = 1 meter at player scale (§3). */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Unit quaternion (x, y, z, w). */
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** Axis-aligned box. */
export interface Box3 {
  min: Vec3;
  max: Vec3;
}

/** Position plus view angles, used for spawns and cameras. Angles in radians. */
export interface Pose {
  position: Vec3;
  yaw: number;
  pitch: number;
}

// ---------------------------------------------------------------------------
// Input (§8.2)
// ---------------------------------------------------------------------------

/**
 * Button bits for `InputCommand.buttons`. Each is a single tick's state:
 * "held" bits (Fire, Jump, Crouch, CamView) are set every tick they are down;
 * "edge" bits (the dodges) are set for exactly one tick by the controller.
 */
export const Buttons = {
  Fire: 1 << 0,
  AltFire: 1 << 1,
  Jump: 1 << 2,
  Crouch: 1 << 3,
  DodgeForward: 1 << 4,
  DodgeBack: 1 << 5,
  DodgeLeft: 1 << 6,
  DodgeRight: 1 << 7,
  Use: 1 << 8,
  /** Holding the translocator disc camera (§5.1). */
  CamView: 1 << 9,
  NextWeapon: 1 << 10,
  PrevWeapon: 1 << 11,
} as const;

export type ButtonBit = (typeof Buttons)[keyof typeof Buttons];

/** Mask of all dodge bits. */
export const DODGE_BUTTONS: number =
  Buttons.DodgeForward | Buttons.DodgeBack | Buttons.DodgeLeft | Buttons.DodgeRight;

/**
 * One tick of intent from any controller: local player, bot, or a remote
 * player relayed over the network. The simulation knows nothing else about
 * where a command came from (§8.2).
 */
export interface InputCommand {
  /** Monotonic per-controller sequence number; used for network ordering and reconciliation. */
  seq: number;
  /** Strafe axis, -1 (left) .. 1 (right). */
  moveX: number;
  /** Forward axis, -1 (back) .. 1 (forward). */
  moveY: number;
  /** Absolute view yaw in radians. While guiding a Redeemer this is a steering command (§5.1). */
  yaw: number;
  /** Absolute view pitch in radians, clamped by the sim to ±(π/2 − ε). */
  pitch: number;
  /** Bitmask of `Buttons`. */
  buttons: number;
  /** Requested weapon slot 1–8, or 0 for no change. */
  weapon: number;
}

/** A command that does nothing; used for pawns whose controller produced nothing this tick. */
export const NULL_INPUT: Readonly<InputCommand> = Object.freeze({
  seq: 0,
  moveX: 0,
  moveY: 0,
  yaw: 0,
  pitch: 0,
  buttons: 0,
  weapon: 0,
});

/**
 * Anything that produces an `InputCommand` for a pawn each tick. Players, bots
 * and remote-input replay all implement this, so the sim treats them alike.
 */
export interface Controller {
  readonly pawnId: PawnId;
  /** Produce this tick's command. `state` is read-only and reflects the previous tick. */
  produce(tick: Tick, state: Readonly<WorldState>): InputCommand;
}

// ---------------------------------------------------------------------------
// Weapons (§5)
// ---------------------------------------------------------------------------

/** Stable weapon identifiers. Display names live in `src/data/strings`. */
export const WeaponIds = [
  'teleporter',
  'assault',
  'mines',
  'rocket',
  'sniper',
  'shock',
  'shockScoped',
  'redeemer',
] as const;

export type WeaponId = (typeof WeaponIds)[number];

/** Weapon bar slot, 1–8 in UT order (§5). */
export type WeaponSlot = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/**
 * How a fire mode produces its effect. Each behavior is implemented once in the
 * weapon framework (P13) and parameterised by `FireModeDef`.
 */
export type FireBehavior =
  /** Instant ray; damage applied at the first hit (§5: assault bullets, sniper, shock beams). */
  | 'hitscan'
  /** Straight-flying projectile entity (rockets, Redeemer). */
  | 'projectile'
  /** Arcing, bouncing projectile with a fuse (grenades, mines before arming, translocator disc). */
  | 'lob'
  /** Alternate action with no projectile: teleport, detonate mines, toggle zoom, toggle load mode. */
  | 'action'
  /** Mode does nothing (e.g. Super Shock alt is the same beam, handled as a shared mode). */
  | 'none';

/** Optical zoom range for scoped alt fires (§5). */
export interface ZoomDef {
  min: number;
  max: number;
}

/** Tunables for one fire mode. All times in seconds, distances in meters, speeds in m/s. */
export interface FireModeDef {
  behavior: FireBehavior;
  /** Seconds between shots. */
  rate: Seconds;
  /** Ammo consumed per shot (0 for infinite-ammo weapons). */
  ammoPerShot: number;
  /** Direct-hit damage. */
  damage: number;
  /** Multiplier applied on headshots for hitscan modes (undefined = no headshots). */
  headshotMultiplier?: number;
  /** Projectile launch speed. */
  projectileSpeed?: number;
  /** Splash radius; damage falls off linearly to the edge. */
  splashRadius?: number;
  /** Damage at the center of the splash (defaults to `damage`). */
  splashDamage?: number;
  /** Knockback impulse scale applied with damage (§5 common rules). */
  momentum?: number;
  /** Fuse time for lobbed projectiles. */
  fuse?: Seconds;
  /** Spread half-angle in radians for hitscan/projectile modes. */
  spread?: number;
  /** Maximum projectiles that can be loaded by holding fire (rocket launcher: 3). */
  loadMax?: number;
  /** Seconds per additional loaded projectile. */
  loadTime?: Seconds;
  /** Zoom range if this mode toggles a scope. */
  zoom?: ZoomDef;
  /** Hit points of the projectile if it can be shot down (Redeemer warhead: 50). */
  projectileHealth?: number;
  /** Maximum simultaneously deployed entities per owner (mines: 4). */
  maxDeployed?: number;
}

/** Ammo configuration; `null` means infinite ammo. */
export interface AmmoDef {
  start: number;
  max: number;
  /** Amount granted by one ammo pickup. */
  perPickup: number;
}

/** Full definition of one weapon. The data table lives in `src/data/weapons.ts` (P13). */
export interface WeaponDef {
  id: WeaponId;
  slot: WeaponSlot;
  primary: FireModeDef;
  alt: FireModeDef;
  ammo: AmmoDef | null;
  /** Seconds to switch to this weapon (§5: 0.3). */
  switchTime: Seconds;
  /** Whether the pickup stays after being taken (§6). */
  weaponStay: boolean;
  /** Respawn delay when `weaponStay` is false (Redeemer: 60). */
  respawnSeconds?: Seconds;
  /** Relative strength for auto-switch and bot preference, higher is better. */
  priority: number;
}

// ---------------------------------------------------------------------------
// Pickups (§6)
// ---------------------------------------------------------------------------

export type PickupType =
  'weapon' | 'ammo' | 'healthVial' | 'healthPack' | 'shieldPack' | 'superShield' | 'udamage';

/** Definition of a pickup kind. The table lives in `src/data/pickups.ts` (P18). */
export interface PickupDef {
  type: PickupType;
  /** For `weapon` and `ammo` pickups, which weapon. */
  weapon?: WeaponId;
  /** Health, shield, ammo or seconds granted. */
  amount: number;
  /** Upper bound the pickup can raise its stat to (health vial: 199, health pack: 100). */
  cap?: number;
  respawnSeconds: Seconds;
}

// ---------------------------------------------------------------------------
// Maps (§8.5)
// ---------------------------------------------------------------------------

/** Material key resolved by the renderer; the sim ignores it. */
export type MaterialId = string;

export type BrushShape = 'box' | 'cylinder' | 'ramp';

/** Primitive solid used for grey-box geometry and simple collision. */
export interface Brush {
  shape: BrushShape;
  /** Center position. */
  position: Vec3;
  /** Full extents (box), or x = diameter, y = height for cylinders. */
  size: Vec3;
  /** Rotation about the vertical axis, radians. */
  yaw?: number;
  material: MaterialId;
}

export type CollisionMode = 'box' | 'convex' | 'trimesh' | 'none';

/** Placed art asset; collision mode tells the physics glue how to approximate it. */
export interface PropRef {
  asset: string;
  position: Vec3;
  rotation: Quat;
  scale: Vec3;
  collision: CollisionMode;
}

export interface PickupPlacement {
  type: PickupType;
  weapon?: WeaponId;
  position: Vec3;
}

/**
 * A repeating on/off cycle driven by simulation time (M6, P95; implemented by
 * P98 for volumes and jump pads). Nothing in the sim reads the wall clock: the
 * window is a pure function of the tick.
 *
 * With `t = tick × TICK_DT` the thing is **active** exactly when
 * `((t + phase) mod period) < active`, so a schedule is active at tick 0 when
 * `phase` is 0, and `phase` moves the window earlier. Boundaries are evaluated
 * once per tick on the tick's own time, never between ticks. The kitchen's
 * burners (§7.8) cycle on and off, the toaster (§7.8) and the subwoofer (§7.2)
 * fire on a beat, and the bathtub (§7.4) fills and drains every 60 s.
 */
export interface ScheduleDef {
  /** Length of one full cycle in seconds, > 0. */
  period: Seconds;
  /** Seconds of each cycle the thing is active, 0 < `active` ≤ `period`. */
  active: Seconds;
  /** Offset into the cycle at tick 0, seconds, 0 ≤ `phase` < `period`. Default 0. */
  phase?: Seconds;
}

export interface JumpPadDef {
  position: Vec3;
  /** Trigger extents. */
  size: Vec3;
  /** Velocity set on the pawn when it enters the pad. */
  launch: Vec3;
  /**
   * When set, the pad launches only while the schedule is active (the
   * toaster, the subwoofer); a pawn entering an inactive pad is not launched
   * and nothing is queued for when it turns on. Absent: always active (M6, P98).
   */
  schedule?: ScheduleDef;
}

/**
 * - `kill`: a live pawn inside dies (`killVolume` damage, `deathMessage`).
 * - `damage`: `damagePerSecond` while inside (`damageVolume` damage).
 * - `water`: swimming movement while inside (§4).
 * - `push` (M6, P98): `push` is an acceleration in m/s², world space, added to
 *   a pawn's velocity every tick it is inside, on the ground or in the air, on
 *   top of gravity and its own movement: the kitchen's steam vent lifts, the
 *   bathroom's running tap shoves you off the counter (§7.4, §7.8).
 * - `slippery` (M6, P98): `frictionScale` multiplies ground acceleration and
 *   ground friction for a grounded pawn whose feet are inside, so it takes
 *   longer to get going and longer to stop; air movement is unchanged: the
 *   juice spill and the damp patch (§7.7, §7.8).
 */
export type VolumeKind = 'kill' | 'damage' | 'water' | 'push' | 'slippery';

export interface VolumeDef {
  kind: VolumeKind;
  box: Box3;
  /** For `damage` volumes. */
  damagePerSecond?: number;
  /** Death message key for `kill` volumes (e.g. "flushed", "sumped"). */
  deathMessage?: string;
  /** For `push` volumes: acceleration applied to a pawn inside, m/s², world space. */
  push?: Vec3;
  /**
   * For `slippery` volumes: multiplier on ground acceleration and friction,
   * 0 < `frictionScale` < 1 (a soaped floor is near 0.1, a damp patch 0.4).
   */
  frictionScale?: number;
  /**
   * When set, the volume does nothing while the schedule is inactive and its
   * `VolumeState.active` is false. Every kind takes one: the burners are
   * scheduled damage volumes, the bathtub a scheduled water volume, the
   * disposal a scheduled kill volume. Absent: always active (M6, P98).
   */
  schedule?: ScheduleDef;
}

// ---------------------------------------------------------------------------
// Movers (§7.3, §7.5, §7.6; M6, P95; implemented by P97)
// ---------------------------------------------------------------------------

/**
 * Motion along a path of waypoints at a constant speed. The brush's centre
 * travels the straight segments between consecutive waypoints; `loop` closes
 * the path back to the first waypoint after the last, `pingPong` reverses
 * there and at the first. The kid's bedroom train (§7.5) is a `loop`.
 */
export interface MoverPathMotion {
  kind: 'path';
  /** World-space positions of the brush centre, in travel order; at least two. */
  waypoints: Vec3[];
  /** Speed along the path, m/s, > 0. */
  speed: number;
  mode: 'loop' | 'pingPong';
  /**
   * The brush turns to face its travel direction (M6, P162). `brush.yaw` is
   * its heading along the first leg; on every other leg the brush is turned
   * about +Y by the angle from the first leg's horizontal direction to that
   * leg's, and it eases through each corner over a short arc centred on the
   * corner (a fraction of the shorter leg meeting there, so one turn is done
   * before the next starts; a loop also turns at its closing corner). A
   * vertical leg keeps the heading of the leg before it. A `pingPong` mover
   * keeps the forward tangent's heading on the way back (it reverses rather
   * than turns round). Riders turn with it. Default false: the brush keeps
   * `brush.yaw` all the way round.
   */
  faceTravel?: boolean;
}

/**
 * Rotation about an axis through a pivot at a constant rate: the master
 * bedroom's ceiling fan (§7.6, vertical axis) and the game room's foosball
 * rods (§7.3, horizontal axis).
 */
export interface MoverSpinMotion {
  kind: 'spin';
  /** World-space point the axis passes through. */
  pivot: Vec3;
  /** Unit axis of rotation. */
  axis: Vec3;
  /** Angular rate in radians per second (right-hand rule about `axis`); the sign is the direction. */
  rate: number;
}

export type MoverMotion = MoverPathMotion | MoverSpinMotion;

/**
 * A brush that moves. The sim owns the motion: every tick `MoverSystem` (P97)
 * places the brush from the tick and the def alone (no state carries over
 * between ticks, so two worlds agree and a late joiner can reproduce it), moves
 * its collider, carries what stands on it and hurts what it hits. The renderer
 * mirrors `MoverState` and interpolates between ticks; it never animates a
 * mover itself. Mover brushes are excluded from the nav bake and from the
 * static collision world.
 *
 * `brush.position` and `brush.yaw` are the pose at `phase` 0: a path mover's
 * `brush.position` equals its first waypoint (and with `faceTravel`, P162,
 * `brush.yaw` is its heading along the first leg; at a loop's first waypoint,
 * a corner, the brush is half way through that corner's turn); a spin mover's
 * is its unrotated centre, rotated about `pivot` from there.
 */
export interface MoverDef {
  /** Shape, size, material and the phase-0 pose. */
  brush: Brush;
  motion: MoverMotion;
  /**
   * Fraction of one cycle, 0 ≤ `phase` < 1, the mover has completed at tick 0.
   * A cycle is the whole loop (or there and back for `pingPong`) of a path,
   * one full turn of a spin. Default 0.
   */
  phase?: number;
  /**
   * A pawn standing on the mover moves (and turns) with it. Default true. A
   * spinning platform carries a pawn round and lets it slide off the edge when
   * the pawn's own speed carries it there.
   */
  carry?: boolean;
  /**
   * Damage dealt to a pawn the moving brush strikes (not one riding it), once
   * per contact: the pawn must leave the brush before it can be hit again.
   * `damageType` is `'mover'`. Absent or 0: a hit only pushes.
   */
  contactDamage?: number;
  /**
   * Speed in m/s added to a struck pawn's velocity along the mover's velocity
   * at the contact point, once per contact, with `contactDamage` if any.
   * Absent or 0: the pawn is only displaced out of the brush.
   */
  knockback?: number;
}

export type LightKind = 'point' | 'spot' | 'directional' | 'ambient';

export interface LightDef {
  kind: LightKind;
  position?: Vec3;
  direction?: Vec3;
  /** Color temperature in kelvin (§7 art direction); the renderer converts to RGB. */
  temperatureK: number;
  intensity: number;
  castShadow?: boolean;
}

/** Off-mesh connection hint for the navmesh bake (§9). */
export type NavLinkKind = 'jump' | 'doubleJump' | 'pad' | 'drop' | 'translocate';

export interface NavLinkDef {
  from: Vec3;
  to: Vec3;
  kind: NavLinkKind;
}

/** Named camera for screenshot scripts and debug views (§18.3). */
export interface CameraDef {
  name: string;
  pose: Pose;
}

export interface AmbienceDef {
  /** Looping ambient sound asset keys. */
  loops: string[];
  /** Reverb preset key. */
  reverb: string;
}

/**
 * Reference to a map's realistic art bundle (§8.3 realistic look pipeline,
 * `docs/ART.md`). The bundle is a render-only layer: baked GLB scene,
 * lightmaps, light probes and an environment map described by a manifest that
 * `src/render/art/manifest.ts` parses. Once it has loaded, the renderer hides
 * the placeholder brush meshes and draws the bundle in their place.
 *
 * **Collision and the nav bake stay on `brushes`.** The sim, the physics glue
 * and the navmesh never read this field; a map plays identically with the
 * bundle missing, disabled (`?art=0`) or failed to load, it only looks grey.
 */
export interface MapArtRef {
  /** Root-relative URL of the bundle manifest, e.g. `/maps/laundry/art.json`. */
  manifest: string;
}

/**
 * Declarative description of a map. One file feeds the collision world, the
 * render scene, the navmesh bake and the Blender exporter (§8.5).
 */
export interface MapDef {
  name: string;
  /** Real-world to game scale factor (§3: 40). */
  scale: number;
  brushes: Brush[];
  props: PropRef[];
  spawns: Pose[];
  pickups: PickupPlacement[];
  jumpPads: JumpPadDef[];
  volumes: VolumeDef[];
  /**
   * Moving brushes (M6, P97). Optional: a map without any has no movers and
   * behaves exactly as before. Their colliders are dynamic; the nav bake and
   * `brushes` never include them.
   */
  movers?: MoverDef[];
  lights: LightDef[];
  navLinks: NavLinkDef[];
  cameras: CameraDef[];
  ambience: AmbienceDef;
  /**
   * Realistic art bundle for the renderer (M5, `docs/ART.md`). Optional: a map
   * without one renders its brushes with placeholder materials. Ignored by the
   * sim; collision and navigation always come from `brushes` and `props`.
   */
  art?: MapArtRef;
}

// ---------------------------------------------------------------------------
// Damage (§5 common rules, §6)
// ---------------------------------------------------------------------------

export type DamageType =
  | 'bullet'
  | 'grenade'
  | 'mine'
  | 'rocket'
  | 'sniper'
  | 'shock'
  | 'redeemer'
  | 'telefrag'
  | 'fall'
  | 'killVolume'
  | 'damageVolume'
  /** Struck by a moving brush with `contactDamage` (M6, P97). */
  | 'mover'
  | 'suicide';

/** Default and maximum pawn stats (§6). */
export const PAWN_STATS = {
  health: 100,
  healthMax: 199,
  shieldMax: 150,
  /** Health above 100 decays at this rate per second. */
  overhealDecayPerSecond: 1,
  /** Fraction of own splash damage taken. */
  selfDamageScale: 0.5,
} as const;

// ---------------------------------------------------------------------------
// Entity state (what the sim exposes; what the renderer reads)
// ---------------------------------------------------------------------------

export type EntityKind =
  | 'pawn'
  | 'projectile'
  | 'mine'
  | 'pickup'
  | 'jumpPad'
  | 'volume'
  /** A moving brush (M6, P97). */
  | 'mover';

export interface EntityBase {
  id: EntityId;
  kind: EntityKind;
  position: Vec3;
}

export interface PawnState extends EntityBase {
  kind: 'pawn';
  playerId: PlayerId;
  alive: boolean;
  health: number;
  shield: number;
  velocity: Vec3;
  yaw: number;
  pitch: number;
  grounded: boolean;
  crouching: boolean;
  /** Currently held weapon, or null before the first pickup. */
  weapon: WeaponId | null;
  /** Weapon being switched to during the switch delay, if any. */
  pendingWeapon: WeaponId | null;
  owned: WeaponId[];
  ammo: Partial<Record<WeaponId, number>>;
  /** Tick until which spawn protection lasts. */
  spawnProtectedUntil: Tick;
  /** Tick at which this dead pawn may respawn. */
  respawnAt: Tick;
  /** Projectile being guided (Redeemer alt), else NO_ENTITY (§5.1). */
  guiding: EntityId;
  /** Deployed translocator disc, else NO_ENTITY. */
  disc: EntityId;
  /** True while the pawn holds the disc-camera button and a disc is out (§5.1). */
  viewingDisc: boolean;
  /** Current optical zoom factor, 1 when unzoomed. */
  zoom: number;
  /** Tick until which UDamage applies, or 0. */
  udamageUntil: Tick;
}

export type ProjectileType = 'rocket' | 'grenade' | 'redeemer' | 'disc';

export interface ProjectileState extends EntityBase {
  kind: 'projectile';
  projectileType: ProjectileType;
  owner: PawnId;
  velocity: Vec3;
  orientation: Quat;
  /** Remaining hit points for shoot-down-able projectiles, else 0. */
  health: number;
  /** True while being steered by its owner (Redeemer alt). */
  guided: boolean;
  /** Translocator disc at rest. */
  landed: boolean;
  /** Translocator disc disrupted by enemy fire (§16 decision 3). */
  disrupted: boolean;
  /** Tick at which a fused projectile detonates, or 0. */
  detonateAt: Tick;
}

export interface MineState extends EntityBase {
  kind: 'mine';
  owner: PawnId;
  /** Armed one second after landing (§5). */
  armed: boolean;
}

export interface PickupState extends EntityBase {
  kind: 'pickup';
  /** Index into `MapDef.pickups`. */
  placementIndex: number;
  type: PickupType;
  weapon?: WeaponId;
  available: boolean;
  /** Tick at which the pickup returns if unavailable. */
  respawnAt: Tick;
  /** Pawns that have taken a weapon-stay pickup this life. */
  takenBy: PawnId[];
}

export interface JumpPadState extends EntityBase {
  kind: 'jumpPad';
  placementIndex: number;
  /**
   * False while the pad's `schedule` is inactive (M6, P98), true otherwise,
   * including for a pad without a schedule. Absent only from a world that
   * predates schedules, which the reader treats as active.
   */
  active?: boolean;
}

export interface VolumeState extends EntityBase {
  kind: 'volume';
  placementIndex: number;
  volumeKind: VolumeKind;
  /**
   * False while the volume's `schedule` is inactive (M6, P98): it then kills,
   * hurts, pushes, slows and wets nobody, and the renderer may show it
   * dormant. True otherwise, including for a volume without a schedule.
   * Absent only from a world that predates schedules, which the reader
   * treats as active.
   */
  active?: boolean;
}

/**
 * A mover's pose this tick (M6, P97), mirrored by the renderer. `position`
 * and `rotation` are the brush centre's world transform; `velocity` and
 * `angularVelocity` are what moved it into this tick, for interpolation and
 * for the carry and knockback math. A pawn's own state already includes the
 * carry, so the renderer composes nothing.
 */
export interface MoverState extends EntityBase {
  kind: 'mover';
  /** Index into `MapDef.movers`. */
  placementIndex: number;
  /**
   * World rotation of the brush: a spin mover's turn, a `faceTravel` path
   * mover's heading (P162); any other path mover keeps its `brush.yaw`.
   */
  rotation: Quat;
  /** Linear velocity of the brush centre, m/s. */
  velocity: Vec3;
  /**
   * Angular velocity, radians per second, as an axis scaled by the rate: the
   * spin axis for a spin mover, +Y scaled by the yaw rate for a `faceTravel`
   * path mover turning through a corner; zero for any other path mover.
   */
  angularVelocity: Vec3;
}

export type EntityState =
  PawnState | ProjectileState | MineState | PickupState | JumpPadState | VolumeState | MoverState;

// ---------------------------------------------------------------------------
// Match state and rules (§6)
// ---------------------------------------------------------------------------

export type MatchPhase = 'warmup' | 'countdown' | 'playing' | 'overtime' | 'ended';

export interface PlayerScore {
  playerId: PlayerId;
  name: string;
  isBot: boolean;
  frags: number;
  deaths: number;
  suicides: number;
  /** Current killing-spree length. */
  spree: number;
}

export interface MatchState {
  phase: MatchPhase;
  /** 0 disables the limit. */
  fragLimit: number;
  /** Seconds; 0 disables the limit. */
  timeLimit: Seconds;
  elapsed: Seconds;
  scores: PlayerScore[];
  /** Set when `phase` is `ended`. */
  winner: PlayerId | null;
}

export interface RulesConfig {
  fragLimit: number;
  timeLimit: Seconds;
  weaponStay: boolean;
  /** Seconds of post-spawn invulnerability, ended early by firing. */
  spawnProtection: Seconds;
  /** Minimum seconds dead before respawn is allowed. */
  respawnDelay: Seconds;
  udamageEnabled: boolean;
}

/** Announcer lines (§6). Audio assets are keyed by these names. */
export type AnnouncerLine =
  | 'firstBlood'
  | 'doubleKill'
  | 'multiKill'
  | 'megaKill'
  | 'ultraKill'
  | 'monsterKill'
  | 'killingSpree'
  | 'rampage'
  | 'dominating'
  | 'unstoppable'
  | 'godlike'
  | 'headshot'
  | 'redeemerAvailable'
  | 'threeFragsLeft'
  | 'twoFragsLeft'
  | 'oneFragLeft'
  | 'countdown3'
  | 'countdown2'
  | 'countdown1'
  | 'play'
  | 'overtime'
  | 'youWin'
  | 'youLose';

// ---------------------------------------------------------------------------
// Simulation events (§8.1)
// ---------------------------------------------------------------------------

/**
 * Discrete things that happened during a tick. The renderer and audio consume
 * them for effects; the rules module consumes `death` and `pickupTaken`; the
 * network layer forwards them to clients alongside snapshots (§10). Every event
 * carries the tick it occurred on.
 */
export type SimEvent =
  | { type: 'entitySpawned'; tick: Tick; id: EntityId; kind: EntityKind }
  | { type: 'entityDestroyed'; tick: Tick; id: EntityId; kind: EntityKind }
  | {
      type: 'shotFired';
      tick: Tick;
      pawn: PawnId;
      weapon: WeaponId;
      mode: 'primary' | 'alt';
      origin: Vec3;
      direction: Vec3;
    }
  | {
      /** Hitscan trace result, for beams and tracers. */
      type: 'hitscan';
      tick: Tick;
      pawn: PawnId;
      weapon: WeaponId;
      from: Vec3;
      to: Vec3;
      hitPawn: PawnId;
      headshot: boolean;
    }
  | {
      type: 'explosion';
      tick: Tick;
      position: Vec3;
      radius: number;
      damageType: DamageType;
      instigator: PawnId;
    }
  | {
      type: 'damage';
      tick: Tick;
      target: PawnId;
      instigator: PawnId;
      amount: number;
      damageType: DamageType;
      /** Direction the damage pushed the target, for HUD indicators. */
      momentum: Vec3;
    }
  | {
      type: 'death';
      tick: Tick;
      victim: PawnId;
      /** NO_ENTITY for environmental deaths. */
      killer: PawnId;
      damageType: DamageType;
      weapon: WeaponId | null;
      /** Death-message key from a kill volume, if any. */
      message?: string;
    }
  | { type: 'respawn'; tick: Tick; pawn: PawnId; pose: Pose }
  | { type: 'pickupTaken'; tick: Tick; pawn: PawnId; pickup: EntityId; pickupType: PickupType }
  | { type: 'pickupRespawned'; tick: Tick; pickup: EntityId; pickupType: PickupType }
  | { type: 'weaponSwitched'; tick: Tick; pawn: PawnId; weapon: WeaponId }
  | { type: 'jumpPad'; tick: Tick; pawn: PawnId; pad: EntityId }
  | { type: 'footstep'; tick: Tick; pawn: PawnId; position: Vec3 }
  | { type: 'jump'; tick: Tick; pawn: PawnId; double: boolean }
  | { type: 'dodge'; tick: Tick; pawn: PawnId; wall: boolean }
  | { type: 'land'; tick: Tick; pawn: PawnId; impactSpeed: number }
  | {
      type: 'teleport';
      tick: Tick;
      pawn: PawnId;
      from: Vec3;
      to: Vec3;
      telefragged: PawnId;
    }
  | { type: 'projectileDestroyed'; tick: Tick; id: EntityId; byPawn: PawnId }
  | { type: 'discDisrupted'; tick: Tick; disc: EntityId; byPawn: PawnId }
  | { type: 'guidanceStarted'; tick: Tick; pawn: PawnId; projectile: EntityId }
  | { type: 'guidanceEnded'; tick: Tick; pawn: PawnId; projectile: EntityId }
  | {
      type: 'announcer';
      tick: Tick;
      line: AnnouncerLine;
      /** Pawn the line is addressed to, or NO_ENTITY for everyone. */
      toPawn: PawnId;
    }
  | { type: 'score'; tick: Tick; playerId: PlayerId; frags: number; deaths: number }
  | { type: 'matchPhase'; tick: Tick; phase: MatchPhase };

export type SimEventType = SimEvent['type'];

// ---------------------------------------------------------------------------
// World (§8.1)
// ---------------------------------------------------------------------------

/** Everything needed to reconstruct the renderer's view of a tick. */
export interface WorldState {
  tick: Tick;
  /** Simulation seconds since match start. */
  time: Seconds;
  /** `Rng.getState()` for replay and host migration. */
  rngState: number;
  entities: EntityState[];
  match: MatchState;
}

/** Profile supplied when a participant joins (§10). */
export interface PlayerProfile {
  name: string;
  isBot: boolean;
  /** Bot skill 0–7 (Novice..Godlike, §9); ignored for humans. */
  skill?: number;
}

export interface WorldOptions {
  map: MapDef;
  seed: number;
  rules: RulesConfig;
  weapons: Readonly<Record<WeaponId, WeaponDef>>;
  pickups: Readonly<Record<PickupType, PickupDef>>;
}

/**
 * The simulation. Pure with respect to its inputs: given the same options and
 * the same sequence of input maps, two `World`s produce the same states and
 * events. Owns entity ids and the RNG.
 */
export interface World {
  readonly tick: Tick;
  readonly options: Readonly<WorldOptions>;

  /**
   * Advance exactly one tick. Pawns absent from `inputs` receive `NULL_INPUT`.
   * Returns the events that occurred this tick, in order.
   */
  step(inputs: ReadonlyMap<PawnId, InputCommand>): readonly SimEvent[];

  /** Add a participant; their pawn is created dead and respawns per the rules. */
  addPlayer(playerId: PlayerId, profile: PlayerProfile): PawnId;

  /** Remove a participant and destroy their pawn and owned entities. */
  removePlayer(playerId: PlayerId): void;

  /** Pawn for a participant, or NO_ENTITY. */
  pawnFor(playerId: PlayerId): PawnId;

  /** Snapshot of the current state. Callers must treat it as read-only. */
  getState(): Readonly<WorldState>;

  /** Look up one entity, or undefined. */
  getEntity(id: EntityId): Readonly<EntityState> | undefined;
}

/**
 * Binary snapshot codec (§8.1, §10). Positions quantised to int16 centimeters,
 * orientations as smallest-three quaternions, health/ammo as small integers.
 * `decode(encode(s))` must equal `s` up to quantisation.
 */
export interface SnapshotCodec {
  encode(state: Readonly<WorldState>): ArrayBuffer;
  decode(buffer: ArrayBuffer): WorldState;
}
