import { Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { PANNER_RAMP_SECONDS, rampPanner } from './threeBackend';

/** An AudioParam that records its scheduling calls. */
function fakeParam(value: number) {
  const calls: [string, number, number?][] = [];
  return {
    value,
    calls,
    cancelScheduledValues: (t: number) => void calls.push(['cancel', t]),
    setValueAtTime: (v: number, t: number) => void calls.push(['set', v, t]),
    linearRampToValueAtTime: (v: number, t: number) => void calls.push(['ramp', v, t]),
  };
}

describe('rampPanner (P161)', () => {
  it('ramps the panner from where it is to the new position over a short time', () => {
    const panner = { positionX: fakeParam(1), positionY: fakeParam(2), positionZ: fakeParam(3) };
    const obj = new Object3D();
    obj.position.set(10, 20, 30);
    obj.updateMatrixWorld(true);
    rampPanner(panner as unknown as PannerNode, 5, obj);
    expect(panner.positionX.calls).toEqual([
      ['cancel', 5],
      ['set', 1, 5],
      ['ramp', 10, 5 + PANNER_RAMP_SECONDS],
    ]);
    expect(panner.positionY.calls.at(-1)).toEqual(['ramp', 20, 5 + PANNER_RAMP_SECONDS]);
    expect(panner.positionZ.calls.at(-1)).toEqual(['ramp', 30, 5 + PANNER_RAMP_SECONDS]);
    expect(PANNER_RAMP_SECONDS).toBeLessThan(0.1);
  });
});
