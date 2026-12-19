/**
 * Pickup data table (docs/DESIGN.md §6). One row per `PickupType`; the
 * behavior lives in `src/sim/pickups.ts`.
 *
 * Conventions for the `weapon` and `ammo` rows, whose real amounts are per
 * weapon and come from the weapon table (`src/data/weapons.ts`):
 * - `weapon`: `amount` is unused (a weapon pickup grants `AmmoDef.start`).
 *   `respawnSeconds` is the timer used when the pickup does not stay: weapon
 *   stay is off in the rules, or the weapon has `weaponStay: false`, in which
 *   case `WeaponDef.respawnSeconds` wins (Redeemer: 60 s).
 * - `ammo`: `amount` is unused (an ammo pickup grants `AmmoDef.perPickup`).
 *
 * Per-weapon rules on top of the weapon table (§5):
 * - `AMMO_PICKUP_WEAPONS`: the weapons that may have ammo pickups on a map.
 *   Infinite-ammo weapons (teleporter, both shock rifles) have none, and the
 *   Redeemer has none either: its one shot comes only from the weapon pickup,
 *   so the 60 s respawn without weapon stay is the only way to get another.
 * - `PICKUP_RESPAWN_ANNOUNCEMENTS`: a map-wide announcer line emitted when that
 *   weapon's pickup returns (Redeemer: `redeemerAvailable`).
 *
 * `PICKUP_FX` is the presentation side: the keys the renderer and audio use
 * when they see `pickupTaken` / `pickupRespawned` events. The sim never reads it.
 */
import type { AnnouncerLine, PickupDef, PickupType, WeaponId } from '../sim/types';

/** Health vials and packs, shields, UDamage, ammo and weapons (§6 table). */
export const PICKUPS: Readonly<Record<PickupType, PickupDef>> = Object.freeze({
  weapon: { type: 'weapon', amount: 0, respawnSeconds: 30 },
  ammo: { type: 'ammo', amount: 0, respawnSeconds: 30 },
  healthVial: { type: 'healthVial', amount: 5, cap: 199, respawnSeconds: 27 },
  healthPack: { type: 'healthPack', amount: 25, cap: 100, respawnSeconds: 20 },
  shieldPack: { type: 'shieldPack', amount: 50, cap: 150, respawnSeconds: 30 },
  superShield: { type: 'superShield', amount: 100, cap: 150, respawnSeconds: 60 },
  /** `amount` is seconds of double damage. */
  udamage: { type: 'udamage', amount: 30, respawnSeconds: 90 },
});

/** Weapons that may have `ammo` pickups (finite ammo, not the Redeemer). */
export const AMMO_PICKUP_WEAPONS: readonly WeaponId[] = Object.freeze([
  'assault',
  'mines',
  'rocket',
  'sniper',
]);

/** Announcer line played to everyone when a weapon pickup of this kind returns (§5). */
export const PICKUP_RESPAWN_ANNOUNCEMENTS: Readonly<Partial<Record<WeaponId, AnnouncerLine>>> =
  Object.freeze({ redeemer: 'redeemerAvailable' });

/**
 * Pickup trigger: a vertical cylinder around `PickupPlacement.position`. A pawn
 * touches it when its capsule (radius 0.4 m) overlaps the cylinder. Placements
 * sit about 1 m above the surface they rest on, so `halfHeight` reaches the floor.
 */
export const PICKUP_TRIGGER = Object.freeze({ radius: 0.6, halfHeight: 1 });

/** Presentation keys for one pickup kind (renderer and audio, not the sim). */
export interface PickupFxDef {
  /** Mesh or placeholder key for the pickup's model. */
  model: string;
  /** Glow / tint color, 0xRRGGBB. */
  color: number;
  /** Sound played to the taker on `pickupTaken`. */
  takeSound: string;
  /** Positional sound played where the pickup reappears on `pickupRespawned`. */
  respawnSound: string;
  /** Idle spin, radians per second (0 = static). */
  spin: number;
  /** Idle bob amplitude, meters. */
  bob: number;
}

export const PICKUP_FX: Readonly<Record<PickupType, PickupFxDef>> = Object.freeze({
  weapon: {
    model: 'pickup/weapon',
    color: 0xffffff,
    takeSound: 'pickup/weapon',
    respawnSound: 'pickup/respawn',
    spin: 1.5,
    bob: 0.1,
  },
  ammo: {
    model: 'pickup/ammo',
    color: 0xd9b23a,
    takeSound: 'pickup/ammo',
    respawnSound: 'pickup/respawn',
    spin: 0,
    bob: 0,
  },
  healthVial: {
    model: 'pickup/vial',
    color: 0x3a8cff,
    takeSound: 'pickup/vial',
    respawnSound: 'pickup/respawn',
    spin: 1,
    bob: 0.05,
  },
  healthPack: {
    model: 'pickup/healthPack',
    color: 0x3aff6b,
    takeSound: 'pickup/health',
    respawnSound: 'pickup/respawn',
    spin: 1,
    bob: 0.1,
  },
  shieldPack: {
    model: 'pickup/shield',
    color: 0xffd23a,
    takeSound: 'pickup/shield',
    respawnSound: 'pickup/respawnArmor',
    spin: 1.2,
    bob: 0.1,
  },
  superShield: {
    model: 'pickup/superShield',
    color: 0xff8a1f,
    takeSound: 'pickup/superShield',
    respawnSound: 'pickup/respawnArmor',
    spin: 1.2,
    bob: 0.15,
  },
  udamage: {
    model: 'pickup/udamage',
    color: 0xa23aff,
    takeSound: 'pickup/udamage',
    respawnSound: 'pickup/respawnUdamage',
    spin: 2,
    bob: 0.15,
  },
});

/** Per-weapon look of weapon and ammo pickups (renderer only). */
export interface WeaponPickupFxDef {
  /** Model key of the weapon pickup. */
  model: string;
  /** Model key of the ammo pickup, or null when the weapon has none. */
  ammoModel: string | null;
  /** Glow / tint color, 0xRRGGBB. */
  color: number;
}

export const WEAPON_PICKUP_FX: Readonly<Record<WeaponId, WeaponPickupFxDef>> = Object.freeze({
  teleporter: { model: 'pickup/weapon/teleporter', ammoModel: null, color: 0x5ad1ff },
  assault: { model: 'pickup/weapon/assault', ammoModel: 'pickup/ammo/assault', color: 0xc8c8c8 },
  mines: { model: 'pickup/weapon/mines', ammoModel: 'pickup/ammo/mines', color: 0xff5a3a },
  rocket: { model: 'pickup/weapon/rocket', ammoModel: 'pickup/ammo/rocket', color: 0xff3a3a },
  sniper: { model: 'pickup/weapon/sniper', ammoModel: 'pickup/ammo/sniper', color: 0x8fd14f },
  shock: { model: 'pickup/weapon/shock', ammoModel: null, color: 0x9a6bff },
  shockScoped: { model: 'pickup/weapon/shockScoped', ammoModel: null, color: 0xc06bff },
  redeemer: { model: 'pickup/weapon/redeemer', ammoModel: null, color: 0xff2020 },
});
