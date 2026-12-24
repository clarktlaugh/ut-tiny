import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { cameraPlaces, routePlaces } from '../layout/places';
import { PLACES } from './places';
import { ROUTES } from './routes';

describe('laundry walkabout places', () => {
  it('lists every named camera, route and hazard once with unique ids', () => {
    const places = PLACES(LAUNDRY_ROOM, (from) => ({ ...from, y: 0 }));
    expect(places.length).toBe(LAUNDRY_ROOM.cameras.length + ROUTES.length);
    expect(new Set(places.map((p) => p.id)).size).toBe(places.length);
    expect(cameraPlaces(LAUNDRY_ROOM, (from) => from).map((p) => p.label)).toContain('Overview');
    for (const p of routePlaces(ROUTES)) {
      expect(p.id).toMatch(/^(route|hazard):[A-Z]\d+b?$/);
      expect(p.hint.trim()).not.toBe('');
      expect(p.label).toContain(p.id.split(':')[1]!);
    }
  });
});
