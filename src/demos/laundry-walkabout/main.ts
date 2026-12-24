/**
 * Demo D1, Laundry walkabout (P31; docs/DESIGN.md §4, §7.1, §18.8), built
 * as `/demos/laundry-walkabout.html`: the layout demo module
 * (`src/demos/layout/`, P99) on the grey-box laundry room, with the §7.1
 * routes and hazards in `routes.ts` and the Go-to list in `places.ts`.
 * Query parameters and keys are the module's (`at=`, `bots=`, `skill=`,
 * `markers=1`; G, T, B); `window.__walkabout` is the running demo.
 */
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { mountLayoutDemo } from '../layout';
import { PLACES } from './places';
import { ROUTES } from './routes';

void mountLayoutDemo({
  slug: 'laundry-walkabout',
  map: LAUNDRY_ROOM,
  places: PLACES,
  routes: ROUTES,
  seed: 31,
});
