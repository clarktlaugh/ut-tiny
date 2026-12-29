/**
 * Demo D5, Laundry art tour (P76; docs/DESIGN.md §13 M5, §18.8, §18.9),
 * built as `/demos/laundry-art-tour.html`: the art tour module
 * (`src/demos/art-tour/`, P99) on the realistic laundry room, through the
 * map's six named cameras and the six close-ups in `stops.ts`. Query
 * parameters and keys are the module's (`camera=`, `tour=`, `art=0`,
 * `detail=0`, `ambience=0`, `markers=1`, `mode=`; `[` `]` G M O).
 */
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { mountArtTour } from '../art-tour';
import { CAMERA_CAPTIONS, CLOSE_UPS } from './stops';

void mountArtTour({
  slug: 'laundry-art-tour',
  map: LAUNDRY_ROOM,
  stops: CAMERA_CAPTIONS,
  closeups: CLOSE_UPS,
  seed: 76,
});
