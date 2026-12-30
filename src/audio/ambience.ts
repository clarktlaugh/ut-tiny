/**
 * Map ambience (docs/DESIGN.md §7.1, §8.4; packet P73).
 *
 * Plays a map's `AmbienceDef`: each loop key becomes a looping sound on the
 * music bus (so the music slider sets its level), placed in the room where
 * the key implies a place, and the reverb key sets the room reverb on the sfx
 * and ambience buses. Sparse keys (the pipe tick) are one-shots fired at a
 * random interval instead of loops.
 *
 * The layer waits for the AudioContext: loops start on the first `update`
 * after it runs. While the context is suspended the sources pause with it and
 * the tick clock (context time) stops, so both resume together.
 *
 * ```ts
 * const ambience = new Ambience(audio, LAUNDRY_ROOM);
 * ambience.start();
 * // every frame:
 * ambience.update();
 * ```
 */
import { HOME_THEATER_LANDMARKS } from '../maps/home-theater';
import { KIDS_BEDROOM_LANDMARKS } from '../maps/kids-bedroom';
import { KITCHEN_LANDMARKS } from '../maps/kitchen';
import { LAUNDRY_LANDMARKS } from '../maps/laundry-room';
import type { AmbienceDef, MapDef, Vec3 } from '../sim/types';
import type { LoopCue, VoiceHandle } from './audioSystem';
import type { SoundCue } from './eventSounds';
import { soundDef, type SoundId } from './sounds';

/** How one `AmbienceDef.loops` key plays. */
export interface AmbienceSoundDef {
  sound: SoundId;
  /** `loop` plays continuously; `interval` fires one-shots at a random spacing. */
  mode: 'loop' | 'interval';
  /** Seconds between one-shots, [min, max], for `interval`. */
  interval?: readonly [number, number];
  /** Extra gain on top of the sound's own volume. Default 1. */
  volume?: number;
  /**
   * The mover the sound rides: a name in `AMBIENCE_MOVERS` or an index into
   * `MapDef.movers`. A `loop` voice follows it every `update`.
   */
  mover?: string | number;
}

/** Named movers for `AmbienceSoundDef.mover`: `MapDef.movers` indices. */
export const AMBIENCE_MOVERS: Readonly<Record<string, number>> = {
  // The Kid's Bedroom train's engine: the first car, which leads the loop.
  train: 0,
};

/** Where the movers are right now, by `MapDef.movers` index; undefined for an unknown index. */
export type MoverPositions = (index: number) => Readonly<Vec3> | undefined;

/** The mover index an ambience entry rides, or undefined. */
export function moverIndex(def: Readonly<AmbienceSoundDef>): number | undefined {
  const m = def.mover;
  if (m === undefined) return undefined;
  if (typeof m === 'number') return m;
  return Object.hasOwn(AMBIENCE_MOVERS, m) ? AMBIENCE_MOVERS[m] : undefined;
}

/** Ambience keys the audio module knows. Unknown keys in a map are skipped. */
export const AMBIENCE_SOUNDS: Readonly<Record<string, AmbienceSoundDef>> = {
  'dryer-tumble': { sound: 'ambDryerTumble', mode: 'loop' },
  'washer-slosh': { sound: 'ambWasherSlosh', mode: 'loop' },
  'pipe-tick': { sound: 'ambPipeTick', mode: 'interval', interval: [6, 15] },
  // Kid's Bedroom (P106).
  'tv-through-wall': { sound: 'ambTvThroughWall', mode: 'loop' },
  'clock-tick': { sound: 'ambClockTick', mode: 'loop' },
  'train-clatter': { sound: 'ambTrainClatter', mode: 'loop', mover: 'train' },
  // Kitchen (P115).
  'fridge-hum': { sound: 'ambFridgeHum', mode: 'loop' },
  'range-hood-fan': { sound: 'ambRangeHoodFan', mode: 'loop' },
  'faucet-drip': { sound: 'ambFaucetDrip', mode: 'loop' },
  // Home Theater (P123).
  'film-soundtrack': { sound: 'ambFilmSoundtrack', mode: 'loop' },
  'subwoofer-beat': { sound: 'ambSubwooferBeat', mode: 'loop' },
  'receiver-fan': { sound: 'ambReceiverFan', mode: 'loop' },
};

const L = LAUNDRY_LANDMARKS;
const B = KIDS_BEDROOM_LANDMARKS;
const K = KITCHEN_LANDMARKS;
const H = HOME_THEATER_LANDMARKS;
const at = (p: Vec3 | undefined, y: number): Vec3 | undefined =>
  p ? { x: p.x, y, z: p.z } : undefined;

/**
 * Where each ambience key sounds, per map name. Positions come from the map's
 * landmarks; keys without a position play non-positionally.
 */
export const AMBIENCE_POSITIONS: Readonly<Record<string, Readonly<Record<string, Vec3>>>> = {
  'laundry-room': definedOnly({
    // Mid-height on the dryer: its drum.
    'dryer-tumble': at(L.dryerTop, (L.dryerTop?.y ?? 34) / 2),
    // Just under the washer's open lid, at the water.
    'washer-slosh': at(L.washerRim, (L.washerRim?.y ?? 34) - 6),
    // The drain pipe under the sink.
    'pipe-tick': at(L.sinkBasin, 12),
  }),
  'kids-bedroom': definedOnly({
    // The TV is in the next room: on the front wall beside the door, at the
    // height of a TV on a stand (0.75 m real), so it comes through the door.
    'tv-through-wall': B.doorFloor && { x: B.doorFloor.x, y: 30, z: 59 },
    // A wind-up alarm clock on the headboard.
    'clock-tick': at(B.bedHead, (B.bedHead?.y ?? 22) + 6),
    // Where the clatter starts, until the first frame moves it onto the engine
    // (`mover: 'train'`): the rug, at the cars' height.
    'train-clatter': at(B.rug, B.trainRoof?.y ?? 1.8),
  }),
  kitchen: definedOnly({
    // The compressor sits low at the back of the fridge: under its top, a
    // few meters off the tiles.
    'fridge-hum': at(K.fridgeTop, 6),
    // The extractor fan is in the hood, just under its top.
    'range-hood-fan': at(K.hood, (K.hood?.y ?? 72) - 4),
    // The faucet drips into the water standing in the basin: its surface is
    // 6 m over the sink's floor.
    'faucet-drip': at(K.basin, (K.basin?.y ?? 28) + 6),
  }),
  'home-theater': definedOnly({
    // The film plays through the centre speaker on the bench under the
    // screen (x −12..12, z −64..−56, top 25): its grille, a few meters up.
    'film-soundtrack': H.bench && { x: H.bench.x, y: H.bench.y + 4, z: -60 },
    // Bass does not localize, and the two subs trade beats from the corners:
    // one source between them, halfway up the cubes (18 m tall), over their pads.
    'subwoofer-beat': H.subLeft &&
      H.subRight && {
        x: (H.subLeft.x + H.subRight.x) / 2,
        y: H.subLeft.y / 2,
        z: (H.subLeft.z + H.subRight.z) / 2,
      },
    // The receiver's fan sits under its vents, inside the case.
    'receiver-fan': at(H.vents, (H.vents?.y ?? 26) - 4),
  }),
};

function definedOnly(r: Record<string, Vec3 | undefined>): Record<string, Vec3> {
  const out: Record<string, Vec3> = {};
  for (const [k, p] of Object.entries(r)) if (p) out[k] = p;
  return out;
}

/** One playable layer of a map's ambience. */
export interface AmbienceLayer {
  key: string;
  def: AmbienceSoundDef;
  position?: Vec3;
}

/** The layers a map's ambience plays, in `loops` order; unknown and repeated keys are skipped. */
export function ambienceLayers(
  ambience: Readonly<AmbienceDef>,
  mapName = '',
  positions: Readonly<Record<string, Readonly<Record<string, Vec3>>>> = AMBIENCE_POSITIONS,
): AmbienceLayer[] {
  const table = Object.hasOwn(positions, mapName) ? positions[mapName] : undefined;
  const seen = new Set<string>();
  const layers: AmbienceLayer[] = [];
  for (const key of ambience.loops) {
    if (seen.has(key) || !Object.hasOwn(AMBIENCE_SOUNDS, key)) continue;
    seen.add(key);
    const p = table && Object.hasOwn(table, key) ? table[key] : undefined;
    layers.push({ key, def: AMBIENCE_SOUNDS[key]!, ...(p ? { position: { ...p } } : {}) });
  }
  return layers;
}

/** The part of `AudioSystem` the ambience uses. */
export interface AmbienceAudio {
  readonly running: boolean;
  readonly backend: { now(): number };
  startLoop(cue: Readonly<LoopCue>): VoiceHandle | null;
  play(cue: Readonly<SoundCue>): boolean;
  setReverb(key: string): boolean;
}

export interface AmbienceOptions {
  /** Position tables to use instead of `AMBIENCE_POSITIONS`. */
  positions?: Readonly<Record<string, Readonly<Record<string, Vec3>>>>;
  /** Random source for tick spacing and pitch, [0, 1). Default `Math.random` (presentation only). */
  random?: () => number;
}

interface IntervalState {
  layer: AmbienceLayer;
  nextAt: number;
}

export class Ambience {
  readonly layers: readonly AmbienceLayer[];
  readonly reverb: string;

  private readonly audio: AmbienceAudio;
  private readonly random: () => number;
  private wanted = false;
  private loopsStarted = false;
  private readonly handles: VoiceHandle[] = [];
  private readonly riders: { handle: VoiceHandle; mover: number }[] = [];
  private readonly intervals: IntervalState[] = [];

  constructor(
    audio: AmbienceAudio,
    map: Readonly<Pick<MapDef, 'name' | 'ambience'>>,
    options: AmbienceOptions = {},
  ) {
    this.audio = audio;
    this.random = options.random ?? Math.random;
    this.layers = ambienceLayers(map.ambience, map.name, options.positions);
    this.reverb = map.ambience.reverb;
  }

  /** True between `start` and `stop`. */
  get started(): boolean {
    return this.wanted;
  }

  /** True once the loops are actually playing. */
  get playing(): boolean {
    return this.loopsStarted;
  }

  /** Number of live loop handles. */
  get loopCount(): number {
    return this.handles.length;
  }

  /** Turn the ambience on: reverb now, loops as soon as the context runs. Idempotent. */
  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.audio.setReverb(this.reverb);
    this.update();
  }

  /** Turn it off: stop loops, forget pending ticks, reverb off. Idempotent. */
  stop(): void {
    if (!this.wanted) return;
    this.wanted = false;
    this.stopLoops();
    this.audio.setReverb('none');
  }

  /**
   * Call every frame: starts the loops once the context runs, moves loops that
   * ride a mover to it (`movers` reads the world; the audio code does not) and
   * fires due ticks.
   */
  update(movers?: MoverPositions): void {
    if (!this.wanted || !this.audio.running) return;
    const now = this.audio.backend.now();
    if (!this.loopsStarted) this.startLoops(now, movers);
    if (movers) {
      for (const r of this.riders) {
        const p = movers(r.mover);
        if (p) r.handle.setPosition(p);
      }
    }
    for (const it of this.intervals) {
      if (now < it.nextAt) continue;
      const { layer } = it;
      const span = soundDef(layer.def.sound).rateJitter;
      this.audio.play({
        sound: layer.def.sound,
        bus: 'music',
        ...(layer.position ? { position: { ...layer.position } } : {}),
        volume: layer.def.volume ?? 1,
        rate: 1 + (this.random() * 2 - 1) * span,
      });
      it.nextAt = now + this.spacing(layer.def);
    }
  }

  dispose(): void {
    this.stop();
  }

  private startLoops(now: number, movers?: MoverPositions): void {
    this.loopsStarted = true;
    for (const layer of this.layers) {
      if (layer.def.mode === 'interval') {
        this.intervals.push({ layer, nextAt: now + this.spacing(layer.def) });
        continue;
      }
      const mover = moverIndex(layer.def);
      const start = mover === undefined ? undefined : movers?.(mover);
      const position = start ?? layer.position;
      const handle = this.audio.startLoop({
        sound: layer.def.sound,
        bus: 'music',
        ...(position ? { position: { ...position } } : {}),
        volume: layer.def.volume ?? 1,
      });
      if (!handle) continue;
      this.handles.push(handle);
      if (mover !== undefined && position) this.riders.push({ handle, mover });
    }
  }

  private stopLoops(): void {
    for (const h of this.handles) h.stop();
    this.handles.length = 0;
    this.riders.length = 0;
    this.intervals.length = 0;
    this.loopsStarted = false;
  }

  private spacing(def: AmbienceSoundDef): number {
    const [lo, hi] = def.interval ?? [6, 15];
    return lo + this.random() * Math.max(0, hi - lo);
  }
}
