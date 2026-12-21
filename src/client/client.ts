/**
 * Client shell (docs/DESIGN.md §8, §8.3, §8.4): the one reusable client every
 * demo and, later, the game runs on.
 *
 * `createClient` builds a `World` (P29) unless one is given, runs it in a
 * `LocalSession`, takes the local player's input from `PlayerController`
 * (keyboard and mouse with pointer lock) or, on touch devices, the P27 touch
 * controls, mirrors the world with `SceneView`, resolves the view target
 * (`ViewTargetController`: pawn eyes, translocator disc cam, Redeemer nose
 * cam, §5.1), draws the first-person view model and the picture-in-picture
 * body view while on the disc cam, moves the audio listener with the view
 * target and plays audio from the tick events. It handles resize, pause on
 * blur and audio resume on the first gesture.
 *
 * Extra layers (FX, HUD, overlays, debug panels) mount through `use(plugin)`
 * without editing the shell; see `plugins.ts` for FX and HUD adapters.
 *
 * On a real `WebGLRenderer` the world is drawn through the post chain
 * (`client.post`, `src/render/post/`): AO, bloom, ACES tonemapping, FXAA or
 * SMAA and a light grade, chosen by the settings' quality preset. The view
 * model is drawn inside the chain after AO; the picture-in-picture body view
 * goes through a short chain on high and straight to the canvas otherwise.
 */
import {
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  WebGLRenderer,
  type Camera,
  type Scene,
} from 'three';
import { AudioSystem, ThreeAudioBackend, resumeOnGesture, type AudioBackend } from '../audio';
import { SettingsStore, type QualityPreset } from '../app/settings';
import { PlayerController } from '../controllers/player/playerController';
import { attachPlayerInput, type PlayerInputBinding } from '../controllers/player/pointerLock';
import { TouchController } from '../controllers/touch/touchController';
import { TouchInput } from '../controllers/touch/touchInput';
import { TouchOverlay } from '../controllers/touch/overlay';
import { loadTouchSettings, type TouchSettings } from '../controllers/touch/touchSettings';
import { PICKUPS } from '../data/pickups';
import { WEAPONS } from '../data/weapons';
import { LAUNDRY_ROOM } from '../maps/laundry-room';
import { LoopbackTransport } from '../net/loopback';
import type { Unsubscribe } from '../net/transport';
import type { Rect } from '../render/overlays/layout';
import {
  PostChain,
  applyShadowPreset,
  postPreset,
  type PostPipeline,
  type ShadowMapOwner,
} from '../render/post';
import { SceneView } from '../render/scene/sceneView';
import type { ViewTarget, ViewTargetResolver, ViewTargetSettings } from '../render/viewTarget';
import { ViewModel, type ViewModelRenderer } from '../render/viewmodel/viewModel';
import type { FrameScheduler, PauseReason } from '../session/gameLoop';
import { LocalSession } from '../session/localSession';
import { createWorld } from '../sim/world';
import type {
  Controller,
  MapDef,
  PawnId,
  PawnState,
  PlayerProfile,
  Pose,
  RulesConfig,
  SimEvent,
  World,
  WorldState,
} from '../sim/types';
import {
  DEFAULT_VIEW_TARGET_SETTINGS,
  IDLE_CAM_STATUS,
  ViewTargetController,
  bodyEyePose,
  findPawn,
  type CamStatus,
} from './viewTarget';
import { cameraFov, defaultPixelRatio, wantsTouch } from './viewport';

/** Rules for a free-play client: no limits, weapon stay, the §6 defaults otherwise. */
export const CLIENT_RULES: Readonly<RulesConfig> = Object.freeze({
  fragLimit: 0,
  timeLimit: 0,
  weaponStay: true,
  spawnProtection: 2,
  respawnDelay: 1,
  udamageEnabled: true,
});

/** What the client needs from a renderer (`WebGLRenderer` satisfies it; tests pass a fake). */
export interface ClientRenderer extends ViewModelRenderer {
  setPixelRatio(ratio: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  dispose(): void;
  /** Scissored sub-view, used for the picture-in-picture body view when all three exist. */
  setViewport?(x: number, y: number, width: number, height: number): void;
  setScissor?(x: number, y: number, width: number, height: number): void;
  setScissorTest?(enabled: boolean): void;
}

/** What a post factory gets to build the chain from. */
export interface PostFactoryContext {
  readonly renderer: ClientRenderer;
  readonly scene: Scene;
  readonly camera: Camera;
  readonly quality: QualityPreset;
  readonly exposure?: number;
}

/** Builds the post chain; return null to draw straight to the canvas. */
export type PostFactory = (context: PostFactoryContext) => PostPipeline | null;

/** Something that can be shown above the canvas (the touch controls). */
export interface ClientInputOverlay {
  mount(root: HTMLElement): void;
  unmount(): void;
}

/** One rendered frame, as plugins see it. */
export interface ClientFrame {
  /** Seconds since the previous frame (clamped to 0.1). */
  readonly dt: number;
  /** Interpolation factor between `prev` and `state`. */
  readonly alpha: number;
  readonly prev: Readonly<WorldState> | null;
  readonly state: Readonly<WorldState>;
  readonly localPawn: PawnId;
  /** The local pawn in `state`, if it exists. */
  readonly pawn: Readonly<PawnState> | undefined;
  readonly target: Readonly<ViewTarget>;
  readonly pose: Readonly<Pose>;
  readonly camera: PerspectiveCamera;
  /** Remote-view status for the cam overlays (launch clock, static burst, body damage, PiP rect). */
  readonly cam: Readonly<CamStatus>;
}

/**
 * A layer mounted on the client. Every hook is optional. `tick` runs after
 * each simulation tick with its events; `frame` runs each frame after the
 * camera is placed and before drawing; `afterRender` after the world and the
 * view model are drawn; `resize` with the new drawing size.
 */
export interface ClientPlugin {
  tick?(events: readonly SimEvent[], state: Readonly<WorldState>): void;
  frame?(frame: ClientFrame): void;
  afterRender?(frame: ClientFrame): void;
  resize?(width: number, height: number): void;
  /** Called when the plugin is removed or the client disposed. */
  dispose?(): void;
}

/** Minimal window the client listens to (resize, blur, visibility, gestures). */
export type ClientWindow = Pick<
  Window,
  | 'addEventListener'
  | 'removeEventListener'
  | 'dispatchEvent'
  | 'innerWidth'
  | 'innerHeight'
  | 'devicePixelRatio'
>;

export interface ClientOptions {
  canvas: HTMLCanvasElement;
  /** Map to load when no `world` is given (default the laundry room). */
  map?: MapDef;
  seed?: number;
  rules?: RulesConfig;
  /** A world to run instead of building one with `createWorld`. */
  world?: World;
  /** The local player's profile. */
  profile?: PlayerProfile;
  /** Shared settings; defaults to a store backed by localStorage. */
  settings?: SettingsStore;
  /** Touch controls on or off; defaults to a coarse pointer, overridden by `?touch=1` / `?touch=0`. */
  touch?: boolean;
  touchSettings?: Readonly<TouchSettings>;
  /**
   * Where input overlays go. A demo shell passes its `setInputOverlay`; by
   * default the overlay mounts into `overlayRoot`.
   */
  mountInputOverlay?: (overlay: ClientInputOverlay | null) => void;
  /** Parent for input overlays when `mountInputOverlay` is not given (default `document.body`). */
  overlayRoot?: HTMLElement;
  /** Defaults to a `WebGLRenderer` on `canvas`. */
  renderer?: ClientRenderer;
  /** Shadows on the default renderer (default true). */
  shadows?: boolean;
  /** MSAA on the default renderer (default true); ignored while the post chain runs (it does FXAA/SMAA). */
  antialias?: boolean;
  /**
   * Post chain: true (default) builds `PostChain` on a `WebGLRenderer`, false
   * draws straight to the canvas, a function builds a custom pipeline (tests,
   * the art renderer).
   */
  post?: boolean | PostFactory;
  /** ACES exposure for the post chain (default `DEFAULT_EXPOSURE`; P72 reads it from the map's art manifest). */
  exposure?: number;
  /** Device pixel ratio to draw at; default `min(dpr, 2) × settings.renderScale`. */
  pixelRatio?: () => number;
  /** Drawing size in CSS pixels; default the window's inner size. */
  size?: () => { width: number; height: number };
  /** Audio backend, or false for none; defaults to a `ThreeAudioBackend`. */
  audio?: AudioBackend | false;
  viewTargetResolver?: ViewTargetResolver;
  viewTargetSettings?: Readonly<ViewTargetSettings>;
  window?: ClientWindow;
  document?: Document;
  /** Frame scheduler for the loop (default `requestAnimationFrame`). */
  scheduler?: FrameScheduler;
  /** Pause while the window is blurred or the page hidden (default true). */
  pauseOnBlur?: boolean;
  /** Start the loop right away (default true). */
  autoStart?: boolean;
  /** Called when pointer lock is gained or lost on desktop. */
  onLockChange?: (locked: boolean) => void;
}

export interface Client {
  readonly world: World;
  readonly session: LocalSession;
  readonly settings: SettingsStore;
  readonly localPawn: PawnId;
  readonly player: PlayerController;
  /** The touch controller when touch controls are on, else null. */
  readonly touch: TouchController | null;
  /** The controller feeding the local pawn (touch or player). */
  readonly controller: Controller;
  readonly view: SceneView;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly viewModel: ViewModel;
  readonly renderer: ClientRenderer;
  /** The post chain the world is drawn through, or null (fake renderer, `post: false`). */
  readonly post: PostPipeline | null;
  readonly audio: AudioSystem | null;
  /** Pointer-lock binding (desktop only). */
  readonly pointer: PlayerInputBinding | null;
  /** The view target of the last frame. */
  readonly target: Readonly<ViewTarget> | null;
  /** Remote-view status of the last frame. */
  readonly cam: Readonly<CamStatus>;
  /** Where the audio listener sat on the last frame (the camera, or the body on the disc cam). */
  readonly listenerPose: Readonly<Pose> | null;
  /** View-target settings in force (PiP follows the quality preset unless overridden). */
  readonly viewTargetSettings: Readonly<ViewTargetSettings>;
  /** Resolves after the first frame is drawn. */
  readonly firstFrame: Promise<void>;
  /** Mount a layer. Returns a function that removes it (and calls its `dispose`). */
  use(plugin: ClientPlugin): Unsubscribe;
  /** Re-measure and resize the drawing buffer and cameras. */
  resize(): void;
  start(): void;
  pause(reason?: PauseReason): void;
  resume(reason?: PauseReason): void;
  dispose(): void;
}

function globalWindow(): ClientWindow | undefined {
  return typeof window === 'undefined' ? undefined : window;
}

function globalDocument(): Document | undefined {
  return typeof document === 'undefined' ? undefined : document;
}

function coarsePointer(win: ClientWindow | undefined): boolean {
  const mm = (win as Partial<Window> | undefined)?.matchMedia;
  if (typeof mm !== 'function') return false;
  try {
    return mm.call(win, '(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

function search(win: ClientWindow | undefined): string {
  return (win as Partial<Window> | undefined)?.location?.search ?? '';
}

export async function createClient(options: ClientOptions): Promise<Client> {
  const map = options.world?.options.map ?? options.map ?? LAUNDRY_ROOM;
  const world =
    options.world ??
    (await createWorld({
      map,
      seed: options.seed ?? 1,
      rules: options.rules ?? CLIENT_RULES,
      weapons: WEAPONS,
      pickups: PICKUPS,
    }));
  return new ClientImpl(options, world, map);
}

class ClientImpl implements Client {
  readonly world: World;
  readonly session: LocalSession;
  readonly settings: SettingsStore;
  readonly localPawn: PawnId;
  readonly player: PlayerController;
  readonly touch: TouchController | null;
  readonly controller: Controller;
  readonly view: SceneView;
  readonly viewModel: ViewModel;
  readonly renderer: ClientRenderer;
  readonly post: PostPipeline | null;
  readonly audio: AudioSystem | null;
  readonly pointer: PlayerInputBinding | null;
  readonly firstFrame: Promise<void>;

  private readonly win: ClientWindow | undefined;
  private readonly options: ClientOptions;
  private readonly plugins = new Set<ClientPlugin>();
  private readonly viewTarget: ViewTargetController;
  private vtSettings: Readonly<ViewTargetSettings>;
  private readonly cleanups: (() => void)[] = [];
  private readonly ownsRenderer: boolean;
  /** Parent of the audio listener; follows the camera or the body (§5.1 listener rule). */
  private readonly listenerRig = new Object3D();
  private readonly pipCamera = new PerspectiveCamera(75, 16 / 9, 0.05, 2000);
  /** Mesh of the entity the camera is attached to, hidden so it does not fill the view. */
  private hiddenTarget: Object3D | null = null;
  private size: [number, number] = [1, 1];
  private prev: Readonly<WorldState> | null = null;
  private curr: Readonly<WorldState>;
  private pose: Pose | null = null;
  private lastFrameMs: number | null = null;
  private currentTarget: Readonly<ViewTarget> | null = null;
  private camStatus: Readonly<CamStatus> = IDLE_CAM_STATUS;
  private listener: Pose | null = null;
  private resolveFirstFrame!: () => void;
  private framesDrawn = 0;
  private disposed = false;

  constructor(options: ClientOptions, world: World, map: MapDef) {
    this.options = options;
    this.world = world;
    this.win = options.window ?? globalWindow();
    const doc = options.document ?? globalDocument();
    this.settings = options.settings ?? new SettingsStore();
    this.viewTarget = new ViewTargetController(options.viewTargetResolver);
    this.vtSettings = viewTargetSettingsFor(options, this.settings.get().quality);
    this.cleanups.push(
      this.settings.subscribe((s) => {
        this.vtSettings = viewTargetSettingsFor(options, s.quality);
      }),
    );
    this.listenerRig.name = 'listener';
    this.listenerRig.rotation.order = 'YXZ';
    this.pipCamera.rotation.order = 'YXZ';
    this.firstFrame = new Promise((resolve) => {
      this.resolveFirstFrame = resolve;
    });

    // Session and the local participant.
    this.session = new LocalSession({
      world,
      transport: new LoopbackTransport({
        profile: options.profile ?? { name: 'Player', isBot: false },
      }),
      ...(options.scheduler ? { scheduler: options.scheduler } : {}),
    });
    this.localPawn = this.session.localPawnId;
    this.curr = world.getState();

    // Input: keyboard + mouse, with touch merged in on touch devices.
    this.player = new PlayerController({ pawnId: this.localPawn, settings: this.settings.get() });
    this.cleanups.push(this.settings.subscribe((s) => this.player.setSettings(s)));
    const touchOn = options.touch ?? wantsTouch(coarsePointer(this.win), search(this.win));
    if (touchOn) {
      const input = new TouchInput();
      this.touch = new TouchController({
        player: this.player,
        input,
        settings: options.touchSettings ?? loadTouchSettings(),
      });
      const overlay = new TouchOverlay({ input });
      if (options.mountInputOverlay) {
        const mount = options.mountInputOverlay;
        mount(overlay);
        this.cleanups.push(() => mount(null));
      } else {
        const root = options.overlayRoot ?? doc?.body;
        if (root) {
          overlay.mount(root);
          this.cleanups.push(() => overlay.unmount());
        }
      }
      this.pointer = null;
    } else {
      this.touch = null;
      this.pointer = doc
        ? attachPlayerInput(this.player.input, {
            element: options.canvas,
            document: doc,
            ...(this.win ? { window: this.win } : {}),
            ...(options.onLockChange ? { onLockChange: options.onLockChange } : {}),
          })
        : null;
      const pointer = this.pointer;
      if (pointer) this.cleanups.push(() => pointer.detach());
    }
    this.controller = this.touch ?? this.player;
    this.session.addController(this.controller);

    // Rendering.
    this.ownsRenderer = !options.renderer;
    const wantPost =
      typeof options.post === 'function' ||
      (options.post !== false && (!options.renderer || options.renderer instanceof WebGLRenderer));
    this.renderer = options.renderer ?? this.createRenderer(options, wantPost);
    this.view = new SceneView(map, { showMarkers: false, fov: 75 });
    this.viewModel = new ViewModel();
    this.post = wantPost ? this.createPost(options) : null;
    this.applyQuality(this.settings.get().quality);
    this.cleanups.push(this.settings.subscribe((s) => this.applyQuality(s.quality)));

    // Audio.
    this.audio = this.createAudio(options);

    // Resize.
    const onResize = (): void => this.resize();
    if (this.win) {
      this.win.addEventListener('resize', onResize);
      this.win.addEventListener('orientationchange', onResize);
      const w = this.win;
      this.cleanups.push(() => {
        w.removeEventListener('resize', onResize);
        w.removeEventListener('orientationchange', onResize);
      });
    }
    this.cleanups.push(this.settings.subscribe(() => this.resize()));
    this.resize();

    // Loop.
    this.cleanups.push(
      this.session.onTick((events, state) => this.onTick(events, state)),
      this.session.onFrame((alpha) => this.onFrame(alpha)),
    );
    if (options.pauseOnBlur !== false && this.win && doc) {
      this.cleanups.push(this.session.pauseOnBlur(this.win, doc));
    }
    if (options.autoStart !== false) this.start();
  }

  get scene(): Scene {
    return this.view.scene;
  }

  get camera(): PerspectiveCamera {
    return this.view.camera;
  }

  get target(): Readonly<ViewTarget> | null {
    return this.currentTarget;
  }

  get cam(): Readonly<CamStatus> {
    return this.camStatus;
  }

  get listenerPose(): Readonly<Pose> | null {
    return this.listener;
  }

  get viewTargetSettings(): Readonly<ViewTargetSettings> {
    return this.vtSettings;
  }

  use(plugin: ClientPlugin): Unsubscribe {
    if (this.disposed) return () => {};
    this.plugins.add(plugin);
    plugin.resize?.(...this.measure());
    return () => {
      if (this.plugins.delete(plugin)) plugin.dispose?.();
    };
  }

  resize(): void {
    if (this.disposed) return;
    const [w, h] = this.measure();
    this.size = [w, h];
    const s = this.settings.get();
    const ratio = this.options.pixelRatio
      ? this.options.pixelRatio()
      : defaultPixelRatio(
          this.win?.devicePixelRatio ?? 1,
          s.renderScale * postPreset(s.quality).renderScale,
        );
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h, ratio);
    this.view.resize(w, h);
    this.view.camera.fov = cameraFov(s.fov, w / h);
    this.view.camera.updateProjectionMatrix();
    this.viewModel.resize(w, h);
    for (const p of [...this.plugins]) p.resize?.(w, h);
  }

  start(): void {
    if (!this.disposed) this.session.start();
  }

  pause(reason?: PauseReason): void {
    this.session.pause(reason);
  }

  resume(reason?: PauseReason): void {
    this.session.resume(reason);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.session.close();
    for (const p of [...this.plugins]) p.dispose?.();
    this.plugins.clear();
    for (const c of this.cleanups.splice(0)) c();
    this.post?.dispose();
    this.viewModel.dispose();
    this.view.dispose();
    this.audio?.dispose();
    if (this.ownsRenderer) this.renderer.dispose();
  }

  private measure(): [number, number] {
    const size = this.options.size?.();
    const w = size?.width ?? this.win?.innerWidth ?? 1280;
    const h = size?.height ?? this.win?.innerHeight ?? 720;
    return [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
  }

  private createRenderer(options: ClientOptions, post: boolean): ClientRenderer {
    const renderer = new WebGLRenderer({
      canvas: options.canvas,
      // The chain draws into its own targets and antialiases there; canvas MSAA would be wasted.
      antialias: post ? false : (options.antialias ?? true),
      powerPreference: 'high-performance',
    });
    renderer.shadowMap.enabled = options.shadows ?? true;
    renderer.shadowMap.type = PCFShadowMap;
    return renderer;
  }

  private createPost(options: ClientOptions): PostPipeline | null {
    const quality = this.settings.get().quality;
    const context: PostFactoryContext = {
      renderer: this.renderer,
      scene: this.view.scene,
      camera: this.view.camera,
      quality,
      ...(options.exposure !== undefined ? { exposure: options.exposure } : {}),
    };
    if (typeof options.post === 'function') return options.post(context);
    if (!(this.renderer instanceof WebGLRenderer)) return null;
    return new PostChain(this.renderer, this.view.scene, this.view.camera, {
      quality,
      ...(options.exposure !== undefined ? { exposure: options.exposure } : {}),
    });
  }

  /**
   * Follow the quality preset: the post chain's passes, the shadow map size of
   * shadow-casting lights, and shadows on or off on a renderer the client owns
   * (unless the caller fixed `shadows`).
   */
  private applyQuality(quality: QualityPreset): void {
    const preset = postPreset(quality);
    this.post?.setQuality(preset.level);
    const owner =
      this.ownsRenderer && this.options.shadows === undefined && 'shadowMap' in this.renderer
        ? (this.renderer as ClientRenderer & ShadowMapOwner)
        : undefined;
    applyShadowPreset(this.view.scene, preset, owner);
  }

  private createAudio(options: ClientOptions): AudioSystem | null {
    if (options.audio === false) return null;
    let backend: AudioBackend;
    if (options.audio) {
      backend = options.audio;
    } else {
      try {
        const three = new ThreeAudioBackend();
        // The listener rides a rig the frame places at the camera or at the body (§5.1).
        this.listenerRig.add(three.listener);
        this.view.scene.add(this.listenerRig);
        this.view.scene.add(three.root);
        backend = three;
      } catch {
        // No Web Audio (old browser, some headless runs): play silently.
        return null;
      }
    }
    const audio = new AudioSystem(backend, { volume: this.settings.get().volume });
    this.cleanups.push(this.settings.subscribe((s) => audio.setVolume(s.volume)));
    if (this.win) {
      this.cleanups.push(resumeOnGesture(this.win, backend));
    }
    audio.preload();
    return audio;
  }

  private onTick(events: readonly SimEvent[], state: Readonly<WorldState>): void {
    this.prev = this.curr;
    this.curr = state;
    this.view.handleEvents(events);
    this.viewModel.handleEvents(events, this.localPawn);
    this.viewTarget.handleEvents(events, state, this.localPawn);
    this.audio?.handleTick(events, state, this.localPawn);
    for (const e of events) {
      // Arriving by translocator faces the way the sim chose (along the disc's flight from the
      // cam, unchanged otherwise); the controller sends absolute angles, so re-base its look.
      if (e.type === 'teleport' && e.pawn === this.localPawn) {
        const pawn = findPawn(state, this.localPawn);
        if (pawn) this.player.setView(pawn.yaw, pawn.pitch);
      }
    }
    for (const p of [...this.plugins]) p.tick?.(events, state);
  }

  private onFrame(alpha: number): void {
    const now = typeof performance === 'undefined' ? Date.now() : performance.now();
    const dt = this.lastFrameMs === null ? 0 : Math.min(0.1, (now - this.lastFrameMs) / 1000);
    this.lastFrameMs = now;
    const state = this.curr;
    const [width, height] = this.size;

    this.view.sync(this.prev, state, alpha);
    const pawn = findPawn(state, this.localPawn);
    const result = this.viewTarget.frame({
      state,
      localPawn: this.localPawn,
      dt,
      look: this.player.view,
      positionOf: (id) => this.view.objectFor(id)?.position,
      width,
      height,
      settings: this.vtSettings,
      // The touch pad covers the bottom right, so the body view moves to the top left.
      pipCorner: this.touch ? 'top-left' : 'bottom-right',
    });
    const { target } = result;
    this.currentTarget = target;
    this.camStatus = result.status;
    if (result.look) this.player.setView(result.look.yaw, result.look.pitch);

    // Hide our own body while looking through its eyes; show it from the disc or warhead.
    const body = this.view.objectFor(this.localPawn);
    if (body) body.visible = target.kind !== 'pawn';
    // Hide the disc or warhead the camera sits in, so its mesh does not fill the view.
    const attached =
      target.kind === 'disc' || target.kind === 'warhead'
        ? (this.view.objectFor(target.entityId) ?? null)
        : null;
    if (this.hiddenTarget && this.hiddenTarget !== attached) this.hiddenTarget.visible = true;
    if (attached) attached.visible = false;
    this.hiddenTarget = attached;

    const pose = result.pose ?? this.pose ?? { ...this.view.defaultPose() };
    this.pose = { position: { ...pose.position }, yaw: pose.yaw, pitch: pose.pitch };
    this.view.setCameraPose(this.pose);
    this.listener = result.listener ?? this.pose;
    placeObject(this.listenerRig, this.listener);

    const frame: ClientFrame = {
      dt,
      alpha,
      prev: this.prev,
      state,
      localPawn: this.localPawn,
      pawn,
      target,
      pose: this.pose,
      camera: this.view.camera,
      cam: this.camStatus,
    };
    for (const p of [...this.plugins]) p.frame?.(frame);

    this.viewModel.update(pawn, dt, target.showViewModel);
    this.renderer.autoClear = true;
    if (this.post) {
      // The weapon goes onto the frame after AO and before bloom and tonemapping.
      this.post.render(this.view.scene, this.view.camera, (r) => this.viewModel.render(r), dt);
      if (result.status.pip && pawn) this.renderPip(result.status.pip, pawn, body, attached);
    } else {
      this.renderer.render(this.view.scene, this.view.camera);
      if (result.status.pip && pawn) this.renderPip(result.status.pip, pawn, body, attached);
      this.viewModel.render(this.renderer);
    }
    for (const p of [...this.plugins]) p.afterRender?.(frame);

    if (this.framesDrawn++ === 0) this.resolveFirstFrame();
  }

  /**
   * Picture-in-picture body view (§5.1, §8.3): the scene from the body's eyes,
   * drawn into a scissored corner of the canvas after the main pass. Needs a
   * renderer with viewport and scissor control; otherwise the overlay shows
   * only the body's health bar.
   */
  private renderPip(
    rect: Rect,
    pawn: Readonly<PawnState>,
    body: Object3D | undefined,
    attached: Object3D | null,
  ): void {
    const r = this.renderer;
    if (!r.setViewport || !r.setScissor || !r.setScissorTest || !pawn.alive) return;
    const [width, height] = this.size;
    const cam = this.pipCamera;
    cam.aspect = rect.width / Math.max(1, rect.height);
    cam.fov = cameraFov(this.settings.get().fov, cam.aspect);
    cam.updateProjectionMatrix();
    placeObject(cam, bodyEyePose(pawn, body?.position));
    cam.updateMatrixWorld();

    // From the body you see the disc, not yourself.
    if (body) body.visible = false;
    if (attached) attached.visible = true;
    const y = height - rect.y - rect.height;
    r.setScissorTest(true);
    r.setViewport(rect.x, y, rect.width, rect.height);
    r.setScissor(rect.x, y, rect.width, rect.height);
    if (!this.post?.renderInset(this.view.scene, cam, rect.width, rect.height)) {
      r.render(this.view.scene, cam);
    }
    r.setScissorTest(false);
    r.setViewport(0, 0, width, height);
    r.setScissor(0, 0, width, height);
    if (body) body.visible = true;
    if (attached) attached.visible = false;
  }
}

/** PiP follows the quality preset (medium and above, §5.1) unless the caller fixed the settings. */
function viewTargetSettingsFor(
  options: ClientOptions,
  quality: QualityPreset,
): Readonly<ViewTargetSettings> {
  if (options.viewTargetSettings) return options.viewTargetSettings;
  return { ...DEFAULT_VIEW_TARGET_SETTINGS, allowPip: quality !== 'low' };
}

/** Put an object at a pose, yaw about Y then pitch about X (the camera convention). */
function placeObject(object: Object3D, pose: Readonly<Pose>): void {
  object.position.set(pose.position.x, pose.position.y, pose.position.z);
  object.rotation.set(pose.pitch, pose.yaw, 0);
}
