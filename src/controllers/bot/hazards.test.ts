import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import type { JumpPadDef, MoverDef, Vec3, VolumeDef } from '../../sim/types';
import {
  detourAround,
  firstHit,
  hazardAt,
  isHazardVolume,
  mapHazards,
  moverHazards,
  padHazard,
  padHazards,
  segmentHits,
  volumeHazard,
  volumeHazards,
} from './hazards';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** A 3 × 3 m pad at the origin launching toward −z (like the laundry machine pads). */
const pad: JumpPadDef = { position: v(0, 0.5, 0), size: v(3, 1, 3), launch: v(0, 39, -8.8) };

describe('pad hazards', () => {
  const h = padHazard(pad, 0);

  it('expands the trigger by the capsule radius and a margin', () => {
    expect(h.minX).toBeCloseTo(-2.25);
    expect(h.maxZ).toBeCloseTo(2.25);
    expect(h.minY).toBeLessThan(0);
    expect(h.maxY).toBeGreaterThan(1);
  });

  it('puts the entry point just outside the box, opposite the launch direction', () => {
    expect(h.entries).toHaveLength(1);
    const e = h.entries[0]!;
    expect(e.x).toBeCloseTo(0);
    expect(e.z).toBeGreaterThan(h.maxZ);
    expect(e.z).toBeLessThan(h.maxZ + 1);
  });

  it('enters a vertical launch from either end of the long axis', () => {
    const tall = padHazard({ ...pad, size: v(1.6, 1, 3), launch: v(0, 30, 0) }, 1);
    expect(tall.entries).toHaveLength(2);
    for (const e of tall.entries) {
      expect(e.x).toBeCloseTo(0);
      expect(Math.abs(e.z)).toBeGreaterThan(tall.maxZ);
    }
  });

  it('detects segments through the box at pad height only', () => {
    expect(segmentHits(v(-5, 0, 0), v(5, 0, 0), h)).toBe(true);
    expect(segmentHits(v(-5, 0, 3), v(5, 0, 3), h)).toBe(false);
    expect(segmentHits(v(-5, 20, 0), v(5, 20, 0), h)).toBe(false);
    expect(segmentHits(v(0, 0, 0), v(0, 0, 0), h)).toBe(true);
  });

  it('walks around the box by a corner that keeps both legs clear', () => {
    const hazards = [h];
    const from = v(-6, 0, 0.5);
    const goal = v(6, 0, 0.5);
    const corner = detourAround(from, goal, firstHit(from, goal, hazards)!, hazards, () => true);
    expect(corner).not.toBeNull();
    expect(firstHit(from, corner!, hazards)).toBeNull();
    // The goal is behind the box, so the way round takes two corners along one side.
    expect(Math.abs(corner!.z) - h.maxZ).toBeGreaterThan(0);
    const second = detourAround(corner!, goal, h, hazards, () => true);
    expect(second).not.toBeNull();
    expect(firstHit(corner!, second!, hazards)).toBeNull();
    expect(firstHit(second!, goal, hazards)).toBeNull();
  });

  it('gives up when the goal is inside the box or no corner is on the mesh', () => {
    const hazards = [h];
    const from = v(-6, 0, 0);
    expect(detourAround(from, v(0, 0, 0), h, hazards, () => true)).toBeNull();
    expect(detourAround(from, v(6, 0, 0), h, hazards, () => false)).toBeNull();
  });
});

describe('mover hazards (P97)', () => {
  /** A 1 × 1 × 2 m train on a 20 m square loop round the origin, on the floor. */
  const train: MoverDef = {
    brush: { shape: 'box', position: v(-10, 0.5, -10), size: v(1, 1, 2), material: 't' },
    motion: {
      kind: 'path',
      waypoints: [v(-10, 0.5, -10), v(10, 0.5, -10), v(10, 0.5, 10), v(-10, 0.5, 10)],
      speed: 4,
      mode: 'loop',
    },
  };
  /** A fan blade 8 m long turning at 3 m. */
  const fan: MoverDef = {
    brush: { shape: 'box', position: v(4, 3, 0), size: v(8, 0.2, 0.6), material: 't' },
    motion: { kind: 'spin', pivot: v(0, 3, 0), axis: v(0, 1, 0), rate: 1 },
  };

  it('a path mover is a band per segment, so the loop does not cover the room it rings', () => {
    const hs = moverHazards([train]);
    expect(hs).toHaveLength(4);
    for (const h of hs) expect(h).toMatchObject({ pad: -1, mover: 0, entries: [] });
    expect(firstHit(v(0, 0, 0), v(0, 0, 0), hs)).toBeNull();
    // Crossing the track is crossing a band.
    expect(firstHit(v(0, 0, 0), v(0, 0, -15), hs)).not.toBeNull();
    // Above the train (a pawn's feet higher than its roof) is clear.
    expect(firstHit(v(0, 2, -15), v(0, 2, 0), hs)).toBeNull();
  });

  it('a spin mover is one band round its disc, at the heights a standing pawn meets it', () => {
    const [h] = moverHazards([fan]);
    expect(h?.maxX).toBeGreaterThan(8);
    expect(h?.minZ).toBeLessThan(-8);
    // Feet on the floor: head at 1.8 m, under the blade at 2.9 m.
    expect(firstHit(v(-9, 0, 0), v(9, 0, 0), [h!])).toBeNull();
    // Feet at 1.5 m (on a table): in the blade's way.
    expect(firstHit(v(-9, 1.5, 0), v(9, 1.5, 0), [h!])).not.toBeNull();
  });

  it('padHazards lists the pads first, then the mover bands', () => {
    const hs = padHazards({ jumpPads: [pad], movers: [fan] });
    expect(hs.map((h) => [h.pad, h.mover])).toEqual([
      [0, undefined],
      [-1, 0],
    ]);
    // No movers: just the pads, as before.
    expect(padHazards({ jumpPads: [pad] })).toHaveLength(1);
  });

  it('crosses a mover band with no way round instead of giving up', () => {
    const hs = moverHazards([train]);
    const crossing = hs[0]!;
    // Corners are off the mesh: no way round the band.
    const goal = v(0, 0, -15);
    expect(detourAround(v(0, 0, 0), goal, crossing, hs, () => false)).toEqual(goal);
    // A pad in the same spot is still refused.
    expect(
      detourAround(v(0, 0, 0), goal, { ...crossing, mover: undefined, pad: 3 }, hs, () => false),
    ).toBeNull();
  });
});

describe('volume hazards (P98)', () => {
  const box = { min: v(-1, 0, -3), max: v(1, 0.5, 3) };
  const burner: VolumeDef = {
    kind: 'damage',
    box,
    damagePerSecond: 20,
    schedule: { period: 4, active: 2 },
  };

  it('takes push volumes and scheduled damage and kill volumes, nothing else', () => {
    expect(isHazardVolume(burner)).toBe(true);
    expect(isHazardVolume({ kind: 'push', box, push: v(0, 30, 0) })).toBe(true);
    expect(isHazardVolume({ kind: 'kill', box, schedule: { period: 1, active: 0.5 } })).toBe(true);
    expect(isHazardVolume({ kind: 'damage', box, damagePerSecond: 10 })).toBe(false);
    expect(isHazardVolume({ kind: 'kill', box })).toBe(false);
    expect(isHazardVolume({ kind: 'water', box, schedule: { period: 1, active: 0.5 } })).toBe(
      false,
    );
    expect(isHazardVolume({ kind: 'slippery', box, frictionScale: 0.3 })).toBe(false);
  });

  it('grows the box by the capsule radius and reaches a capsule height below it', () => {
    const h = volumeHazard(burner, 3);
    expect(h).toMatchObject({ pad: -1, volume: 3, soft: true, entries: [] });
    expect(h.minX).toBeCloseTo(-1.4);
    expect(h.maxZ).toBeCloseTo(3.4);
    expect(h.maxY).toBeCloseTo(0.5);
    expect(h.minY).toBeCloseTo(-1.8);
  });

  it('is soft: firstHit and hazardAt see it only when asked', () => {
    const hazards = [volumeHazard(burner, 0)];
    expect(firstHit(v(-5, 0, 0), v(5, 0, 0), hazards)).toBeNull();
    expect(firstHit(v(-5, 0, 0), v(5, 0, 0), hazards, -1, true)).toBe(hazards[0]);
    expect(hazardAt(v(0, 0, 0), hazards)).toBeNull();
    // A pad exemption never exempts a volume hazard.
    expect(firstHit(v(-5, 0, 0), v(5, 0, 0), hazards, 0, true)).toBe(hazards[0]);
    // Hard pad hazards still count with soft ones included, and their exemption holds.
    const both = [padHazard(pad, 0), ...hazards];
    expect(firstHit(v(-5, 0.5, 0), v(5, 0.5, 0), both, 0, true)).toBe(hazards[0]);
    expect(firstHit(v(-5, 0.5, 0), v(5, 0.5, 0), both)).toBe(both[0]);
  });

  it('mapHazards lists pads then hazard volumes, and equals padHazards on the laundry room', () => {
    const map = {
      jumpPads: [pad],
      volumes: [
        { kind: 'water', box } as VolumeDef,
        burner,
        { kind: 'push', box, push: v(4, 0, 0) } as VolumeDef,
      ],
    };
    expect(mapHazards(map).map((h) => [h.pad, h.volume])).toEqual([
      [0, undefined],
      [-1, 1],
      [-1, 2],
    ]);
    expect(volumeHazards(map)).toHaveLength(2);
    expect(mapHazards({ jumpPads: [pad] })).toEqual(padHazards({ jumpPads: [pad] }));
    expect(mapHazards(LAUNDRY_ROOM)).toEqual(padHazards(LAUNDRY_ROOM));
  });
});
