/**
 * Demo D6c, Home Theater layout (P117; docs/DESIGN.md §7.2, §18.8), built as
 * `/demos/theater-layout.html`: the layout demo module (`src/demos/layout/`,
 * P99) on the grey-box Home Theater, with the §7.2 routes and hazards in
 * `routes.ts` and the Go-to list in `places.ts`. Query parameters and keys
 * are the module's (`at=`, `bots=`, `skill=`, `markers=1`; G, T, B).
 */
import { HOME_THEATER } from '../../maps/home-theater';
import { mountLayoutDemo } from '../layout';
import { PLACES } from './places';
import { ROUTES } from './routes';

void mountLayoutDemo({
  slug: 'theater-layout',
  map: HOME_THEATER,
  places: PLACES,
  routes: ROUTES,
  seed: 117,
});
