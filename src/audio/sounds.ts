/**
 * Sound catalog (docs/DESIGN.md §8.4, §5, §6).
 *
 * Every sound the game plays has an id, a mix definition and a placeholder
 * synth recipe. Recorded assets replace a recipe by adding the id to
 * `SOUND_FILES`; the file is served from `public/sounds/`. The manifest is
 * explicit so the loader never probes for files that do not exist.
 */
import type { AnnouncerLine } from '../sim/types';
import { renderLoop, renderSynth, type LoopRecipe, type SynthLayer } from './synth';

export const SOUND_IDS = [
  // Weapons (§5)
  'discThrow',
  'discRecall',
  'assaultFire',
  'assaultGrenade',
  'mineDeploy',
  'rocketFire',
  'sniperFire',
  'shockFire',
  'shockAlt',
  'redeemerFire',
  'weaponSwitch',
  // M4 weapon extras (P44)
  'shockScopedFire',
  'zoomIn',
  'zoomOut',
  'mineArm',
  'telefrag',
  'redeemerFlight',
  'guideWarning',
  'redeemerFizzle',
  // Impacts and explosions
  'impactBullet',
  'impactShock',
  'explosion',
  'shockCombo',
  'redeemerBlast',
  'projectileShotDown',
  'discDisrupted',
  // Bodies
  'hurt',
  'death',
  'respawn',
  'hitConfirm',
  // Pickups (§6)
  'pickupWeapon',
  'pickupAmmo',
  'pickupVial',
  'pickupHealth',
  'pickupShield',
  'pickupSuperShield',
  'pickupUDamage',
  'pickupRespawn',
  // Movement (§4)
  'footstep',
  'jump',
  'doubleJump',
  'dodge',
  'land',
  'landHard',
  'jumpPad',
  'teleportOut',
  'teleportIn',
  // Map ambience (P73, §7.1): seamless loops and a sparse one-shot
  'ambDryerTumble',
  'ambWasherSlosh',
  'ambPipeTick',
  // Kid's Bedroom ambience (P106)
  'ambTvThroughWall',
  'ambClockTick',
  'ambTrainClatter',
  // Kitchen ambience (P115)
  'ambFridgeHum',
  'ambRangeHoodFan',
  'ambFaucetDrip',
  // Home Theater ambience (P123)
  'ambFilmSoundtrack',
  'ambSubwooferBeat',
  'ambReceiverFan',
] as const;

export type EffectSoundId = (typeof SOUND_IDS)[number];
/** Announcer assets are keyed by line name (§6, `AnnouncerLine`). */
export type AnnouncerSoundId = `announcer.${AnnouncerLine}`;
export type SoundId = EffectSoundId | AnnouncerSoundId;

export interface SoundDef {
  /** Linear gain before bus and cue volume. */
  volume: number;
  /** Simultaneous voices of this sound; the oldest is stolen past this. */
  maxVoices: number;
  /**
   * Distance (m) at which a positional sound plays at full volume. The giant
   * rooms (§3) need much larger values than Three.js's default of 1.
   */
  refDistance: number;
  /** Random playback-rate spread, ± fraction (0.05 = ±5 %). */
  rateJitter: number;
  /** Placeholder recipe, used until a file is listed in `SOUND_FILES`. */
  synth: readonly SynthLayer[];
  /** Looping placeholder (ambience beds); rendered instead of `synth` when set. */
  loop?: Readonly<LoopRecipe>;
}

/** Distance model for positional sources: tuned for 100 m rooms (§8.4). */
export const DISTANCE_MODEL = {
  model: 'inverse' as const,
  /** Lower than the Web Audio default of 1 so sounds carry across a room. */
  rolloffFactor: 0.35,
  /** Only used by the linear model; kept for completeness. */
  maxDistance: 250,
};

/** Recorded files that replace a placeholder recipe, relative to `public/sounds/`. */
export const SOUND_FILES: Partial<Record<SoundId, string>> = {};

/** URL under which a listed sound file is served. */
export function soundUrl(file: string, base = '/'): string {
  return `${base.endsWith('/') ? base : `${base}/`}sounds/${file}`;
}

const def = (
  synth: readonly SynthLayer[],
  volume: number,
  opts: Partial<Omit<SoundDef, 'synth' | 'volume'>> = {},
): SoundDef => ({
  volume,
  maxVoices: opts.maxVoices ?? 4,
  refDistance: opts.refDistance ?? 8,
  rateJitter: opts.rateJitter ?? 0.05,
  synth,
});

export const SOUNDS: Readonly<Record<EffectSoundId, SoundDef>> = {
  discThrow: def([{ wave: 'sine', freq: 900, freqEnd: 300, duration: 0.18, gain: 0.6 }], 0.6),
  discRecall: def([{ wave: 'sine', freq: 300, freqEnd: 1100, duration: 0.2, gain: 0.6 }], 0.6),
  assaultFire: def(
    [
      { wave: 'noise', freq: 3500, duration: 0.08 },
      { wave: 'square', freq: 160, freqEnd: 60, duration: 0.06, gain: 0.5 },
    ],
    0.7,
    { maxVoices: 6, refDistance: 10, rateJitter: 0.08 },
  ),
  assaultGrenade: def(
    [
      { wave: 'noise', freq: 900, duration: 0.15, gain: 0.8 },
      { wave: 'sine', freq: 220, freqEnd: 90, duration: 0.15 },
    ],
    0.8,
    { refDistance: 10 },
  ),
  mineDeploy: def(
    [
      { wave: 'square', freq: 500, duration: 0.05, gain: 0.4 },
      { wave: 'square', freq: 700, start: 0.06, duration: 0.05, gain: 0.4 },
    ],
    0.6,
  ),
  rocketFire: def(
    [
      { wave: 'noise', freq: 1200, duration: 0.35, attack: 0.01 },
      { wave: 'saw', freq: 120, freqEnd: 70, duration: 0.3, gain: 0.4 },
    ],
    0.9,
    { refDistance: 14 },
  ),
  sniperFire: def(
    [
      { wave: 'noise', freq: 5000, duration: 0.12 },
      { wave: 'sine', freq: 120, freqEnd: 40, duration: 0.4, gain: 0.8 },
    ],
    1,
    { refDistance: 18 },
  ),
  shockFire: def(
    [
      { wave: 'saw', freq: 1400, freqEnd: 200, duration: 0.3, gain: 0.5 },
      { wave: 'sine', freq: 700, freqEnd: 100, duration: 0.3, gain: 0.5 },
    ],
    0.8,
    { refDistance: 14 },
  ),
  shockAlt: def(
    [
      { wave: 'sine', freq: 200, freqEnd: 600, duration: 0.25, gain: 0.7 },
      { wave: 'triangle', freq: 400, freqEnd: 1200, duration: 0.25, gain: 0.3 },
    ],
    0.7,
    { refDistance: 12 },
  ),
  redeemerFire: def(
    [
      { wave: 'noise', freq: 600, duration: 1, attack: 0.05 },
      { wave: 'saw', freq: 80, freqEnd: 50, duration: 1, gain: 0.5 },
    ],
    1,
    { refDistance: 20, maxVoices: 2 },
  ),
  weaponSwitch: def(
    [
      { wave: 'square', freq: 1800, duration: 0.03, gain: 0.3 },
      { wave: 'noise', freq: 2500, start: 0.05, duration: 0.05, gain: 0.4 },
    ],
    0.5,
    { maxVoices: 2 },
  ),
  shockScopedFire: def(
    [
      { wave: 'saw', freq: 1700, freqEnd: 220, duration: 0.32, gain: 0.5 },
      { wave: 'sine', freq: 850, freqEnd: 110, duration: 0.32, gain: 0.5 },
      { wave: 'noise', freq: 6000, duration: 0.04, gain: 0.3 },
    ],
    0.8,
    { refDistance: 14 },
  ),
  // Scope alt (sniper, scoped shock): a short servo whine up, a click down.
  zoomIn: def(
    [
      { wave: 'triangle', freq: 600, freqEnd: 1400, duration: 0.12, gain: 0.4 },
      { wave: 'noise', freq: 5000, start: 0.11, duration: 0.02, gain: 0.3 },
    ],
    0.4,
    { maxVoices: 1, rateJitter: 0 },
  ),
  zoomOut: def(
    [
      { wave: 'triangle', freq: 1200, freqEnd: 500, duration: 0.08, gain: 0.4 },
      { wave: 'noise', freq: 5000, duration: 0.02, gain: 0.3 },
    ],
    0.4,
    { maxVoices: 1, rateJitter: 0 },
  ),
  // Mine armed (§5: 1 s after landing): two high beeps, quiet but audible across a room.
  mineArm: def(
    [
      { wave: 'square', freq: 1760, duration: 0.05, gain: 0.35 },
      { wave: 'square', freq: 2350, start: 0.08, duration: 0.07, gain: 0.35 },
    ],
    0.5,
    { maxVoices: 4, refDistance: 6, rateJitter: 0 },
  ),
  telefrag: def(
    [
      { wave: 'noise', freq: 1200, duration: 0.4, gain: 0.8 },
      { wave: 'saw', freq: 220, freqEnd: 40, duration: 0.45, gain: 0.6 },
      { wave: 'triangle', freq: 300, freqEnd: 1500, duration: 0.25, gain: 0.3 },
    ],
    1,
    { maxVoices: 2, refDistance: 12 },
  ),
  // Guided warhead (§5.1: listener rides the warhead): rocket roar and wind.
  redeemerFlight: def(
    [
      { wave: 'noise', freq: 500, duration: 3, attack: 0.3, gain: 0.8 },
      { wave: 'saw', freq: 60, freqEnd: 75, duration: 3, attack: 0.3, gain: 0.35 },
      { wave: 'noise', freq: 2500, start: 0.5, duration: 2.5, attack: 1, gain: 0.25 },
    ],
    0.8,
    { maxVoices: 1, rateJitter: 0 },
  ),
  // Body hit while guiding (§5.1): a two-tone alarm that cuts through the roar.
  guideWarning: def(
    [
      { wave: 'square', freq: 880, duration: 0.12, gain: 0.5 },
      { wave: 'square', freq: 660, start: 0.14, duration: 0.12, gain: 0.5 },
    ],
    0.8,
    { maxVoices: 1, rateJitter: 0 },
  ),
  // Shot-down warhead (§5: a small 4 m fizzle, not a nuke).
  redeemerFizzle: def(
    [
      { wave: 'noise', freq: 2500, duration: 0.5, gain: 0.8 },
      { wave: 'saw', freq: 500, freqEnd: 60, duration: 0.6, gain: 0.5 },
      { wave: 'sine', freq: 120, freqEnd: 40, duration: 0.4, gain: 0.6 },
    ],
    0.9,
    { maxVoices: 2, refDistance: 14 },
  ),
  impactBullet: def([{ wave: 'noise', freq: 4000, duration: 0.05 }], 0.5, {
    maxVoices: 8,
    refDistance: 6,
    rateJitter: 0.15,
  }),
  impactShock: def(
    [
      { wave: 'sine', freq: 1200, freqEnd: 300, duration: 0.15, gain: 0.6 },
      { wave: 'noise', freq: 3000, duration: 0.08, gain: 0.5 },
    ],
    0.6,
    { refDistance: 8 },
  ),
  explosion: def(
    [
      { wave: 'noise', freq: 400, duration: 0.9, attack: 0.005 },
      { wave: 'sine', freq: 90, freqEnd: 30, duration: 0.7, gain: 0.9 },
    ],
    1,
    { maxVoices: 6, refDistance: 20, rateJitter: 0.1 },
  ),
  shockCombo: def(
    [
      { wave: 'noise', freq: 1500, duration: 0.7 },
      { wave: 'sine', freq: 600, freqEnd: 60, duration: 0.7, gain: 0.8 },
      { wave: 'saw', freq: 1200, freqEnd: 100, duration: 0.4, gain: 0.3 },
    ],
    1,
    { maxVoices: 3, refDistance: 22 },
  ),
  // Nuke roar: a crack, a long low rumble and a rolling tail across the room.
  redeemerBlast: def(
    [
      { wave: 'noise', freq: 3000, duration: 0.15, attack: 0.002, gain: 0.7 },
      { wave: 'noise', freq: 200, duration: 3.5, attack: 0.01 },
      { wave: 'sine', freq: 50, freqEnd: 20, duration: 3, gain: 1 },
      { wave: 'saw', freq: 38, freqEnd: 25, start: 0.3, duration: 3, attack: 0.4, gain: 0.35 },
      { wave: 'noise', freq: 90, start: 1, duration: 3, attack: 0.8, gain: 0.6 },
    ],
    1,
    { maxVoices: 2, refDistance: 60, rateJitter: 0 },
  ),
  projectileShotDown: def(
    [
      { wave: 'noise', freq: 2000, duration: 0.2 },
      { wave: 'square', freq: 300, freqEnd: 100, duration: 0.15, gain: 0.4 },
    ],
    0.8,
    { refDistance: 12 },
  ),
  discDisrupted: def([{ wave: 'square', freq: 220, freqEnd: 180, duration: 0.4, gain: 0.5 }], 0.6),
  hurt: def(
    [
      { wave: 'saw', freq: 260, freqEnd: 180, duration: 0.18, gain: 0.6 },
      { wave: 'noise', freq: 1500, duration: 0.06, gain: 0.4 },
    ],
    0.7,
    { maxVoices: 3, rateJitter: 0.1 },
  ),
  death: def(
    [
      { wave: 'saw', freq: 300, freqEnd: 80, duration: 0.6, gain: 0.6 },
      { wave: 'noise', freq: 800, duration: 0.3, gain: 0.5 },
    ],
    0.9,
    { maxVoices: 3, refDistance: 10 },
  ),
  respawn: def(
    [
      { wave: 'sine', freq: 400, freqEnd: 900, duration: 0.4, gain: 0.5 },
      { wave: 'triangle', freq: 800, freqEnd: 1800, duration: 0.4, gain: 0.25 },
    ],
    0.6,
  ),
  hitConfirm: def([{ wave: 'triangle', freq: 1600, duration: 0.06 }], 0.6, {
    maxVoices: 2,
    rateJitter: 0,
  }),
  pickupWeapon: def(
    [
      { wave: 'square', freq: 400, duration: 0.06, gain: 0.4 },
      { wave: 'noise', freq: 3000, start: 0.04, duration: 0.12, gain: 0.5 },
    ],
    0.7,
  ),
  pickupAmmo: def(
    [
      { wave: 'square', freq: 900, duration: 0.04, gain: 0.3 },
      { wave: 'square', freq: 700, start: 0.05, duration: 0.05, gain: 0.3 },
    ],
    0.6,
  ),
  pickupVial: def([{ wave: 'sine', freq: 1200, freqEnd: 1600, duration: 0.12 }], 0.5),
  pickupHealth: def(
    [
      { wave: 'sine', freq: 600, duration: 0.1 },
      { wave: 'sine', freq: 900, start: 0.08, duration: 0.15 },
    ],
    0.6,
  ),
  pickupShield: def(
    [
      { wave: 'triangle', freq: 300, freqEnd: 700, duration: 0.3 },
      { wave: 'sine', freq: 1200, duration: 0.25, gain: 0.3 },
    ],
    0.7,
  ),
  pickupSuperShield: def(
    [
      { wave: 'triangle', freq: 200, freqEnd: 800, duration: 0.5 },
      { wave: 'sine', freq: 1600, start: 0.1, duration: 0.4, gain: 0.3 },
    ],
    0.8,
  ),
  pickupUDamage: def(
    [
      { wave: 'saw', freq: 110, freqEnd: 220, duration: 0.7, gain: 0.5 },
      { wave: 'square', freq: 55, duration: 0.7, gain: 0.3 },
    ],
    0.9,
    { refDistance: 14 },
  ),
  pickupRespawn: def([{ wave: 'sine', freq: 500, freqEnd: 1000, duration: 0.2, gain: 0.4 }], 0.4, {
    refDistance: 6,
  }),
  footstep: def([{ wave: 'noise', freq: 600, duration: 0.07, gain: 0.8 }], 0.4, {
    maxVoices: 8,
    refDistance: 4,
    rateJitter: 0.15,
  }),
  jump: def([{ wave: 'noise', freq: 900, duration: 0.08, gain: 0.6 }], 0.4, { refDistance: 5 }),
  doubleJump: def(
    [
      { wave: 'noise', freq: 1500, duration: 0.12, gain: 0.6 },
      { wave: 'sine', freq: 300, freqEnd: 600, duration: 0.12, gain: 0.3 },
    ],
    0.5,
    { refDistance: 6 },
  ),
  dodge: def([{ wave: 'noise', freq: 2500, freqEnd: 800, duration: 0.15 }], 0.5, {
    refDistance: 6,
  }),
  land: def([{ wave: 'noise', freq: 400, duration: 0.1 }], 0.5, { refDistance: 5 }),
  landHard: def(
    [
      { wave: 'noise', freq: 300, duration: 0.2 },
      { wave: 'sine', freq: 80, freqEnd: 40, duration: 0.2, gain: 0.8 },
    ],
    0.8,
    { refDistance: 8 },
  ),
  jumpPad: def(
    [
      { wave: 'sine', freq: 150, freqEnd: 900, duration: 0.35 },
      { wave: 'noise', freq: 2000, duration: 0.2, gain: 0.3 },
    ],
    0.8,
    { refDistance: 12 },
  ),
  teleportOut: def([{ wave: 'triangle', freq: 1500, freqEnd: 300, duration: 0.25 }], 0.6),
  teleportIn: def([{ wave: 'triangle', freq: 300, freqEnd: 1500, duration: 0.25 }], 0.6),
  // Ambience (§7.1). Quiet: the bed sits under the weapons. Loops play on the
  // music bus, so the music slider sets their level.
  ambDryerTumble: loopDef(
    {
      // A 4 s drum turn: motor hum, a muffled thump as the clothes fall (3 per
      // period) and a softer fabric rustle between them.
      period: 4,
      layers: [
        { wave: 'sine', freq: 60, gain: 0.35 },
        { wave: 'sine', freq: 120, gain: 0.15 },
        { wave: 'noise', freq: 180, gain: 0.8, amRate: 0.75, amDepth: 0.75, amSharpness: 4 },
        { wave: 'noise', freq: 1100, gain: 0.12, amRate: 1.5, amDepth: 0.6, amPhase: 0.25 },
      ],
    },
    0.35,
    { refDistance: 14 },
  ),
  ambWasherSlosh: loopDef(
    {
      // The agitator swings water back and forth twice per 6 s period.
      period: 6,
      layers: [
        { wave: 'noise', freq: 420, gain: 0.7, amRate: 0.33, amDepth: 0.85, amSharpness: 2 },
        {
          wave: 'noise',
          freq: 1600,
          gain: 0.18,
          amRate: 0.33,
          amDepth: 0.9,
          amSharpness: 3,
          amPhase: 0.1,
        },
        { wave: 'sine', freq: 45, gain: 0.12 },
      ],
    },
    0.3,
    { refDistance: 12 },
  ),
  ambPipeTick: def(
    [
      { wave: 'sine', freq: 2300, freqEnd: 2000, duration: 0.05, gain: 0.6 },
      { wave: 'noise', freq: 5000, duration: 0.015, gain: 0.5 },
      { wave: 'triangle', freq: 820, duration: 0.14, gain: 0.25 },
    ],
    0.3,
    { maxVoices: 2, refDistance: 10, rateJitter: 0.2 },
  ),
  // Kid's Bedroom ambience (P106).
  ambTvThroughWall: loopDef(
    {
      // A TV in the next room, heard through the wall: the wall keeps only the
      // low end, so voices are a murmur. Two syllable rates beat against each
      // other so the phrases never repeat inside the 8 s period, a slower swell
      // makes sentences, and a low music bed hums under them.
      period: 8,
      layers: [
        { wave: 'noise', freq: 380, gain: 0.55, amRate: 4.25, amDepth: 0.8, amSharpness: 2 },
        {
          wave: 'triangle',
          freq: 140,
          gain: 0.16,
          amRate: 2.75,
          amDepth: 0.85,
          amSharpness: 2,
          amPhase: 0.3,
        },
        { wave: 'noise', freq: 250, gain: 0.35, amRate: 0.375, amDepth: 0.7, amPhase: 0.6 },
        { wave: 'sine', freq: 110, gain: 0.08, amRate: 0.5, amDepth: 0.5 },
        { wave: 'sine', freq: 165, gain: 0.05, amRate: 0.25, amDepth: 0.6, amPhase: 0.5 },
      ],
    },
    0.22,
    { refDistance: 30 },
  ),
  ambClockTick: loopDef(
    {
      // A wind-up alarm clock: tick at 0.5 s, tock at 1.5 s, silence between.
      // A very sharp LFO is a 20 ms click; the tick is brighter than the tock.
      period: 2,
      crossfade: 0.01,
      layers: [
        { wave: 'noise', freq: 0, gain: 0.5, amRate: 0.5, amDepth: 1, amSharpness: 800 },
        { wave: 'sine', freq: 2600, gain: 0.6, amRate: 0.5, amDepth: 1, amSharpness: 600 },
        {
          wave: 'noise',
          freq: 3000,
          gain: 0.4,
          amRate: 0.5,
          amDepth: 1,
          amSharpness: 800,
          amPhase: 0.5,
        },
        {
          wave: 'sine',
          freq: 1700,
          gain: 0.55,
          amRate: 0.5,
          amDepth: 1,
          amSharpness: 600,
          amPhase: 0.5,
        },
      ],
    },
    0.25,
    { refDistance: 8 },
  ),
  ambTrainClatter: loopDef(
    {
      // The battery toy train on its wooden track: wheels rumbling on the
      // wood, a clack pair at every track joint (three per second at 9 m/s on
      // 3 m pieces) and the small motor's whine.
      period: 4,
      layers: [
        { wave: 'noise', freq: 320, gain: 0.12, amRate: 0.25, amDepth: 0.2 },
        { wave: 'noise', freq: 2400, gain: 0.9, amRate: 3, amDepth: 1, amSharpness: 60 },
        {
          wave: 'noise',
          freq: 2000,
          gain: 0.7,
          amRate: 3,
          amDepth: 1,
          amSharpness: 60,
          amPhase: 0.12,
        },
        { wave: 'square', freq: 230, gain: 0.04 },
        { wave: 'sine', freq: 460, gain: 0.05, amRate: 0.5, amDepth: 0.3 },
      ],
    },
    0.3,
    // Heard passing by: the loop follows the engine round the rug (P161).
    { refDistance: 10 },
  ),
  // Kitchen ambience (P115).
  ambFridgeHum: loopDef(
    {
      // The fridge's compressor: a 60 Hz motor whose strongest line is the
      // 120 Hz hum, with a few harmonics, a second 120 Hz line half a hertz
      // off so the hum slowly beats, and the condenser fan's soft hiss.
      period: 4,
      layers: [
        { wave: 'sine', freq: 120, gain: 0.32 },
        { wave: 'sine', freq: 120.5, gain: 0.12 },
        { wave: 'sine', freq: 60, gain: 0.14 },
        { wave: 'sine', freq: 240, gain: 0.07 },
        { wave: 'sine', freq: 360, gain: 0.03 },
        { wave: 'noise', freq: 700, gain: 0.1, amRate: 0.25, amDepth: 0.25 },
      ],
    },
    0.25,
    { refDistance: 12 },
  ),
  ambRangeHoodFan: loopDef(
    {
      // The range hood's extractor on low, heard through its filters: a dull
      // rush of air (one low-passed noise: the mesh filters and the duct take
      // the hiss off), the blade-pass tone of a four-blade fan at 1350 rpm
      // (90 Hz), the motor's shaft rate under it and a slight wobble as the air
      // catches the baffles.
      period: 4,
      layers: [
        { wave: 'noise', freq: 300, gain: 0.6, amRate: 0.5, amDepth: 0.12 },
        { wave: 'triangle', freq: 90, gain: 0.06 },
        { wave: 'sine', freq: 22.5, gain: 0.05 },
      ],
    },
    0.2,
    { refDistance: 14 },
  ),
  ambFaucetDrip: loopDef(
    {
      // The tap drips into the water standing in the sink: three drops a 4 s
      // period at uneven spacing (0.4, 1.6 and 2.8 s in), each a 30 ms plink
      // that rises in pitch as it rings, over the tick of the impact.
      period: 4,
      crossfade: 0.01,
      layers: [
        {
          wave: 'sine',
          freq: 1300,
          gain: 0.7,
          amRate: 0.25,
          amDepth: 1,
          amSharpness: 2500,
          amPhase: -0.15,
          chirp: 0.6,
        },
        {
          wave: 'noise',
          freq: 0,
          gain: 0.2,
          amRate: 0.25,
          amDepth: 1,
          amSharpness: 6000,
          amPhase: -0.15,
        },
        {
          wave: 'sine',
          freq: 1050,
          gain: 0.55,
          amRate: 0.25,
          amDepth: 1,
          amSharpness: 2500,
          amPhase: 0.15,
          chirp: 0.7,
        },
        {
          wave: 'noise',
          freq: 0,
          gain: 0.15,
          amRate: 0.25,
          amDepth: 1,
          amSharpness: 6000,
          amPhase: 0.15,
        },
        {
          wave: 'sine',
          freq: 1500,
          gain: 0.6,
          amRate: 0.25,
          amDepth: 1,
          amSharpness: 2500,
          amPhase: 0.55,
          chirp: 0.5,
        },
        {
          wave: 'noise',
          freq: 0,
          gain: 0.18,
          amRate: 0.25,
          amDepth: 1,
          amSharpness: 6000,
          amPhase: 0.55,
        },
      ],
    },
    0.22,
    { refDistance: 8 },
  ),
  // Home Theater ambience (P123).
  ambFilmSoundtrack: loopDef(
    {
      // The film playing through the speakers at a low level, heard from across
      // a carpeted room: a minor chord of strings that swells and falls (A, E,
      // A, C), their bowing as a soft band of noise, and dialogue as a murmur
      // (two syllable rates beating so the phrases never repeat in the 8 s
      // period, a slower swell for sentences). Everything sits under 1.5 kHz:
      // the couch and curtains take the top off.
      period: 8,
      layers: [
        { wave: 'sine', freq: 110, gain: 0.2, amRate: 0.125, amDepth: 0.6 },
        { wave: 'sine', freq: 164.8, gain: 0.12, amRate: 0.125, amDepth: 0.6, amPhase: 0.1 },
        { wave: 'sine', freq: 220, gain: 0.1, amRate: 0.25, amDepth: 0.5, amPhase: 0.3 },
        { wave: 'triangle', freq: 261.6, gain: 0.05, amRate: 0.125, amDepth: 0.7, amPhase: 0.5 },
        { wave: 'noise', freq: 500, gain: 0.25, amRate: 0.125, amDepth: 0.6 },
        { wave: 'noise', freq: 900, gain: 0.4, amRate: 4.5, amDepth: 0.85, amSharpness: 2 },
        {
          wave: 'triangle',
          freq: 180,
          gain: 0.1,
          amRate: 3.25,
          amDepth: 0.85,
          amSharpness: 2,
          amPhase: 0.3,
        },
        { wave: 'noise', freq: 700, gain: 0.3, amRate: 0.375, amDepth: 0.8, amPhase: 0.6 },
      ],
    },
    0.24,
    { refDistance: 30 },
  ),
  ambSubwooferBeat: loopDef(
    {
      // The film's score drives the subs: a kick on each pad's beat. The pads
      // fire 0.6 s of every 1.5 s, the right one half a cycle after the left
      // (`SUB_SCHEDULE`, P117), so the loop is one 1.5 s cycle with a thump at
      // the start of each window (0 and 0.75 s): an LFO of two cycles a period
      // whose peaks land 50 ms in. Each kick is a 90 Hz punch, a 45 Hz thump,
      // the port's chuff and a 35 Hz body that rings 0.15 s in.
      period: 1.5,
      crossfade: 0.01,
      layers: [
        {
          wave: 'sine',
          freq: 45,
          gain: 0.8,
          amRate: 4 / 3,
          amDepth: 1,
          amSharpness: 30,
          amPhase: 0.25 - (4 / 3) * 0.05,
        },
        {
          wave: 'sine',
          freq: 90,
          gain: 0.3,
          amRate: 4 / 3,
          amDepth: 1,
          amSharpness: 60,
          amPhase: 0.25 - (4 / 3) * 0.05,
        },
        {
          wave: 'noise',
          freq: 200,
          gain: 0.2,
          amRate: 4 / 3,
          amDepth: 1,
          amSharpness: 60,
          amPhase: 0.25 - (4 / 3) * 0.05,
        },
        {
          wave: 'sine',
          freq: 35,
          gain: 0.5,
          amRate: 4 / 3,
          amDepth: 1,
          amSharpness: 10,
          amPhase: 0.25 - (4 / 3) * 0.15,
        },
      ],
    },
    0.3,
    // Bass carries: heard across the room, from the bench to the couch.
    { refDistance: 40 },
  ),
  ambReceiverFan: loopDef(
    {
      // The AV receiver's cooling fan behind its vents: a small 40 mm fan's
      // airflow (a soft band of noise up to 2 kHz), its blade pass (7 blades at
      // 3000 rpm, 350 Hz, with a harmonic) and the power transformer's 100 Hz
      // mains hum. Steady.
      period: 4,
      layers: [
        { wave: 'noise', freq: 1800, gain: 0.35, amRate: 0.25, amDepth: 0.1 },
        { wave: 'sine', freq: 350, gain: 0.06 },
        { wave: 'sine', freq: 700, gain: 0.02 },
        { wave: 'sine', freq: 100, gain: 0.12 },
        { wave: 'sine', freq: 200, gain: 0.04 },
      ],
    },
    0.12,
    // A quiet box: heard up close, on the bench.
    { refDistance: 6 },
  ),
};

function loopDef(
  loop: LoopRecipe,
  volume: number,
  opts: Partial<Omit<SoundDef, 'synth' | 'volume' | 'loop'>> = {},
): SoundDef {
  return { ...def([], volume, { maxVoices: 1, rateJitter: 0, ...opts }), loop };
}

/** Render a sound's placeholder: its loop when it has one, else its one-shot recipe. */
export function renderSound(sound: Readonly<SoundDef>, sampleRate: number, seed = 1): Float32Array {
  return sound.loop
    ? renderLoop(sound.loop, sampleRate, seed)
    : renderSynth(sound.synth, sampleRate, seed);
}

/** Announcer placeholder: a two-note chime whose pitch is derived from the line name. */
export const ANNOUNCER_DEF: Omit<SoundDef, 'synth'> = {
  volume: 1,
  maxVoices: 1,
  refDistance: 8,
  rateJitter: 0,
};

export function announcerSoundId(line: AnnouncerLine): AnnouncerSoundId {
  return `announcer.${line}`;
}

export function isAnnouncerSound(id: SoundId): id is AnnouncerSoundId {
  return id.startsWith('announcer.');
}

/**
 * Lines with their own placeholder instead of the generic chime. "HEAD-SHOT"
 * (§5: sniper headshots) is two hard, falling syllables over a noise burst.
 */
export const ANNOUNCER_RECIPES: Readonly<Partial<Record<AnnouncerLine, readonly SynthLayer[]>>> = {
  headshot: [
    { wave: 'noise', freq: 3000, duration: 0.06, gain: 0.4 },
    { wave: 'saw', freq: 240, freqEnd: 200, duration: 0.2, gain: 0.6 },
    { wave: 'square', freq: 480, freqEnd: 400, duration: 0.2, gain: 0.25 },
    { wave: 'noise', freq: 4000, start: 0.24, duration: 0.05, gain: 0.4 },
    { wave: 'saw', freq: 180, freqEnd: 130, start: 0.26, duration: 0.32, gain: 0.6 },
    { wave: 'square', freq: 360, freqEnd: 260, start: 0.26, duration: 0.32, gain: 0.25 },
  ],
};

export function announcerSynth(line: string): readonly SynthLayer[] {
  const recipe = ANNOUNCER_RECIPES[line as AnnouncerLine];
  if (recipe) return recipe;
  let h = 2166136261;
  for (let i = 0; i < line.length; i++) h = Math.imul(h ^ line.charCodeAt(i), 16777619);
  const base = 330 + ((h >>> 0) % 12) * 30;
  return [
    { wave: 'triangle', freq: base, duration: 0.18, gain: 0.7 },
    { wave: 'triangle', freq: base * 1.5, start: 0.16, duration: 0.3, gain: 0.7 },
  ];
}

/** Mix definition and recipe for any sound id. */
export function soundDef(id: SoundId): SoundDef {
  if (isAnnouncerSound(id)) {
    return { ...ANNOUNCER_DEF, synth: announcerSynth(id.slice('announcer.'.length)) };
  }
  return SOUNDS[id];
}
