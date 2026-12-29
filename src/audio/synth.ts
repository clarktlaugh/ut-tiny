/**
 * Placeholder sound synthesis (docs/DESIGN.md §8.4).
 *
 * Every sound in the catalog has a small recipe of oscillator and noise layers
 * that is rendered to raw samples here, so the game makes sensible noises
 * before any recorded assets exist. Pure and DOM-free: the output is a
 * `Float32Array` that the backend copies into an `AudioBuffer`.
 */

export type Waveform = 'sine' | 'square' | 'saw' | 'triangle' | 'noise';

/** One layer of a placeholder sound. Times are seconds, frequencies Hz. */
export interface SynthLayer {
  wave: Waveform;
  /** Start frequency. For noise, the cutoff of the one-pole low-pass (0 = unfiltered). */
  freq: number;
  /** Frequency at the end of the layer (linear sweep). Defaults to `freq`. */
  freqEnd?: number;
  /** Offset from the start of the sound. Default 0. */
  start?: number;
  duration: number;
  /** Linear fade-in time. Default 2 ms, which avoids clicks. */
  attack?: number;
  /** Peak gain of the layer. Default 1. */
  gain?: number;
}

/** Peak level a rendered sound is normalised to when its layers sum above it. */
export const SYNTH_PEAK = 0.9;

/** Total length of a recipe in seconds. */
export function recipeDuration(layers: readonly SynthLayer[]): number {
  let end = 0;
  for (const l of layers) end = Math.max(end, (l.start ?? 0) + l.duration);
  return end;
}

/**
 * Render a recipe to mono samples. Deterministic for a given `seed`, so tests
 * and repeated loads produce identical buffers.
 */
export function renderSynth(
  layers: readonly SynthLayer[],
  sampleRate: number,
  seed = 1,
): Float32Array {
  const length = Math.max(1, Math.ceil(recipeDuration(layers) * sampleRate));
  const out = new Float32Array(length);
  let state = seed >>> 0;
  const noise = (): number => {
    // mulberry32, as in src/sim/rng.ts; inlined so audio has no sim dependency.
    let t = (state = (state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };

  for (const layer of layers) {
    const start = Math.floor((layer.start ?? 0) * sampleRate);
    const count = Math.floor(layer.duration * sampleRate);
    const attack = Math.max(1, Math.floor((layer.attack ?? 0.002) * sampleRate));
    const gain = layer.gain ?? 1;
    const f0 = layer.freq;
    const f1 = layer.freqEnd ?? layer.freq;
    let phase = 0;
    let lp = 0;
    for (let i = 0; i < count; i++) {
      const idx = start + i;
      if (idx >= length) break;
      const u = i / count;
      const freq = f0 + (f1 - f0) * u;
      let s: number;
      if (layer.wave === 'noise') {
        const n = noise();
        if (freq > 0) {
          const a = 1 - Math.exp((-2 * Math.PI * freq) / sampleRate);
          lp += a * (n - lp);
          // A one-pole low-pass loses level as the cutoff drops; compensate a little.
          s = lp * Math.min(4, Math.sqrt(sampleRate / (4 * freq)));
        } else {
          s = n;
        }
      } else {
        phase += freq / sampleRate;
        phase -= Math.floor(phase);
        s = oscillator(layer.wave, phase);
      }
      const env = (i < attack ? i / attack : 1) * (1 - u) * (1 - u);
      out[idx]! += s * env * gain;
    }
  }

  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(out[i]!));
  if (peak > SYNTH_PEAK) {
    const k = SYNTH_PEAK / peak;
    for (let i = 0; i < length; i++) out[i]! *= k;
  }
  return out;
}

function oscillator(wave: Exclude<Waveform, 'noise'>, phase: number): number {
  switch (wave) {
    case 'sine':
      return Math.sin(phase * 2 * Math.PI);
    case 'square':
      return phase < 0.5 ? 1 : -1;
    case 'saw':
      return phase * 2 - 1;
    case 'triangle':
      return phase < 0.5 ? phase * 4 - 1 : 3 - phase * 4;
  }
}

// ---------------------------------------------------------------------------
// Seamless loops (ambience beds, P73)
// ---------------------------------------------------------------------------

/**
 * One sustained layer of a loop. Unlike `SynthLayer` it has no envelope: it
 * plays for the whole period, optionally pulsed by a slow amplitude LFO.
 */
export interface LoopLayer {
  wave: Waveform;
  /** Oscillator frequency, or the noise low-pass cutoff (0 = unfiltered). */
  freq: number;
  /** Peak gain of the layer. Default 1. */
  gain?: number;
  /** Amplitude LFO rate in Hz; rounded to a whole number of cycles per period. */
  amRate?: number;
  /** LFO depth 0..1 (0 = steady). Default 0. */
  amDepth?: number;
  /** LFO shape exponent: 1 is a sine swell, higher values give short thumps. Default 1. */
  amSharpness?: number;
  /** LFO phase offset in cycles. Default 0. */
  amPhase?: number;
  /**
   * Pitch rise with the LFO pulse, for tonal layers: the frequency is
   * `freq * (1 + chirp * pulse)`, where the pulse runs 0..1 with the LFO
   * (P115: a water drop's plink rises as it rings). Default 0. With a full
   * depth the layer is silent between pulses, so the seam stays clean.
   */
  chirp?: number;
}

export interface LoopRecipe {
  /** Loop length in seconds; the buffer holds exactly one period. */
  period: number;
  layers: readonly LoopLayer[];
  /**
   * Seconds rendered past the period and folded back over its start, so the
   * noise layers join without a click. Default 0.05.
   */
  crossfade?: number;
}

/** Round a rate to a whole number of cycles per period (at least one when positive). */
export function periodicRate(rate: number, period: number): number {
  if (!(rate > 0) || !(period > 0)) return 0;
  return Math.max(1, Math.round(rate * period)) / period;
}

/**
 * Render one period of a loop to mono samples. Tonal layers and LFOs are
 * snapped to whole cycles per period, and the tail past the period is
 * crossfaded into the head, so the buffer repeats without a seam.
 * Deterministic for a given `seed`.
 */
export function renderLoop(
  recipe: Readonly<LoopRecipe>,
  sampleRate: number,
  seed = 1,
): Float32Array {
  const n = Math.max(2, Math.round(recipe.period * sampleRate));
  const period = n / sampleRate;
  const fade = Math.min(
    Math.floor(n / 2),
    Math.max(1, Math.round((recipe.crossfade ?? 0.05) * sampleRate)),
  );
  const raw = new Float32Array(n + fade);
  const noise = noiseSource(seed);

  for (const layer of recipe.layers) {
    const gain = layer.gain ?? 1;
    const depth = Math.min(1, Math.max(0, layer.amDepth ?? 0));
    const amRate = periodicRate(layer.amRate ?? 0, period);
    const sharp = Math.max(0.1, layer.amSharpness ?? 1);
    const amPhase = layer.amPhase ?? 0;
    const freq = layer.wave === 'noise' ? layer.freq : periodicRate(layer.freq, period);
    const chirp = layer.wave === 'noise' ? 0 : (layer.chirp ?? 0);
    const a = freq > 0 ? 1 - Math.exp((-2 * Math.PI * freq) / sampleRate) : 1;
    const comp = freq > 0 ? Math.min(4, Math.sqrt(sampleRate / (4 * freq))) : 1;
    let lp = 0;
    let acc = 0;
    for (let i = 0; i < raw.length; i++) {
      const t = i / sampleRate;
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * (amRate * t + amPhase)), sharp);
      let s: number;
      if (layer.wave === 'noise') {
        lp += a * (noise() - lp);
        s = lp * comp;
      } else if (chirp !== 0) {
        s = oscillator(layer.wave, acc - Math.floor(acc));
        acc += (freq * (1 + chirp * pulse)) / sampleRate;
      } else {
        const ph = freq * t;
        s = oscillator(layer.wave, ph - Math.floor(ph));
      }
      const lfo = depth > 0 ? 1 - depth + depth * pulse : 1;
      raw[i]! += s * lfo * gain;
    }
  }

  const out = raw.slice(0, n);
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    out[i] = raw[i]! * w + raw[n + i]! * (1 - w);
  }
  normalise(out);
  return out;
}

/** Stereo impulse response for a convolver reverb. */
export interface StereoSamples {
  left: Float32Array;
  right: Float32Array;
}

export interface ImpulseSpec {
  /** Seconds for the tail to fall 60 dB. */
  decay: number;
  /** Silent gap before the tail, seconds. */
  preDelay: number;
  /** Low-pass cutoff of the tail in Hz: lower sounds softer walls. */
  damping: number;
}

/**
 * Synthetic room impulse: decorrelated low-passed noise per channel under an
 * exponential decay (−60 dB at `decay`). Deterministic for a given `seed`.
 */
export function renderImpulse(
  spec: Readonly<ImpulseSpec>,
  sampleRate: number,
  seed = 1,
): StereoSamples {
  const pre = Math.max(0, Math.round(spec.preDelay * sampleRate));
  const length = pre + Math.max(1, Math.round(spec.decay * sampleRate));
  const a = spec.damping > 0 ? 1 - Math.exp((-2 * Math.PI * spec.damping) / sampleRate) : 1;
  const channel = (s: number): Float32Array => {
    const out = new Float32Array(length);
    const noise = noiseSource(s);
    let lp = 0;
    for (let i = pre; i < length; i++) {
      lp += a * (noise() - lp);
      const t = (i - pre) / sampleRate;
      out[i] = lp * Math.pow(10, (-3 * t) / spec.decay);
    }
    normalise(out);
    return out;
  };
  return { left: channel(seed), right: channel((seed ^ 0x9e3779b9) >>> 0) };
}

function noiseSource(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    let t = (state = (state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/** Scale to `SYNTH_PEAK` (up or down) unless silent. */
function normalise(out: Float32Array): void {
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]!));
  if (peak > 0) {
    const k = SYNTH_PEAK / peak;
    for (let i = 0; i < out.length; i++) out[i]! *= k;
  }
}
