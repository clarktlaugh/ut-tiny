import type { Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AudioBackend, VoiceHandle } from '../audio';
import type { SoundCue } from '../audio/eventSounds';
import { MemoryStorage, SettingsStore } from '../app/settings';
import type { FrameScheduler } from '../session/gameLoop';
import { NO_ENTITY, type SimEvent, type WorldState } from '../sim/types';
import type { Camera, Scene, WebGLRenderer } from 'three';
import type {
  OverlayDraw,
  PostPassName,
  PostPipeline,
  PostPreset,
  QualityPreset,
} from '../render/post';
import { POST_PRESETS, presetPasses } from '../render/post';
import { LAUNDRY_ROOM } from '../maps/laundry-room';
import { fakeArtSource } from '../render/art/fakeArtSource';
import {
  artQuery,
  createClient,
  resolveArtManifest,
  type ClientFrame,
  type ClientRenderer,
  type ClientWindow,
  type PostFactoryContext,
} from './client';
import { fxPlugin, hudPlugin, type FxLike } from './plugins';
import { findPawn } from './viewTarget';
import { eyePosition } from '../sim/weapons/core/geometry';

class FakeRenderer implements ClientRenderer {
  autoClear = true;
  pixelRatio = 0;
  size: [number, number] = [0, 0];
  renders = 0;
  depthClears = 0;
  disposed = false;
  setPixelRatio(r: number): void {
    this.pixelRatio = r;
  }
  setSize(w: number, h: number): void {
    this.size = [w, h];
  }
  clearDepth(): void {
    this.depthClears++;
  }
  render(): void {
    this.renders++;
  }
  dispose(): void {
    this.disposed = true;
  }
}

class FakeAudio implements AudioBackend<number> {
  sampleRate = 8000;
  state = 'suspended';
  cues: SoundCue[] = [];
  disposed = false;
  now(): number {
    return 0;
  }
  async resume(): Promise<void> {
    this.state = 'running';
  }
  createBuffer(samples: Float32Array): number {
    return samples.length;
  }
  async decode(data: ArrayBuffer): Promise<number> {
    return data.byteLength;
  }
  duration(b: number): number {
    return b / this.sampleRate;
  }
  play(_b: number, cue: SoundCue): VoiceHandle {
    this.cues.push(cue);
    return { stop() {}, setPosition() {} };
  }
  setBusGain(): void {}
  setMasterGain(): void {}
  dispose(): void {
    this.disposed = true;
  }
}

class FakeWindow extends EventTarget {
  innerWidth = 800;
  innerHeight = 400;
  devicePixelRatio = 3;
}

/** Never schedules; tests drive frames with `session.advance`. */
const MANUAL: FrameScheduler = { request: () => 0, cancel: () => {} };

async function setup() {
  const renderer = new FakeRenderer();
  const audio = new FakeAudio();
  const win = new FakeWindow();
  const client = await createClient({
    canvas: {} as HTMLCanvasElement,
    seed: 3,
    touch: false,
    renderer,
    audio,
    window: win as unknown as ClientWindow,
    settings: new SettingsStore(new MemoryStorage()),
    scheduler: MANUAL,
    pauseOnBlur: false,
  });
  return { client, renderer, audio, win };
}

function run(client: Awaited<ReturnType<typeof setup>>['client'], frames: number): SimEvent[] {
  const events: SimEvent[] = [];
  const off = client.session.onTick((ev) => events.push(...ev));
  for (let i = 0; i < frames; i++) client.session.advance(1 / 60);
  off();
  return events;
}

describe('client shell', () => {
  it('spawns the local player in the laundry room, walks, jumps and fires the assault rifle', async () => {
    const { client, renderer, audio } = await setup();
    try {
      expect(client.world.options.map.name).toBe('laundry-room');
      expect(client.localPawn).not.toBe(NO_ENTITY);

      const spawn = run(client, 150);
      expect(spawn.some((e) => e.type === 'respawn' && e.pawn === client.localPawn)).toBe(true);
      const start = findPawn(client.world.getState(), client.localPawn)!;
      expect(start.alive).toBe(true);
      expect(start.weapon).toBe('assault');

      // Walk forward for a second.
      client.player.input.press('KeyW', 0);
      run(client, 60);
      client.player.input.release('KeyW');
      const walked = findPawn(client.world.getState(), client.localPawn)!;
      const moved = Math.hypot(
        walked.position.x - start.position.x,
        walked.position.z - start.position.z,
      );
      expect(moved).toBeGreaterThan(2);

      // Jump.
      run(client, 30);
      client.player.input.press('Space', 2000);
      const jump = run(client, 10);
      client.player.input.release('Space');
      expect(jump.some((e) => e.type === 'jump' && e.pawn === client.localPawn)).toBe(true);
      run(client, 90);

      // Fire the assault rifle (spawn protection ends on firing). Audio plays once resumed.
      await audio.resume();
      client.player.input.press('Mouse0', 4000);
      const fire = run(client, 30);
      client.player.input.release('Mouse0');
      const shots = fire.filter(
        (e) => e.type === 'shotFired' && e.pawn === client.localPawn && e.weapon === 'assault',
      );
      expect(shots.length).toBeGreaterThan(0);

      // Audio heard the shots; the world and the view model pass were drawn.
      expect(audio.cues.some((c) => c.sound.startsWith('assault'))).toBe(true);
      expect(renderer.renders).toBeGreaterThan(300);
      expect(renderer.depthClears).toBeGreaterThan(0);
      expect(renderer.autoClear).toBe(true);

      // The camera sits at the pawn's eyes and our own body is hidden.
      const pawn = findPawn(client.world.getState(), client.localPawn)!;
      const eye = eyePosition(pawn);
      expect(client.camera.position.distanceTo(eye as never)).toBeLessThan(0.5);
      expect(client.target?.kind).toBe('pawn');
      expect(client.view.objectFor(client.localPawn)?.visible).toBe(false);
    } finally {
      client.dispose();
    }
  });

  it('sizes the renderer and camera and follows window resizes', async () => {
    const { client, renderer, win } = await setup();
    try {
      expect(renderer.size).toEqual([800, 400]);
      expect(renderer.pixelRatio).toBe(2); // dpr 3 capped at 2, render scale 1
      expect(client.camera.aspect).toBeCloseTo(2);
      win.innerWidth = 400;
      win.innerHeight = 800;
      win.dispatchEvent(new Event('resize'));
      expect(renderer.size).toEqual([400, 800]);
      expect(client.camera.aspect).toBeCloseTo(0.5);
      expect(client.camera.fov).toBeLessThanOrEqual(110);
      client.settings.update({ renderScale: 0.5 });
      expect(renderer.pixelRatio).toBe(1);
    } finally {
      client.dispose();
    }
  });

  it('mounts plugins for ticks, frames, resize and dispose', async () => {
    const { client, renderer, audio } = await setup();
    const log = { ticks: 0, frames: 0, after: 0, resized: [] as number[][], disposed: 0 };
    let lastFrame: ClientFrame | null = null;
    const off = client.use({
      tick: () => log.ticks++,
      frame: (f) => {
        log.frames++;
        lastFrame = f;
      },
      afterRender: () => log.after++,
      resize: (w, h) => log.resized.push([w, h]),
      dispose: () => log.disposed++,
    });
    expect(log.resized).toEqual([[800, 400]]);
    run(client, 5);
    expect(log.ticks).toBe(5);
    expect(log.frames).toBe(5);
    expect(log.after).toBe(5);
    expect(lastFrame!.camera).toBe(client.camera);
    expect(lastFrame!.localPawn).toBe(client.localPawn);
    off();
    expect(log.disposed).toBe(1);
    run(client, 2);
    expect(log.ticks).toBe(5);

    client.use({ dispose: () => log.disposed++ });
    client.dispose();
    expect(log.disposed).toBe(2);
    expect(renderer.disposed).toBe(false); // the caller owns an injected renderer
    expect(audio.disposed).toBe(true);
  });

  it('drives FX and HUD adapters', async () => {
    const { client } = await setup();
    const calls: string[] = [];
    const fx: FxLike = {
      root: { name: 'fx' } as Object3D,
      handleEvents: () => calls.push('fx.events'),
      update: () => calls.push('fx.update'),
      dispose: () => calls.push('fx.dispose'),
    };
    const added: Object3D[] = [];
    const scene = {
      add: (o: Object3D) => added.push(o),
      remove: (o: Object3D) => added.splice(added.indexOf(o), 1),
    } as unknown as Object3D;
    const offFx = client.use(fxPlugin(scene, fx));
    const states: Readonly<WorldState>[] = [];
    const offHud = client.use(
      hudPlugin({
        handleEvents: () => calls.push('hud.events'),
        update: (s) => {
          states.push(s);
          calls.push('hud.update');
        },
      }),
    );
    expect(added).toEqual([fx.root]);
    run(client, 1);
    expect(calls).toEqual(['fx.events', 'hud.events', 'fx.update', 'hud.update']);
    expect(states[0]).toBe(client.world.getState());
    offFx();
    offHud();
    expect(added).toEqual([]);
    expect(calls.at(-1)).toBe('fx.dispose');
    client.dispose();
  });

  it('pauses on blur and resumes audio on the first gesture', async () => {
    const win = new FakeWindow();
    const doc = Object.assign(new EventTarget(), {
      visibilityState: 'visible',
      pointerLockElement: null,
      exitPointerLock: () => {},
    });
    const canvas = Object.assign(new EventTarget(), { requestPointerLock: () => {} });
    const audio = new FakeAudio();
    const client = await createClient({
      canvas: canvas as unknown as HTMLCanvasElement,
      touch: false,
      renderer: new FakeRenderer(),
      audio,
      window: win as unknown as ClientWindow,
      document: doc as unknown as Document,
      settings: new SettingsStore(new MemoryStorage()),
      scheduler: MANUAL,
    });
    try {
      expect(client.pointer).not.toBeNull();
      expect(client.session.paused).toBe(false);
      win.dispatchEvent(new Event('blur'));
      expect(client.session.paused).toBe(true);
      win.dispatchEvent(new Event('focus'));
      expect(client.session.paused).toBe(false);

      expect(audio.state).toBe('suspended');
      win.dispatchEvent(new Event('pointerdown'));
      await Promise.resolve();
      await Promise.resolve();
      expect(audio.state).toBe('running');
    } finally {
      client.dispose();
    }
  });

  it('feeds the local pawn from the touch controller when touch is on', async () => {
    const mounted: unknown[] = [];
    const client = await createClient({
      canvas: {} as HTMLCanvasElement,
      touch: true,
      touchSettings: { lookSensitivity: 1, invertY: false },
      mountInputOverlay: (o) => mounted.push(o),
      renderer: new FakeRenderer(),
      audio: false,
      window: new FakeWindow() as unknown as ClientWindow,
      settings: new SettingsStore(new MemoryStorage()),
      scheduler: MANUAL,
      pauseOnBlur: false,
    });
    try {
      expect(client.touch).not.toBeNull();
      expect(client.controller).toBe(client.touch);
      expect(client.pointer).toBeNull();
      expect(mounted).toHaveLength(1);
      run(client, 150);
      const before = findPawn(client.world.getState(), client.localPawn)!;
      expect(before.alive).toBe(true);
      client.touch!.input.stickDown(0, 0, 0);
      client.touch!.input.stickMove(0, -200);
      run(client, 60);
      const after = findPawn(client.world.getState(), client.localPawn)!;
      expect(
        Math.hypot(after.position.x - before.position.x, after.position.z - before.position.z),
      ).toBeGreaterThan(2);
    } finally {
      client.dispose();
    }
    expect(mounted.at(-1)).toBeNull();
  });

  it('draws the world through the post chain, follows the canvas size and the quality preset', async () => {
    const renderer = new FakeRenderer();
    const win = new FakeWindow();
    const settings = new SettingsStore(new MemoryStorage());
    settings.update({ quality: 'high' });
    let post: FakePost | null = null;
    let context: PostFactoryContext | null = null;
    const client = await createClient({
      canvas: {} as HTMLCanvasElement,
      seed: 3,
      touch: false,
      renderer,
      audio: false,
      window: win as unknown as ClientWindow,
      settings,
      scheduler: MANUAL,
      pauseOnBlur: false,
      exposure: 0.9,
      post: (c) => {
        context = c;
        return (post = new FakePost(c.quality));
      },
    });
    try {
      expect(client.post).toBe(post);
      expect(context!.quality).toBe('high');
      expect(context!.scene).toBe(client.scene);
      expect(context!.exposure).toBe(0.9);
      expect(post!.sizes.at(-1)).toEqual([800, 400, 2]);

      run(client, 150);
      // The world goes through the chain, not straight to the renderer...
      expect(post!.renders).toBe(150);
      expect(post!.lastCamera).toBe(client.camera);
      expect(renderer.renders).toBe(0);
      // ...and the view model is drawn onto the chain's frame by the overlay.
      post!.lastOverlay!(renderer as unknown as WebGLRenderer);
      expect(renderer.depthClears).toBe(1);
      expect(renderer.renders).toBe(1);

      // Composer size follows the canvas.
      win.innerWidth = 640;
      win.innerHeight = 360;
      win.dispatchEvent(new Event('resize'));
      expect(post!.sizes.at(-1)).toEqual([640, 360, 2]);

      // Quality changes reach the chain; low's render scale applies to the default pixel ratio.
      settings.update({ quality: 'low' });
      expect(post!.preset.level).toBe('low');
      expect(renderer.pixelRatio).toBe(1.5); // dpr 3 capped at 2 × 0.75
      expect(post!.sizes.at(-1)).toEqual([640, 360, 1.5]);
      expect(client.viewTargetSettings.allowPip).toBe(false);
    } finally {
      client.dispose();
    }
    expect(post!.disposed).toBe(true);
  });

  it('builds no chain on a fake renderer unless given a factory', async () => {
    const { client } = await setup();
    try {
      expect(client.post).toBeNull();
    } finally {
      client.dispose();
    }
  });
});

class FakePost implements PostPipeline {
  enabled = true;
  exposure = 1;
  preset: Readonly<PostPreset>;
  renders = 0;
  sizes: [number, number, number][] = [];
  lastCamera: Camera | null = null;
  lastOverlay: OverlayDraw | null = null;
  disposed = false;
  constructor(level: QualityPreset) {
    this.preset = POST_PRESETS[level];
  }
  get passes(): readonly PostPassName[] {
    return presetPasses(this.preset);
  }
  get bufferSize() {
    const [w, h, r] = this.sizes.at(-1) ?? [1, 1, 1];
    return { width: w * r, height: h * r };
  }
  setQuality(level: QualityPreset): void {
    this.preset = POST_PRESETS[level];
  }
  setPassEnabled(): boolean {
    return true;
  }
  resetPasses(): void {}
  isPassEnabled(name: PostPassName): boolean {
    return this.passes.includes(name);
  }
  setSize(width: number, height: number, pixelRatio: number): void {
    this.sizes.push([width, height, pixelRatio]);
  }
  render(_scene: Scene, camera: Camera, overlay?: OverlayDraw): void {
    this.renders++;
    this.lastCamera = camera;
    this.lastOverlay = overlay ?? null;
  }
  renderInset(): boolean {
    return false;
  }
  dispose(): void {
    this.disposed = true;
  }
}

class ArtFakePost implements PostPipeline {
  enabled = true;
  exposure = 1.1;
  readonly preset: PostPreset = POST_PRESETS.medium;
  readonly passes: readonly PostPassName[] = [];
  readonly bufferSize = { width: 1, height: 1 };
  setQuality(): void {}
  setPassEnabled(): boolean {
    return false;
  }
  resetPasses(): void {}
  isPassEnabled(): boolean {
    return false;
  }
  setSize(): void {}
  render(): void {}
  renderInset(): boolean {
    return false;
  }
  dispose(): void {}
}

/** Enough of a document for `data-ready` and the touch path (no DOM). */
class FakeDocument extends EventTarget {
  body = { dataset: {} as Record<string, string> };
  pointerLockElement = null;
  exitPointerLock(): void {}
}

describe('client shell with art', () => {
  const artMap = { ...LAUNDRY_ROOM, art: { manifest: '/maps/laundry/art.json' } };

  async function artClient(search: string, options: { fail?: RegExp } = {}) {
    const win = new FakeWindow() as FakeWindow & { location: { search: string } };
    win.location = { search };
    const doc = new FakeDocument();
    const source = fakeArtSource(options.fail ? { fail: options.fail } : {});
    const post = new ArtFakePost();
    const client = await createClient({
      canvas: {} as HTMLCanvasElement,
      map: artMap,
      touch: true,
      mountInputOverlay: () => {},
      renderer: new FakeRenderer(),
      audio: false,
      window: win as unknown as ClientWindow,
      document: doc as unknown as Document,
      settings: new SettingsStore(new MemoryStorage()),
      scheduler: MANUAL,
      pauseOnBlur: false,
      post: () => post,
      art: { source, textureIndex: null },
    });
    return { client, source, doc, post };
  }

  it('loads the map art, hands the manifest exposure to the post chain and sets data-ready after the first frame', async () => {
    const { client, source, doc, post } = await artClient('');
    expect(client.artStatus).toBe('loading');
    expect(doc.body.dataset.ready).toBeUndefined();
    const result = await client.artReady;
    expect(result?.ok).toBe(true);
    expect(client.artStatus).toBe('on');
    expect(post.exposure).toBe(19); // the fake manifest's exposure
    expect(source.calls[0]).toBe('/maps/laundry/art.json');
    expect(client.view.art).not.toBeNull();
    expect(client.view.mapView.brushes.visible).toBe(false);
    // Not ready until a frame is drawn too.
    await Promise.resolve();
    expect(doc.body.dataset.ready).toBeUndefined();
    client.session.advance(1 / 60);
    await client.ready;
    expect(doc.body.dataset.ready).toBe('1');
    // A frame with the art on lights the view model from the probes and anchors the fallback.
    client.session.advance(1 / 60);
    const probes = client.view.art!.probes;
    expect(probes.isAttached(client.viewModel.scene)).toBe(true);
    client.dispose();
    expect(client.view.art).toBeNull();
    expect(probes.size).toBe(0);
  });

  it('falls back to the grey box on a failed bundle: one warning, default exposure, still ready', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { client, doc, post } = await artClient('', { fail: /scene\.glb/ });
      const result = await client.artReady;
      expect(result?.ok).toBe(false);
      expect(client.artStatus).toBe('failed');
      expect(post.exposure).toBe(1.1);
      expect(client.view.mapView.brushes.visible).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();
      client.session.advance(1 / 60);
      await client.ready;
      expect(doc.body.dataset.ready).toBe('1');
      client.dispose();
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it('stays off with ?art=0 and when a fake renderer has no asset source', async () => {
    const off = await artClient('?art=0');
    expect(await off.client.artReady).toBeNull();
    expect(off.client.artStatus).toBe('off');
    expect(off.source.calls).toEqual([]);
    off.client.session.advance(1 / 60);
    await off.client.ready;
    expect(off.doc.body.dataset.ready).toBe('1');
    off.client.dispose();

    const noSource = await createClient({
      canvas: {} as HTMLCanvasElement,
      map: artMap,
      touch: false,
      renderer: new FakeRenderer(),
      audio: false,
      window: new FakeWindow() as unknown as ClientWindow,
      settings: new SettingsStore(new MemoryStorage()),
      scheduler: MANUAL,
      pauseOnBlur: false,
    });
    expect(await noSource.artReady).toBeNull();
    expect(noSource.artStatus).toBe('off');
    noSource.dispose();
  });

  it('resolves the manifest from the query, the option and the map', () => {
    const map = { art: { manifest: '/m.json' } };
    expect(resolveArtManifest(map, undefined, '')).toBe('/m.json');
    expect(resolveArtManifest(map, true, '')).toBe('/m.json');
    expect(resolveArtManifest(map, false, '')).toBeNull();
    expect(resolveArtManifest(map, false, '?art=1')).toBe('/m.json');
    expect(resolveArtManifest(map, true, '?art=0')).toBeNull();
    expect(resolveArtManifest({}, true, '?art=1')).toBeNull();
    expect(resolveArtManifest({}, { manifest: '/o.json' }, '')).toBe('/o.json');
    expect(resolveArtManifest(map, { manifest: '/o.json' }, '')).toBe('/o.json');
    expect(artQuery('?art=0')).toBe(false);
    expect(artQuery('?x=1&art=1')).toBe(true);
    expect(artQuery('')).toBeUndefined();
  });
});

/** A backend with loop and reverb support, so the default ambience can be heard. */
class LoopAudio extends FakeAudio {
  loops: string[] = [];
  stopped = 0;
  reverbs: (number | null)[] = [];
  playLoop(_b: number, cue: { sound: string }): VoiceHandle {
    this.loops.push(cue.sound);
    return { stop: () => void this.stopped++, setPosition: () => {} };
  }
  setReverb(impulse: unknown, wet: number): void {
    this.reverbs.push(impulse ? wet : null);
  }
}

describe('client shell ambience (P75)', () => {
  async function ambienceClient(
    extra: { ambience?: boolean; audio?: false; map?: typeof LAUNDRY_ROOM } = {},
  ) {
    const audio = new LoopAudio();
    const client = await createClient({
      canvas: {} as HTMLCanvasElement,
      seed: 3,
      touch: false,
      renderer: new FakeRenderer(),
      audio: extra.audio ?? audio,
      window: new FakeWindow() as unknown as ClientWindow,
      settings: new SettingsStore(new MemoryStorage()),
      scheduler: MANUAL,
      pauseOnBlur: false,
      ...(extra.ambience !== undefined ? { ambience: extra.ambience } : {}),
      ...(extra.map ? { map: extra.map } : {}),
    });
    return { client, audio };
  }

  it('plays the map ambience by default once audio runs, and stops it on dispose', async () => {
    const { client, audio } = await ambienceClient();
    expect(audio.reverbs).toHaveLength(1);
    expect(audio.reverbs[0]).toBeGreaterThan(0);
    client.session.advance(1 / 60);
    expect(audio.loops).toEqual([]);
    await audio.resume();
    client.session.advance(1 / 60);
    expect([...audio.loops].sort()).toEqual(['ambDryerTumble', 'ambWasherSlosh']);
    client.dispose();
    expect(audio.stopped).toBe(2);
    expect(audio.reverbs.at(-1)).toBeNull();
  });

  it('stays silent with ambience: false, without audio and on a map without loops', async () => {
    const off = await ambienceClient({ ambience: false });
    await off.audio.resume();
    off.client.session.advance(1 / 60);
    expect(off.audio.loops).toEqual([]);
    expect(off.audio.reverbs).toEqual([]);
    off.client.dispose();

    const mute = await ambienceClient({ audio: false });
    expect(mute.client.audio).toBeNull();
    mute.client.dispose();

    const quiet = await ambienceClient({
      map: { ...LAUNDRY_ROOM, ambience: { ...LAUNDRY_ROOM.ambience, loops: [] } },
    });
    await quiet.audio.resume();
    quiet.client.session.advance(1 / 60);
    expect(quiet.audio.loops).toEqual([]);
    expect(quiet.audio.reverbs).toEqual([]);
    quiet.client.dispose();
  });
});
