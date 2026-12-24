/**
 * The laundry art tour's stops (P76, docs/DESIGN.md §18.8 "Laundry art
 * tour"): captions for the map's six named cameras and the six close-ups,
 * each with a one-line caption saying what to look for. Game meters (the
 * map's scale is 40, so 0.5 m here is 1.25 cm in the real room). The tour
 * itself is the art tour module's (`src/demos/art-tour/`, P99).
 */
import { lookAtPose } from '../../render/scene/debugCamera';
import type { Vec3 } from '../../sim/types';
import type { CameraCaptions, TourStop } from '../art-tour/stops';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** Captions for the map's named cameras (P69's reference stills), by camera name. */
export const CAMERA_CAPTIONS: CameraCaptions = {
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
