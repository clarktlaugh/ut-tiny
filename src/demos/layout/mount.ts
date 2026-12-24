/**
 * `mountLayoutDemo` (P99, from the P31 laundry walkabout): the whole layout
 * demo for one map on the client shell (P30): the full movement set with the
 * map's pads, volumes and respawn; Go to (teleport to every named camera,
 * route start, hazard and spot); movement Tuning whose values go into Copy
 * feedback; a movement readout; and Bots (one to three skilled bots, plus a
 * toggle per marker kind). See `index.ts` for how a new map uses it.
 *
 * Query parameters (besides the shell's `card=0`, `quality=`, `perf=1` and
 * the client's `touch=1|0`): `at=<place>` starts at a Go-to place, by id
 * (`camera:shelf`, `route:R4`) or short name (`shelf`, `R4`); `bots=1..3`
 * and `skill=0..7` start with bots in; `markers=1` shows every marker. On
 * desktop `G` opens Go to, `T` Tuning and `B` Bots, even while the mouse is
 * locked (all unbound in the default bindings; opening a sheet frees the
 * mouse). `document.body.dataset.ready` is `"1"` after the first frame.
 */
import { WebGLRenderer } from 'three';
import { createClient, type Client } from '../../client';
import { loadNavMesh } from '../../nav';
import { createMovementConfig } from '../../sim/movement';
import type { MapDef } from '../../sim/types';
import type { SimWorld } from '../../sim/world';
import { createDemoShell } from '../shell';
import { createLayoutCore } from './core';
import { DEFAULT_LAYOUT_SKILL, clampBotCount, createBotSquad, type BotSquad } from './bots';
import { mountLayersSheet } from './layersSheet';
import { createMarkerToggles, type MarkerToggles } from './markers';
import { findPlace, type Place, type PlaceList } from './places';
import { readoutPlugin } from './readout';
import { showStartError } from './startError';
import type { RouteDef } from './routes';
import { createToolbar, el } from './sheet';
import type { Teleporter } from './teleport';
import { mountTeleportSheet } from './teleportSheet';
import type { TourHandle } from './tourHandle';
import { loadTuning, mountTuningSheet, tuningFeedback, tuningStorageKey } from './tuning';
import './layout.css';

export interface LayoutDemoOptions {
  /** The demo's registry slug: the shell's feedback and the tuning's storage key. */
  slug: string;
  map: MapDef;
  /** The map's scripted routes (`routes.ts`); their starts are Go-to places. */
  routes: readonly RouteDef[];
  /** The Go-to list (`places.ts`); defaults to the cameras then the route starts. */
  places?: PlaceList;
  /** Movement tuning: where the overrides are saved (default `tuningStorageKey(slug)`). */
  tuning?: { storageKey?: string };
  /** World and bot seed. */
  seed?: number;
  /** The click-to-play line; a default lists the keys. */
  hint?: string;
  /** The canvas; defaults to `#game`. */
  canvas?: HTMLCanvasElement;
}

export interface LayoutDemo {
  readonly client: Client;
  readonly world: SimWorld;
  readonly teleporter: Teleporter;
  readonly places: readonly Place[];
  readonly routes: readonly RouteDef[];
  readonly bots: BotSquad;
  readonly markers: MarkerToggles;
  goTo(place: Place | string): boolean;
  /** Replace the bots: 0–3 of skill 0–7. */
  setBots(count: number, skill?: number): Promise<void>;
}

declare global {
  interface Window {
    /** The running layout demo, for the console and headless checks. */
    __layout?: LayoutDemo;
    /** The laundry walkabout's name for it since P31. */
    __walkabout?: LayoutDemo;
  }
}

const DEFAULT_HINT =
  'Click to play. WASD move · Space jump (again near the top: double jump) · double-tap a direction to dodge · Ctrl crouch · G: Go to · T: Tuning · B: Bots · Esc frees the mouse';

function intParam(params: URLSearchParams, name: string): number | undefined {
  const raw = params.get(name);
  if (raw === null || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n) : undefined;
}

/** Mount the demo; resolves to null (after showing the error on the page) when it cannot start. */
export function mountLayoutDemo(options: LayoutDemoOptions): Promise<LayoutDemo | null> {
  const canvas = options.canvas ?? document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) throw new Error(`${options.slug}.html is missing #game`);
  const params = new URLSearchParams(location.search);
  const storageKey = options.tuning?.storageKey ?? tuningStorageKey(options.slug);
  const movement = createMovementConfig();
  loadTuning(movement, undefined, storageKey);
  let lastPlace: Place | null = null;
  let squad: BotSquad | null = null;
  let markers: MarkerToggles | null = null;

  const shell = createDemoShell({
    slug: options.slug,
    tuning: () => ({
      ...tuningFeedback(movement),
      lastTeleport: lastPlace?.id ?? 'none',
      bots: squad?.describe() ?? 'off',
      markers: markers?.describe() ?? 'none',
    }),
  });

  async function start(): Promise<LayoutDemo> {
    const seed = options.seed ?? 31;
    const { world, teleporter, places } = await createLayoutCore({
      map: options.map,
      routes: options.routes,
      places: options.places,
      seed,
      movement,
    });

    const hint = el('div', 'lw-hint', options.hint ?? DEFAULT_HINT);
    const client = await createClient({
      canvas: canvas!,
      world,
      mountInputOverlay: (overlay) => shell.setInputOverlay(overlay),
      pixelRatio: () => shell.pixelRatio(),
      shadows: shell.quality.shadows,
      antialias: shell.quality.antialias,
      onLockChange: (locked) => {
        hint.hidden = locked;
      },
    });
    if (client.renderer instanceof WebGLRenderer) shell.trackRenderer(client.renderer);
    if (client.touch) hint.hidden = true;
    document.body.append(hint);

    const goTo = (target: Place | string): boolean => {
      const place = typeof target === 'string' ? findPlace(places, target) : target;
      if (!place) return false;
      lastPlace = place;
      teleporter.request(client.localPawn, place.pose);
      // The controller owns the view; face the way the place faces from the next command on.
      client.player.setView(place.pose.yaw, place.pose.pitch);
      teleportSheet.setCurrent(place);
      return true;
    };

    // --- Bots and markers --------------------------------------------------------
    const bots = createBotSquad({
      world,
      seed,
      nav: () => loadNavMesh(options.map).then((r) => r.mesh),
      addController: (c) => client.session.addController(c),
    });
    squad = bots;
    client.use({
      tick: (events, state) => bots.observe(events, state),
      dispose: () => bots.dispose(),
    });
    const markerToggles = createMarkerToggles(
      client.view.mapView.markers,
      params.get('markers') === '1',
    );
    markers = markerToggles;
    const setBots = async (count: number, skill = bots.skill): Promise<void> => {
      const c = clampBotCount(count);
      if (c > 0 && bots.count === 0) layersSheet.setBots(c, skill, 'loading the navmesh…');
      try {
        await bots.set(c, skill);
      } catch (err) {
        console.error(err);
      }
      layersSheet.setBots(bots.count, bots.skill);
    };

    const bar = createToolbar(document.body);
    const teleportSheet = mountTeleportSheet({ root: document.body, places, onPick: goTo });
    const tuningSheet = mountTuningSheet({ root: document.body, config: movement, storageKey });
    const layersSheet = mountLayersSheet({
      root: document.body,
      markers: markerToggles,
      bots: { count: 0, skill: DEFAULT_LAYOUT_SKILL },
      onBots: (count, skill) => void setBots(count, skill),
    });
    bar.button('Go to', 'Teleport to a view, a route start or a hazard (G)', () =>
      teleportSheet.sheet.open(),
    );
    bar.button('Tuning', 'Movement tuning, §4 (T)', () => tuningSheet.sheet.open());
    bar.button('Bots', 'Bots and markers (B)', () => layersSheet.sheet.open());
    const sheets = [teleportSheet.sheet, tuningSheet.sheet, layersSheet.sheet];
    // Keyboard shortcuts for the panels; the sheets swallow their own keys, so these only fire
    // from the game. The codes are unbound in the default bindings.
    document.addEventListener('keydown', (e) => {
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      if (sheets.some((s) => s.isOpen)) return;
      if (e.code === 'KeyG') teleportSheet.sheet.open();
      else if (e.code === 'KeyT') tuningSheet.sheet.open();
      else if (e.code === 'KeyB') layersSheet.sheet.open();
    });

    client.use(
      readoutPlugin({
        root: document.body,
        localPawn: client.localPawn,
        movement,
        inWater: (pawn) => world.inWater(pawn),
        touch: client.touch !== null,
      }),
    );

    const at = params.get('at');
    if (at) goTo(at);
    const startBots = intParam(params, 'bots');
    if (startBots) void setBots(startBots, intParam(params, 'skill') ?? DEFAULT_LAYOUT_SKILL);

    await client.firstFrame;
    return {
      client,
      world,
      teleporter,
      places,
      routes: options.routes,
      bots,
      markers: markerToggles,
      goTo,
      setBots,
    };
  }

  return start().then(
    (demo) => {
      window.__layout = demo;
      window.__walkabout = demo;
      const tour: TourHandle = {
        stops: demo.places.map((p) => ({ name: p.id, title: p.label })),
        goTo: (name) => demo.goTo(name),
      };
      window.__tour = tour;
      document.body.dataset.ready = '1';
      return demo;
    },
    (err: unknown) => {
      showStartError(err);
      return null;
    },
  );
}
