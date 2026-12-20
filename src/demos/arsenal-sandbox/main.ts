/**
 * Demo D4, Arsenal sandbox (P49; docs/DESIGN.md §5, §5.1, §9, §11, §18.8),
 * built as `/demos/arsenal-sandbox.html`: the M4 sign-off demo. The player
 * holds all eight weapons in the laundry room, against six target dummies
 * (the combat sandbox's five plus a long-range post for the scopes) and one
 * Skilled sparring bot. GIVE ALL and REFILL restock (the Redeemer holds one
 * warhead); the BOT button cycles the bot's loadout so each M4 weapon's bot
 * tactics can be watched on their own, or pauses it.
 *
 * Runs on the client shell (P30) with the view-target system (P41: disc cam,
 * nose cam, PiP) and its overlays, the FX system (P16, P44), the HUD (P19,
 * P45) and the touch controls with the M4 context buttons (P27, P46). On
 * touch devices a tappable weapon bar replaces the HUD's.
 *
 * Query parameters: the shell's `card=0`, `quality=`, `perf=1`, the client's
 * `touch=1|0`, and `bot=all|sniper|shockScoped|mines|teleporter|redeemer|off`
 * for the bot's starting loadout. When the first frame has rendered,
 * `document.body.dataset.ready` is `"1"` and `window.__arsenal` holds the
 * running demo.
 */
import { WebGLRenderer } from 'three';
import { createClient, fxPlugin, hudPlugin, type Client } from '../../client';
import { PICKUPS } from '../../data/pickups';
import { WEAPONS } from '../../data/weapons';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { loadNavMesh, type NavMesh } from '../../nav';
import { FxSystem, raycastProbe } from '../../render/fx';
import { Hud, injectHudStyle, type HudNode } from '../../render/hud';
import {
  CamOverlays,
  camOverlayPlugin,
  injectCamOverlayStyle,
  type OverlayNode,
} from '../../render/overlays';
import { createWorld, type SimWorld } from '../../sim/world';
import { createDemoShell } from '../shell';
import { setupArsenal, type Arsenal } from './arsenal';
import { ARSENAL_RULES, BOT_MODES, M4_WEAPONS, type BotMode } from './config';
import {
  mountActionBar,
  mountWeaponBar,
  nextBotMode,
  type ActionBar,
  type WeaponBar,
} from './controls';
import './arsenal.css';

const found = document.querySelector<HTMLCanvasElement>('#game');
if (!found) throw new Error('arsenal-sandbox.html is missing #game');
const canvas: HTMLCanvasElement = found;

export interface ArsenalSandboxDemo {
  readonly client: Client;
  readonly world: SimWorld;
  readonly arsenal: Arsenal;
  readonly fx: FxSystem;
  readonly weaponBar: WeaponBar | null;
  readonly actions: ActionBar;
  giveAll(): void;
  refill(): void;
  setBotMode(mode: BotMode): void;
}

declare global {
  interface Window {
    /** The running demo, for the console and headless checks. */
    __arsenal?: ArsenalSandboxDemo;
  }
}

function startingBotMode(search: string): BotMode {
  const v = new URLSearchParams(search).get('bot');
  return (BOT_MODES as readonly string[]).includes(v ?? '') ? (v as BotMode) : 'all';
}

let running: ArsenalSandboxDemo | null = null;

const shell = createDemoShell({
  slug: 'arsenal-sandbox',
  onReset: () => {
    running?.arsenal.resetPlayer();
    running?.giveAll();
  },
  tuning: () => {
    if (!running) return {};
    const { arsenal } = running;
    const s = arsenal.stats;
    const local = running.client.localPawn;
    const shots = M4_WEAPONS.map((w) => `${w} ${s.shots.get(local)?.get(w) ?? 0}`).join(', ');
    const bot = arsenal.bot;
    const botShots = bot
      ? [...(s.shots.get(bot.pawn) ?? [])].map(([w, n]) => `${w} ${n}`).join(', ')
      : 'none';
    return {
      botMode: arsenal.botMode,
      kills: s.kills,
      deaths: s.deaths,
      headshots: s.headshots,
      teleports: s.teleports,
      telefrags: s.telefrags,
      mineBlasts: s.mineBlasts,
      guidedFlights: s.guidedFlights,
      guidedBlasts: s.guidedBlasts,
      shootDowns: s.shootDowns,
      yourM4Shots: shots,
      botShots,
      dummyDeaths: arsenal.dummies.map((d) => `${d.post.name}: ${d.deaths}`).join(', '),
    };
  },
  perfStats: (): Record<string, number> => {
    const fx = running?.fx;
    if (!fx) return {};
    const s = fx.stats();
    return {
      particles: s.light + s.matter,
      beams: s.beams,
      flashes: s.flashes,
      decals: s.decals,
      gibs: s.gibs,
    };
  },
});

async function start(): Promise<ArsenalSandboxDemo> {
  // Bake (or read back) the navmesh while the world loads.
  const navPromise: Promise<NavMesh | undefined> = loadNavMesh(LAUNDRY_ROOM)
    .then((r) => r.mesh)
    .catch((err: unknown) => {
      console.warn('arsenal-sandbox: no navmesh, running without the bot', err);
      return undefined;
    });
  const world = await createWorld({
    map: LAUNDRY_ROOM,
    seed: 49,
    rules: ARSENAL_RULES,
    weapons: WEAPONS,
    pickups: PICKUPS,
  });

  const hint = document.createElement('div');
  hint.className = 'as-hint';
  hint.textContent =
    'Click to play. 1–8 weapons · left click fire · right click alt · G give all · R refill · B bot loadout · Esc frees the mouse. ' +
    'Sniper / scoped: hold right click to zoom, wheel adjusts. Translocator: click throws, hold to view the disc cam, right click teleports. ' +
    'Redeemer: right click flies it guided, left click detonates. Mines: right click detonates.';
  const client = await createClient({
    canvas,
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
  const touch = client.touch !== null;
  document.body.classList.toggle('as-touch', touch);
  if (!touch) document.body.append(hint);

  const nav = await navPromise;
  const arsenal = setupArsenal(world, {
    localPawn: client.localPawn,
    addController: (c) => client.session.addController(c),
    botMode: startingBotMode(location.search),
    seed: 49,
    ...(nav ? { nav } : {}),
  });
  client.use({ tick: (events, state) => arsenal.tick(events, state) });

  const fx = new FxSystem({
    seed: 49,
    surface: raycastProbe([client.view.mapView.brushes, client.view.mapView.props]),
  });
  client.use(fxPlugin(client.scene, fx));

  // Screen flash (the Redeemer's whiteout), over the world and under the HUD.
  const flash = document.createElement('div');
  flash.className = 'as-flash';
  document.body.append(flash);
  client.use({
    afterRender: () => {
      flash.style.opacity = String(Math.min(1, fx.screenFlash.intensity));
    },
    dispose: () => flash.remove(),
  });

  // While a remote cam is up (disc or warhead), its overlay owns the screen:
  // the body's health, speed and labels sit where the HUD and the weapon
  // grid are, so those step aside (`as-remote` in arsenal.css).
  let remote = false;
  client.use({
    afterRender: (f) => {
      const now = f.target.kind === 'disc' || f.target.kind === 'warhead';
      if (now === remote) return;
      remote = now;
      document.body.classList.toggle('as-remote', now);
    },
    dispose: () => document.body.classList.remove('as-remote'),
  });

  // Disc cam and nose cam overlays, under the HUD.
  injectCamOverlayStyle(document);
  const camRoot = document.createElement('div');
  document.body.append(camRoot);
  const overlays = new CamOverlays(camRoot as unknown as OverlayNode, document);
  client.use(camOverlayPlugin(overlays, { dispose: () => camRoot.remove() }));

  injectHudStyle(document);
  const hudRoot = document.createElement('div');
  document.body.append(hudRoot);
  const hud = new Hud(hudRoot as unknown as HudNode, document, {
    weapons: WEAPONS,
    localPawn: client.localPawn,
  });
  client.use(hudPlugin(hud, { dispose: () => hudRoot.remove() }));

  let actions: ActionBar | null = null;
  const giveAll = (): void => {
    arsenal.giveAll();
    actions?.confirm('give');
  };
  const refill = (): void => {
    arsenal.refill();
    actions?.confirm('refill');
  };
  const setBotMode = (mode: BotMode): void => {
    arsenal.setBotMode(mode);
    actions?.setBotMode(mode);
  };
  actions = mountActionBar({
    parent: document.body,
    onGiveAll: giveAll,
    onRefill: refill,
    onBotMode: () => setBotMode(nextBotMode(arsenal.botMode)),
    botMode: arsenal.botMode,
    hasBot: arsenal.bot !== null,
  });
  actions.setBotMode(arsenal.botMode);
  const actionBar = actions;
  client.use({ dispose: () => actionBar.dispose() });

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyG') giveAll();
    else if (e.code === 'KeyR') refill();
    else if (e.code === 'KeyB' && arsenal.bot) setBotMode(nextBotMode(arsenal.botMode));
  };
  addEventListener('keydown', onKey);
  client.use({ dispose: () => removeEventListener('keydown', onKey) });

  let weaponBar: WeaponBar | null = null;
  if (touch) {
    const bar = mountWeaponBar({
      parent: document.body,
      player: client.player,
      bindings: () => client.settings.get().bindings,
    });
    weaponBar = bar;
    client.use({
      afterRender: (f) => bar.update(f.pawn, WEAPONS),
      dispose: () => bar.dispose(),
    });
  }

  await client.firstFrame;
  return { client, world, arsenal, fx, weaponBar, actions: actionBar, giveAll, refill, setBotMode };
}

start()
  .then((demo) => {
    running = demo;
    window.__arsenal = demo;
    document.body.dataset.ready = '1';
  })
  .catch((err: unknown) => {
    console.error(err);
    const pre = document.createElement('pre');
    pre.style.cssText =
      'position:fixed;inset:16px;color:#f88;font:14px monospace;white-space:pre-wrap';
    pre.textContent = `Failed to start: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`;
    document.body.append(pre);
  });
