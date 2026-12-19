/**
 * Mounts `CamOverlays` on a client through `Client.use`, so demos add the
 * remote-camera overlays without touching the shell:
 *
 * ```ts
 * injectCamOverlayStyle(document);
 * const root = document.createElement('div');
 * document.body.append(root);
 * client.use(camOverlayPlugin(new CamOverlays(root, document), { dispose: () => root.remove() }));
 * ```
 */
import type { ClientPlugin } from '../../client/client';
import type { CamOverlayFrame } from './model';

/** The part of `CamOverlays` the adapter drives. */
export interface CamOverlaysLike {
  update(frame: CamOverlayFrame): void;
}

export function camOverlayPlugin(
  overlays: CamOverlaysLike,
  options: { dispose?: () => void } = {},
): ClientPlugin {
  return {
    afterRender: (f) => overlays.update(f),
    ...(options.dispose ? { dispose: options.dispose } : {}),
  };
}
