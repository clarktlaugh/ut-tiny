/**
 * Kitchen art tour (P116; docs/DESIGN.md §13 M6, §18.8 "M6: per map: layout
 * demo, then art demo", §18.9), built as `/demos/kitchen-art-tour.html`: the
 * art tour module (`src/demos/art-tour/`, P99) on the realistic Kitchen
 * (P108–P115), through the map's six named cameras and the close-ups in
 * `stops.ts`. Query parameters and keys are the module's (`camera=`, `tour=`,
 * `art=0`, `detail=0`, `ambience=0`, `markers=1`, `mode=`; `[` `]` G M O).
 */
import { KITCHEN } from '../../maps/kitchen';
import { mountArtTour } from '../art-tour';
import { CAMERA_CAPTIONS, CLOSE_UPS } from './stops';

void mountArtTour({
  slug: 'kitchen-art-tour',
  map: KITCHEN,
  stops: CAMERA_CAPTIONS,
  closeups: CLOSE_UPS,
  seed: 116,
});
