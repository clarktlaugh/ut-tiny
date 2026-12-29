/**
 * The art tour module (P99): one call builds a map's art demo, the second of
 * the two per-map demos of M6 (docs/DESIGN.md §18.8 "M6: per map: layout
 * demo, then art demo"). The laundry art tour (`src/demos/laundry-art-tour/`)
 * is the worked example.
 *
 * A new map needs two small files and a page:
 *
 * 1. `src/demos/<map>-art-tour/stops.ts`: `CAMERA_CAPTIONS: CameraCaptions`
 *    (a title and a one-line caption for each of the map's named cameras;
 *    the tour visits them in `MapDef.cameras` order) and
 *    `CLOSE_UPS: readonly TourStop[]` (each a URL-safe name, a title, a
 *    caption and a pose, usually `lookAtPose(eye, target)`). Add a
 *    `stops.test.ts` that checks every eye is inside the map (copy the
 *    laundry one).
 * 2. `main.ts` (a few lines):
 *
 *    ```ts
 *    import { MY_MAP } from '../../maps/my-map';
 *    import { mountArtTour } from '../art-tour';
 *    import { CAMERA_CAPTIONS, CLOSE_UPS } from './stops';
 *    void mountArtTour({ slug: 'my-map-art-tour', map: MY_MAP, stops: CAMERA_CAPTIONS, closeups: CLOSE_UPS });
 *    ```
 *
 * 3. `demos/<slug>.html` (copy `demos/laundry-art-tour.html`, change the title
 *    and the script path) and an entry in `src/demos/registry.ts`.
 *
 * The page then has Next / Back, Free walk, Macro, Options, `?camera=` and
 * `?tour=` freezes with `data-ready` after the art loads, and `window.__tour`,
 * so `node scripts/screenshot.ts --demo <slug>` writes one PNG per stop.
 */
export { mountArtTour, type ArtTourDemo, type ArtTourOptions } from './mount';
export {
  MACRO_DISTANCE,
  tourStops,
  type CameraCaptions,
  type StopGroup,
  type TourStop,
} from './stops';
