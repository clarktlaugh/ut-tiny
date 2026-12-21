/**
 * Art bundle loader contract (docs/DESIGN.md §8.3 "Realistic look pipeline",
 * `docs/ART.md`). Defined by P62; implemented by the art renderer packet P72,
 * which turns these todos into tests against `src/render/art/`.
 *
 * The bundle is a render-only layer over the grey box: collision and the nav
 * bake stay on `MapDef.brushes`, so every behaviour here is about what the
 * player sees, never about what the sim does.
 */
import { describe, it } from 'vitest';

describe('art bundle loader', () => {
  it.todo(
    'hides the placeholder brush meshes once the bundle has loaded when the manifest says hideBrushes (markers stay)',
  );
  it.todo(
    'keeps the placeholder brushes visible, logs one warning and no console error when the manifest is missing (404) or any file fails to load or parse',
  );
  it.todo(
    'gives every static mesh of a scene file its atlas as lightMap through the Lightmap UV set (uv1), decoded by the manifest encoding and range',
  );
  it.todo(
    'lights dynamic objects (pawns, projectiles, mines, pickups, the view model) from the SH9 probe grid sampled trilinearly at their position',
  );
  it.todo(
    'never fetches the bundle and renders the grey box when the page URL has ?art=0, even if MapDef.art is set',
  );
});
