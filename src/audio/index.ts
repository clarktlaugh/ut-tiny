/**
 * Audio (docs/DESIGN.md §8.4): buses, positional sources driven by sim
 * events, placeholder sounds and AudioContext resume.
 *
 * Wiring (done by the app / match flow packet):
 *
 * ```ts
 * const backend = new ThreeAudioBackend();
 * camera.add(backend.listener);
 * scene.add(backend.root);
 * const audio = new AudioSystem(backend, { volume: settings.volume });
 * resumeOnGesture(window, backend.listener.context);
 * session.onTick((events, state) => audio.handleTick(events, state, session.localPawnId));
 * settingsStore.subscribe((s) => audio.setVolume(s.volume));
 * const ambience = new Ambience(audio, map); // or client.use(ambiencePlugin(client.audio, map))
 * ambience.start(); // then ambience.update() every frame
 * ```
 */
export {
  Ambience,
  AMBIENCE_POSITIONS,
  AMBIENCE_SOUNDS,
  ambienceLayers,
  type AmbienceAudio,
  type AmbienceLayer,
  type AmbienceOptions,
  type AmbienceSoundDef,
} from './ambience';
export {
  AudioSystem,
  DEFAULT_MAX_VOICES,
  type AudioBackend,
  type AudioSystemOptions,
  type LoopCue,
  type VoiceHandle,
} from './audioSystem';
export {
  BUSES,
  BUS_TRIM,
  busGains,
  REVERB_BUSES,
  REVERB_PRESETS,
  reverbPreset,
  type Bus,
  type ReverbPreset,
} from './buses';
export {
  cuesForEvent,
  cuesForEvents,
  EXPLOSION_SOUNDS,
  FIRE_SOUNDS,
  HEADSHOT_ANNOUNCED,
  HITSCAN_IMPACT,
  PICKUP_SOUNDS,
  LAND_HARD_SPEED,
  LAND_SILENT_SPEED,
  seededCue,
  type CueContext,
  type SoundCue,
} from './eventSounds';
export { StateSoundTracker } from './stateSounds';
export { RESUME_EVENTS, resumeAudio, resumeOnGesture, type ResumableContext } from './resume';
export {
  ANNOUNCER_RECIPES,
  DISTANCE_MODEL,
  SOUND_FILES,
  SOUND_IDS,
  SOUNDS,
  announcerSoundId,
  renderSound,
  soundDef,
  soundUrl,
  type SoundDef,
  type SoundId,
} from './sounds';
export {
  periodicRate,
  renderImpulse,
  renderLoop,
  renderSynth,
  type ImpulseSpec,
  type LoopLayer,
  type LoopRecipe,
  type StereoSamples,
  type SynthLayer,
  type Waveform,
} from './synth';
export { ThreeAudioBackend, type ThreeAudioBackendOptions } from './threeBackend';
