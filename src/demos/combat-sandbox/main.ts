/**
 * Demo D2, Combat sandbox (P32; docs/DESIGN.md §5, §8.3, §18.8), built as
 * `/demos/combat-sandbox.html`: the M2 sign-off demo. The player holds the
 * assault rifle, rocket launcher and Super Shock Rifle with endless ammo in
 * the laundry room, against five target dummies (two stationary, two
 * strafing, one on the washer rim) that take damage, die and respawn at
 * their posts. Runs on the client shell (P30) with the FX system (P16) and
 * the HUD (P19) mounted through `client.use`; audio and the view model come
 * with the client. On touch devices the HUD's weapon bar becomes tappable
 * weapon buttons beside the P27 controls.
 *
 * Query parameters: the shell's `card=0`, `quality=`, `perf=1` and the
 * client's `touch=1|0`. When the first frame has rendered,
 * `document.body.dataset.ready` is `"1"` and `window.__sandbox` holds the
 * running demo.
 */
import { WebGLRenderer } from 'three';
import { createClient, fxPlugin, hudPlugin, type Client } from '../../client';
import { PICKUPS } from '../../data/pickups';
import { WEAPONS } from '../../data/weapons';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { FxSystem, raycastProbe } from '../../render/fx';
import { Hud, injectHudStyle, type HudNode } from '../../render/hud';
import { createWorld, type SimWorld } from '../../sim/world';
import { createDemoShell } from '../shell';
import { SANDBOX_RULES } from './config';
import { setupSandbox, type Sandbox } from './sandbox';
import { mountWeaponButtons, type WeaponButtons } from './weaponButtons';
import './sandbox.css';

const found = document.querySelector<HTMLCanvasElement>('#game');
if (!found) throw new Error('combat-sandbox.html is missing #game');
const canvas: HTMLCanvasElement = found;

export interface CombatSandboxDemo {
  readonly client: Client;
  readonly world: SimWorld;
  readonly sandbox: Sandbox;
  readonly fx: FxSystem;
  readonly weaponButtons: WeaponButtons | null;
}

declare global {
  interface Window {
    /** The running demo, for the console and headless checks. */
    __sandbox?: CombatSandboxDemo;
  }
}

let running: CombatSandboxDemo | null = null;

const shell = createDemoShell({
  slug: 'combat-sandbox',
  tuning: () => {
    if (!running) return {};
    const { sandbox } = running;
    return {
      kills: sandbox.kills,
      dummyDeaths: sandbox.dummies.map((d) => `${d.post.name}: ${d.deaths}`).join(', '),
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

async function start(): Promise<CombatSandboxDemo> {
  const world = await createWorld({
    map: LAUNDRY_ROOM,
    seed: 32,
    rules: SANDBOX_RULES,
    weapons: WEAPONS,
    pickups: PICKUPS,
  });

  const hint = document.createElement('div');
  hint.className = 'cs-hint';
  hint.textContent =
    'Click to play. 2 rifle · 4 rockets · 6 shock rifle · left click fire · right click alt (hold to load rockets) · WASD move · Space jump · Esc frees the mouse';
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
  document.body.classList.toggle('cs-touch', touch);
  if (!touch) document.body.append(hint);

  const sandbox = setupSandbox(world, {
    localPawn: client.localPawn,
    addController: (c) => client.session.addController(c),
  });
  client.use({ tick: (events, state) => sandbox.tick(events, state) });

  const fx = new FxSystem({
    seed: 32,
    surface: raycastProbe([client.view.mapView.brushes, client.view.mapView.props]),
  });
  client.use(fxPlugin(client.scene, fx));

  injectHudStyle(document);
  const hudRoot = document.createElement('div');
  document.body.append(hudRoot);
  const hud = new Hud(hudRoot as unknown as HudNode, document, {
    weapons: WEAPONS,
    localPawn: client.localPawn,
  });
  client.use(hudPlugin(hud, { dispose: () => hudRoot.remove() }));

  // Screen flash from big explosions, over the world and under the HUD.
  const flash = document.createElement('div');
  flash.className = 'cs-flash';
  document.body.append(flash);
  client.use({
    afterRender: () => {
      flash.style.opacity = String(Math.min(1, fx.screenFlash.intensity));
    },
  });

  let weaponButtons: WeaponButtons | null = null;
  if (touch) {
    const buttons = mountWeaponButtons({
      parent: document.body,
      player: client.player,
      bindings: () => client.settings.get().bindings,
    });
    weaponButtons = buttons;
    client.use({ afterRender: (f) => buttons.update(f.pawn), dispose: () => buttons.dispose() });
  }

  await client.firstFrame;
  return { client, world, sandbox, fx, weaponButtons };
}

start()
  .then((demo) => {
    running = demo;
    window.__sandbox = demo;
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
