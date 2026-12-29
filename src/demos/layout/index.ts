/**
 * The layout demo module (P99): one call builds a map's walkabout, the first
 * of the two per-map demos of M6 (docs/DESIGN.md §18.8 "M6: per map: layout
 * demo, then art demo"). The laundry walkabout (`src/demos/laundry-walkabout/`)
 * is the worked example.
 *
 * A new map needs four small files and a page:
 *
 * 1. `src/demos/<map>-walkabout/routes.ts`: `export const ROUTES: readonly RouteDef[]`,
 *    each route a start pose, a one-line how-to, a script of `routeDriver.ts`
 *    steps (`walkTo`, `runAndJump`, `dodge`, `waitLanding`, …) and what it must
 *    show (`RouteExpect`). Add a `routes.test.ts` that runs them with
 *    `createRouteRunner` and asserts `routeFailures(...)` is empty (copy the
 *    laundry one and change the kill-volume point).
 * 2. `places.ts`: `export const PLACES: PlaceList = (map, ground) =>
 *    allPlaces(map, ground, ROUTES, spots)`, with any extra `spot:` places.
 * 3. `main.ts` (a few lines):
 *
 *    ```ts
 *    import { MY_MAP } from '../../maps/my-map';
 *    import { mountLayoutDemo } from '../layout';
 *    import { PLACES } from './places';
 *    import { ROUTES } from './routes';
 *    void mountLayoutDemo({ slug: 'my-map-walkabout', map: MY_MAP, places: PLACES, routes: ROUTES });
 *    ```
 *
 * 4. `demos/<slug>.html` (copy `demos/laundry-walkabout.html`, change the title
 *    and the script path) and an entry in `src/demos/registry.ts`.
 *
 * The page then has Go to, Tuning (saved per slug), the readout, Bots (one to
 * three bots of any skill) and marker toggles, `?at=`, `?bots=`, `?skill=`,
 * `?markers=1`, and `window.__tour` for `scripts/screenshot.ts --demo <slug>`.
 */
export { mountLayoutDemo, type LayoutDemo, type LayoutDemoOptions } from './mount';
export { showStartError } from './startError';
export { allPlaces, cameraPlaces, routePlaces, type Place, type PlaceList } from './places';
export type { RouteDef, RouteExpect } from './routes';
