/**
 * The Kitchen layout demo's Go-to list (P108): the map's six named cameras,
 * grounded, then the start of every §7.8 route and hazard in `routes.ts`,
 * plus two spots the routes do not start from.
 */
import { KITCHEN_LANDMARKS as L } from '../../maps/kitchen';
import { allPlaces, type Place, type PlaceList } from '../layout/places';
import { FACE_NEG_Z, FACE_POS_Z } from '../layout/routes';
import { ROUTES } from './routes';

const SPOTS: readonly Place[] = [
  {
    id: 'spot:fridge-floor',
    group: 'spot',
    label: 'Inside the fridge',
    hint: 'The cold-lit arena behind the open door: crisper drawers, the milk jug, a health pack.',
    pose: { position: L.fridgeFloor!, yaw: FACE_POS_Z, pitch: 0 },
  },
  {
    id: 'spot:sill',
    group: 'spot',
    label: 'Window sill',
    hint: 'The Sniper perch over the sink, 10 m above the counter.',
    pose: { position: L.sill!, yaw: FACE_NEG_Z + Math.PI, pitch: -0.2 },
  },
];

export const PLACES: PlaceList = (map, ground) => allPlaces(map, ground, ROUTES, SPOTS);
