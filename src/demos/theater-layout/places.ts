/**
 * The Home Theater layout demo's Go-to list (P117): the map's six named
 * cameras, grounded, then the start of every §7.2 route and hazard in
 * `routes.ts`, plus two spots the routes do not start from.
 */
import { HOME_THEATER_LANDMARKS as L } from '../../maps/home-theater';
import { allPlaces, type Place, type PlaceList } from '../layout/places';
import { FACE_NEG_X, FACE_POS_Z } from '../layout/routes';
import { ROUTES } from './routes';

const SPOTS: readonly Place[] = [
  {
    id: 'spot:popcorn',
    group: 'spot',
    label: 'In the popcorn bowl',
    hint: 'The pit on the coffee table: the Super Shield on the popcorn, the kernel inside is the step out.',
    pose: { position: L.popcorn!, yaw: FACE_NEG_X, pitch: 0 },
  },
  {
    id: 'spot:bezel',
    group: 'spot',
    label: 'Top bezel of the screen',
    hint: 'The Redeemer ledge, 64 m up, looking back over the couch; the cable loops hang at each end.',
    pose: { position: L.bezel!, yaw: FACE_POS_Z, pitch: -0.25 },
  },
];

export const PLACES: PlaceList = (map, ground) => allPlaces(map, ground, ROUTES, SPOTS);
