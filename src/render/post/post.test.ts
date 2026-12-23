import {
  BoxGeometry,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  Vector2,
  type WebGLRenderer,
} from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BLOOM_PARAMS,
  DEFAULT_EXPOSURE,
  ExposedBloomPass,
  ExposedHighPassShader,
  bloomSource,
  POST_PRESETS,
  PostChain,
  activePost,
  applyShadowPreset,
  parseQualityPreset,
  postPreset,
  presetPasses,
  skipsAO,
} from '.';

describe('quality presets', () => {
  it('turns on the passes each preset asks for, in drawing order', () => {
    expect(presetPasses(POST_PRESETS.low)).toEqual([
      'render',
      'viewmodel',
      'bloom',
      'output',
      'fxaa',
      'grade',
    ]);
    const smaa = ['render', 'gtao', 'viewmodel', 'bloom', 'output', 'smaa', 'grade'];
    expect(presetPasses(POST_PRESETS.medium)).toEqual(smaa);
    expect(presetPasses(POST_PRESETS.high)).toEqual(smaa);
  });

  it('sets shadows, AO, render scale and PiP per preset', () => {
    const { low, medium, high } = POST_PRESETS;
    expect([low.shadows, low.shadowMapSize, low.ao, low.renderScale]).toEqual([
      false,
      0,
      'off',
      0.75,
    ]);
    expect([medium.shadows, medium.shadowMapSize, medium.ao, medium.renderScale]).toEqual([
      true,
      1024,
      'half',
      1,
    ]);
    expect([high.shadows, high.shadowMapSize, high.ao, high.renderScale]).toEqual([
      true,
      2048,
      'full',
      1,
    ]);
    expect([low.pipThroughPost, medium.pipThroughPost, high.pipThroughPost]).toEqual([
      false,
      false,
      true,
    ]);
    for (const p of Object.values(POST_PRESETS)) {
      expect(p.bloom).toBe(true);
      expect(p.maxPixelRatio).toBeLessThanOrEqual(2);
    }
  });

  it('parses levels and falls back to medium', () => {
    expect(parseQualityPreset('high')).toBe('high');
    expect(parseQualityPreset('ultra')).toBeNull();
    expect(parseQualityPreset(null)).toBeNull();
    expect(postPreset('junk').level).toBe('medium');
    expect(postPreset('low').level).toBe('low');
  });
});

describe('applyShadowPreset', () => {
  it('resizes shadow-casting lights and switches shadow maps', () => {
    const scene = new Scene();
    const sun = new DirectionalLight();
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const lamp = new PointLight();
    lamp.castShadow = false;
    scene.add(sun, lamp);
    const renderer = { shadowMap: { enabled: true } };

    expect(applyShadowPreset(scene, POST_PRESETS.medium, renderer)).toBe(1);
    expect(sun.shadow.mapSize.x).toBe(1024);
    expect(lamp.shadow.mapSize.x).toBe(512);
    expect(renderer.shadowMap.enabled).toBe(true);
    expect(applyShadowPreset(scene, POST_PRESETS.medium, renderer)).toBe(0);

    expect(applyShadowPreset(scene, POST_PRESETS.low, renderer)).toBe(0);
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(sun.shadow.mapSize.x).toBe(1024);

    applyShadowPreset(scene, POST_PRESETS.high, renderer);
    expect(sun.shadow.mapSize.x).toBe(2048);
    expect(renderer.shadowMap.enabled).toBe(true);
  });
});

describe('bloom bright pass (P88)', () => {
  const lum = ([r, g, b]: readonly number[]): number => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  const grey = (v: number): [number, number, number] => [v, v, v];

  it('leaves everything under the exposed threshold alone, at any exposure', () => {
    // Lit drywall in the laundry room: 0.05 in the buffer is about 1 × white at exposure 19.
    expect(bloomSource(grey(0.05), 19.03, BLOOM_PARAMS)).toEqual([0, 0, 0]);
    expect(bloomSource(grey(1.5), 1.1, BLOOM_PARAMS)).toEqual([0, 0, 0]);
    expect(bloomSource([0, 0, 0], 19.03, BLOOM_PARAMS)).toEqual([0, 0, 0]);
  });

  it('caps what a clipped highlight contributes, in exposed light', () => {
    // The window (the 4 W/m²/sr sky card) and the ceiling next to the globe, at exposure 19.
    for (const buffer of [4, 230]) {
      const out = bloomSource(grey(buffer), 19.03, BLOOM_PARAMS);
      expect(lum(out) * 19.03).toBeCloseTo(BLOOM_PARAMS.clamp, 5);
    }
    // The same exposed brightness blooms the same whatever the exposure.
    const a = lum(bloomSource(grey(3 / 19.03), 19.03, BLOOM_PARAMS)) * 19.03;
    const b = lum(bloomSource(grey(3 / 1.1), 1.1, BLOOM_PARAMS)) * 1.1;
    expect(a).toBeCloseTo(b, 6);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(BLOOM_PARAMS.clamp);
  });

  it('keeps the hue of what it blooms', () => {
    const out = bloomSource([8, 4, 1], 1, BLOOM_PARAMS);
    expect(out[0] / out[1]!).toBeCloseTo(2, 6);
    expect(out[1] / out[2]!).toBeCloseTo(4, 6);
  });

  it('is the shader the chain blooms with', () => {
    const pass = new ExposedBloomPass(new Vector2(64, 64));
    expect(pass.materialHighPassFilter.fragmentShader).toBe(ExposedHighPassShader.fragmentShader);
    expect(pass.filter).toMatchObject({
      threshold: BLOOM_PARAMS.threshold,
      knee: BLOOM_PARAMS.knee,
      clamp: BLOOM_PARAMS.clamp,
    });
    expect(pass.strength).toBe(BLOOM_PARAMS.strength);
    expect(pass.radius).toBe(BLOOM_PARAMS.radius);
    pass.dispose();
  });
});

/** Enough of `WebGLRenderer` to build and size the chain (no GL). */
function stubRenderer(): WebGLRenderer {
  const size = new Vector2(300, 150);
  return {
    toneMapping: 0,
    toneMappingExposure: 1,
    getPixelRatio: () => 1,
    getSize: (target: Vector2) => target.copy(size),
  } as unknown as WebGLRenderer;
}

describe('PostChain', () => {
  // SMAA decodes its lookup textures through `Image`; Node has none.
  const g = globalThis as { Image?: unknown };
  const hadImage = 'Image' in g;
  beforeAll(() => {
    if (!hadImage) g.Image = class {};
  });
  afterAll(() => {
    if (!hadImage) delete g.Image;
  });

  function chain(quality: 'low' | 'medium' | 'high' = 'medium') {
    const renderer = stubRenderer();
    const post = new PostChain(renderer, new Scene(), new PerspectiveCamera(), { quality });
    return { renderer, post };
  }

  it('sets ACES tonemapping and the exposure on the renderer', () => {
    const { renderer, post } = chain();
    expect(renderer.toneMapping).toBe(4); // ACESFilmicToneMapping
    expect(post.exposure).toBe(DEFAULT_EXPOSURE);
    post.exposure = 0.8;
    expect(renderer.toneMappingExposure).toBe(0.8);
    post.exposure = -1;
    expect(post.exposure).toBe(0.8);
    post.dispose();
  });

  it('follows the preset and per-pass toggles', () => {
    const { post } = chain('low');
    expect(post.passes).toEqual(presetPasses(POST_PRESETS.low));
    post.setQuality('high');
    expect(post.passes).toEqual(presetPasses(POST_PRESETS.high));
    expect(post.setPassEnabled('gtao', false)).toBe(true);
    expect(post.passes).not.toContain('gtao');
    expect(post.setPassEnabled('output', false)).toBe(false);
    expect(post.isPassEnabled('output')).toBe(true);
    post.setQuality('medium');
    expect(post.isPassEnabled('gtao')).toBe(false); // the toggle survives a preset change
    post.resetPasses();
    expect(post.isPassEnabled('gtao')).toBe(true);
    post.enabled = false;
    expect(post.passes).toEqual([]);
    post.dispose();
  });

  it('sizes its targets from the canvas size and pixel ratio, AO at half on medium', () => {
    const { post } = chain('medium');
    post.setSize(800, 400, 1.5);
    expect(post.bufferSize).toEqual({ width: 1200, height: 600 });
    expect(post.aoSize).toEqual({ width: 600, height: 300 });
    post.setQuality('high');
    expect(post.aoSize).toEqual({ width: 1200, height: 600 });
    post.setSize(640, 360, 0.75);
    expect(post.bufferSize).toEqual({ width: 480, height: 270 });
    expect(post.aoSize).toEqual({ width: 480, height: 270 });
    post.dispose();
  });

  it('is not the active chain until it draws', () => {
    const { post } = chain();
    expect(activePost()).not.toBe(post);
    post.dispose();
  });
});

describe('GTAO G-buffer (P92)', () => {
  it('leaves out transparent meshes and meshes flagged noAO, nothing else', () => {
    const box = new BoxGeometry();
    const opaque = new Mesh(box, new MeshStandardMaterial());
    const decal = new Mesh(box, new MeshStandardMaterial({ transparent: true }));
    const flagged = new Mesh(box, new MeshStandardMaterial());
    flagged.userData.noAO = true;
    const mixed = new Mesh(box, [
      new MeshStandardMaterial({ transparent: true }),
      new MeshStandardMaterial(),
    ]);
    expect(skipsAO(opaque)).toBe(false);
    expect(skipsAO(decal)).toBe(true);
    expect(skipsAO(flagged)).toBe(true);
    expect(skipsAO(mixed)).toBe(false);
    expect(skipsAO(new Group())).toBe(false);
  });
});
