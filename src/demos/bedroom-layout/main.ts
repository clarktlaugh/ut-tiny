/**
 * Demo D6a, Kid's Bedroom layout (P100; docs/DESIGN.md §7.5, §18.8), built as
 * `/demos/bedroom-layout.html`: the layout demo module (`src/demos/layout/`,
 * P99) on the grey-box Kid's Bedroom, with the §7.5 routes and hazards in
 * `routes.ts` and the Go-to list in `places.ts`. Query parameters and keys
 * are the module's (`at=`, `bots=`, `skill=`, `markers=1`; G, T, B).
 */
import { KIDS_BEDROOM } from '../../maps/kids-bedroom';
import { mountLayoutDemo } from '../layout';
import { PLACES } from './places';
import { ROUTES } from './routes';

void mountLayoutDemo({
  slug: 'bedroom-layout',
  map: KIDS_BEDROOM,
  places: PLACES,
  routes: ROUTES,
  seed: 100,
});
