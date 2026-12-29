/**
 * `mountArtTour` (P99, from the P76 laundry art tour; docs/DESIGN.md §13,
 * §18.8, §18.9): a map's art demo on the client shell (P30) with the P71
 * post chain, the P72 art renderer and the P73 ambience: a guided tour
 * through the map's named cameras and its close-ups, each with a caption;
 * Next and Back step the fixed camera, Free walk drops the player at the
 * current camera to roam with the full movement set, Macro locks the camera
 * 0.5 m from the surface under the crosshair (the §15 acceptance distance),
 * and the Options sheet switches the quality preset, Art / Grey box (a
 * reload), the detail layer, the ambience and the markers; all of it goes
 * into Copy feedback. See `index.ts` for how a new map uses it.
 *
 * Query parameters (besides the shell's `card=0`, `quality=`, `perf=1` and
 * the client's `touch=1|0`, `art=0`): `camera=<name>` or `tour=<index>`
 * freeze the demo at a stop with the card closed; `detail=0`, `ambience=0`,
 * `markers=1`, `mode=free|macro` set the toggles (`query.ts`). On desktop
 * `[` and `]` step, `G` toggles Free walk, `M` Macro and `O` the Options,
 * all unbound in the default bindings. `document.body.dataset.ready` is
 * `"1"` after the first frame, or, frozen at a stop, only once the art has
 * loaded or failed, so a screenshot shows the final look; `window.__tour`
 * (and `window.__artTour`, the full handle) drive the tour from
 * `scripts/screenshot.ts --demo <slug>`.
 */
import { WebGLRenderer } from 'three';
import { CLIENT_RULES, createClient, type Client } from '../../client';
import { ambiencePlugin } from '../../client/plugins';
import { PICKUPS } from '../../data/pickups';
import { WEAPONS } from '../../data/weapons';
import type { QualityPreset } from '../../render/post';
import { HitMask } from '../../sim/physics';
import { createWorld, type SimWorld } from '../../sim/world';
import type { MapDef, Pose } from '../../sim/types';
import { showStartError } from '../layout/startError';
import { el } from '../layout/sheet';
import { installTeleporter } from '../layout/teleport';
import type { TourHandle } from '../layout/tourHandle';
import { QUALITY, createDemoShell, pixelRatioFor } from '../shell';
import { mountTourPanel, type TourToggles } from './panel';
import { parseTourQuery, tourQueryString, type TourMode } from './query';
import {
  MACRO_DISTANCE,
  findStopIndex,
  tourStops,
  wrapIndex,
  type CameraCaptions,
  type TourStop,
} from './stops';
import { TourCamera, surfaceRoots, type SurfaceHit } from './tourCamera';
import '../layout/layout.css';
import './tour.css';

export interface ArtTourOptions {
  /** The demo's registry slug (the shell's feedback). */
  slug: string;
  map: MapDef;
  /** Captions for the map's named cameras, by camera name (`stops.ts`). */
  stops: CameraCaptions;
  /** The close-ups after the cameras (`stops.ts`). */
  closeups: readonly TourStop[];
  /** World seed. */
  seed?: number;
  /** The canvas; defaults to `#game`. */
  canvas?: HTMLCanvasElement;
}

export interface ArtTourDemo {
  readonly client: Client;
  readonly world: SimWorld;
  readonly stops: readonly TourStop[];
  /** Index of the current stop. */
  readonly index: number;
  readonly mode: TourMode;
  /** Go to a stop by index or name; returns false for an unknown one. */
  goTo(stop: number | string): boolean;
  next(): void;
  back(): void;
  freeWalk(): void;
  tour(): void;
  macro(): SurfaceHit | null;
  /** Hold the tour camera at any pose (the console's way to try a new stop). */
  lookFrom(pose: Readonly<Pose>): void;
  surface(): SurfaceHit | null;
  setDetail(on: boolean): void;
  setAmbience(on: boolean): void;
  setMarkers(on: boolean): void;
  setQuality(level: QualityPreset): void;
}

declare global {
  interface Window {
    /** The running demo, for the console and headless captures. */
    __artTour?: ArtTourDemo;
  }
}

/** How far below a camera the ground is searched for when dropping in. */
const DROP_SEARCH = 200;
/** The crosshair ray runs this often for the distance line; slower when it is costly. */
const SURFACE_MS = 500;

const round = (n: number): number => Math.round(n * 100) / 100;

/** Mount the tour; resolves to null (after showing the error on the page) when it cannot start. */
export function mountArtTour(options: ArtTourOptions): Promise<ArtTourDemo | null> {
  const found = options.canvas ?? document.querySelector<HTMLCanvasElement>('#game');
  if (!found) throw new Error(`${options.slug}.html is missing #game`);
  const canvas: HTMLCanvasElement = found;
  const query = parseTourQuery(location.search);
  const stops = tourStops(options.map, options.stops, options.closeups);

  const rig = new TourCamera();
  let index = Math.max(0, findStopIndex(stops, query.stop));
  let qualityLevel: QualityPreset = 'high';
  let detailOn = query.detail;
  let ambienceOn = query.ambience;
  let markersOn = query.markers;
  let lastSurface: SurfaceHit | null = null;

  const shell = createDemoShell({
    slug: options.slug,
    showCardOnLoad: !query.frozen,
    tuning: () => {
      const p = rig.pose;
      return {
        stop: stops[index]!.name,
        mode: rig.mode,
        quality: qualityLevel,
        art: query.art ? 'on' : 'grey box',
        detail: detailOn ? 'on' : 'off',
        ambience: ambienceOn ? 'on' : 'off',
        markers: markersOn ? 'on' : 'off',
        camera: `${round(p.position.x)} ${round(p.position.y)} ${round(p.position.z)} yaw ${round(p.yaw)} pitch ${round(p.pitch)}`,
        surface: lastSurface
          ? `${lastSurface.name || 'surface'} at ${lastSurface.distance.toFixed(2)} m`
          : 'none',
      };
    },
    perfStats: () => ({
      stop: stops[index]!.name,
      mode: rig.mode,
      art: window.__artTour?.client.artStatus ?? 'loading',
    }),
  });
  qualityLevel = shell.quality.level;

  async function start(): Promise<ArtTourDemo> {
    const world = await createWorld({
      map: options.map,
      seed: options.seed ?? 76,
      rules: CLIENT_RULES,
      weapons: WEAPONS,
      pickups: PICKUPS,
    });
    const teleporter = installTeleporter(world.mover);

    const hint = el(
      'div',
      'lw-hint',
      'Click to look around · [ ] Back / Next stop · G Free walk (WASD, Space, dodge) · M Macro · O Options · Esc frees the mouse',
    );
    const client = await createClient({
      canvas,
      world,
      mountInputOverlay: (overlay) => shell.setInputOverlay(overlay),
      pixelRatio: () => pixelRatioFor(QUALITY[qualityLevel], window.devicePixelRatio),
      viewTargetResolver: rig.resolver,
      // Mounted below so it can be switched off and on.
      ambience: false,
      onLockChange: (locked) => {
        hint.hidden = locked || query.frozen;
      },
    });
    rig.attach(client);
    client.use(rig.plugin);
    if (client.renderer instanceof WebGLRenderer) {
      // The post chain calls `renderer.render` once per pass and each call resets
      // `renderer.info`, so the shell would report the last full-screen quad. Reset
      // once per frame instead, so the overlay and Copy feedback count the whole
      // frame: scene, shadow maps, the transmission pre-pass, AO, bloom and AA.
      const info = client.renderer.info;
      info.autoReset = false;
      client.use({ frame: () => info.reset() });
      shell.trackRenderer(client.renderer);
    }
    if (client.touch || query.frozen) hint.hidden = true;
    document.body.append(hint);
    const crosshair = el('div', 'lat-crosshair');
    document.body.append(crosshair);

    // --- Toggles -----------------------------------------------------------------
    let ambienceOff: (() => void) | null = null;
    const setAmbience = (on: boolean): void => {
      ambienceOn = on;
      if (on && !ambienceOff) ambienceOff = client.use(ambiencePlugin(client.audio, options.map));
      if (!on && ambienceOff) {
        ambienceOff();
        ambienceOff = null;
      }
      panel.setToggles(toggles());
    };
    const setDetail = (on: boolean): void => {
      detailOn = on;
      client.view.art?.materials.setDetailEnabled(on);
      panel.setToggles(toggles());
    };
    const setMarkers = (on: boolean): void => {
      markersOn = on;
      client.view.setMarkersVisible(on);
      panel.setToggles(toggles());
    };
    const setQuality = (level: QualityPreset): void => {
      qualityLevel = level;
      // The client follows its settings store: post passes, shadows and the pixel ratio.
      client.settings.update({ quality: level });
      document.documentElement.dataset.quality = level;
      panel.setToggles(toggles());
    };
    const toggles = (): TourToggles => ({
      quality: qualityLevel,
      art: query.art,
      detail: detailOn,
      ambience: ambienceOn,
      markers: markersOn,
    });
    const reloadWithArt = (on: boolean): void => {
      if (on === query.art) return;
      location.search = tourQueryString(
        { ...toggles(), art: on, stop: stops[index]!.name },
        location.search,
      );
    };

    // --- Tour ---------------------------------------------------------------------
    const rememberStop = (): void => {
      // Keep the stop in the URL so a reload (Art ↔ Grey box, Reset) comes back here.
      const next = tourQueryString({ ...toggles(), stop: stops[index]!.name }, location.search);
      if (next !== location.search) history.replaceState(null, '', next);
    };
    const goTo = (target: number | string): boolean => {
      const i = typeof target === 'number' ? target : findStopIndex(stops, target);
      if (!Number.isInteger(i) || i < 0 || i >= stops.length) return false;
      index = i;
      const stop = stops[index]!;
      rig.hold(stop.pose, 'tour');
      panel.setStop(index, stops.length, stop, rig.mode);
      rememberStop();
      refreshSurface();
      return true;
    };
    const next = (): void => void goTo(wrapIndex(index + 1, stops.length));
    const back = (): void => void goTo(wrapIndex(index - 1, stops.length));

    const freeWalk = (): void => {
      const p = rig.pose;
      const ground = world.physics.raycast(p.position, { x: 0, y: -1, z: 0 }, DROP_SEARCH, {
        mask: HitMask.World,
      });
      const feet: Pose = {
        position: ground ? { ...ground.point } : { ...p.position },
        yaw: p.yaw,
        pitch: p.pitch,
      };
      teleporter.request(client.localPawn, feet);
      client.player.setView(feet.yaw, feet.pitch);
      rig.free();
      panel.setMode('free');
    };
    const tour = (): void => {
      if (rig.mode === 'free') {
        // Back to the tour at the stop, not where the walk ended.
        goTo(index);
      } else {
        rig.hold(stops[index]!.pose, 'tour');
        panel.setMode('tour');
      }
    };
    const lookFrom = (pose: Readonly<Pose>): void => {
      rig.hold(pose, 'tour');
      panel.setMode('tour');
      refreshSurface();
    };
    const macro = (): SurfaceHit | null => {
      const hit = rig.macro(surfaceRoots(client.view.mapView));
      if (hit) {
        panel.setMode('macro');
        lastSurface = { ...hit, distance: MACRO_DISTANCE };
        refreshSurface();
      }
      return hit;
    };

    // The distance line: what the crosshair ray finds, a few times a second.
    let surfaceEvery = SURFACE_MS;
    let surfaceTimer = 0;
    const refreshSurface = (): void => {
      const t0 = performance.now();
      lastSurface = rig.surfaceUnderCrosshair(surfaceRoots(client.view.mapView));
      const cost = performance.now() - t0;
      // A software renderer or a slow phone: do not let the ray eat the frame.
      surfaceEvery = cost > 12 ? Math.min(4000, surfaceEvery * 2) : SURFACE_MS;
      panel.setSurface(
        lastSurface
          ? `${lastSurface.name || 'surface'} · ${lastSurface.distance.toFixed(2)} m under the crosshair` +
              (rig.mode === 'macro' ? ` · macro ${MACRO_DISTANCE} m` : '')
          : '',
      );
    };
    const scheduleSurface = (): void => {
      surfaceTimer = window.setTimeout(() => {
        if (!document.hidden) refreshSurface();
        scheduleSurface();
      }, surfaceEvery);
    };

    const panel = mountTourPanel({
      root: document.body,
      toggles: toggles(),
      onBack: back,
      onNext: next,
      onFreeToggle: () => (rig.mode === 'free' ? tour() : freeWalk()),
      onMacro: () => (rig.mode === 'macro' ? tour() : void macro()),
      onQuality: setQuality,
      onArt: reloadWithArt,
      onDetail: setDetail,
      onAmbience: setAmbience,
      onMarkers: setMarkers,
    });
    // Keyboard shortcuts; the sheets swallow their own keys, so these only fire from the game.
    document.addEventListener('keydown', (e) => {
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      if (panel.sheet.isOpen) return;
      switch (e.code) {
        case 'BracketRight':
          next();
          break;
        case 'BracketLeft':
          back();
          break;
        case 'KeyG':
          if (rig.mode === 'free') tour();
          else freeWalk();
          break;
        case 'KeyM':
          if (rig.mode === 'macro') tour();
          else macro();
          break;
        case 'KeyO':
          panel.sheet.open();
          break;
        default:
          break;
      }
    });

    // Initial state from the query.
    setMarkers(markersOn);
    setAmbience(ambienceOn);
    goTo(index);
    if (query.mode === 'free') freeWalk();
    // The detail layer lives on the art materials: apply once they exist (and again if asked earlier).
    void client.artReady.then(() => {
      setDetail(detailOn);
      if (query.mode === 'macro') macro();
      refreshSurface();
    });

    await client.firstFrame;
    scheduleSurface();
    const demo: ArtTourDemo = {
      client,
      world,
      stops,
      get index() {
        return index;
      },
      get mode() {
        return rig.mode;
      },
      goTo,
      next,
      back,
      freeWalk,
      tour,
      macro,
      lookFrom,
      surface: () => lastSurface,
      setDetail,
      setAmbience,
      setMarkers,
      setQuality,
    };
    window.addEventListener('pagehide', () => clearTimeout(surfaceTimer));
    return demo;
  }

  return start().then(
    async (demo) => {
      window.__artTour = demo;
      const tour: TourHandle = {
        stops: demo.stops.map((st) => ({ name: st.name, title: st.title })),
        goTo: (name) => demo.goTo(name),
        art: () => demo.client.artStatus,
      };
      window.__tour = tour;
      // Frozen at a stop (`?camera=`, `?tour=`): ready only once the art has loaded or
      // failed, so a screenshot shows the final look. Otherwise ready after the first
      // frame, like the other hub demos; the client sets it again when the art settles.
      if (query.frozen) await demo.client.ready;
      document.body.dataset.ready = '1';
      return demo;
    },
    (err: unknown) => {
      showStartError(err);
      return null;
    },
  );
}
