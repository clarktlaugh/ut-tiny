/**
 * The DOM-free core of a layout demo (P99): the world on the client rules
 * with the demo's live movement config, the teleporter, the ground probe and
 * the Go-to places. `mountLayoutDemo` builds the page around it;
 * `layout.test.ts` mounts it headlessly on the laundry room.
 */
import { CLIENT_RULES } from '../../client';
import { PICKUPS } from '../../data/pickups';
import { WEAPONS } from '../../data/weapons';
import type { MovementConfig } from '../../sim/movement';
import { HitMask } from '../../sim/physics';
import type { MapDef } from '../../sim/types';
import { createWorld, type SimWorld } from '../../sim/world';
import { allPlaces, type GroundProbe, type Place, type PlaceList } from './places';
import type { RouteDef } from './routes';
import { installTeleporter, type Teleporter } from './teleport';

export interface LayoutCoreOptions {
  map: MapDef;
  routes: readonly RouteDef[];
  places?: PlaceList;
  seed: number;
  /** The config the world moves with; edits apply on the next tick. */
  movement: MovementConfig;
}

export interface LayoutCore {
  readonly world: SimWorld;
  readonly teleporter: Teleporter;
  readonly ground: GroundProbe;
  readonly places: readonly Place[];
}

export async function createLayoutCore(o: LayoutCoreOptions): Promise<LayoutCore> {
  const world = await createWorld(
    { map: o.map, seed: o.seed, rules: CLIENT_RULES, weapons: WEAPONS, pickups: PICKUPS },
    { movement: o.movement },
  );
  const teleporter = installTeleporter(world.mover);
  const ground: GroundProbe = (from, maxDrop) =>
    world.physics.raycast(from, { x: 0, y: -1, z: 0 }, maxDrop, { mask: HitMask.World })?.point ??
    null;
  const list: PlaceList = o.places ?? ((m, g) => allPlaces(m, g, o.routes));
  return { world, teleporter, ground, places: list(o.map, ground) };
}
