import { describe, expect, it } from 'vitest';
import { MACRO_DISTANCE, macroPose, tourStops, wrapIndex } from './stops';
import { parseTourQuery, tourQueryString } from './query';

describe('art tour stops', () => {
  it('captions the cameras it knows and names the rest', () => {
    const pose = { position: { x: 0, y: 1, z: 0 }, yaw: 0, pitch: 0 };
    const map = {
      cameras: [
        { name: 'shelf', pose },
        { name: 'attic', pose },
      ],
    };
    const closeup = { name: 'c', group: 'closeup', title: 'C', caption: 'c', pose } as const;
    const stops = tourStops(map, { shelf: { title: 'Shelf', caption: 'Along it.' } }, [closeup]);
    expect(stops.map((s) => [s.name, s.title, s.group])).toEqual([
      ['shelf', 'Shelf', 'camera'],
      ['attic', 'attic', 'camera'],
      ['c', 'C', 'closeup'],
    ]);
    expect(stops[1]!.caption).toBe('The attic camera.');
    expect(stops[0]!.pose).not.toBe(pose);
  });

  it('wraps indexes', () => {
    expect(wrapIndex(-1, 12)).toBe(11);
    expect(wrapIndex(12, 12)).toBe(0);
    expect(wrapIndex(5, 12)).toBe(5);
    expect(wrapIndex(3, 0)).toBe(0);
  });

  it('places the macro camera MACRO_DISTANCE from the surface, looking at it', () => {
    const point = { x: 3, y: 2, z: -1 };
    const pose = macroPose(point, { x: 0, y: 0, z: 2 });
    const d = Math.hypot(
      pose.position.x - point.x,
      pose.position.y - point.y,
      pose.position.z - point.z,
    );
    expect(d).toBeCloseTo(MACRO_DISTANCE);
    expect(pose.position.z).toBeCloseTo(point.z + MACRO_DISTANCE);
    // Looking along −z: yaw 0, level.
    expect(pose.yaw).toBeCloseTo(0);
    expect(pose.pitch).toBeCloseTo(0);
    // A floor: the camera looks straight down.
    const floor = macroPose(point, { x: 0, y: 1, z: 0 });
    expect(floor.pitch).toBeCloseTo(-Math.PI / 2);
    // A degenerate normal faces the viewer.
    const back = macroPose(point, { x: 0, y: 0, z: 0 }, { x: 3, y: 2, z: 9 });
    expect(back.position.z).toBeCloseTo(point.z + MACRO_DISTANCE);
  });
});

describe('tour query', () => {
  it('reads the defaults from an empty query', () => {
    expect(parseTourQuery('')).toEqual({
      stop: null,
      art: true,
      quality: null,
      detail: true,
      ambience: true,
      markers: false,
      mode: 'tour',
      frozen: false,
    });
  });

  it('reads camera, tour, and the toggles', () => {
    const q = parseTourQuery('?tour=7&art=0&quality=low&detail=0&ambience=0&markers=1&mode=free');
    expect(q).toEqual({
      stop: '7',
      art: false,
      quality: 'low',
      detail: false,
      ambience: false,
      markers: true,
      mode: 'free',
      frozen: true,
    });
    expect(parseTourQuery('?camera=shelf&mode=junk').stop).toBe('shelf');
    expect(parseTourQuery('?camera=shelf&mode=junk').mode).toBe('tour');
    expect(parseTourQuery('?quality=ultra').quality).toBeNull();
  });

  it('writes a reload query that keeps foreign parameters and closes the card', () => {
    const s = tourQueryString(
      { stop: 'shelf', art: false, quality: 'high', detail: true, ambience: false, markers: true },
      '?perf=1&tour=3&art=1&card=1',
    );
    const p = new URLSearchParams(s);
    expect(p.get('camera')).toBe('shelf');
    expect(p.get('tour')).toBeNull();
    expect(p.get('art')).toBe('0');
    expect(p.get('quality')).toBe('high');
    expect(p.get('detail')).toBeNull();
    expect(p.get('ambience')).toBe('0');
    expect(p.get('markers')).toBe('1');
    expect(p.get('perf')).toBe('1');
    expect(p.get('card')).toBe('0');
    // Round trip.
    const back = parseTourQuery(s);
    expect(back.art).toBe(false);
    expect(back.ambience).toBe(false);
    expect(back.markers).toBe(true);
    expect(back.detail).toBe(true);
  });
});
