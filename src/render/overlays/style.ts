/**
 * Cam overlay stylesheet, injected once by `injectCamOverlayStyle`
 * (docs/DESIGN.md §5.1). The feed treatments are pure CSS over the canvas:
 * letterbox bars, scanlines, vignette, an animated turbulence texture for the
 * noise and static, and a chromatic-aberration fringe (red/cyan offsets on the
 * frame edges and the overlay text; the 3D feed itself is not re-sampled, a
 * post pass would belong to the FX pipeline).
 */

/** Grey fractal noise tile, animated by jumping its background position. */
const NOISE_SVG =
  'data:image/svg+xml;utf8,' +
  "<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'>" +
  "<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.95' numOctaves='2' stitchTiles='stitch'/>" +
  "<feColorMatrix type='saturate' values='0'/></filter>" +
  "<rect width='100%' height='100%' filter='url(%23n)'/></svg>";

export const CAM_OVERLAY_CSS = `
.cam{position:absolute;inset:0;pointer-events:none;overflow:hidden;font:600 15px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#d8f4ff;letter-spacing:.06em;text-transform:uppercase;text-shadow:-1px 0 rgba(255,70,70,.85),1px 0 rgba(60,230,255,.85),0 1px 3px #000;--flash:0;--noise:.12;--static:0;--pip-x:0px;--pip-y:0px;--pip-w:0px;--pip-h:0px;--bar:11%}
.cam [hidden]{display:none}
.cam-layer{position:absolute;inset:0}
.cam-bars::before,.cam-bars::after{content:"";position:absolute;left:0;right:0;height:var(--bar);background:#000}
.cam-bars::before{top:0}
.cam-bars::after{bottom:0}
.cam-scan{background:repeating-linear-gradient(to bottom,rgba(0,0,0,.22) 0 1px,transparent 1px 3px);mix-blend-mode:multiply}
.cam-vignette{background:radial-gradient(ellipse at center,transparent 55%,rgba(0,0,0,.55) 100%)}
.cam-fringe{box-shadow:inset 4px 0 0 rgba(255,40,40,.18),inset -4px 0 0 rgba(40,230,255,.18),inset 0 3px 0 rgba(255,40,40,.08),inset 0 -3px 0 rgba(40,230,255,.08)}
.cam-noise{background-image:url("${NOISE_SVG}");background-size:180px 180px;opacity:var(--noise);mix-blend-mode:screen;animation:cam-noise .36s steps(1) infinite}
.cam-static{background-image:url("${NOISE_SVG}");background-size:180px 180px;background-color:#1a1d20;opacity:var(--static);filter:contrast(1.8) brightness(1.1);animation:cam-noise .18s steps(1) infinite}
.cam-flash{background:#ff2a1a;opacity:calc(var(--flash) * .4)}
.cam-mode-redeemer .cam-flash{background:#ff4a1a}
.cam-title{position:absolute;top:calc(var(--bar) + 14px);left:18px;font-size:18px}
.cam-mode-redeemer .cam-title{top:16px;color:#ffd24a}
.cam-title.blink{visibility:hidden}
.cam-state{position:absolute;top:calc(var(--bar) + 14px);right:18px;font-size:18px}
.cam-state.disrupted{color:#ff5a4a}
.cam-state.landed{color:#8dffb0}
.cam-readouts{position:absolute;left:18px;bottom:calc(var(--bar) + 14px);display:flex;flex-direction:column;gap:6px;font-size:16px;text-transform:none}
.cam-mode-redeemer .cam-readouts{bottom:18px}
.cam-health{display:flex;align-items:center;gap:8px}
.cam-health .track{width:160px;height:8px;background:rgba(0,0,0,.6);border:1px solid rgba(216,244,255,.4)}
.cam-health .fill{height:100%;background:#52d65c}
.cam-health.low .fill{background:#ff4a3d}
.cam-health.low .num{color:#ff4a3d}
.cam-health .num{min-width:40px}
.cam-pip{position:absolute;left:var(--pip-x);top:var(--pip-y);width:var(--pip-w);height:var(--pip-h);border:2px solid rgba(216,244,255,.75);box-shadow:0 0 0 2px rgba(0,0,0,.6);box-sizing:border-box}
.cam-pip .tag{position:absolute;left:0;top:-20px;font-size:12px;background:rgba(0,0,0,.6);padding:1px 6px}
.cam-reticle{position:absolute;left:50%;top:50%;width:0;height:0}
.cam-reticle i{position:absolute;display:block;left:-24px;top:-24px;width:48px;height:48px;border:2px solid rgba(255,210,74,.9);border-radius:50%;box-shadow:0 0 0 2px rgba(0,0,0,.5)}
.cam-reticle b{position:absolute;display:block;background:rgba(255,210,74,.9);box-shadow:0 0 2px #000}
.cam-reticle .h{left:-60px;top:-1px;width:120px;height:2px}
.cam-reticle .v{left:-1px;top:-60px;width:2px;height:120px}
.cam-reticle .gap{position:absolute;left:-20px;top:-20px;width:40px;height:40px;background:transparent;box-shadow:0 0 0 20px transparent}
.cam-message{position:absolute;left:0;right:0;top:45%;text-align:center;font-size:30px;color:#ffd24a;letter-spacing:.1em}
.cam-warning{position:absolute;left:0;right:0;top:58%;text-align:center;font-size:20px;color:#ff5a4a;opacity:var(--flash)}
body:has(.cam.cam-active) .hud-cross,body:has(.cam.cam-active) .hud-zoom{display:none}
@keyframes cam-noise{0%{background-position:0 0}20%{background-position:60px -40px}40%{background-position:-30px 90px}60%{background-position:110px 20px}80%{background-position:-70px -60px}100%{background-position:30px 130px}}
@media (prefers-reduced-motion: reduce){.cam-noise,.cam-static{animation-duration:1s}}
`;

const STYLE_ID = 'ut-cam-overlay-style';

export function injectCamOverlayStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const el = doc.createElement('style');
  el.id = STYLE_ID;
  el.textContent = CAM_OVERLAY_CSS;
  doc.head.appendChild(el);
}
