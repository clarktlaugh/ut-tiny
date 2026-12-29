/**
 * Adapters that mount the FX system (P16) and the HUD (P19) on a client
 * through `Client.use`, so demos add them without touching the shell:
 *
 * ```ts
 * const fx = new FxSystem({ seed, surface: raycastProbe([client.view.mapView.brushes]) });
 * client.use(fxPlugin(client.scene, fx));
 * client.use(hudPlugin(new Hud(root, document, { weapons: WEAPONS, localPawn: client.localPawn })));
 * ```
 *
 * Map ambience (P73) mounts the same way, with the client's audio system:
 *
 * ```ts
 * client.use(ambiencePlugin(client.audio, LAUNDRY_ROOM));
 * ```
 *
 * The adapters only depend on the methods they call, so this module does not
 * pull FX or HUD code into pages that do not use them.
 */
import type { Camera, Object3D } from 'three';
import {
  Ambience,
  type AmbienceAudio,
  type AmbienceOptions,
  type MoverPositions,
} from '../audio/ambience';
import type { MapDef, SimEvent, Vec3, WorldState } from '../sim/types';
import type { ClientPlugin } from './client';

/** The part of `FxSystem` the adapter drives. */
export interface FxLike {
  readonly root: Object3D;
  handleEvents(events: readonly SimEvent[], state?: Readonly<WorldState>): void;
  update(dt: number, camera: Camera, state?: Readonly<WorldState>): void;
  dispose(): void;
}

/** Adds `fx.root` to `scene`, feeds it tick events and updates it every frame. */
export function fxPlugin(
  scene: Object3D,
  fx: FxLike,
  options: { dispose?: boolean } = {},
): ClientPlugin {
  scene.add(fx.root);
  return {
    tick: (events, state) => fx.handleEvents(events, state),
    frame: (f) => fx.update(f.dt, f.camera, f.state),
    dispose: () => {
      scene.remove(fx.root);
      if (options.dispose !== false) fx.dispose();
    },
  };
}

/** The part of `Hud` the adapter drives. */
export interface HudLike {
  handleEvents(events: readonly SimEvent[], state: Readonly<WorldState>): void;
  update(state: Readonly<WorldState>): void;
  /** Called every frame: true while a disc cam or warhead cam overlay owns the screen. */
  setRemoteCam?(remote: boolean): void;
}

/** Feeds a HUD tick events and refreshes it after every drawn frame. */
export function hudPlugin(hud: HudLike, options: { dispose?: () => void } = {}): ClientPlugin {
  return {
    tick: (events, state) => hud.handleEvents(events, state),
    afterRender: (f) => {
      hud.setRemoteCam?.(f.target.kind === 'disc' || f.target.kind === 'warhead');
      hud.update(f.state);
    },
    ...(options.dispose ? { dispose: options.dispose } : {}),
  };
}

/**
 * Plays a map's ambience (loops and room reverb) on the client's audio system
 * and stops it when removed. With no audio (`client.audio` is null) it does
 * nothing.
 */
export function ambiencePlugin(
  audio: AmbienceAudio | null,
  map: Readonly<Pick<MapDef, 'name' | 'ambience'>>,
  options: AmbienceOptions = {},
): ClientPlugin {
  if (!audio) return {};
  const ambience = new Ambience(audio, map, options);
  ambience.start();
  let positions = new Map<number, Vec3>();
  const moverAt: MoverPositions = (i) => positions.get(i);
  return {
    // Mover positions come from the frame's world state, so the audio code never reads the sim.
    frame: (f) => {
      positions = moverPositions(f.state, positions);
      ambience.update(moverAt);
    },
    dispose: () => ambience.dispose(),
  };
}

/** Mover positions by `MapDef.movers` index, reusing `into` (cleared first). */
function moverPositions(state: Readonly<WorldState>, into: Map<number, Vec3>): Map<number, Vec3> {
  into.clear();
  for (const e of state.entities) {
    if (e.kind === 'mover') into.set(e.placementIndex, e.position);
  }
  return into;
}
