/**
 * Demo D6b, Kitchen layout (P108; docs/DESIGN.md §7.8, §18.8), built as
 * `/demos/kitchen-layout.html`: the layout demo module (`src/demos/layout/`,
 * P99) on the grey-box Kitchen, with the §7.8 routes and hazards in
 * `routes.ts` and the Go-to list in `places.ts`. Query parameters and keys
 * are the module's (`at=`, `bots=`, `skill=`, `markers=1`; G, T, B).
 */
import { KITCHEN } from '../../maps/kitchen';
import { mountLayoutDemo } from '../layout';
import { PLACES } from './places';
import { ROUTES } from './routes';

void mountLayoutDemo({
  slug: 'kitchen-layout',
  map: KITCHEN,
  places: PLACES,
  routes: ROUTES,
  seed: 108,
});
