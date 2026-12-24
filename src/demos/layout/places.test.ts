import { describe, expect, it } from 'vitest';
import type { MapDef } from '../../sim/types';
import { allPlaces, findPlace, groundedCameraPose, groupLabel, type Place } from './places';
import type { RouteDef } from './routes';

describe('layout places', () => {
  it('grounds a camera eye on the surface below it, keeping its view', () => {
    const cam = { position: { x: 1, y: 50, z: 2 }, yaw: 0.3, pitch: -0.4 };
    const grounded = groundedCameraPose(cam, (from, maxDrop) => {
      expect(from).toEqual(cam.position);
      expect(maxDrop).toBeGreaterThan(96);
      return { x: from.x, y: 7, z: from.z };
    });
    expect(grounded).toEqual({ position: { x: 1, y: 7, z: 2 }, yaw: 0.3, pitch: -0.4 });
    // No ground found: the eye itself.
    expect(groundedCameraPose(cam, () => null).position).toEqual(cam.position);
  });

  it('orders cameras, routes, then spots, and finds places by id or short name', () => {
    const pose = { position: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 };
    const map = { cameras: [{ name: 'shelf', pose }] } as unknown as MapDef;
    const route = {
      id: 'R4',
      group: 'route',
      title: 'Up',
      start: pose,
      howTo: 'Climb.',
      steps: [],
      expect: { alive: true },
    } satisfies RouteDef;
    const spot: Place = { id: 'spot:attic', group: 'spot', label: 'Attic', hint: 'Up.', pose };
    const places = allPlaces(map, () => null, [route], [spot]);
    expect(places.map((p) => p.id)).toEqual(['camera:shelf', 'route:R4', 'spot:attic']);
    expect(findPlace(places, 'r4')?.id).toBe('route:R4');
    expect(findPlace(places, 'camera:SHELF')?.id).toBe('camera:shelf');
    expect(findPlace(places, 'attic')?.id).toBe('spot:attic');
    expect(findPlace(places, 'nowhere')).toBeUndefined();
    expect(['Views', 'Routes (§7.1)', 'Hazards', 'Spots']).toEqual(
      (['camera', 'route', 'hazard', 'spot'] as const).map(groupLabel),
    );
  });
});
