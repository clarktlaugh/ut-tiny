/**
 * The laundry walkabout's Go-to list (P31): the map's six named cameras,
 * grounded, then the start of every §7.1 route and hazard in `routes.ts`.
 * The laundry room needs no extra spots.
 */
import { allPlaces, type PlaceList } from '../layout/places';
import { ROUTES } from './routes';

export const PLACES: PlaceList = (map, ground) => allPlaces(map, ground, ROUTES);
