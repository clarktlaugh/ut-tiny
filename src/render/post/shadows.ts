import type { LightShadow, Object3D } from 'three';
import type { PostPreset } from './presets';

/** The part of `WebGLRenderer` the shadow preset touches. */
export interface ShadowMapOwner {
  readonly shadowMap: { enabled: boolean };
}

/**
 * Apply a preset's shadow settings: shadow maps on or off on `renderer` (when
 * given) and the map size on every shadow-casting light under `root`. A light
 * whose size changes drops its old map so the renderer allocates a new one.
 * Returns how many lights were resized.
 */
export function applyShadowPreset(
  root: Object3D,
  preset: Readonly<PostPreset>,
  renderer?: ShadowMapOwner,
): number {
  if (renderer) renderer.shadowMap.enabled = preset.shadows;
  const size = preset.shadowMapSize;
  if (size <= 0) return 0;
  let resized = 0;
  root.traverse((object) => {
    const light = object as Object3D & { isLight?: boolean; shadow?: LightShadow };
    if (!light.isLight || !light.castShadow || !light.shadow) return;
    const { shadow } = light;
    if (shadow.mapSize.x === size && shadow.mapSize.y === size) return;
    shadow.mapSize.set(size, size);
    shadow.map?.dispose();
    shadow.map = null;
    resized++;
  });
  return resized;
}
