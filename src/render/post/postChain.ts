/**
 * The post-processing chain (docs/DESIGN.md §8.3 "Postprocessing"):
 *
 *   render → gtao (medium+) → viewmodel → bloom → output (ACES, exposure,
 *   sRGB) → fxaa (low) | smaa (medium, high) → grade (vignette, grain)
 *
 * The `viewmodel` pass draws the first-person weapon over the world after AO
 * (so AO never darkens the gun) and before bloom and tonemapping (so it is
 * graded like everything else). Render targets are half float and follow the
 * pixel ratio handed to `setSize`; GTAO runs at half of that on medium.
 *
 * The client talks to the chain only through `PostPipeline`, so the art
 * renderer (P72) can swap or extend it without touching the client.
 */
import {
  ACESFilmicToneMapping,
  ShaderMaterial,
  UniformsUtils,
  Vector2,
  type Camera,
  type IUniform,
  type Mesh,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ExposedHighPassShader } from './bloomShader';
import { GradeShader } from './gradeShader';
import {
  DEFAULT_EXPOSURE,
  POST_PASS_NAMES,
  postPreset,
  presetPasses,
  type PostPassName,
  type PostPreset,
  type QualityPreset,
} from './presets';

/** Draws something with the renderer onto the frame in progress (the view model). */
export type OverlayDraw = (renderer: WebGLRenderer) => void;

/** What the client and demos see of the chain. */
export interface PostPipeline {
  /** Master switch: off draws straight to the canvas (tonemapping still applies). */
  enabled: boolean;
  /** ACES exposure (the renderer's `toneMappingExposure`). */
  exposure: number;
  readonly preset: Readonly<PostPreset>;
  /** Passes that will run, in order (empty when `enabled` is false). */
  readonly passes: readonly PostPassName[];
  /** Drawing-buffer size of the chain's targets, in device pixels. */
  readonly bufferSize: { readonly width: number; readonly height: number };
  setQuality(level: QualityPreset): void;
  /** Turn an optional pass (gtao, bloom, fxaa, smaa, grade) on or off; false if it cannot be toggled. */
  setPassEnabled(name: PostPassName, enabled: boolean): boolean;
  /** Forget per-pass toggles; the preset decides again. */
  resetPasses(): void;
  isPassEnabled(name: PostPassName): boolean;
  /** CSS size and pixel ratio of the canvas. */
  setSize(width: number, height: number, pixelRatio: number): void;
  /** Draw the world with `camera`, then `overlay` on top, through the chain to the canvas. */
  render(scene: Scene, camera: Camera, overlay?: OverlayDraw, dt?: number): void;
  /**
   * Draw a small inset view (the picture-in-picture body view) through a short
   * chain into the renderer's current viewport and scissor. Returns false, and
   * draws nothing, when the preset draws insets straight.
   */
  renderInset(scene: Scene, camera: Camera, width: number, height: number): boolean;
  dispose(): void;
}

/** Passes the user can toggle; the rest are the chain's skeleton. */
const OPTIONAL: ReadonlySet<PostPassName> = new Set(['gtao', 'bloom', 'fxaa', 'smaa', 'grade']);

/** GTAO tuned for the 40× world (a washer is 24 m wide): contact shadows a few meters deep. */
export const GTAO_PARAMS = {
  radius: 6,
  distanceExponent: 1.5,
  thickness: 4,
  distanceFallOff: 1,
  scale: 1,
  samples: 12,
} as const;

/**
 * Bloom (§8.3): subtle, on highlights only, in exposed light (P88,
 * `bloomShader.ts`). `threshold`, `knee` and `clamp` are exposed luminance
 * (1 = the tonemapper's reference white; ACES is near white from about 2):
 * bloom fades in between 2 and 4, so only what already clips blooms, and no
 * texel blooms brighter than `clamp`, so a window or a bulb far past white
 * keeps a tight halo instead of flooding the frame. `radius` 0 keeps the
 * weight in the small mips. Next to a large clipped area the halo is at most
 * `strength × Σ mip weights × clamp`, about 0.5 of white, and fades within a
 * few of its widths.
 */
export const BLOOM_PARAMS = {
  strength: 0.16,
  radius: 0,
  threshold: 2,
  knee: 2,
  clamp: 1,
} as const;

/** `UnrealBloomPass` with the exposed, clamped bright pass of `bloomShader.ts`. */
export class ExposedBloomPass extends UnrealBloomPass {
  private readonly exposedUniforms: Record<string, IUniform>;

  constructor(
    resolution: Vector2,
    params: {
      strength: number;
      radius: number;
      threshold: number;
      knee: number;
      clamp: number;
    } = BLOOM_PARAMS,
  ) {
    super(resolution, params.strength, params.radius, params.threshold);
    this.exposedUniforms = UniformsUtils.clone(ExposedHighPassShader.uniforms);
    this.exposedUniforms.luminosityThreshold!.value = params.threshold;
    this.exposedUniforms.knee!.value = params.knee;
    this.exposedUniforms.clampLuminance!.value = params.clamp;
    this.materialHighPassFilter.dispose();
    this.highPassUniforms = this.exposedUniforms;
    this.materialHighPassFilter = new ShaderMaterial({
      name: ExposedHighPassShader.name,
      uniforms: this.exposedUniforms,
      vertexShader: ExposedHighPassShader.vertexShader,
      fragmentShader: ExposedHighPassShader.fragmentShader,
    });
  }

  /** Exposed luminance where bloom starts, its knee and clamp (read by tests). */
  get filter(): { threshold: number; knee: number; clamp: number; exposure: number } {
    const u = this.exposedUniforms;
    return {
      threshold: this.threshold,
      knee: u.knee!.value as number,
      clamp: u.clampLuminance!.value as number,
      exposure: u.exposure!.value as number,
    };
  }

  override render(...args: Parameters<UnrealBloomPass['render']>): void {
    this.exposedUniforms.exposure!.value = args[0].toneMappingExposure;
    super.render(...args);
  }
}

/** GTAO that can run below the composer's resolution. */
class ScaledGTAOPass extends GTAOPass {
  scale = 1;
  private full: [number, number] = [1, 1];

  override setSize(width: number, height: number): void {
    this.full = [width, height];
    super.setSize(
      Math.max(1, Math.round(width * this.scale)),
      Math.max(1, Math.round(height * this.scale)),
    );
  }

  setScale(scale: number): void {
    if (scale === this.scale) return;
    this.scale = scale;
    this.setSize(...this.full);
  }

  /**
   * The G-buffer pass draws the scene a second time, so keep it to what
   * occludes (P92, docs/DESIGN.md §12): transparent meshes (decals, glass,
   * water) are skipped, as are meshes flagged `userData.noAO`, and the
   * bulb's cube shadow map, already drawn by the render pass this frame, is
   * not drawn again (`renderer.render` redraws it on every call otherwise).
   */
  override render(...args: Parameters<GTAOPass['render']>): void {
    const renderer = args[0];
    const hidden = this.hidden;
    this.scene.traverseVisible((o) => {
      if (skipsAO(o)) {
        o.visible = false;
        hidden.push(o);
      }
    });
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    try {
      super.render(...args);
    } finally {
      renderer.shadowMap.autoUpdate = shadows;
      for (const o of hidden) o.visible = true;
      hidden.length = 0;
    }
  }

  private readonly hidden: Object3D[] = [];
}

/** True for a mesh GTAO's G-buffer leaves out: transparent, or flagged `userData.noAO`. */
export function skipsAO(object: Object3D): boolean {
  const mesh = object as Mesh;
  if (!mesh.isMesh) return false;
  if (mesh.userData.noAO === true) return true;
  const m = mesh.material;
  return Array.isArray(m) ? m.length > 0 && m.every((x) => x.transparent) : m.transparent;
}

/** Calls a draw function onto the frame in progress without swapping buffers. */
class OverlayPass extends Pass {
  draw: OverlayDraw | null = null;

  constructor() {
    super();
    this.needsSwap = false;
  }

  override render(
    renderer: WebGLRenderer,
    _writeBuffer: unknown,
    readBuffer: Parameters<WebGLRenderer['setRenderTarget']>[0],
  ): void {
    if (!this.draw) return;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    this.draw(renderer);
  }
}

/** The pipeline last drawn (the perf overlay reads it), or null. */
let active: PostChain | null = null;

/** The chain that drew the latest frame, for the perf overlay and Copy feedback. */
export function activePost(): PostPipeline | null {
  return active;
}

function setActive(chain: PostChain | null): void {
  active = chain;
}

export interface PostChainOptions {
  quality?: QualityPreset;
  exposure?: number;
}

export class PostChain implements PostPipeline {
  enabled = true;
  private presetValue: PostPreset;
  private readonly overrides = new Map<PostPassName, boolean>();
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly gtao: ScaledGTAOPass;
  private readonly overlay = new OverlayPass();
  private readonly bloom: ExposedBloomPass;
  private readonly output = new OutputPass();
  private readonly fxaa = new FXAAPass();
  private readonly smaa = new SMAAPass();
  private readonly grade = new ShaderPass(GradeShader);
  private readonly byName: Record<PostPassName, Pass>;
  /** Inset chain (render → output), built on first use. */
  private inset: { composer: EffectComposer; render: RenderPass; size: string } | null = null;
  private size = { width: 1, height: 1 };
  private pixelRatio = 1;
  private frame = 0;
  private disposed = false;

  constructor(
    private readonly renderer: WebGLRenderer,
    scene: Scene,
    camera: Camera,
    options: PostChainOptions = {},
  ) {
    this.presetValue = postPreset(options.quality ?? 'medium');
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = options.exposure ?? DEFAULT_EXPOSURE;

    this.composer = new EffectComposer(renderer);
    this.renderPass = new RenderPass(scene, camera);
    this.gtao = new ScaledGTAOPass(scene, camera, 1, 1);
    this.gtao.updateGtaoMaterial(GTAO_PARAMS);
    this.gtao.blendIntensity = 0.85;
    this.bloom = new ExposedBloomPass(new Vector2(1, 1));
    this.byName = {
      render: this.renderPass,
      gtao: this.gtao,
      viewmodel: this.overlay,
      bloom: this.bloom,
      output: this.output,
      fxaa: this.fxaa,
      smaa: this.smaa,
      grade: this.grade,
    };
    for (const name of POST_PASS_NAMES) this.composer.addPass(this.byName[name]);
    this.applyEnabled();
  }

  get exposure(): number {
    return this.renderer.toneMappingExposure;
  }

  set exposure(value: number) {
    if (Number.isFinite(value) && value > 0) this.renderer.toneMappingExposure = value;
  }

  get preset(): Readonly<PostPreset> {
    return this.presetValue;
  }

  get passes(): readonly PostPassName[] {
    if (!this.enabled) return [];
    return POST_PASS_NAMES.filter((name) => this.isPassEnabled(name));
  }

  get bufferSize(): { width: number; height: number } {
    return {
      width: Math.round(this.size.width * this.pixelRatio),
      height: Math.round(this.size.height * this.pixelRatio),
    };
  }

  /** Size of the GTAO targets in device pixels (half the buffer on medium). */
  get aoSize(): { width: number; height: number } {
    return { width: this.gtao.width, height: this.gtao.height };
  }

  setQuality(level: QualityPreset): void {
    this.presetValue = postPreset(level);
    this.applyEnabled();
  }

  setPassEnabled(name: PostPassName, enabled: boolean): boolean {
    if (!OPTIONAL.has(name)) return false;
    this.overrides.set(name, enabled);
    this.applyEnabled();
    return true;
  }

  resetPasses(): void {
    this.overrides.clear();
    this.applyEnabled();
  }

  isPassEnabled(name: PostPassName): boolean {
    const forced = this.overrides.get(name);
    if (forced !== undefined) return forced;
    return presetPasses(this.presetValue).includes(name);
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
    if (w === this.size.width && h === this.size.height && ratio === this.pixelRatio) return;
    this.size = { width: w, height: h };
    this.pixelRatio = ratio;
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.grade.uniforms.aspect!.value = w / h;
  }

  render(scene: Scene, camera: Camera, overlay?: OverlayDraw, dt = 0): void {
    if (this.disposed) return;
    if (!this.enabled) {
      this.renderer.setRenderTarget(null);
      this.renderer.autoClear = true;
      this.renderer.render(scene, camera);
      if (overlay) overlay(this.renderer);
      return;
    }
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
    this.gtao.scene = scene;
    this.gtao.camera = camera;
    this.overlay.draw = overlay ?? null;
    this.grade.uniforms.seed!.value = (this.frame++ * 0.618034) % 1;
    this.composer.render(dt);
    this.overlay.draw = null;
    setActive(this);
  }

  renderInset(scene: Scene, camera: Camera, width: number, height: number): boolean {
    if (this.disposed || !this.enabled || !this.presetValue.pipThroughPost) return false;
    if (!this.inset) {
      const composer = new EffectComposer(this.renderer);
      const render = new RenderPass(scene, camera);
      composer.addPass(render);
      composer.addPass(new OutputPass());
      this.inset = { composer, render, size: '' };
    }
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const key = `${w}x${h}@${this.pixelRatio}`;
    if (this.inset.size !== key) {
      this.inset.composer.setPixelRatio(this.pixelRatio);
      this.inset.composer.setSize(w, h);
      this.inset.size = key;
    }
    this.inset.render.scene = scene;
    this.inset.render.camera = camera;
    this.inset.composer.render();
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (active === this) setActive(null);
    for (const pass of Object.values(this.byName)) pass.dispose();
    this.composer.dispose();
    if (this.inset) {
      for (const pass of this.inset.composer.passes) pass.dispose();
      this.inset.composer.dispose();
      this.inset = null;
    }
  }

  private applyEnabled(): void {
    for (const name of POST_PASS_NAMES) this.byName[name].enabled = this.isPassEnabled(name);
    this.gtao.setScale(this.presetValue.ao === 'half' ? 0.5 : 1);
  }
}
