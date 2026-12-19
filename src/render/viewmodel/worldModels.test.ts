import { describe, expect, it } from 'vitest';
import { Box3, Mesh, Vector3 } from 'three';
import { WeaponIds } from '../../sim/types';
import {
  PICKUP_BOB,
  PICKUP_HOVER,
  WORLD_SIZES,
  WorldModelLibrary,
  pickupMotion,
} from './worldModels';

const size = (o: Parameters<Box3['setFromObject']>[0]): Vector3 =>
  new Box3().setFromObject(o, true).getSize(new Vector3());

describe('world models', () => {
  it('build a centered, culled pickup for every weapon from its view-model parts', () => {
    const lib = new WorldModelLibrary();
    for (const id of WeaponIds) {
      const g = lib.pickup(id);
      expect(g.name).toBe(`pickup:${id}`);
      g.updateMatrixWorld(true);
      const box = new Box3().setFromObject(g, true);
      const c = box.getCenter(new Vector3());
      expect(c.length(), id).toBeLessThan(1e-6);
      const s = box.getSize(new Vector3());
      // Readable at range, but no bigger than a crate.
      expect(Math.max(s.x, s.y, s.z), id).toBeGreaterThan(0.4);
      expect(Math.max(s.x, s.y, s.z), id).toBeLessThan(1.3);
      expect(g.getObjectByName('muzzle'), id).toBeUndefined();
      g.traverse((o) => {
        if (o instanceof Mesh) expect(o.frustumCulled, id).toBe(true);
      });
      // Each call is a new instance sharing geometry.
      const again = lib.pickup(id);
      expect(again).not.toBe(g);
    }
    lib.dispose();
  });

  it('show the disc on a translocator pickup and keep the link light off', () => {
    const lib = new WorldModelLibrary();
    const g = lib.pickup('teleporter');
    const disc: Mesh[] = [];
    const link: Mesh[] = [];
    g.traverse((o) => {
      if (o instanceof Mesh && o.name === 'part:disc') disc.push(o);
      if (o instanceof Mesh && o.name === 'part:link') link.push(o);
    });
    expect(disc.length).toBeGreaterThan(0);
    expect(disc.every((m) => m.visible)).toBe(true);
    expect(link.every((m) => !m.visible)).toBe(true);
    lib.dispose();
  });

  it('size the mine, disc and warhead to their specs', () => {
    const lib = new WorldModelLibrary();
    const mine = lib.object('mine');
    const m = size(mine);
    // Puck plus the prongs sticking out of its rim.
    expect(m.x).toBeGreaterThan(WORLD_SIZES.mineDiameter);
    expect(m.x).toBeLessThan(WORLD_SIZES.mineDiameter + 0.2);
    expect(m.y).toBeLessThan(0.2);
    expect(new Box3().setFromObject(mine, true).min.y).toBeGreaterThanOrEqual(-1e-6);

    const d = size(lib.object('disc'));
    expect(d.x).toBeCloseTo(WORLD_SIZES.discDiameter, 1);
    expect(d.y).toBeCloseTo(WORLD_SIZES.discThickness, 2);

    const warhead = lib.object('warhead');
    const w = size(warhead);
    expect(w.z).toBeGreaterThan(WORLD_SIZES.warheadLength * 0.9);
    expect(w.z).toBeLessThan(WORLD_SIZES.warheadLength * 1.1);
    // Nose forward (−Z).
    const nose = warhead.getObjectByName('nose')!;
    expect(nose.position.z).toBeLessThan(0);
    expect(lib.object('warhead')).not.toBe(warhead);
    lib.dispose();
  });

  it('spin and bob pickups deterministically', () => {
    const a = pickupMotion(0);
    expect(a.yaw).toBe(0);
    expect(a.y).toBeCloseTo(PICKUP_HOVER);
    for (let t = 0; t < 10; t += 0.37) {
      const p = pickupMotion(t, 1);
      expect(p.yaw).toBeGreaterThanOrEqual(0);
      expect(p.yaw).toBeLessThan(Math.PI * 2);
      expect(Math.abs(p.y - PICKUP_HOVER)).toBeLessThanOrEqual(PICKUP_BOB.amplitude + 1e-9);
      expect(pickupMotion(t, 1)).toEqual(p);
    }
    expect(pickupMotion(-1).yaw).toBeGreaterThanOrEqual(0);
  });
});
