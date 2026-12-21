import {
  DirectionalLight,
  PerspectiveCamera,
  PointLight,
  Scene,
  Vector2,
  type WebGLRenderer,
} from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_EXPOSURE,
  POST_PRESETS,
  PostChain,
  activePost,
  applyShadowPreset,
  parseQualityPreset,
  postPreset,
  presetPasses,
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
