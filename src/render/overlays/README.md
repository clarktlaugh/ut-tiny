# Cam overlays (`src/render/overlays/`)

The translocator cam and the Redeemer nose cam (docs/DESIGN.md §5.1, §11),
drawn as a DOM layer over the canvas, plus the layout the client's
picture-in-picture pass shares with them.

```ts
import { CamOverlays, camOverlayPlugin, injectCamOverlayStyle, type OverlayNode } from '../../render/overlays';

injectCamOverlayStyle(document);
const root = document.createElement('div');
document.body.append(root);
const overlays = new CamOverlays(root as unknown as OverlayNode, document, {
  onBodyDamage: () => warningTone(), // optional: the body is being hit while you are away
});
client.use(camOverlayPlugin(overlays, { dispose: () => root.remove() }));
```

What the client (`src/client/viewTarget.ts`, `ViewTargetController`) decides and
the overlay only shows:

| Target                | Camera                                   | Mouse            | Listener                    | Overlay                                                                                                                   |
| --------------------- | ---------------------------------------- | ---------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Pawn                  | Eyes                                     | Look             | Camera                      | None (zoom belongs to the HUD)                                                                                            |
| Disc in flight        | At the disc, along its velocity, smoothed | Off              | Body (setting: disc)        | `TRANSLOCATOR CAM`, letterbox, scanlines, fringe, `IN FLIGHT`, distance, PiP body view (medium+), body health, red flash  |
| Disc at rest          | At the disc, gyro-leveled free look       | Yaw, pitch ±80°  | Body (setting: disc)        | Same, `LANDED`                                                                                                            |
| Disrupted disc        | As above                                  | As above         | As above                    | Static over the feed, `DISRUPTED`                                                                                         |
| Warhead               | Nose                                      | Steers the sim   | Warhead                     | `GUIDED MISSILE` (flashing), heavy noise, reticle, speed, altitude, `T+` clock, body health, `BODY UNDER FIRE` warning     |
| Warhead shot down     | Last frame held                           | Off              | Camera                      | Full static for 0.3 s, then `WARHEAD DESTROYED` for 2 s in first person                                                   |

The chromatic aberration is a CSS fringe on the frame edges and the overlay
text; the 3D feed is not re-sampled (a post pass would belong to the FX
pipeline). The PiP is the scene from the body's eyes rendered into a scissored
corner after the main pass (`Client.renderPip`); on the low quality preset only
the body's health bar shows.

With touch controls on, the client asks `pipRect` for the `'top-left'` corner (under the top bar and the cam title), since the touch pad covers the bottom right. The HUD hides its health block, frags and clock, kill feed and power line while a remote cam is up (`Hud.setRemoteCam`, called by `hudPlugin`). Phone proof: `screenshots/phone-disc-cam-hud.png`, `screenshots/phone-nose-cam-hud.png`.

## Screenshots

`demo.html` is a dev-server fixture (like `src/render/hud/demo.html`): the
laundry room from a fixed camera under one overlay state, `?case=disc-flight |
disc-landed | disc-disrupted | disc-low | disc-hit | missile | missile-warning |
missile-static | missile-destroyed`. The PNGs in `screenshots/` were taken from
it at 1280×720 and on a landscape phone viewport with headless Chromium.
