/**
 * Teleport destinations for a layout demo (P31, shared by P99): the map's
 * named cameras, grounded (the pawn stands where the camera looks from, on
 * the first surface below the eye, facing the same way), the start of every
 * route and hazard of the map's `routes.ts`, and any extra `spot` a map's
 * `places.ts` adds.
 */
import type { MapDef, Pose, Vec3 } from '../../sim/types';
import type { RouteDef, RouteGroup } from './routes';

export type PlaceGroup = 'camera' | RouteGroup | 'spot';

export interface Place {
  /** `camera:overview`, `route:R1`, `hazard:H2`, `spot:attic`. */
  readonly id: string;
  readonly group: PlaceGroup;
  /** Short button text. */
  readonly label: string;
  /** One line under the label. */
  readonly hint: string;
  /** Feet on the surface, facing `yaw`/`pitch`. */
  readonly pose: Pose;
}

/** Ground point straight below `from` within `maxDrop` meters, or null when there is none. */
export type GroundProbe = (from: Readonly<Vec3>, maxDrop: number) => Vec3 | null;

/**
 * A map's Go-to list, built once the world exists (the ground probe needs
 * its physics). A map's `places.ts` exports one of these.
 */
export type PlaceList = (map: MapDef, ground: GroundProbe) => Place[];

/** How far below a camera eye the ground is searched for. */
export const CAMERA_GROUND_SEARCH = 200;

/** A camera's pose with the eye brought down to the ground below it. */
export function groundedCameraPose(camera: Readonly<Pose>, ground: GroundProbe): Pose {
  const feet = ground(camera.position, CAMERA_GROUND_SEARCH) ?? camera.position;
  return { position: { ...feet }, yaw: camera.yaw, pitch: camera.pitch };
}

export function cameraPlaces(map: MapDef, ground: GroundProbe): Place[] {
  return map.cameras.map((cam) => ({
    id: `camera:${cam.name}`,
    group: 'camera',
    label: cam.name.charAt(0).toUpperCase() + cam.name.slice(1),
    hint: 'Stand where this camera looks from.',
    pose: groundedCameraPose(cam.pose, ground),
  }));
}

export function routePlaces(routes: readonly RouteDef[]): Place[] {
  return routes.map((route) => ({
    id: `${route.group}:${route.id}`,
    group: route.group,
    label: `${route.id} · ${route.title}`,
    hint: route.howTo,
    pose: route.start,
  }));
}

/** Every destination, cameras first, then routes, then hazards (the button order is by group). */
export function allPlaces(
  map: MapDef,
  ground: GroundProbe,
  routes: readonly RouteDef[],
  spots: readonly Place[] = [],
): Place[] {
  return [...cameraPlaces(map, ground), ...routePlaces(routes), ...spots];
}

/** A place by id or by the part after the colon (`R4`, `shelf`), case-insensitively. */
export function findPlace(places: readonly Place[], query: string): Place | undefined {
  const q = query.trim().toLowerCase();
  return (
    places.find((p) => p.id.toLowerCase() === q) ??
    places.find((p) => p.id.slice(p.id.indexOf(':') + 1).toLowerCase() === q)
  );
}

export function groupLabel(group: PlaceGroup): string {
  switch (group) {
    case 'camera':
      return 'Views';
    case 'route':
      return 'Routes (§7.1)';
    case 'hazard':
      return 'Hazards';
    case 'spot':
      return 'Spots';
  }
}
