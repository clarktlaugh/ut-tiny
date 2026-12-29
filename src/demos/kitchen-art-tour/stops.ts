/**
 * The Kitchen art tour's stops (P116, docs/DESIGN.md §18.8 "M6: per map:
 * layout demo, then art demo"): captions for the map's six named cameras
 * (P113's reference stills, `docs/art/kitchen/`) and the close-ups, each with
 * a one-line caption saying what to look for. Game meters (the map's scale is
 * 40, so 0.5 m here is 1.25 cm in the real room). The tour itself is the art
 * tour module's (`src/demos/art-tour/`, P99).
 */
import { lookAtPose } from '../../render/scene/debugCamera';
import type { Vec3 } from '../../sim/types';
import { macroPose, type CameraCaptions, type TourStop } from '../art-tour/stops';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** Captions for the map's named cameras (P113's reference stills), by camera name. */
export const CAMERA_CAPTIONS: CameraCaptions = {
  overview: {
    title: 'Overview',
    caption:
      'The whole room from the door corner: the counter run under the uppers with the window over the sink, the stove and its hood, the fridge with its door ajar, the table and chairs, the tiles with the spill and the dog bowl.',
  },
  sink: {
    title: 'Sink',
    caption:
      'Down into the sink from over the counter: the steel basin and its water, the gooseneck faucet, the drying rack up to the window sill, the cutting board and knife, the granite under the daylight from the window.',
  },
  stove: {
    title: 'Stove',
    caption:
      'The cooktop from the room side: four coils in their drip pans, the stock pot on its back ring with the lid leaned on the ramp, the knobs and the dish towel over the oven handle, the hood with its lamps above.',
  },
  fridge: {
    title: 'Fridge',
    caption:
      'The fridge from across the floor: the open door with its egg tray and bins, the cold-lit shelves inside, the magnets, the notepad and the drawing on the door, the cereal box on top beside the Redeemer.',
  },
  table: {
    title: 'Table',
    caption:
      'Across the floor to the table: the turned legs and the apron, the place mat on the top, the booster on the pushed-in chair, the tied cushion on the east chair, the fallen chair as a ramp up from the tiles.',
  },
  floor: {
    title: 'Floor',
    caption:
      'Tile level from the spill corner: the grout lines running away under the table, the juice and the paper towels, kibble round the dog bowl, the toe kicks and the counter fronts, crumbs at tile height.',
  },
};

/**
 * The juice spill: a 0.06 m film on the tiles (`floor_props.bounds.json`
 * `juice`, x 21..49.3, y 0.01..0.07, z 44.7..65.1). The macro stands 0.5 m
 * off a point west of the paper towels, a little tilted so the frame holds
 * some of the film's edge and the grout beyond it.
 */
const SPILL_POINT = v(26, 0.07, 56);
const SPILL_NORMAL = v(0.25, 1, 0.1);

/**
 * The close-ups, in tour order after the six cameras. Positions come from
 * `src/maps/kitchen.ts` and the prop sidecars
 * (`public/maps/kitchen/props/*.bounds.json`): the window (x −46..−14,
 * y 46..90) over the basin on the back wall with the sill at y 46, the basin
 * (x −42..−26, z −69..−47, water at y 34) and the rack (x −56..−44) beside
 * it, the cooktop at y 36 with the pot at (36, −52), the fresh-food room
 * behind the open door (x 52..80, z −70..−42), the table top at y 30
 * (x 0..48, z 8..40) with the fallen chair west of it, and the spill film at
 * tile level. `burners`, `fridge-inside` and `led-strips` are P113's extra
 * views (`EXTRA_LOOKS` in `rooms/kitchen_scene.py`), so their stills compare
 * one to one.
 */
export const CLOSE_UPS: readonly TourStop[] = [
  {
    name: 'counter-run',
    group: 'closeup',
    title: 'The counter run from the window',
    caption:
      'From the sill looking east along the backsplash: the board and knife, the fruit bowl, the cooktop and the pot, the toaster at the end, the LED channels under the uppers; granite speckle and tile grout should hold at this range.',
    pose: lookAtPose(v(-24, 49, -66), v(46, 38, -60)),
  },
  {
    name: 'sink-rack',
    group: 'closeup',
    title: 'Sink and drying rack',
    caption:
      'Over the counter edge looking west: the wire rack climbing to the sill, the drip tray, the basin’s brushed steel and the water standing in it, the sponge, the faucet’s chrome, the sun on the granite and the water marks round the basin.',
    pose: lookAtPose(v(-12, 44, -44), v(-48, 38, -60)),
  },
  {
    name: 'burners',
    group: 'closeup',
    title: 'Stovetop and pot',
    caption:
      'Along the back row of the cooktop at coil height: the two scheduled coils in their chrome pans with the scorch rings round them, the enamel top, the stock pot beyond with its steam gap, the lid on the ramp, the backguard clock.',
    pose: lookAtPose(v(10, 50, -60), v(36, 37, -64)),
  },
  {
    name: 'fridge-inside',
    group: 'closeup',
    title: 'Inside the fridge',
    caption:
      'From the fresh-food room out through the open door: the plastic liner and the glass shelf under the fridge lamp, the jug and the crispers, the egg tray and the bins on the door, the room’s warm light past the gasket.',
    pose: lookAtPose(v(72, 28, -64), v(46, 16, -10)),
  },
  {
    name: 'table-floor',
    group: 'closeup',
    title: 'The table from the floor',
    caption:
      'Tile level by the west counter looking up: the fallen chair’s slats and posts on their ramp, the turned legs and the apron, the top’s underside, the pushed-in chair and its booster, the chair cushion as the step down.',
    pose: lookAtPose(v(-26, 1.6, 54), v(18, 22, 22)),
  },
  {
    name: 'spill-macro',
    group: 'closeup',
    title: 'The spill at 0.5 m',
    caption:
      'Macro on the juice film at 0.5 m: the dried halo round the puddle, the pitted skin texture of the juice, the tile’s glaze and the grout line under it should all show; Detail off in Options shows the macro texture alone.',
    pose: macroPose(SPILL_POINT, SPILL_NORMAL),
  },
  {
    name: 'led-strips',
    group: 'closeup',
    title: 'Under-cabinet LEDs',
    caption:
      'The strips in their channels under the uppers west of the window: the warm-white wash down the tiled backsplash and across the granite, the light rail’s shadow line, the outlet covers, the rack’s wires catching the light.',
    pose: lookAtPose(v(-38, 46, -36), v(-66, 50, -69)),
  },
];
