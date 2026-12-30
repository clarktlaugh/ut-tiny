import { describe, expect, it } from 'vitest';
import { createWorld } from '../sim/world';
import { worldOptions } from '../sim/world/testing';
import { TICK_RATE } from '../sim/types';
import { HOME_THEATER, HOME_THEATER_LANDMARKS } from '../maps/home-theater';
import { KIDS_BEDROOM, KIDS_BEDROOM_LANDMARKS } from '../maps/kids-bedroom';
import { KITCHEN, KITCHEN_LANDMARKS } from '../maps/kitchen';
import { LAUNDRY_LANDMARKS, LAUNDRY_ROOM } from '../maps/laundry-room';
import type { Vec3 } from '../sim/types';
import { ambiencePlugin } from '../client/plugins';
import { reverbPreset } from './buses';
import {
  Ambience,
  AMBIENCE_POSITIONS,
  AMBIENCE_SOUNDS,
  ambienceLayers,
  moverIndex,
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
  loops: { cue: LoopCue; stopped: number; moves: Vec3[] }[] = [];
  shots: SoundCue[] = [];
  reverbs: string[] = [];

  startLoop(cue: Readonly<LoopCue>) {
    if (!this.running) return null;
    const rec = { cue: { ...cue }, stopped: 0, moves: [] as Vec3[] };
    this.loops.push(rec);
    return {
      stop: () => void rec.stopped++,
      setPosition: (p: Vec3) => void rec.moves.push({ ...p }),
    };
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

describe("Kid's Bedroom (P106)", () => {
  const P = AMBIENCE_POSITIONS['kids-bedroom']!;
  const B = KIDS_BEDROOM_LANDMARKS;

  it('plays the TV, the clock and the train as loops, each placed', () => {
    const layers = ambienceLayers(KIDS_BEDROOM.ambience, KIDS_BEDROOM.name);
    expect(layers.map((l) => l.key)).toEqual(['tv-through-wall', 'clock-tick', 'train-clatter']);
    expect(layers.map((l) => l.def.sound)).toEqual([
      'ambTvThroughWall',
      'ambClockTick',
      'ambTrainClatter',
    ]);
    expect(layers.every((l) => l.def.mode === 'loop')).toBe(true);
    for (const l of layers) expect(l.position, l.key).toEqual(P[l.key]);
  });

  it('puts the TV on the front wall by the door, the clock on the headboard, the train in its loop', () => {
    const tv = P['tv-through-wall']!;
    expect(tv.z).toBeGreaterThan(55); // the front wall is z = 60
    expect(tv.x).toBeGreaterThanOrEqual(24); // the door spans x 24..56
    expect(tv.x).toBeLessThanOrEqual(56);
    expect(dist(tv, B.doorFloor!)).toBeLessThan(35);
    const clock = P['clock-tick']!;
    expect(dist(clock, B.bedHead!)).toBeLessThan(10);
    expect(clock.y).toBeGreaterThan(B.bedHead!.y);
    // The train source sits at the cars' height at the centre of the track loop
    // (x −16..20, z −32..36), so every stretch of track is equally far.
    const train = P['train-clatter']!;
    expect(train.x).toBeCloseTo((-16 + 20) / 2);
    expect(train.z).toBeCloseTo((-32 + 36) / 2);
    expect(train.y).toBeCloseTo(B.trainRoof!.y);
    for (const p of Object.values(P)) {
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(96);
      expect(Math.abs(p.x)).toBeLessThanOrEqual(70);
      expect(Math.abs(p.z)).toBeLessThanOrEqual(60);
    }
  });

  it('starts three positioned loops on the music bus under the medium-room reverb', () => {
    const audio = new FakeAudio();
    audio.running = true;
    const amb = new Ambience(audio, KIDS_BEDROOM);
    amb.start();
    expect(audio.reverbs).toEqual(['medium-room']);
    expect(audio.loops.map((l) => l.cue.sound)).toEqual([
      'ambTvThroughWall',
      'ambClockTick',
      'ambTrainClatter',
    ]);
    for (const l of audio.loops) {
      expect(l.cue.bus).toBe('music');
      expect(l.cue.position).toBeDefined();
    }
    expect(audio.shots).toHaveLength(0);
    amb.stop();
    expect(audio.live).toBe(0);
  });

  it('medium-room is a real preset: later, shorter, darker and drier than small-room', () => {
    const m = reverbPreset('medium-room')!;
    const s = reverbPreset('small-room')!;
    expect(m).not.toBeNull();
    expect(m.preDelay).toBeGreaterThan(s.preDelay);
    expect(m.decay).toBeLessThan(s.decay);
    expect(m.damping).toBeLessThan(s.damping);
    expect(m.wet).toBeLessThan(s.wet);
  });

  it('the clock ticks twice per 2 s period, at 0.5 s and 1.5 s, silent between', () => {
    const rate = 8000;
    const s = renderSound(SOUNDS.ambClockTick, rate, 11);
    const rms = (from: number, to: number) => {
      let e = 0;
      for (let i = Math.round(from * rate); i < Math.round(to * rate); i++) e += s[i]! * s[i]!;
      return Math.sqrt(e / ((to - from) * rate));
    };
    const tick = rms(0.45, 0.55);
    const tock = rms(1.45, 1.55);
    const gap = Math.max(rms(0.7, 1.3), rms(1.7, 2), rms(0, 0.3));
    expect(tick).toBeGreaterThan(20 * gap);
    expect(tock).toBeGreaterThan(20 * gap);
  });

  it('the train clacks three times a second', () => {
    const rate = 8000;
    const s = renderSound(SOUNDS.ambTrainClatter, rate, 11);
    // Envelope in 10 ms windows; count windows that rise above twice the median.
    const win = rate / 100;
    const env: number[] = [];
    for (let i = 0; i + win <= s.length; i += win) {
      let e = 0;
      for (let j = i; j < i + win; j++) e += s[j]! * s[j]!;
      env.push(Math.sqrt(e / win));
    }
    const median = [...env].sort((a, b) => a - b)[env.length >> 1]!;
    let rises = 0;
    for (let i = 1; i < env.length; i++)
      if (env[i]! > 1.6 * median && env[i - 1]! <= 1.6 * median) rises++;
    // 12 joints in 4 s, each a clack pair 40 ms apart (one or two rises each).
    expect(rises).toBeGreaterThanOrEqual(12);
    expect(rises).toBeLessThanOrEqual(24);
  });
});

describe('Kitchen (P115)', () => {
  const P = AMBIENCE_POSITIONS['kitchen']!;
  const K = KITCHEN_LANDMARKS;
  const rate = 8000;
  /** RMS over [from, to) seconds. */
  const rms = (s: Float32Array, from: number, to: number) => {
    let e = 0;
    const a = Math.round(from * rate);
    const b = Math.round(to * rate);
    for (let i = a; i < b; i++) e += s[i]! * s[i]!;
    return Math.sqrt(e / (b - a));
  };

  it('plays the fridge, the hood fan and the drip as loops, each placed', () => {
    const layers = ambienceLayers(KITCHEN.ambience, KITCHEN.name);
    expect(layers.map((l) => l.key)).toEqual(['fridge-hum', 'range-hood-fan', 'faucet-drip']);
    expect(layers.map((l) => l.def.sound)).toEqual([
      'ambFridgeHum',
      'ambRangeHoodFan',
      'ambFaucetDrip',
    ]);
    expect(layers.every((l) => l.def.mode === 'loop')).toBe(true);
    for (const l of layers) {
      expect(l.position, l.key).toEqual(P[l.key]);
      expect(l.def.mover, l.key).toBeUndefined();
    }
  });

  it('puts the hum low in the fridge, the fan in the hood, the drip at the water in the sink', () => {
    const fridge = P['fridge-hum']!;
    // The fridge cabinet spans x 52..80, z −70..−42, up to 72 m.
    expect(fridge.x).toBeGreaterThan(52);
    expect(fridge.x).toBeLessThan(80);
    expect(fridge.z).toBeGreaterThan(-70);
    expect(fridge.z).toBeLessThan(-42);
    expect(fridge.y).toBeLessThan(12);
    const fan = P['range-hood-fan']!;
    // The hood box: y 60..72, over the stove, against the back wall.
    expect(fan.y).toBeGreaterThan(60);
    expect(fan.y).toBeLessThan(K.hood!.y);
    expect(Math.hypot(fan.x - K.hood!.x, fan.z - K.hood!.z)).toBeLessThan(1e-9);
    const drip = P['faucet-drip']!;
    // The basin: x −42..−26, z −69..−47, its floor at 28 m, the water to 34 m.
    expect(drip.x).toBeGreaterThan(-42);
    expect(drip.x).toBeLessThan(-26);
    expect(drip.z).toBeGreaterThan(-69);
    expect(drip.z).toBeLessThan(-47);
    expect(drip.y).toBeCloseTo(34);
    for (const p of Object.values(P)) {
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(104);
      expect(Math.abs(p.x)).toBeLessThanOrEqual(80);
      expect(Math.abs(p.z)).toBeLessThanOrEqual(70);
    }
  });

  it('starts three positioned loops on the music bus under the tiled-room reverb', () => {
    const audio = new FakeAudio();
    audio.running = true;
    const amb = new Ambience(audio, KITCHEN);
    amb.start();
    expect(audio.reverbs).toEqual(['tiled-room']);
    expect(audio.loops.map((l) => l.cue.sound)).toEqual([
      'ambFridgeHum',
      'ambRangeHoodFan',
      'ambFaucetDrip',
    ]);
    for (const l of audio.loops) {
      expect(l.cue.bus).toBe('music');
      expect(l.cue.position).toBeDefined();
    }
    expect(audio.shots).toHaveLength(0);
    amb.stop();
    expect(audio.live).toBe(0);
  });

  it('tiled-room is a real preset: longer, brighter and wetter than small-room, as early', () => {
    const t = reverbPreset('tiled-room')!;
    const s = reverbPreset('small-room')!;
    expect(t).not.toBeNull();
    expect(t.decay).toBeGreaterThan(s.decay);
    expect(t.damping).toBeGreaterThan(s.damping);
    expect(t.wet).toBeGreaterThan(s.wet);
    expect(t.preDelay).toBeLessThanOrEqual(s.preDelay);
  });

  it('the hum is steady: no 0.5 s window strays from the mean level by a third', () => {
    for (const id of ['ambFridgeHum', 'ambRangeHoodFan'] as const) {
      const s = renderSound(SOUNDS[id], rate, 11);
      const all = rms(s, 0, 4);
      for (let t = 0; t + 0.5 <= 4; t += 0.5) {
        const w = rms(s, t, t + 0.5);
        expect(w / all, `${id} at ${t} s`).toBeGreaterThan(0.67);
        expect(w / all, `${id} at ${t} s`).toBeLessThan(1.33);
      }
    }
  });

  it('the hum sits in the low end and the fan has more air in it', () => {
    // Energy of a one-pole high-passed copy against the whole signal.
    const highShare = (s: Float32Array, cutoff: number) => {
      const a = Math.exp((-2 * Math.PI * cutoff) / rate);
      let lp = 0;
      let hi = 0;
      let all = 0;
      for (const x of s) {
        lp = a * lp + (1 - a) * x;
        hi += (x - lp) ** 2;
        all += x * x;
      }
      return hi / all;
    };
    const hum = renderSound(SOUNDS.ambFridgeHum, rate, 11);
    const fan = renderSound(SOUNDS.ambRangeHoodFan, rate, 11);
    expect(highShare(hum, 500)).toBeLessThan(0.1);
    expect(highShare(fan, 500)).toBeGreaterThan(highShare(hum, 500) * 3);
  });

  it('the tap drips three times a period, at 0.4, 1.6 and 2.8 s, silent between', () => {
    const s = renderSound(SOUNDS.ambFaucetDrip, rate, 11);
    expect(s.length).toBe(4 * rate);
    const drops = [0.4, 1.6, 2.8].map((t) => rms(s, t - 0.03, t + 0.03));
    const gaps = [
      [0, 0.3],
      [0.5, 1.5],
      [1.7, 2.7],
      [2.9, 4],
    ].map(([a, b]) => rms(s, a!, b!));
    const gap = Math.max(...gaps);
    for (const d of drops) expect(d).toBeGreaterThan(50 * gap);
  });

  it('each drip rises in pitch as it rings (the chirp)', () => {
    // Zero crossings in the drop's first and second half: more in the second.
    const s = renderSound(SOUNDS.ambFaucetDrip, 48000, 11);
    const crossings = (from: number, to: number) => {
      let n = 0;
      for (let i = Math.round(from * 48000) + 1; i < Math.round(to * 48000); i++)
        if (s[i - 1]! < 0 !== s[i]! < 0) n++;
      return n;
    };
    // The first drop (1300 Hz, chirp 0.6) peaks at 0.4 s: the 6 ms before its
    // peak are at a lower pitch than the 6 ms at the peak.
    expect(crossings(0.4 - 0.004, 0.4 + 0.002)).toBeGreaterThan(crossings(0.4 - 0.016, 0.4 - 0.01));
  });

  it('a chirp layer still renders silent between its pulses and loops cleanly', () => {
    const s = renderLoop(
      {
        period: 1,
        crossfade: 0.005,
        layers: [{ wave: 'sine', freq: 997, chirp: 1, amRate: 1, amDepth: 1, amSharpness: 400 }],
      },
      8000,
    );
    expect(Math.abs(s[0]!)).toBeLessThan(1e-3);
    expect(Math.abs(s[s.length - 1]!)).toBeLessThan(1e-3);
  });
});

describe('Home Theater (P123)', () => {
  const P = AMBIENCE_POSITIONS['home-theater']!;
  const H = HOME_THEATER_LANDMARKS;
  const rate = 8000;
  /** RMS over [from, to) seconds. */
  const rms = (s: Float32Array, from: number, to: number) => {
    let e = 0;
    const a = Math.round(from * rate);
    const b = Math.round(to * rate);
    for (let i = a; i < b; i++) e += s[i]! * s[i]!;
    return Math.sqrt(e / (b - a));
  };
  /** Energy share above `cutoff` (a one-pole high-passed copy against the whole). */
  const highShare = (s: Float32Array, cutoff: number) => {
    const a = Math.exp((-2 * Math.PI * cutoff) / rate);
    let lp = 0;
    let hi = 0;
    let all = 0;
    for (const x of s) {
      lp = a * lp + (1 - a) * x;
      hi += (x - lp) ** 2;
      all += x * x;
    }
    return hi / all;
  };

  it('plays the film, the subs and the receiver fan as loops, each placed', () => {
    const layers = ambienceLayers(HOME_THEATER.ambience, HOME_THEATER.name);
    expect(layers.map((l) => l.key)).toEqual(['film-soundtrack', 'subwoofer-beat', 'receiver-fan']);
    expect(layers.map((l) => l.def.sound)).toEqual([
      'ambFilmSoundtrack',
      'ambSubwooferBeat',
      'ambReceiverFan',
    ]);
    expect(layers.every((l) => l.def.mode === 'loop')).toBe(true);
    for (const l of layers) {
      expect(l.position, l.key).toEqual(P[l.key]);
      expect(l.def.mover, l.key).toBeUndefined();
    }
  });

  it('puts the film at the centre speaker, the beat between the subs, the fan in the receiver', () => {
    const film = P['film-soundtrack']!;
    // The centre speaker: x −12..12, z −64..−56, on the bench (18) up to 25.
    expect(Math.abs(film.x)).toBeLessThan(12);
    expect(film.z).toBeGreaterThan(-64);
    expect(film.z).toBeLessThan(-56);
    expect(film.y).toBeGreaterThan(H.bench!.y);
    expect(film.y).toBeLessThan(25);
    const beat = P['subwoofer-beat']!;
    // Midway between the two pads, halfway up the 18 m cubes, at their depth.
    expect(beat.x).toBeCloseTo((H.subLeft!.x + H.subRight!.x) / 2);
    expect(beat.z).toBeCloseTo(H.subLeft!.z);
    expect(beat.y).toBeCloseTo(9);
    const fan = P['receiver-fan']!;
    // The receiver: x 26..44, z −70..−55, top 26; the fan under its vents.
    expect(fan.x).toBeGreaterThan(26);
    expect(fan.x).toBeLessThan(44);
    expect(fan.z).toBeGreaterThan(-70);
    expect(fan.z).toBeLessThan(-55);
    expect(fan.y).toBeGreaterThan(18);
    expect(fan.y).toBeLessThan(26);
    for (const p of Object.values(P)) {
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(100);
      expect(Math.abs(p.x)).toBeLessThanOrEqual(90);
      expect(Math.abs(p.z)).toBeLessThanOrEqual(70);
    }
  });

  it('starts three positioned loops on the music bus under the soft-room reverb', () => {
    const audio = new FakeAudio();
    audio.running = true;
    const amb = new Ambience(audio, HOME_THEATER);
    amb.start();
    expect(audio.reverbs).toEqual(['soft-room']);
    expect(audio.loops.map((l) => l.cue.sound)).toEqual([
      'ambFilmSoundtrack',
      'ambSubwooferBeat',
      'ambReceiverFan',
    ]);
    for (const l of audio.loops) {
      expect(l.cue.bus).toBe('music');
      expect(l.cue.position).toBeDefined();
    }
    expect(audio.shots).toHaveLength(0);
    amb.stop();
    expect(audio.live).toBe(0);
  });

  it('soft-room is a real preset: shorter, darker, drier and later than medium-room', () => {
    const soft = reverbPreset('soft-room')!;
    const m = reverbPreset('medium-room')!;
    expect(soft).not.toBeNull();
    expect(soft.decay).toBeLessThan(m.decay);
    expect(soft.damping).toBeLessThan(m.damping);
    expect(soft.wet).toBeLessThan(m.wet);
    expect(soft.preDelay).toBeGreaterThanOrEqual(m.preDelay);
  });

  it("the subs kick on the pads' schedule: inside each 0.6 s window, silent between", () => {
    const s = renderSound(SOUNDS.ambSubwooferBeat, rate, 11);
    expect(s.length).toBe(1.5 * rate);
    // The pads' cycle (P117): 1.5 s, active 0.6 s, the right pad half a cycle on.
    const sub = HOME_THEATER.jumpPads.filter((p) => p.schedule);
    expect(sub.map((p) => p.schedule!.period)).toEqual([1.5, 1.5]);
    expect(sub.map((p) => p.schedule!.active)).toEqual([0.6, 0.6]);
    expect(sub.map((p) => p.schedule!.phase ?? 0)).toEqual([0, 0.75]);
    // Active: [0, 0.6) for the left pad and [0.75, 1.35) for the right.
    const kicks = [rms(s, 0, 0.3), rms(s, 0.75, 1.05)];
    const gaps = [rms(s, 0.45, 0.7), rms(s, 1.2, 1.45)];
    for (const k of kicks) for (const g of gaps) expect(k).toBeGreaterThan(20 * g);
    // The two kicks match.
    expect(kicks[0]! / kicks[1]!).toBeGreaterThan(0.8);
    expect(kicks[0]! / kicks[1]!).toBeLessThan(1.25);
  });

  it('the beat is all bass; the film is muffled; the fan has the most air', () => {
    const beat = renderSound(SOUNDS.ambSubwooferBeat, rate, 11);
    const film = renderSound(SOUNDS.ambFilmSoundtrack, rate, 11);
    const fan = renderSound(SOUNDS.ambReceiverFan, rate, 11);
    expect(highShare(beat, 200)).toBeLessThan(0.1);
    expect(highShare(film, 2000)).toBeLessThan(0.15);
    expect(highShare(fan, 500)).toBeGreaterThan(highShare(film, 500));
    expect(highShare(fan, 500)).toBeGreaterThan(highShare(beat, 500) * 5);
  });

  it('the fan is steady: no 0.5 s window strays from the mean level by a third', () => {
    const s = renderSound(SOUNDS.ambReceiverFan, rate, 11);
    const all = rms(s, 0, 4);
    for (let t = 0; t + 0.5 <= 4; t += 0.5) {
      const w = rms(s, t, t + 0.5);
      expect(w / all, `at ${t} s`).toBeGreaterThan(0.67);
      expect(w / all, `at ${t} s`).toBeLessThan(1.33);
    }
  });

  it('the film rises and falls: its loudest second is well over its quietest', () => {
    const s = renderSound(SOUNDS.ambFilmSoundtrack, rate, 11);
    const secs = Array.from({ length: 8 }, (_, i) => rms(s, i, i + 1));
    expect(Math.max(...secs) / Math.min(...secs)).toBeGreaterThan(1.5);
    // Never drops out: the score keeps going under the dialogue.
    expect(Math.min(...secs)).toBeGreaterThan(0.05);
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
    plugin.frame!({ state: { entities: [] } } as never);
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

  for (const id of [
    'ambDryerTumble',
    'ambWasherSlosh',
    'ambTvThroughWall',
    'ambClockTick',
    'ambTrainClatter',
    'ambFridgeHum',
    'ambRangeHoodFan',
    'ambFaucetDrip',
    'ambFilmSoundtrack',
    'ambSubwooferBeat',
    'ambReceiverFan',
  ] as const) {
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
    for (const id of [
      'ambDryerTumble',
      'ambWasherSlosh',
      'ambPipeTick',
      'ambTvThroughWall',
      'ambClockTick',
      'ambTrainClatter',
      'ambFridgeHum',
      'ambRangeHoodFan',
      'ambFaucetDrip',
      'ambFilmSoundtrack',
      'ambSubwooferBeat',
      'ambReceiverFan',
    ] as const) {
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

describe('moving loops (P161)', () => {
  it("the bedroom's train clatter rides the engine mover and is heard passing by", () => {
    const layer = ambienceLayers(KIDS_BEDROOM.ambience, KIDS_BEDROOM.name).find(
      (l) => l.key === 'train-clatter',
    )!;
    expect(layer.def.mover).toBe('train');
    expect(moverIndex(layer.def)).toBe(0);
    expect(SOUNDS.ambTrainClatter.refDistance).toBeLessThanOrEqual(10);
  });

  it('tracks the engine over a lap of the real world', async () => {
    const world = await createWorld(worldOptions({ map: KIDS_BEDROOM, seed: 3 }));
    try {
      const lookup = (i: number) =>
        world.getState().entities.find((e) => e.kind === 'mover' && e.placementIndex === i)
          ?.position;
      const audio = new FakeAudio();
      audio.running = true;
      const a = new Ambience(audio, KIDS_BEDROOM);
      a.start();
      const loop = audio.loops.find((l) => l.cue.sound === 'ambTrainClatter')!;
      const input = new Map();
      // One lap: loop length 2 * (36 + 68) = 208 m at 9 m/s.
      const ticks = Math.ceil((208 / 9) * TICK_RATE);
      let maxSpan = 0;
      for (let t = 0; t < ticks; t++) {
        world.step(input);
        a.update(lookup);
        const want = lookup(0)!;
        const got = loop.moves[loop.moves.length - 1]!;
        expect(got).toEqual(want);
        maxSpan = Math.max(maxSpan, dist(got, loop.moves[0]!));
      }
      expect(loop.moves.length).toBe(ticks);
      // It went round the rug: well away from where it started.
      expect(maxSpan).toBeGreaterThan(30);
    } finally {
      world.dispose();
    }
  });

  it('starts a mover-riding loop at the mover and leaves other loops fixed', () => {
    const audio = new FakeAudio();
    audio.running = true;
    const amb = new Ambience(audio, KIDS_BEDROOM);
    const engine: Vec3 = { x: 4, y: 1, z: -32 };
    amb.start();
    amb.update((i) => (i === 0 ? engine : undefined));
    const train = audio.loops.find((l) => l.cue.sound === 'ambTrainClatter')!;
    const clock = audio.loops.find((l) => l.cue.sound === 'ambClockTick')!;
    expect(clock.moves).toEqual([]);
    amb.update((i) => (i === 0 ? { x: 5, y: 1, z: -32 } : undefined));
    expect(train.moves.at(-1)).toEqual({ x: 5, y: 1, z: -32 });
    expect(clock.moves).toEqual([]);
  });
});
