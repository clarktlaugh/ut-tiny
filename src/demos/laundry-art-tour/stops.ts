/**
 * The art tour's stops (P76, docs/DESIGN.md §18.8 "Laundry art tour"): the
 * map's six named cameras, in `MapDef.cameras` order, followed by the
 * close-ups the demo defines, each with a one-line caption saying what to
 * look for. Pure data and geometry in game meters (the map's scale is 40,
 * so 0.5 m here is 1.25 cm in the real room), so the test can check every
 * stop sits inside the room and the macro pose really stands
 * `MACRO_DISTANCE` from the surface.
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

/** Captions for the map's named cameras (P69's reference stills), by camera name. */
export const CAMERA_CAPTIONS: Readonly<Record<string, { title: string; caption: string }>> = {
  overview: {
    title: 'Overview',
    caption:
      'The whole room from the top corner: one warm bulb overhead, a cool daylight slit on the shelf, the machines and the line below.',
  },
  machines: {
    title: 'Machines',
    caption:
      'Washer and dryer enamel from the floor: the hard bulb shadow on the floor and the towel on the washer, the panel markings, the hose behind.',
  },
  shelf: {
    title: 'Shelf',
    caption:
      'Along the shelf: the daylight band rakes the plank, the bottles throw long shadows, the sheets box and the brackets.',
  },
  table: {
    title: 'Table',
    caption:
      'The folding table and the basket from the sink side; the soft bounce under the table top, the weave of the basket.',
  },
  sink: {
    title: 'Sink',
    caption:
      'The utility sink: the porcelain tub, chrome faucet and the drain line; the sump below.',
  },
  hose: {
    title: 'Hose',
    caption:
      'Downhill inside the dryer hose: the ribbed foil, the torn gaps, the darkest stretch of the room.',
  },
};

/**
 * The close-ups, in tour order after the six cameras. Positions come from
 * the prop sidecars (`public/maps/laundry/props/*.bounds.json`) and the
 * shell script's window: the detergent bottle on the shelf at x −23..−17,
 * the dryer drum (door opening at z −20, lamp at the top of it), the hose
 * tunnel's rib gaps uphill from the mouth, the towel draped over the line at
 * x 12..28, the bulb at (0, 90, 0), and the window slit at x −18..30,
 * y 75..89 on the back wall.
 */
export const CLOSE_UPS: readonly TourStop[] = [
  {
    name: 'detergent-label',
    group: 'closeup',
    title: 'Detergent label',
    caption:
      'The Brisolux wordmark at 0.5 m: two letters fill the view, so the print edge, the paper grain and the plastic under it are the test. Back out with Free walk to read the whole label.',
    pose: lookAtPose(v(-19.6, 80.9, -42.5), v(-19.6, 80.9, -43)),
  },
  {
    name: 'dryer-drum',
    group: 'closeup',
    title: 'Dryer drum',
    caption:
      'Into the drum through the open door: the drum lamp, the baffles and the brushed steel; dim, but you can still see in.',
    pose: lookAtPose(v(48, 18, -16), v(48, 15, -38)),
  },
  {
    name: 'hose-gaps',
    group: 'closeup',
    title: 'Hose tunnel light gaps',
    caption:
      'Uphill inside the hose: light through the torn gaps between the ribs, the bare helix wire, the foil.',
    pose: lookAtPose(v(14, 5, -47), v(34, 24, -47)),
  },
  {
    name: 'towel-weave',
    group: 'closeup',
    title: 'Towel weave',
    caption:
      'The towel draped over the line, from 0.5 m above it: terry loops and the sheen at a grazing angle.',
    pose: lookAtPose(v(18, 61.55, 0.95), v(18, 61.2, 0.6)),
  },
  {
    name: 'bulb-shadow',
    group: 'closeup',
    title: 'Bulb and its shadow',
    caption:
      'From the table end: the bare bulb in its porcelain holder on the ceiling and the hard-edged shadows it throws from the shelf brackets and the line.',
    pose: lookAtPose(v(-26, 36, 34), v(4, 66, -10)),
  },
  {
    name: 'window-slit',
    group: 'closeup',
    title: 'Window slit',
    caption:
      'From the shelf: the hopper window should read as a frame, a sash and a sill with daylight behind it, and the cool band it throws on the plank and the bottles.',
    pose: lookAtPose(v(18, 75.5, -30), v(6, 82, -50)),
  },
];

/** Every stop: the map's cameras in their order, then the close-ups. */
export function tourStops(map: Pick<MapDef, 'cameras'>): TourStop[] {
  const cameras = map.cameras.map((cam): TourStop => {
    const text = CAMERA_CAPTIONS[cam.name] ?? {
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
  return [...cameras, ...CLOSE_UPS];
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
