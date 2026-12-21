import { describe, expect, it } from 'vitest';
import { LAUNDRY_LANDMARKS, LAUNDRY_ROOM } from '../maps/laundry-room';
import type { Vec3 } from '../sim/types';
import { ambiencePlugin } from '../client/plugins';
import {
  Ambience,
  AMBIENCE_POSITIONS,
  AMBIENCE_SOUNDS,
  ambienceLayers,
  type AmbienceAudio,
} from './ambience';
import type { LoopCue } from './audioSystem';
import type { SoundCue } from './eventSounds';
import { SOUNDS, SOUND_IDS, renderSound } from './sounds';
import { periodicRate, renderImpulse, renderLoop, SYNTH_PEAK } from './synth';

class FakeAudio implements AmbienceAudio {
  running = false;
  time = 0;
  readonly backend = { now: () => this.time };
  loops: { cue: LoopCue; stopped: number }[] = [];
  shots: SoundCue[] = [];
  reverbs: string[] = [];

  startLoop(cue: Readonly<LoopCue>) {
    if (!this.running) return null;
    const rec = { cue: { ...cue }, stopped: 0 };
    this.loops.push(rec);
    return { stop: () => void rec.stopped++ };
  }
  play(cue: Readonly<SoundCue>): boolean {
    this.shots.push({ ...cue });
    return this.running;
  }
  setReverb(key: string): boolean {
    this.reverbs.push(key);
    return key !== 'none';
  }
  get live(): number {
    return this.loops.filter((l) => l.stopped === 0).length;
  }
}

/** A fixed random sequence (cycled). */
const seq = (...xs: number[]) => {
  let i = 0;
  return () => xs[i++ % xs.length]!;
};

const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('loop selection', () => {
  it('plays the laundry room keys in order, each where the key implies a place', () => {
    const layers = ambienceLayers(LAUNDRY_ROOM.ambience, LAUNDRY_ROOM.name);
    expect(layers.map((l) => l.key)).toEqual(['dryer-tumble', 'washer-slosh', 'pipe-tick']);
    expect(layers.map((l) => l.def.sound)).toEqual([
      'ambDryerTumble',
      'ambWasherSlosh',
      'ambPipeTick',
    ]);
    expect(layers.map((l) => l.def.mode)).toEqual(['loop', 'loop', 'interval']);
    for (const l of layers) expect(l.position, l.key).toBeDefined();
  });

  it('skips unknown and repeated keys and plays unplaced keys non-positionally', () => {
    const layers = ambienceLayers(
      { loops: ['wind', 'washer-slosh', 'washer-slosh', 'pipe-tick'], reverb: 'none' },
      'kitchen',
    );
    expect(layers.map((l) => l.key)).toEqual(['washer-slosh', 'pipe-tick']);
    expect(layers.every((l) => l.position === undefined)).toBe(true);
    expect(ambienceLayers({ loops: ['toString'], reverb: 'none' }, 'toString')).toEqual([]);
  });

  it('every known key names a catalog sound; loops have loop recipes, intervals are 6–15 s', () => {
    for (const [key, def] of Object.entries(AMBIENCE_SOUNDS)) {
      expect(SOUND_IDS, key).toContain(def.sound);
      if (def.mode === 'loop')
        expect(SOUNDS[def.sound as keyof typeof SOUNDS].loop, key).toBeDefined();
    }
    expect(AMBIENCE_SOUNDS['pipe-tick']!.interval).toEqual([6, 15]);
  });
});

describe('position table', () => {
  const P = AMBIENCE_POSITIONS['laundry-room']!;

  it('puts the dryer at the dryer, the washer at the washer and the tick at the sink pipe', () => {
    const near = (key: string, landmark: string, within: number) => {
      const lm = LAUNDRY_LANDMARKS[landmark]!;
      expect(dist(P[key]!, lm), `${key} near ${landmark}`).toBeLessThan(within);
    };
    near('dryer-tumble', 'dryerTop', 20);
    near('washer-slosh', 'washerRim', 10);
    near('pipe-tick', 'sinkBasin', 25);
    // Each source is closer to its own landmark than to the others'.
    expect(dist(P['dryer-tumble']!, LAUNDRY_LANDMARKS.dryerTop!)).toBeLessThan(
      dist(P['dryer-tumble']!, LAUNDRY_LANDMARKS.washerRim!),
    );
    expect(dist(P['washer-slosh']!, LAUNDRY_LANDMARKS.washerRim!)).toBeLessThan(
      dist(P['washer-slosh']!, LAUNDRY_LANDMARKS.dryerTop!),
    );
    // Inside the room (floor to ceiling).
    for (const p of Object.values(P)) expect(p.y).toBeGreaterThan(0);
  });

  it('takes a custom table', () => {
    const layers = ambienceLayers(LAUNDRY_ROOM.ambience, 'x', {
      x: { 'pipe-tick': { x: 1, y: 2, z: 3 } },
    });
    expect(layers.find((l) => l.key === 'pipe-tick')!.position).toEqual({ x: 1, y: 2, z: 3 });
    expect(layers.find((l) => l.key === 'dryer-tumble')!.position).toBeUndefined();
  });
});

describe('Ambience', () => {
  it('sets the reverb at once and starts the loops on the music bus once the context runs', () => {
    const audio = new FakeAudio();
    const amb = new Ambience(audio, LAUNDRY_ROOM, { random: seq(0.5) });
    amb.start();
    expect(audio.reverbs).toEqual(['small-room']);
    expect(amb.started).toBe(true);
    expect(amb.playing).toBe(false);
    amb.update();
    expect(audio.loops).toHaveLength(0);

    audio.running = true;
    amb.update();
    expect(amb.playing).toBe(true);
    expect(audio.loops.map((l) => l.cue.sound)).toEqual(['ambDryerTumble', 'ambWasherSlosh']);
    for (const l of audio.loops) {
      expect(l.cue.bus).toBe('music');
      expect(l.cue.position).toBeDefined();
    }
    amb.update();
    expect(audio.loops).toHaveLength(2);
  });

  it('fires the pipe tick at random 6–15 s spacing on context time, positionally', () => {
    const audio = new FakeAudio();
    audio.running = true;
    const amb = new Ambience(audio, LAUNDRY_ROOM, { random: seq(0, 1, 0.5) });
    amb.start(); // first tick due at 0 + 6 (random 0)
    audio.time = 5.9;
    amb.update();
    expect(audio.shots).toHaveLength(0);
    audio.time = 6;
    amb.update();
    expect(audio.shots).toHaveLength(1);
    const tick = audio.shots[0]!;
    expect(tick.sound).toBe('ambPipeTick');
    expect(tick.bus).toBe('music');
    expect(tick.position).toEqual(AMBIENCE_POSITIONS['laundry-room']!['pipe-tick']);
    // Pitch used random 1 → +rateJitter; next spacing used 0.5 → 10.5 s.
    expect(tick.rate).toBeCloseTo(1 + SOUNDS.ambPipeTick.rateJitter);
    audio.time = 16.4;
    amb.update();
    expect(audio.shots).toHaveLength(1);
    audio.time = 16.5;
    amb.update();
    expect(audio.shots).toHaveLength(2);
  });

  it('keeps ticks within the interval over a long run', () => {
    const audio = new FakeAudio();
    audio.running = true;
    let s = 1;
    const amb = new Ambience(audio, LAUNDRY_ROOM, {
      random: () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646,
    });
    amb.start();
    const times: number[] = [];
    for (let t = 0; t <= 600; t += 1 / 30) {
      audio.time = t;
      const n = audio.shots.length;
      amb.update();
      if (audio.shots.length > n) times.push(t);
    }
    expect(times.length).toBeGreaterThan(600 / 15 - 2);
    expect(times.length).toBeLessThan(600 / 6 + 2);
    for (let i = 1; i < times.length; i++) {
      const gap = times[i]! - times[i - 1]!;
      expect(gap).toBeGreaterThanOrEqual(6 - 1e-6);
      expect(gap).toBeLessThanOrEqual(15 + 1 / 30 + 1e-6);
    }
  });

  it('start and stop are idempotent', () => {
    const audio = new FakeAudio();
    audio.running = true;
    const amb = new Ambience(audio, LAUNDRY_ROOM);
    amb.start();
    amb.start();
    amb.update();
    expect(audio.loops).toHaveLength(2);
    expect(audio.reverbs).toEqual(['small-room']);
    amb.stop();
    amb.stop();
    expect(audio.loops.every((l) => l.stopped === 1)).toBe(true);
    expect(audio.reverbs).toEqual(['small-room', 'none']);
    expect(amb.loopCount).toBe(0);
    // Updates while stopped do nothing.
    audio.time = 100;
    amb.update();
    expect(audio.loops).toHaveLength(2);
    expect(audio.shots).toHaveLength(0);
    // And it can start again.
    amb.start();
    expect(audio.live).toBe(2);
    expect(audio.loops).toHaveLength(4);
    amb.dispose();
    amb.dispose();
    expect(audio.live).toBe(0);
  });

  it('pauses with the context: no ticks while suspended, loops not restarted on resume', () => {
    const audio = new FakeAudio();
    audio.running = true;
    const amb = new Ambience(audio, LAUNDRY_ROOM, { random: seq(0) });
    amb.start();
    audio.running = false; // suspended; context time freezes too
    audio.time = 50;
    amb.update();
    expect(audio.shots).toHaveLength(0);
    audio.running = true;
    amb.update();
    expect(audio.loops).toHaveLength(2);
    expect(audio.shots).toHaveLength(1);
  });

  it('a map without ambience only sets the reverb', () => {
    const audio = new FakeAudio();
    audio.running = true;
    const amb = new Ambience(audio, { name: 'box', ambience: { loops: [], reverb: 'none' } });
    amb.start();
    amb.update();
    expect(audio.loops).toHaveLength(0);
    expect(audio.reverbs).toEqual(['none']);
  });
});

describe('ambiencePlugin', () => {
  it('starts on mount, updates every frame and stops on dispose', () => {
    const audio = new FakeAudio();
    const plugin = ambiencePlugin(audio, LAUNDRY_ROOM);
    expect(audio.reverbs).toEqual(['small-room']);
    audio.running = true;
    plugin.frame!({} as never);
    expect(audio.live).toBe(2);
    plugin.dispose!();
    expect(audio.live).toBe(0);
    expect(audio.reverbs.at(-1)).toBe('none');
  });

  it('is a no-op without audio', () => {
    expect(ambiencePlugin(null, LAUNDRY_ROOM)).toEqual({});
  });
});

describe('seamless loops', () => {
  /** Largest sample-to-sample step inside the buffer. */
  const maxStep = (s: Float32Array) => {
    let m = 0;
    for (let i = 1; i < s.length; i++) m = Math.max(m, Math.abs(s[i]! - s[i - 1]!));
    return m;
  };

  for (const id of ['ambDryerTumble', 'ambWasherSlosh'] as const) {
    it(`${id}: the last sample runs into the first like any other step`, () => {
      for (const rate of [8000, 44100, 48000]) {
        const s = renderSound(SOUNDS[id], rate, 11);
        expect(s.length).toBe(Math.round(SOUNDS[id].loop!.period * rate));
        const wrap = Math.abs(s[0]! - s[s.length - 1]!);
        expect(wrap, `${id} at ${rate}`).toBeLessThanOrEqual(maxStep(s));
        expect(wrap, `${id} at ${rate}`).toBeLessThan(0.15);
        let peak = 0;
        for (const x of s) peak = Math.max(peak, Math.abs(x));
        expect(peak).toBeCloseTo(SYNTH_PEAK, 5);
      }
    });
  }

  it('snaps tones and LFOs to whole cycles per period', () => {
    expect(periodicRate(0.33, 6)).toBeCloseTo(2 / 6);
    expect(periodicRate(0.01, 4)).toBeCloseTo(0.25);
    expect(periodicRate(0, 4)).toBe(0);
    // A pure tone at an off-grid frequency still loops without a jump.
    const s = renderLoop(
      { period: 1, layers: [{ wave: 'sine', freq: 100.37 }], crossfade: 0.001 },
      8000,
    );
    expect(Math.abs(s[0]! - s[s.length - 1]!)).toBeLessThanOrEqual(maxStep(s));
  });

  it('is deterministic per seed', () => {
    const r = SOUNDS.ambWasherSlosh.loop!;
    expect(renderLoop(r, 8000, 3)).toEqual(renderLoop(r, 8000, 3));
    expect(renderLoop(r, 8000, 3)).not.toEqual(renderLoop(r, 8000, 4));
  });

  it('keeps the bed quiet under the weapons', () => {
    for (const id of ['ambDryerTumble', 'ambWasherSlosh', 'ambPipeTick'] as const) {
      expect(SOUNDS[id].volume, id).toBeLessThanOrEqual(0.4);
      expect(SOUNDS[id].volume, id).toBeLessThan(SOUNDS.assaultFire.volume);
    }
  });
});

describe('reverb impulse', () => {
  it('decays by about 60 dB over the preset decay after the pre-delay', () => {
    const imp = renderImpulse({ decay: 0.6, preDelay: 0.01, damping: 4500 }, 8000, 5);
    expect(imp.left.length).toBe(80 + 4800);
    expect(imp.left.slice(0, 80).every((x) => x === 0)).toBe(true);
    const rms = (a: Float32Array, from: number, to: number) => {
      let e = 0;
      for (let i = from; i < to; i++) e += a[i]! * a[i]!;
      return Math.sqrt(e / (to - from));
    };
    const head = rms(imp.left, 80, 480);
    const tail = rms(imp.left, 4480, 4880);
    expect(tail / head).toBeLessThan(0.01);
    expect(imp.left).not.toEqual(imp.right);
  });
});
