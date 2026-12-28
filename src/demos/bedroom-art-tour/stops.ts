/**
 * The Kid's Bedroom art tour's stops (P107, docs/DESIGN.md §18.8 "M6: per
 * map: layout demo, then art demo"): captions for the map's six named cameras
 * (P104's reference stills, `docs/art/bedroom/`) and the close-ups, each with
 * a one-line caption saying what to look for. Game meters (the map's scale is
 * 40, so 0.5 m here is 1.25 cm in the real room). The tour itself is the art
 * tour module's (`src/demos/art-tour/`, P99).
 */
import { lookAtPose } from '../../render/scene/debugCamera';
import type { Vec3 } from '../../sim/types';
import { macroPose, type CameraCaptions, type TourStop } from '../art-tour/stops';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** Captions for the map's named cameras (P104's reference stills), by camera name. */
export const CAMERA_CAPTIONS: CameraCaptions = {
  overview: {
    title: 'Overview',
    caption:
      'The whole room from the door corner at dusk: the paper drum overhead, the window with its blinds, the bed, the toy chest, the shelf and the desk, the train on its loop round the rug.',
  },
  bed: {
    title: 'Bed',
    caption:
      'Across the duvet from the chest side: the fitted sheet and the rolled duvet over the folds, the pillow, the panelled headboard with its stickers, the night-light’s warm pool on the wall beyond.',
  },
  chest: {
    title: 'Toy chest',
    caption:
      'The toy chest from the rug: the block stair up its front, the worn paint on the rim, the stencilled lid against the wall, the crayon drawing beside it at knee height.',
  },
  bookshelf: {
    title: 'Bookshelf',
    caption:
      'Straight at the bookshelf: four laminate shelves, the row of hardbacks with the missing-book window, the picture books, the trophy on top, the toy block on the bottom shelf.',
  },
  desk: {
    title: 'Desk',
    caption:
      'The desk from the rug side: the birch top, the laptop with its lid leaned back and the screen glowing, the pencil cup, the balanced-arm lamp and the moving box behind.',
  },
  train: {
    title: 'Train',
    caption:
      'Floor level inside the loop: the wooden track pieces on the carpet, the engine and its two cars coming round, the rug’s pile, the crumbs and bricks at carpet height.',
  },
};

/**
 * The laptop screen: the lid leans back from its hinge at x 62, so the 42°
 * screen face rises toward +x (`desk.bounds.json` `laptopScreen`,
 * x 54.9..61.65, y 30.7..36.8). Its normal points up and toward the room.
 */
const SCREEN_ANGLE = (42 * Math.PI) / 180;
const SCREEN_POINT = v(58.3, 30.72 + (58.3 - 54.9) * Math.tan(SCREEN_ANGLE), -41);
const SCREEN_NORMAL = v(-Math.sin(SCREEN_ANGLE), Math.cos(SCREEN_ANGLE), 0);

/**
 * The close-ups, in tour order after the six cameras. Positions come from
 * `src/maps/kids-bedroom.ts`, the prop sidecars
 * (`public/maps/bedroom/props/*.bounds.json`) and P104's extra views
 * (`EXTRA_LOOKS` in `rooms/bedroom_scene.py`): the bed plateau at y 22 with
 * the window (x −14..26, y 36..76) on the back wall behind it, the crawl
 * space under the bed (y 0..8, dust bunnies at x −64..−37, z −43..3), the
 * missing-book window at x 44..47 on the second shelf, the train loop
 * (x −16..20, z −32..36), the sun footprint on the carpet between the chest
 * and the rug, and the night-light at (−70, 12, 30) on the left wall.
 */
export const CLOSE_UPS: readonly TourStop[] = [
  {
    name: 'bed-dusk',
    group: 'closeup',
    title: 'Bed plateau at dusk',
    caption:
      'From the duvet looking at the window: the cool dusk fill through the tilted blinds over the warm drum light, the duvet’s folds and the sheet’s weave in the foreground, the headboard stickers at the left.',
    pose: lookAtPose(v(-46, 27, 4), v(6, 48, -60)),
  },
  {
    name: 'under-bed',
    group: 'closeup',
    title: 'Under the bed',
    caption:
      'Into the crawl space from the room side: the black dust cover overhead, the turned legs, the dust bunnies and fluff on the carpet, the Super Shield glowing in the far corner; dim, but you can still see in.',
    pose: lookAtPose(v(-24, 5, 24), v(-64, 2, -50)),
  },
  {
    name: 'shelf-window',
    group: 'closeup',
    title: 'Bookshelf window',
    caption:
      'The missing book on the second shelf: the printed spines either side, the laminate shelf under them and the back panel through the gap; the spine strips should follow each rounded spine.',
    pose: lookAtPose(v(38, 31, -36), v(45.5, 28.5, -54)),
  },
  {
    name: 'laptop-screen',
    group: 'closeup',
    title: 'Laptop screen at 0.5 m',
    caption:
      'Macro on the screen face at 0.5 m: the emissive panel should show pixels or a grain, not a flat glow, and the bezel edge should stay sharp; back out with Free walk to see the whole lid.',
    pose: macroPose(SCREEN_POINT, SCREEN_NORMAL),
  },
  {
    name: 'train-passing',
    group: 'closeup',
    title: 'Train passing',
    caption:
      'Carpet level outside the loop’s corner, looking down the long straight: the engine’s livery, the boxcar and the flatcar as they pass, the grooved track and the curved corner pieces, the headlamp.',
    pose: lookAtPose(v(27, 3, 42), v(20, 1.2, -24)),
  },
  {
    name: 'blind-bars',
    group: 'closeup',
    title: 'Blind bars on the duvet and the carpet',
    caption:
      'The sun through the blinds across the duvet and down onto the carpet by the bed’s foot (the real-time sun, P160): the bars should be hard-edged and tilted with the slats, with the fabric and the carpet’s pile visible inside them, the cool fill in the shadow, and the crawl space under the bed left dark.',
    pose: lookAtPose(v(-12, 28, 36), v(-40, 10, -8)),
  },
  {
    name: 'night-light',
    group: 'closeup',
    title: 'Night-light',
    caption:
      'Over the duvet ramp to the socket on the left wall: the night-light’s small warm pool on the paint and the carpet, the outlet cover and the glowing housing, the dusk fill everywhere else.',
    pose: lookAtPose(v(-56, 26, 54), v(-70, 11, 30)),
  },
];
