/**
 * Kid's Bedroom art tour (P107; docs/DESIGN.md §13 M6, §18.8 "M6: per map:
 * layout demo, then art demo", §18.9), built as `/demos/bedroom-art-tour.html`:
 * the art tour module (`src/demos/art-tour/`, P99) on the realistic Kid's
 * Bedroom (P100–P106), through the map's six named cameras and the close-ups
 * in `stops.ts`. Query parameters and keys are the module's (`camera=`,
 * `tour=`, `art=0`, `detail=0`, `ambience=0`, `markers=1`, `mode=`;
 * `[` `]` G M O).
 */
import { KIDS_BEDROOM } from '../../maps/kids-bedroom';
import { mountArtTour } from '../art-tour';
import { CAMERA_CAPTIONS, CLOSE_UPS } from './stops';

void mountArtTour({
  slug: 'bedroom-art-tour',
  map: KIDS_BEDROOM,
  stops: CAMERA_CAPTIONS,
  closeups: CLOSE_UPS,
  seed: 107,
});
