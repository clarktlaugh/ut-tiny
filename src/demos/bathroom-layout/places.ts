/**
 * The Bathroom layout demo's Go-to list (P125): the map's six named cameras,
 * grounded, then the start of every §7.4 route and hazard in `routes.ts`,
 * plus two spots the routes do not start from.
 */
import { BATHROOM_LANDMARKS as L } from '../../maps/bathroom';
import { allPlaces, type Place, type PlaceList } from '../layout/places';
import { FACE_NEG_X, FACE_POS_Z } from '../layout/routes';
import { ROUTES } from './routes';

const SPOTS: readonly Place[] = [
  {
    id: 'spot:tubFloor',
    group: 'spot',
    label: 'Tub floor, facing the deep end',
    hint: 'The sunken arena: the Super Shield is ahead by the drain. The water goes down and the deep half of the floor pulls toward the hole from 30 s to 40 s of every minute; this spot is just outside the pull.',
    pose: { position: { x: -18, y: 8, z: -26 }, yaw: FACE_NEG_X, pitch: 0 },
  },
  {
    id: 'spot:tank',
    group: 'spot',
    label: 'Toilet tank top',
    hint: 'The Redeemer ledge, 30 m up behind the raised lid, looking out over the bowl; the paper roll is the way up and down.',
    pose: { position: L.tank!, yaw: FACE_POS_Z, pitch: -0.2 },
  },
];

export const PLACES: PlaceList = (map, ground) => allPlaces(map, ground, ROUTES, SPOTS);
