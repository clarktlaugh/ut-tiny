/**
 * Art tour stops (P76, shared by P99; docs/DESIGN.md §18.8): a map's named
 * cameras, in `MapDef.cameras` order, each with the caption its `stops.ts`
 * gives, followed by the close-ups that file defines. Pure data and
 * geometry in game meters, so a map's test can check every stop sits inside
 * the room and the macro pose really stands `MACRO_DISTANCE` from the
 * surface.
 */
import { lookAtPose } from '../../render/scene/debugCamera';
import type { MapDef, Pose, Vec3 } from '../../sim/types';

/** The §15 acceptance distance: Macro mode locks the camera this far from the surface. */
export const MACRO_DISTANCE = 0.5;

export type StopGroup = 'camera' | 'closeup';

export interface TourStop {
  /** URL name (`?camera=<name>`): lowercase, digits, dashes. */
  readonly name: string;
  readonly group: StopGroup;
  /** Short title for the caption bar. */
  readonly title: string;
  /** One line: what to look for here. */
  readonly caption: string;
  readonly pose: Pose;
}

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** Title and caption for each of a map's named cameras, by camera name. */
export type CameraCaptions = Readonly<Record<string, { title: string; caption: string }>>;

/** Every stop: the map's cameras in their order, then the close-ups. */
export function tourStops(
  map: Pick<MapDef, 'cameras'>,
  captions: CameraCaptions = {},
  closeups: readonly TourStop[] = [],
): TourStop[] {
  const cameras = map.cameras.map((cam): TourStop => {
    const text = captions[cam.name] ?? {
      title: cam.name,
      caption: `The ${cam.name} camera.`,
    };
    return {
      name: cam.name,
      group: 'camera',
      title: text.title,
      caption: text.caption,
      pose: { position: { ...cam.pose.position }, yaw: cam.pose.yaw, pitch: cam.pose.pitch },
    };
  });
  return [...cameras, ...closeups];
}

/** Index of a stop named `query` (case-insensitive) or at index `query`; −1 when neither. */
export function findStopIndex(
  stops: readonly TourStop[],
  query: string | null | undefined,
): number {
  if (query === null || query === undefined) return -1;
  const q = query.trim().toLowerCase();
  if (!q) return -1;
  const named = stops.findIndex((s) => s.name.toLowerCase() === q);
  if (named >= 0) return named;
  if (/^\d+$/.test(q)) {
    const i = Number(q);
    return i < stops.length ? i : -1;
  }
  return -1;
}

/** `i` wrapped into the stop list. */
export function wrapIndex(i: number, count: number): number {
  if (count <= 0) return 0;
  return ((i % count) + count) % count;
}

/**
 * The macro pose for a surface hit: `MACRO_DISTANCE` out along the surface
 * normal from `point`, looking straight back at it. A degenerate normal is
 * treated as facing the viewer at `from`.
 */
export function macroPose(
  point: Readonly<Vec3>,
  normal: Readonly<Vec3>,
  from?: Readonly<Vec3>,
): Pose {
  let n = { ...normal };
  let len = Math.hypot(n.x, n.y, n.z);
  if (!(len > 1e-6) && from) {
    n = { x: from.x - point.x, y: from.y - point.y, z: from.z - point.z };
    len = Math.hypot(n.x, n.y, n.z);
  }
  if (!(len > 1e-6)) {
    n = { x: 0, y: 0, z: 1 };
    len = 1;
  }
  const eye = v(
    point.x + (n.x / len) * MACRO_DISTANCE,
    point.y + (n.y / len) * MACRO_DISTANCE,
    point.z + (n.z / len) * MACRO_DISTANCE,
  );
  return lookAtPose(eye, point);
}
