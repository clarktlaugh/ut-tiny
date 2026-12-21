/**
 * Demo D3, Bot deathmatch (P33; docs/DESIGN.md §6, §9, §18.8), built as
 * `/demos/bot-deathmatch.html`: the M3 sign-off demo. A full match from the
 * menu to the scoreboard:
 *
 *   main menu (P24) → match setup → loading → 3 s countdown → 1v3 against
 *   skilled combat bots (P21, P22) in the laundry room under deathmatch
 *   rules (P23) → end-of-match scoreboard → menu or rematch.
 *
 * `MatchFlow` drives the screens; it mirrors the sim's match phases from the
 * tick events. Each match gets a fresh world and client (P30) on one shared
 * renderer, with the FX system (P16) and the HUD (P19). Bots and the player
 * hold still outside `playing` / `overtime`. Behind the menus the canvas
 * shows the room from a slowly panning camera.
 *
 * Query parameters: the shell's `card=0`, `quality=`, `perf=1`, the client's
 * `touch=1|0`, and `autoplay=1` (skip the menu), `bots=`, `skill=`,
 * `frags=`, `time=` (seconds) and `seed=`. When the first frame has
 * rendered, `document.body.dataset.ready` is `"1"` and `window.__deathmatch`
 * holds the running demo.
 */
import { PCFShadowMap, WebGLRenderer } from 'three';
import { MatchFlow, type FlowState, type MatchSetup } from '../../app/matchFlow';
import { SettingsStore, browserStorage } from '../../app/settings';
import {
  MenuUi,
  injectMenuStyle,
  settingsFromSetup,
  type UiDocument,
  type UiNode,
} from '../../app/ui';
import { createClient, fxPlugin, hudPlugin, type Client } from '../../client';
import { WEAPONS } from '../../data/weapons';
import { loadNavMesh, type NavMesh } from '../../nav';
import { FxSystem, raycastProbe } from '../../render/fx';
import { Hud, injectHudStyle, type HudNode } from '../../render/hud';
import { SceneView } from '../../render/scene/sceneView';
import type { Controller, WorldState } from '../../sim/types';
import type { SimWorld } from '../../sim/world';
import { createDemoShell } from '../shell';
import { STORAGE_PREFIX, parseParams, prefixedStorage } from './config';
import {
  DEMO_SETUP,
  addBots,
  buildMatchWorld,
  holdCommand,
  mapFor,
  phaseAllowsInput,
  type MatchBots,
} from './match';
import './deathmatch.css';

const found = document.querySelector<HTMLCanvasElement>('#game');
if (!found) throw new Error('bot-deathmatch.html is missing #game');
const canvas: HTMLCanvasElement = found;

/** The local player's id on the loopback transport. */
const LOCAL_PLAYER = 'local';

export interface RunningMatch {
  readonly client: Client;
  readonly world: SimWorld;
  readonly bots: MatchBots;
  readonly fx: FxSystem;
  readonly setup: Readonly<MatchSetup>;
}

export interface BotDeathmatchDemo {
  readonly flow: MatchFlow;
  readonly menu: MenuUi;
  readonly settings: SettingsStore;
  /** The match being played (or shown on the scoreboard), else null. */
  readonly match: RunningMatch | null;
}

declare global {
  interface Window {
    /** The running demo, for the console and headless checks. */
    __deathmatch?: BotDeathmatchDemo;
  }
}

const params = parseParams(location.search);
let seed = params.seed;
let match: RunningMatch | null = null;

const shell = createDemoShell({
  slug: 'bot-deathmatch',
  tuning: () => {
    const s = flow.setup;
    const scores = match?.world
      .getState()
      .match.scores.map((r) => `${r.name} ${r.frags}/${r.deaths}`)
      .join(', ');
    return {
      flow: flow.state,
      bots: s.bots,
      skill: s.botSkill,
      fragLimit: s.fragLimit,
      timeLimit: s.timeLimit,
      seed,
      ...(scores ? { scores } : {}),
    };
  },
  perfStats: (): Record<string, number> => {
    const fx = match?.fx;
    if (!fx) return {};
    const s = fx.stats();
    return { particles: s.light + s.matter, beams: s.beams, decals: s.decals, gibs: s.gibs };
  },
});

// One renderer for the backdrop and every match.
const renderer = new WebGLRenderer({
  canvas,
  antialias: shell.quality.antialias,
  powerPreference: 'high-performance',
});
renderer.shadowMap.enabled = shell.quality.shadows;
renderer.shadowMap.type = PCFShadowMap;
shell.trackRenderer(renderer);

// The demo remembers its own match setup and settings, apart from the game's.
const settings = new SettingsStore(prefixedStorage(browserStorage(), STORAGE_PREFIX));
if (!localStorageHas(STORAGE_PREFIX)) settings.update(settingsFromSetup(DEMO_SETUP));
if (Object.keys(params.setup).length > 0) {
  settings.update(settingsFromSetup({ ...DEMO_SETUP, ...params.setup }));
}
// Start on the shell's preset (low on touch, high on desktop, `?quality=`); the menu can change it.
shell.applyQuality(settings);

function localStorageHas(prefix: string): boolean {
  try {
    const s = globalThis.localStorage;
    for (let i = 0; i < s.length; i++) if (s.key(i)?.startsWith(prefix)) return true;
  } catch {
    // No storage: defaults every time.
  }
  return false;
}

const flow = new MatchFlow();
injectMenuStyle(document);
injectHudStyle(document);
const menuRoot = document.createElement('div');
document.body.append(menuRoot);
const menu = new MenuUi(menuRoot as unknown as UiNode, document as unknown as UiDocument, {
  flow,
  settings,
  localPlayer: LOCAL_PLAYER,
});
menuRoot.classList.add('dm-menu');

// The mesh is baked (or read from IndexedDB) once, while the menu shows.
const navs = new Map<string, Promise<NavMesh>>();
function navFor(key: string): Promise<NavMesh> {
  let p = navs.get(key);
  if (!p) {
    p = loadNavMesh(mapFor(key)).then((r) => r.mesh);
    navs.set(key, p);
  }
  return p;
}
void navFor(DEMO_SETUP.map);

// ---- backdrop: the room from a slowly panning camera, behind the menus ----

const backdrop = new SceneView(mapFor(DEMO_SETUP.map), { showMarkers: false, fov: 70 });
const backdropPose = backdrop.defaultPose();
let backdropTime = 0;

function size(): [number, number] {
  return [Math.max(1, innerWidth), Math.max(1, innerHeight)];
}

function resizeBackdrop(): void {
  const [w, h] = size();
  renderer.setPixelRatio(shell.pixelRatio());
  renderer.setSize(w, h, false);
  backdrop.resize(w, h);
}
addEventListener('resize', () => {
  if (!match) resizeBackdrop();
});
resizeBackdrop();

function drawBackdrop(dt: number): void {
  backdropTime += dt;
  backdrop.setCameraPose({
    position: backdropPose.position,
    yaw: backdropPose.yaw + Math.sin(backdropTime * 0.12) * 0.5,
    pitch: backdropPose.pitch,
  });
  renderer.render(backdrop.scene, backdrop.camera);
}

// ---- quit button and desktop hint ----

const quit = document.createElement('button');
quit.type = 'button';
quit.className = 'dm-quit';
quit.textContent = 'Menu';
quit.hidden = true;
quit.addEventListener('click', () => flow.toMenu());
document.body.append(quit);

const hint = document.createElement('div');
hint.className = 'dm-hint';
hint.textContent =
  'Click to play. WASD move · Space jump · mouse look · left click fire · right click alt · 1–8 or wheel weapons · Esc frees the mouse';
hint.hidden = true;
document.body.append(hint);

// ---- matches ----

async function startMatch(setup: Readonly<MatchSetup>): Promise<RunningMatch> {
  const nav = await navFor(setup.map);
  const world = await buildMatchWorld(setup, { seed });
  const client = await createClient({
    canvas,
    world,
    renderer,
    settings,
    profile: { name: 'You', isBot: false },
    mountInputOverlay: (overlay) => shell.setInputOverlay(overlay),
    pixelRatio: () => shell.pixelRatio(),
    onLockChange: (locked) => {
      hint.hidden = locked || flow.state === 'ended';
      quit.hidden = locked || !inMatch(flow.state);
    },
  });
  const touch = client.touch !== null;
  document.body.classList.toggle('dm-touch', touch);

  // Hold the player still outside play: a later controller wins for the same pawn.
  let holder: (() => void) | null = null;
  const hold: Controller = {
    pawnId: client.localPawn,
    produce: (_tick, state) => holdCommand(client.localPawn, state),
  };
  const syncHold = (state: Readonly<WorldState>): void => {
    const allowed = phaseAllowsInput(state.match.phase);
    if (allowed && holder) {
      holder();
      holder = null;
    } else if (!allowed && !holder) {
      holder = client.session.addController(hold);
    }
  };
  syncHold(world.getState());

  const bots = addBots(world, {
    count: setup.bots,
    skill: setup.botSkill,
    nav,
    seed,
    addController: (c) => client.session.addController(c),
  });
  client.use({
    tick: (events, state) => {
      bots.observe(events, state);
      syncHold(state);
      if (match?.client === client) flow.handleEvents(events, state.match);
    },
  });

  const fx = new FxSystem({
    seed,
    surface: raycastProbe([client.view.mapView.brushes, client.view.mapView.props]),
  });
  client.use(fxPlugin(client.scene, fx));

  const hudRoot = document.createElement('div');
  document.body.append(hudRoot);
  const hud = new Hud(hudRoot as unknown as HudNode, document, {
    weapons: WEAPONS,
    localPawn: client.localPawn,
  });
  client.use(hudPlugin(hud, { dispose: () => hudRoot.remove() }));

  const flash = document.createElement('div');
  flash.className = 'dm-flash';
  document.body.append(flash);
  client.use({
    afterRender: () => {
      flash.style.opacity = String(Math.min(1, fx.screenFlash.intensity));
    },
    dispose: () => flash.remove(),
  });

  await client.firstFrame;
  return { client, world, bots, fx, setup };
}

function endMatch(): void {
  if (!match) return;
  const { client, world } = match;
  match = null;
  client.dispose();
  world.dispose();
  shell.setInputOverlay(null);
  document.body.classList.remove('dm-touch');
  hint.hidden = true;
  quit.hidden = true;
  resizeBackdrop();
}

function inMatch(state: FlowState): boolean {
  return state === 'countdown' || state === 'playing';
}

let loadToken = 0;
flow.onChange((state, previous) => {
  document.body.dataset.flow = state;
  if (state === 'loading') {
    endMatch();
    const token = ++loadToken;
    const setup = flow.setup;
    if (previous === 'ended') seed += 1;
    startMatch(setup)
      .then((m) => {
        if (token !== loadToken || flow.state !== 'loading') {
          m.client.dispose();
          m.world.dispose();
          return;
        }
        match = m;
        flow.loaded();
      })
      .catch(fail);
  } else if (state === 'menu') {
    loadToken++;
    endMatch();
  }
  const touch = match?.client.touch != null;
  const locked = match?.client.pointer?.locked ?? false;
  quit.hidden = !inMatch(state) || locked;
  hint.hidden = !match || touch || locked || !inMatch(state);
  // The touch controls only while playing; the menus need the whole screen.
  shell.overlayRoot.hidden = !inMatch(state);
  if (state === 'ended') match?.client.pointer?.unlock();
});

// ---- per-frame upkeep: menu timer, end-screen countdown, backdrop ----

let last = performance.now();
let ready = false;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  flow.update(dt);
  menu.update();
  if (!match) drawBackdrop(dt);
  if (!ready) {
    ready = true;
    window.__deathmatch = demo;
    document.body.dataset.ready = '1';
  }
  requestAnimationFrame(frame);
}

const demo: BotDeathmatchDemo = {
  flow,
  menu,
  settings,
  get match() {
    return match;
  },
};
document.body.dataset.flow = flow.state;
requestAnimationFrame(frame);

if (params.autoplay) flow.start({ ...DEMO_SETUP, ...params.setup });

function fail(err: unknown): void {
  console.error(err);
  const pre = document.createElement('pre');
  pre.style.cssText =
    'position:fixed;inset:16px;z-index:50;color:#f88;font:14px monospace;white-space:pre-wrap';
  pre.textContent = `Failed to start: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`;
  document.body.append(pre);
}
