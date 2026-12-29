import { describe, expect, it } from 'vitest';
import { KIDS_BEDROOM } from '../../maps/kids-bedroom';
import { cameraPlaces, routePlaces } from '../layout/places';
import { PLACES } from './places';
import { ROUTES } from './routes';

describe("kid's bedroom layout places", () => {
  it('lists every named camera, route, hazard and spot once with unique ids', () => {
    const places = PLACES(KIDS_BEDROOM, (from) => ({ ...from, y: 0 }));
    expect(places.length).toBe(KIDS_BEDROOM.cameras.length + ROUTES.length + 2);
    expect(new Set(places.map((p) => p.id)).size).toBe(places.length);
    expect(cameraPlaces(KIDS_BEDROOM, (from) => from).map((p) => p.label)).toContain('Overview');
    for (const p of routePlaces(ROUTES)) {
      expect(p.id).toMatch(/^(route|hazard):[A-Z]\d+b?$/);
      expect(p.hint.trim()).not.toBe('');
      expect(p.label).toContain(p.id.split(':')[1]!);
    }
  });
});
