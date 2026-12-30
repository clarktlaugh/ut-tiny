import { describe, expect, it } from 'vitest';
import { BATHROOM } from '../../maps/bathroom';
import { cameraPlaces, routePlaces } from '../layout/places';
import { PLACES } from './places';
import { ROUTES } from './routes';

describe('bathroom layout places', () => {
  it('lists every named camera, route, hazard and spot once with unique ids', () => {
    const places = PLACES(BATHROOM, (from) => ({ ...from, y: 0 }));
    expect(places.length).toBe(BATHROOM.cameras.length + ROUTES.length + 2);
    expect(new Set(places.map((p) => p.id)).size).toBe(places.length);
    expect(cameraPlaces(BATHROOM, (from) => from).map((p) => p.label)).toContain('Overview');
    for (const p of routePlaces(ROUTES)) {
      expect(p.id).toMatch(/^(route|hazard):[A-Z]\d+b?$/);
      expect(p.hint.trim()).not.toBe('');
      expect(p.label).toContain(p.id.split(':')[1]!);
    }
  });
});
