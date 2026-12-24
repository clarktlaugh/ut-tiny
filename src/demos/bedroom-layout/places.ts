/**
 * The Kid's Bedroom layout demo's Go-to list (P100): the map's six named
 * cameras, grounded, then the start of every §7.5 route and hazard in
 * `routes.ts`, plus two spots the routes do not start from.
 */
import { KIDS_BEDROOM_LANDMARKS as L } from '../../maps/kids-bedroom';
import { allPlaces, type Place, type PlaceList } from '../layout/places';
import { FACE_NEG_Z, FACE_POS_X } from '../layout/routes';
import { ROUTES } from './routes';

const SPOTS: readonly Place[] = [
  {
    id: 'spot:shelf-window',
    group: 'spot',
    label: 'Bookshelf window',
    hint: 'The corridor behind the books on level 2; the missing book looks over the room.',
    pose: { position: L.shelfCorridor!, yaw: FACE_NEG_Z + Math.PI, pitch: 0 },
  },
  {
    id: 'spot:under-desk',
    group: 'spot',
    label: 'Under the desk',
    hint: 'The cave under the desk: mines and a health pack.',
    pose: { position: L.underDesk!, yaw: FACE_POS_X, pitch: 0 },
  },
];

export const PLACES: PlaceList = (map, ground) => allPlaces(map, ground, ROUTES, SPOTS);
