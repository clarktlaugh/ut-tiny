import { describe, expect, it } from 'vitest';
import { incomingThreat } from './evade';
import { fakeProjectile } from './testing';

const me = { x: 0, y: 0.9, z: 0 };

describe('incomingThreat', () => {
  it('finds a rocket flying at the pawn and points away from its path', () => {
    const rocket = fakeProjectile(10, 2, { x: 1, y: 0.9, z: -20 }, { x: 0, y: 0, z: 27 });
    const t = incomingThreat(me, 1, [rocket]);
    expect(t).not.toBeNull();
    expect(t!.projectile).toBe(10);
    expect(t!.eta).toBeCloseTo(20 / 27, 3);
    expect(t!.miss).toBeCloseTo(1, 6);
    expect(t!.away.x).toBeCloseTo(-1, 6);
    expect(t!.away.z).toBeCloseTo(0, 6);
  });

  it('steps across the path for a dead-on shot', () => {
    const rocket = fakeProjectile(10, 2, { x: 0, y: 0.9, z: -20 }, { x: 0, y: 0, z: 27 });
    const t = incomingThreat(me, 1, [rocket]);
    expect(t).not.toBeNull();
    expect(Math.abs(t!.away.x)).toBeCloseTo(1, 6);
  });

  it('ignores its own, receding, far-off, slow or landed projectiles', () => {
    const mine = fakeProjectile(1, 1, { x: 0, y: 0.9, z: -20 }, { x: 0, y: 0, z: 27 });
    const away = fakeProjectile(2, 2, { x: 0, y: 0.9, z: -20 }, { x: 0, y: 0, z: -27 });
    const wide = fakeProjectile(3, 2, { x: 10, y: 0.9, z: -20 }, { x: 0, y: 0, z: 27 });
    const slow = fakeProjectile(4, 2, { x: 0, y: 0.9, z: -20 }, { x: 0, y: 0, z: 0.5 });
    const far = fakeProjectile(5, 2, { x: 0, y: 0.9, z: -100 }, { x: 0, y: 0, z: 27 });
    const landed = {
      ...fakeProjectile(6, 2, { x: 0, y: 0.9, z: -20 }, { x: 0, y: 0, z: 27 }),
      landed: true,
    };
    expect(incomingThreat(me, 1, [mine, away, wide, slow, far, landed])).toBeNull();
  });

  it('returns the soonest of several', () => {
    const near = fakeProjectile(1, 2, { x: 0, y: 0.9, z: -10 }, { x: 0, y: 0, z: 27 });
    const later = fakeProjectile(2, 2, { x: 0, y: 0.9, z: -30 }, { x: 0, y: 0, z: 27 });
    expect(incomingThreat(me, 1, [later, near])!.projectile).toBe(1);
  });
});
