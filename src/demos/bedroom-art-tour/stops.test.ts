import { describe, expect, it } from 'vitest';
import { KIDS_BEDROOM } from '../../maps/kids-bedroom';
import { MACRO_DISTANCE, findStopIndex, tourStops } from '../art-tour/stops';
import { CAMERA_CAPTIONS, CLOSE_UPS } from './stops';

const ROOM = { hx: 70, hz: 60, height: 96 };

describe("kid's bedroom tour stops", () => {
  const stops = tourStops(KIDS_BEDROOM, CAMERA_CAPTIONS, CLOSE_UPS);

  it('starts with the six map cameras in map order, then the close-ups', () => {
    expect(stops.slice(0, KIDS_BEDROOM.cameras.length).map((s) => s.name)).toEqual(
      KIDS_BEDROOM.cameras.map((c) => c.name),
    );
    expect(stops.slice(KIDS_BEDROOM.cameras.length)).toEqual(CLOSE_UPS);
    expect(CLOSE_UPS).toHaveLength(7);
  });

  it('captions every map camera', () => {
    for (const cam of KIDS_BEDROOM.cameras) expect(CAMERA_CAPTIONS[cam.name]).toBeDefined();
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

  it('stands the laptop close-up 0.5 m off the screen face, over the laptop base', () => {
    const stop = CLOSE_UPS.find((s) => s.name === 'laptop-screen')!;
    const p = stop.pose.position;
    // `desk.bounds.json` laptopScreen: x 54.9..61.65, y 30.7..36.8, z -45.55..-36.45.
    const face = { x: 58.3, y: 30.72 + (58.3 - 54.9) * Math.tan((42 * Math.PI) / 180), z: -41 };
    const d = Math.hypot(p.x - face.x, p.y - face.y, p.z - face.z);
    expect(d).toBeCloseTo(MACRO_DISTANCE, 6);
    expect(p.x).toBeGreaterThan(54.9);
    expect(p.x).toBeLessThan(61.65);
    expect(p.y).toBeGreaterThan(face.y);
    expect(stop.pose.pitch).toBeLessThan(0);
  });

  it('finds stops by name, case-insensitively, and by index', () => {
    expect(findStopIndex(stops, 'chest')).toBe(2);
    expect(findStopIndex(stops, 'Blind-Bars')).toBe(11);
    expect(findStopIndex(stops, '0')).toBe(0);
    expect(findStopIndex(stops, String(stops.length - 1))).toBe(stops.length - 1);
    expect(findStopIndex(stops, String(stops.length))).toBe(-1);
    expect(findStopIndex(stops, 'nope')).toBe(-1);
    expect(findStopIndex(stops, null)).toBe(-1);
    expect(findStopIndex(stops, '')).toBe(-1);
  });
});
