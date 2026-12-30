/**
 * Demo D6d, Bathroom layout (P125; docs/DESIGN.md §7.4, §18.8), built as
 * `/demos/bathroom-layout.html`: the layout demo module (`src/demos/layout/`,
 * P99) on the grey-box Bathroom, with the §7.4 routes and hazards in
 * `routes.ts` and the Go-to list in `places.ts`. Query parameters and keys
 * are the module's (`at=`, `bots=`, `skill=`, `markers=1`; G, T, B).
 */
import { BATHROOM } from '../../maps/bathroom';
import { mountLayoutDemo } from '../layout';
import { PLACES } from './places';
import { ROUTES } from './routes';

void mountLayoutDemo({
  slug: 'bathroom-layout',
  map: BATHROOM,
  places: PLACES,
  routes: ROUTES,
  seed: 125,
});
