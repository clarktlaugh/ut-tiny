import { describe, expect, it } from 'vitest';
import { KITCHEN } from '../../maps/kitchen';
import { MACRO_DISTANCE, findStopIndex, tourStops } from '../art-tour/stops';
import { CAMERA_CAPTIONS, CLOSE_UPS } from './stops';

const ROOM = { hx: 80, hz: 70, height: 104 };

describe('kitchen tour stops', () => {
  const stops = tourStops(KITCHEN, CAMERA_CAPTIONS, CLOSE_UPS);

  it('starts with the six map cameras in map order, then the close-ups', () => {
    expect(stops.slice(0, KITCHEN.cameras.length).map((s) => s.name)).toEqual(
      KITCHEN.cameras.map((c) => c.name),
    );
    expect(stops.slice(KITCHEN.cameras.length)).toEqual(CLOSE_UPS);
    expect(CLOSE_UPS).toHaveLength(7);
  });

  it('captions every map camera', () => {
    for (const cam of KITCHEN.cameras) expect(CAMERA_CAPTIONS[cam.name]).toBeDefined();
  });

  it('has unique URL-safe names and a one-line caption each', () => {
    const names = stops.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    for (const s of stops) {
      expect(s.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(s.title.trim()).not.toBe('');
      expect(s.caption).not.toContain('\n');
      expect(s.caption.length).toBeGreaterThan(20);
    }
  });

  it('keeps every eye inside the room', () => {
    for (const s of stops) {
      const p = s.pose.position;
      expect(Math.abs(p.x), s.name).toBeLessThan(ROOM.hx);
      expect(Math.abs(p.z), s.name).toBeLessThan(ROOM.hz);
      expect(p.y, s.name).toBeGreaterThan(0);
      expect(p.y, s.name).toBeLessThan(ROOM.height);
      expect(Number.isFinite(s.pose.yaw) && Number.isFinite(s.pose.pitch), s.name).toBe(true);
    }
  });

  it('stands the spill macro 0.5 m off the juice film, looking down at it', () => {
    const stop = CLOSE_UPS.find((s) => s.name === 'spill-macro')!;
    const p = stop.pose.position;
    // `floor_props.bounds.json` juice: x 21..49.3, y 0.01..0.07, z 44.7..65.09.
    const point = { x: 26, y: 0.07, z: 56 };
    const d = Math.hypot(p.x - point.x, p.y - point.y, p.z - point.z);
    expect(d).toBeCloseTo(MACRO_DISTANCE, 6);
    expect(p.x).toBeGreaterThan(21);
    expect(p.x).toBeLessThan(49.3);
    expect(p.z).toBeGreaterThan(44.7);
    expect(p.z).toBeLessThan(65);
    expect(p.y).toBeGreaterThan(point.y);
    expect(stop.pose.pitch).toBeLessThan(-1);
  });

  it("matches P113's extra views for the burners, the fridge and the strips", () => {
    const byName = Object.fromEntries(CLOSE_UPS.map((s) => [s.name, s.pose.position]));
    expect(byName['burners']).toEqual({ x: 10, y: 50, z: -60 });
    expect(byName['fridge-inside']).toEqual({ x: 72, y: 28, z: -64 });
    expect(byName['led-strips']).toEqual({ x: -38, y: 46, z: -36 });
  });

  it('finds stops by name, case-insensitively, and by index', () => {
    expect(findStopIndex(stops, 'stove')).toBe(2);
    expect(findStopIndex(stops, 'Spill-Macro')).toBe(11);
    expect(findStopIndex(stops, '0')).toBe(0);
    expect(findStopIndex(stops, String(stops.length - 1))).toBe(stops.length - 1);
    expect(findStopIndex(stops, String(stops.length))).toBe(-1);
    expect(findStopIndex(stops, 'nope')).toBe(-1);
    expect(findStopIndex(stops, null)).toBe(-1);
    expect(findStopIndex(stops, '')).toBe(-1);
  });
});
