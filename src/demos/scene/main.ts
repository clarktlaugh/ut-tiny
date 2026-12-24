/**
 * Scene view demo, built as `/demos/scene.html`. `/src/render/scene/demo.html`
 * is a dev-server alias of the same module (scripts/smoke.ts and scripts/screenshot.ts load it).
 *
 * Query parameters: `camera=<name>` starts at a named map camera and freezes
 * the demo pawns (for screenshots), `markers=0` hides debug markers.
 * When the first frame has rendered, `document.body.dataset.ready` is `"1"`.
 * With `camera=` the What-to-check card stays closed so screenshots are clean.
 *
 * `map=<key>` (P96) shows any registered map (`src/maps/index.ts`) instead of
 * the laundry sketch; without it `art=1` means the laundry room.
 * `art=1` (P72) switches to the real map (`LAUNDRY_ROOM` by default) and loads
 * its art bundle (`manifest=` overrides the URL, default the map's `art.manifest`)
 * through `SceneView.loadArt`: lightmapped statics, probe-lit pawns, ACES at
 * the map exposure. `data-ready` then waits for the art to finish or fail,
 * markers default to hidden, and `pawns=x,y,z;x,y,z` places frozen pawns
 * (for the probe-lighting stills). `window.__sceneDemo` exposes the view,
 * the renderer and the art result for the capture script.
 */
import { ACESFilmicToneMapping, NoToneMapping, PCFShadowMap, WebGLRenderer } from 'three';
import { DEFAULT_MAP_KEY, mapByKey } from '../../maps';
import { WebArtAssetSource } from '../../render/art/loader';
import { staticUniformsOf } from '../../render/art/lightmapped';
import { applyShadowPreset } from '../../render/post';
import { PAWN_HEIGHT } from '../../render/scene/entityViews';
import { DebugCameraControls, lookAtPose } from '../../render/scene/debugCamera';
import { LAUNDRY_SKETCH } from '../../render/scene/fixtures/laundrySketch';
import { SceneView, type ArtLoadResult } from '../../render/scene/sceneView';
import type { MapDef, PawnState, Vec3, WorldState } from '../../sim/types';
import { createDemoShell } from '../shell';

const canvas = document.querySelector<HTMLCanvasElement>('#scene');
const hud = document.querySelector<HTMLDivElement>('#hud');
if (!canvas || !hud) throw new Error('scene.html is missing #scene or #hud');

const params = new URLSearchParams(location.search);
const fixedCamera = params.get('camera');
const mapKey = params.get('map');
const realMap = mapByKey(mapKey ?? DEFAULT_MAP_KEY);
if (!realMap) throw new Error(`scene.html: no registered map ${mapKey}`);
const manifestUrl = params.get('manifest') ?? realMap.art?.manifest ?? null;
/** Art loads with `art=1` when the map has a bundle (or `manifest=` names one). */
const wantArt = params.get('art') === '1' && manifestUrl !== null;
const map: MapDef = wantArt
  ? { ...realMap, art: { manifest: manifestUrl } }
  : mapKey !== null
    ? realMap
    : LAUNDRY_SKETCH;
const fixedPawns = parsePawns(params.get('pawns'));
const fixedPose = parsePose(params.get('pose'));
/** A fixed camera (named or explicit) freezes the sim for clean screenshots. */
const frozen = fixedCamera !== null || fixedPose !== null;

/** `x,y,z,tx,ty,tz` → a pose looking from the first point at the second, or null. */
function parsePose(value: string | null): ReturnType<typeof lookAtPose> | null {
  if (!value) return null;
  const n = value.split(',').map(Number);
  if (n.length !== 6 || !n.every((v) => Number.isFinite(v))) return null;
  return lookAtPose({ x: n[0]!, y: n[1]!, z: n[2]! }, { x: n[3]!, y: n[4]!, z: n[5]! });
}

/** `x,y,z;x,y,z` → positions, ignoring anything malformed. */
function parsePawns(value: string | null): Vec3[] {
  if (!value) return [];
  const out: Vec3[] = [];
  for (const part of value.split(';')) {
    const [x, y, z] = part.split(',').map(Number);
    if ([x, y, z].every((n) => Number.isFinite(n))) out.push({ x: x!, y: y!, z: z! });
  }
  return out;
}

let simTime = 0;
const shell = createDemoShell({
  slug: 'scene',
  showCardOnLoad: !frozen,
  onReset: () => {
    simTime = 0;
    controls.pose = view.defaultPose();
  },
  tuning: () => ({
    camera: Object.values(controls.pose.position)
      .map((v) => v.toFixed(1))
      .join(' '),
    flySpeed: controls.settings.speed,
    markers: view.mapView.markers.visible,
    art: artStatus,
  }),
  perfStats: () => ({
    art: artStatus,
    exposure: renderer.toneMappingExposure.toFixed(2),
  }),
});

const renderer = new WebGLRenderer({ canvas, antialias: shell.quality.antialias });
renderer.shadowMap.enabled = shell.quality.shadows;
shell.trackRenderer(renderer);
renderer.shadowMap.type = PCFShadowMap;
const view = new SceneView(map, {
  showMarkers: params.get('markers') !== '0' && !(wantArt && params.get('markers') !== '1'),
});

const controls = new DebugCameraControls({
  element: canvas,
  cameras: map.cameras,
  initialPose: view.defaultPose(),
  onToggleMarkers: () => view.setMarkersVisible(!view.mapView.markers.visible),
});
if (fixedCamera) {
  const index = map.cameras.findIndex((c) => c.name === fixedCamera);
  if (index >= 0) controls.selectCamera(index);
}
if (fixedPose) controls.pose = fixedPose;

// --- Art ---------------------------------------------------------------------
let artStatus: 'off' | 'loading' | 'on' | 'failed' = wantArt ? 'loading' : 'off';
let artResult: ArtLoadResult | null = null;
let artLine = '';
let artSettled = !wantArt;
const artSource = wantArt ? new WebArtAssetSource(renderer) : null;
if (artSource) {
  void view
    .loadArt({
      manifestUrl: manifestUrl!,
      source: artSource,
      onProgress: (p) => {
        const mb = (n: number): string => `${(n / 1e6).toFixed(1)} MB`;
        artLine = `art: ${p.stage} ${Math.round(p.fraction * 100)}%${
          p.totalBytes ? ` ${mb(p.loadedBytes)} / ${mb(p.totalBytes)}` : ''
        }`;
      },
    })
    .then((result) => {
      artResult = result;
      if (result.ok) {
        artStatus = 'on';
        renderer.toneMapping = ACESFilmicToneMapping;
        renderer.toneMappingExposure = result.exposure;
        applyShadowPreset(view.scene, shell.quality);
        artLine = `art: on, exposure ${result.exposure.toFixed(2)}, ${result.bundle.manifest.budget.drawCalls} statics`;
      } else {
        artStatus = 'failed';
        renderer.toneMapping = NoToneMapping;
        artLine = `art: failed (${result.error.message}); grey box`;
      }
      // Two frames so the new materials compile before the screenshots.
      requestAnimationFrame(() => requestAnimationFrame(() => (artSettled = true)));
    });
}

/** What the capture script reads: which materials carry and compiled with the art hooks. */
function shaderReport(): {
  statics: number;
  staticsHooked: number;
  staticsCompiled: number;
  probeLit: number;
  programs: number;
  artPrograms: number;
} {
  let statics = 0;
  let staticsHooked = 0;
  let staticsCompiled = 0;
  let probeLit = 0;
  const seen = new Set<unknown>();
  view.scene.traverse((o) => {
    const material = (
      o as { material?: { userData?: Record<string, unknown>; customProgramCacheKey(): string } }
    ).material;
    if (!material || Array.isArray(material) || seen.has(material)) return;
    seen.add(material);
    if (staticUniformsOf(material as never)) {
      statics++;
      if (material.customProgramCacheKey().includes('ut-static')) staticsHooked++;
      // Only meshes that passed frustum culling have a program yet.
      const compiled = renderer.properties.get(material as never) as {
        currentProgram?: { cacheKey?: string };
      };
      if (compiled.currentProgram?.cacheKey?.includes('ut-static')) staticsCompiled++;
    }
    if ((material.userData ?? {}).utProbeLit) probeLit++;
  });
  const programs = renderer.info.programs ?? [];
  return {
    statics,
    staticsHooked,
    staticsCompiled,
    probeLit,
    programs: programs.length,
    artPrograms: programs.filter((p) => /ut-static|ut-probes/.test(String(p.cacheKey))).length,
  };
}

/** Exposed for the capture script and the browser console. */
declare global {
  interface Window {
    __sceneDemo?: {
      view: SceneView;
      renderer: WebGLRenderer;
      readonly art: ArtLoadResult | null;
      readonly artStatus: typeof artStatus;
      shaderReport: typeof shaderReport;
    };
  }
}
window.__sceneDemo = {
  view,
  renderer,
  get art() {
    return artResult;
  },
  get artStatus() {
    return artStatus;
  },
  shaderReport,
};

function pawn(id: number, playerId: string, t: number, radius: number, cx: number): PawnState {
  const a = t * 0.6 + id;
  return pawnAt(
    id,
    playerId,
    {
      x: cx + Math.cos(a) * radius,
      y: PAWN_HEIGHT / 2,
      z: Math.sin(a) * radius,
      // Face along the direction of travel (tangent of the circle).
    },
    Math.PI - a,
  );
}

function pawnAt(id: number, playerId: string, position: Vec3, yaw: number): PawnState {
  return {
    id,
    kind: 'pawn',
    playerId,
    position,
    velocity: { x: 0, y: 0, z: 0 },
    yaw,
    pitch: 0,
    alive: true,
    health: 100,
    shield: 0,
    grounded: true,
    crouching: false,
    weapon: null,
    pendingWeapon: null,
    owned: [],
    ammo: {},
    spawnProtectedUntil: 0,
    respawnAt: 0,
    guiding: 0,
    disc: 0,
    viewingDisc: false,
    zoom: 1,
    udamageUntil: 0,
  };
}

function stateAt(tick: number): WorldState {
  const t = tick / 60;
  const entities =
    fixedPawns.length > 0
      ? fixedPawns.map((p, i) => pawnAt(i + 1, i === 0 ? 'local' : `bot:${i}`, p, Math.PI))
      : [pawn(1, 'local', t, 8, 0), pawn(2, 'bot:1', t, 5, -25), pawn(3, 'bot:2', t, 6, 30)];
  return {
    tick,
    time: t,
    rngState: 0,
    entities,
    match: { phase: 'playing', fragLimit: 0, timeLimit: 0, elapsed: t, scores: [], winner: null },
  };
}

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(shell.pixelRatio());
  renderer.setSize(w, h, false);
  view.resize(w, h);
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
let fps = 60;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
  if (!frozen) simTime += dt;
  const tickFloat = simTime * 60;
  const tick = Math.floor(tickFloat);
  view.sync(stateAt(tick), stateAt(tick + 1), tickFloat - tick);
  const pose = controls.update(dt);
  view.setCameraPose(pose);
  // The free-flying camera stands in for the local pawn as the fallback probe's anchor.
  view.setProbeAnchor(pose.position);
  renderer.render(view.scene, view.camera);
  const p = controls.pose.position;
  hud!.textContent =
    `${map.name}  ${fps.toFixed(0)} fps  draw calls ${renderer.info.render.calls}\n` +
    `pos ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}  speed ${controls.settings.speed.toFixed(0)} m/s\n` +
    (artLine ? `${artLine}\n` : '') +
    (shell.touch
      ? 'touch controls arrive with P27; the pawns keep moving'
      : 'WASD/QE move, Shift fast, right-drag look, wheel speed, [ ] cameras, M markers');
  if (artSettled) document.body.dataset.ready = '1';
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
