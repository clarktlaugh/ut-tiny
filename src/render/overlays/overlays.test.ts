import { describe, expect, it } from 'vitest';
import { IDLE_CAM_STATUS, type CamStatus } from '../../client/viewTarget';
import { NO_ENTITY, type PawnState, type ProjectileState, type WorldState } from '../../sim/types';
import type { ViewTarget } from '../viewTarget';
import { CamOverlays, DISC_NOISE, DISRUPTED_STATIC, MISSILE_NOISE } from './camOverlays';
import type { OverlayDocument, OverlayNode } from './dom';
import {
  LETTERBOX_FRACTION,
  PIP_MIN_WIDTH,
  PIP_TOP_CLEARANCE,
  letterboxHeight,
  pipRect,
} from './layout';
import {
  formatMeters,
  formatSinceLaunch,
  formatSpeed,
  overlayModeFor,
  redeemerReadout,
  translocatorReadout,
  type CamOverlayFrame,
} from './model';
import { CAM_OVERLAY_CSS } from './style';

// --- fixtures ---------------------------------------------------------------

function pawn(over: Partial<PawnState> = {}): PawnState {
  return {
    id: 1,
    kind: 'pawn',
    playerId: 'local',
    position: { x: 0, y: 1, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    alive: true,
    health: 100,
    shield: 0,
    grounded: true,
    crouching: false,
    weapon: 'teleporter',
    pendingWeapon: null,
    owned: ['teleporter'],
    ammo: {},
    spawnProtectedUntil: 0,
    respawnAt: 0,
    guiding: NO_ENTITY,
    disc: NO_ENTITY,
    viewingDisc: false,
    zoom: 1,
    udamageUntil: 0,
    ...over,
  };
}

function projectile(over: Partial<ProjectileState> = {}): ProjectileState {
  return {
    id: 9,
    kind: 'projectile',
    projectileType: 'disc',
    owner: 1,
    position: { x: 3, y: 5, z: 0 },
    velocity: { x: 0, y: 0, z: -10 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    health: 0,
    guided: false,
    landed: false,
    disrupted: false,
    detonateAt: 0,
    ...over,
  };
}

function state(...entities: WorldState['entities']): WorldState {
  return {
    tick: 0,
    time: 0,
    rngState: 0,
    entities,
    match: { phase: 'playing', scores: [], timeLeft: 0, winner: null } as never,
  };
}

const POSE = { position: { x: 3, y: 5, z: 0 }, yaw: 0, pitch: 0 };

function target(over: Partial<ViewTarget>): ViewTarget {
  return {
    kind: 'pawn',
    entityId: 1,
    orientation: 'eye',
    overlay: 'none',
    showViewModel: true,
    mouseLook: true,
    listener: 'body',
    bodyPip: false,
    ...over,
  };
}

const DISC: ViewTarget = target({
  kind: 'disc',
  entityId: 9,
  orientation: 'velocity',
  overlay: 'translocatorCam',
  showViewModel: false,
  mouseLook: false,
  bodyPip: true,
});
const WARHEAD: ViewTarget = target({
  kind: 'warhead',
  entityId: 7,
  orientation: 'nose',
  overlay: 'redeemerCam',
  showViewModel: false,
  mouseLook: false,
  listener: 'target',
});

function frame(
  t: ViewTarget,
  s: WorldState,
  cam: Partial<CamStatus> = {},
  p: PawnState | undefined = s.entities.find((e): e is PawnState => e.kind === 'pawn'),
): CamOverlayFrame {
  return { target: t, state: s, pawn: p, pose: POSE, cam: { ...IDLE_CAM_STATUS, ...cam } };
}

class FakeNode implements OverlayNode {
  className = '';
  textContent: string | null = '';
  hidden: boolean | string = false;
  props = new Map<string, string>();
  attrs = new Map<string, string>();
  children: FakeNode[] = [];
  style = { setProperty: (n: string, v: string) => void this.props.set(n, v) };
  appendChild(c: OverlayNode) {
    this.children.push(c as FakeNode);
  }
  setAttribute(n: string, v: string) {
    this.attrs.set(n, v);
  }
  find(cls: string): FakeNode | undefined {
    if (this.className.split(' ').includes(cls)) return this;
    for (const c of this.children) {
      const f = c.find(cls);
      if (f) return f;
    }
    return undefined;
  }
}
const doc: OverlayDocument = { createElement: () => new FakeNode() };

// --- layout -----------------------------------------------------------------

describe('layout', () => {
  it('sizes the PiP in the bottom-right corner above the letterbox bar', () => {
    const r = pipRect(1280, 720, true);
    expect(r.width).toBe(Math.round(1280 * 0.26));
    expect(r.height).toBe(Math.round((r.width * 720) / 1280));
    expect(r.x + r.width).toBeLessThan(1280);
    expect(r.y + r.height).toBeLessThanOrEqual(720 - letterboxHeight(720));
    expect(letterboxHeight(720)).toBe(Math.round(720 * LETTERBOX_FRACTION));
    const bare = pipRect(1280, 720, false);
    expect(bare.y).toBeGreaterThan(r.y);
  });

  it('puts the PiP top left, under the letterbox bar, for touch devices', () => {
    const r = pipRect(844, 390, true, 'top-left');
    expect(r.x).toBeLessThan(20);
    expect(r.y).toBeGreaterThanOrEqual(letterboxHeight(390) + PIP_TOP_CLEARANCE);
    // Clear of the bottom-right touch pad.
    expect(r.x + r.width).toBeLessThan(844 / 2);
    expect(r.y + r.height).toBeLessThan(390 / 2 + 40);
  });

  it('keeps a readable minimum on a phone and never exceeds half the width', () => {
    const phone = pipRect(390, 844, true);
    expect(phone.width).toBe(PIP_MIN_WIDTH);
    expect(phone.x).toBeGreaterThanOrEqual(0);
    const tiny = pipRect(160, 90, false);
    expect(tiny.width).toBeLessThanOrEqual(80);
    expect(pipRect(0, 0, true).width).toBeGreaterThan(0);
  });
});

// --- model ------------------------------------------------------------------

describe('overlay selection', () => {
  it('picks the overlay from the target and the shoot-down timers', () => {
    const idle = { burstRemaining: 0, destroyedRemaining: 0 };
    expect(overlayModeFor(target({}), idle)).toBeNull();
    expect(overlayModeFor(target({ overlay: 'zoom' }), idle)).toBeNull();
    expect(overlayModeFor(DISC, idle)).toBe('translocator');
    expect(overlayModeFor({ ...DISC, overlay: 'static' }, idle)).toBe('translocator');
    expect(overlayModeFor(WARHEAD, idle)).toBe('redeemer');
    expect(overlayModeFor(target({ overlay: 'static' }), { ...idle, burstRemaining: 0.2 })).toBe(
      'burst',
    );
    expect(overlayModeFor(target({}), { burstRemaining: 0, destroyedRemaining: 1.5 })).toBe(
      'message',
    );
    expect(overlayModeFor(target({ kind: 'spectator' }), idle)).toBeNull();
  });
});

describe('readouts', () => {
  it('formats distance, speed and the launch clock', () => {
    expect(formatMeters(12.345)).toBe('12.3 m');
    expect(formatMeters(-1)).toBe('0.0 m');
    expect(formatMeters(Number.NaN)).toBe('0.0 m');
    expect(formatSpeed(20)).toBe('20.0 m/s');
    expect(formatSinceLaunch(3.24)).toBe('T+03.2');
    expect(formatSinceLaunch(0)).toBe('T+00.0');
    expect(formatSinceLaunch(63.26)).toBe('T+1:03.3');
  });

  it('describes the disc: state, body distance, health, PiP and static', () => {
    const p = pawn({ position: { x: 0, y: 5, z: 4 }, health: 25 });
    const pip = { x: 900, y: 500, width: 300, height: 170 };
    const flying = translocatorReadout(
      frame(DISC, state(p, projectile()), { pip, bodyDamage: 0.4 }),
    )!;
    expect(flying).toMatchObject({
      state: 'IN FLIGHT',
      distanceText: '5.0 m',
      health: 0.25,
      healthText: '25',
      pip,
      flash: 0.4,
      staticLevel: 0,
    });
    const landed = translocatorReadout(frame(DISC, state(p, projectile({ landed: true }))))!;
    expect(landed.state).toBe('LANDED');
    expect(landed.pip).toBeNull();
    const disrupted = translocatorReadout(
      frame(
        { ...DISC, overlay: 'static' },
        state(p, projectile({ disrupted: true, landed: true })),
      ),
    )!;
    expect(disrupted.state).toBe('DISRUPTED');
    expect(disrupted.staticLevel).toBe(1);
    // Not a disc view: nothing.
    expect(translocatorReadout(frame(WARHEAD, state(p)))).toBeNull();
    // A dead body reads zero health.
    const dead = translocatorReadout(frame(DISC, state(pawn({ alive: false }), projectile())))!;
    expect(dead.health).toBe(0);
    expect(dead.healthText).toBe('0');
  });

  it('describes the missile: speed, altitude, clock, flashing label, warning', () => {
    const warhead = projectile({
      id: 7,
      projectileType: 'redeemer',
      position: { x: 0, y: 8.5, z: 0 },
      velocity: { x: 12, y: 0, z: -16 },
      health: 25,
    });
    const s = state(pawn({ health: 60 }), warhead);
    const on = redeemerReadout(frame(WARHEAD, s, { sinceLaunch: 1.1, bodyDamage: 0.7 }))!;
    expect(on).toMatchObject({
      labelOn: true,
      speedText: '20.0 m/s',
      altitudeText: 'ALT 8.5 m',
      sinceLaunchText: 'T+01.1',
      health: 0.6,
      healthText: '60',
      warning: 0.7,
      warheadHealth: 0.5,
    });
    const off = redeemerReadout(frame(WARHEAD, s, { sinceLaunch: 1.6 }))!;
    expect(off.labelOn).toBe(false);
    expect(off.warning).toBe(0);
    const grounded = redeemerReadout(frame(WARHEAD, s, { sinceLaunch: 0 }), { groundY: 2 })!;
    expect(grounded.altitudeText).toBe('ALT 6.5 m');
    expect(redeemerReadout(frame(DISC, s))).toBeNull();
  });
});

// --- DOM component ----------------------------------------------------------

describe('CamOverlays', () => {
  function make(onBodyDamage?: (hits: number) => void) {
    const root = new FakeNode();
    const overlays = new CamOverlays(root, doc, { onBodyDamage });
    return { root, overlays };
  }

  it('is hidden in first person and hides the HUD crosshair while active', () => {
    const { root, overlays } = make();
    expect(root.hidden).toBe(true);
    expect(overlays.mode).toBeNull();
    overlays.update(frame(target({}), state(pawn())));
    expect(root.hidden).toBe(true);
    expect(root.className).toBe('cam');
    expect(CAM_OVERLAY_CSS).toContain('body:has(.cam.cam-active) .hud-cross');
    for (const cls of [
      '.cam-bars',
      '.cam-scan',
      '.cam-noise',
      '.cam-static',
      '.cam-fringe',
      '.cam-pip',
      '.cam-reticle',
    ]) {
      expect(CAM_OVERLAY_CSS).toContain(cls);
    }
  });

  it('shows the translocator cam with state, distance, health, PiP frame and flash', () => {
    const { root, overlays } = make();
    const p = pawn({ position: { x: 0, y: 5, z: 4 }, health: 25 });
    const pip = { x: 900, y: 500, width: 300, height: 170 };
    overlays.update(frame(DISC, state(p, projectile()), { pip, bodyDamage: 0.5 }));
    expect(overlays.mode).toBe('translocator');
    expect(root.hidden).toBe(false);
    expect(root.className).toBe('cam cam-active cam-mode-translocator');
    expect(root.find('cam-feed-disc')!.hidden).toBe(false);
    expect(root.find('cam-feed-missile')!.hidden).toBe(true);
    expect(root.find('cam-state')!.textContent).toBe('IN FLIGHT');
    expect(root.find('cam-state')!.className).toBe('cam-state in-flight');
    expect(root.find('cam-distance')!.textContent).toBe('5.0 m');
    const health = root.find('cam-feed-disc')!.find('cam-health')!;
    expect(health.className).toBe('cam-health low');
    expect(health.find('fill')!.props.get('width')).toBe('25%');
    expect(health.find('num')!.textContent).toBe('25');
    expect(root.find('cam-pip')!.hidden).toBe(false);
    expect(root.props.get('--pip-x')).toBe('900px');
    expect(root.props.get('--pip-h')).toBe('170px');
    expect(root.props.get('--flash')).toBe('0.500');
    expect(root.props.get('--noise')).toBe(DISC_NOISE.toFixed(3));
    expect(root.props.get('--static')).toBe('0.000');

    // Low quality: no PiP frame, the health bar stays. Landed and disrupted states.
    overlays.update(
      frame(
        { ...DISC, overlay: 'static' },
        state(p, projectile({ landed: true, disrupted: true })),
      ),
    );
    expect(root.find('cam-pip')!.hidden).toBe(true);
    expect(root.find('cam-state')!.textContent).toBe('DISRUPTED');
    expect(root.find('cam-state')!.className).toBe('cam-state disrupted');
    expect(root.props.get('--static')).toBe(DISRUPTED_STATIC.toFixed(3));
    overlays.update(frame(DISC, state(p, projectile({ landed: true }))));
    expect(root.find('cam-state')!.className).toBe('cam-state landed');
  });

  it('shows the nose cam with readouts, a flashing label and the warning', () => {
    const { root, overlays } = make();
    const warhead = projectile({
      id: 7,
      projectileType: 'redeemer',
      position: { x: 0, y: 8.5, z: 0 },
      velocity: { x: 0, y: 0, z: -20 },
      health: 50,
    });
    const s = state(pawn({ health: 100 }), warhead);
    overlays.update(frame(WARHEAD, s, { sinceLaunch: 2.2 }));
    expect(overlays.mode).toBe('redeemer');
    expect(root.className).toBe('cam cam-active cam-mode-redeemer');
    const feed = root.find('cam-feed-missile')!;
    expect(feed.hidden).toBe(false);
    expect(feed.find('cam-title')!.className).toBe('cam-title');
    expect(feed.find('cam-speed')!.textContent).toBe('20.0 m/s');
    expect(feed.find('cam-altitude')!.textContent).toBe('ALT 8.5 m');
    expect(feed.find('cam-clock')!.textContent).toBe('T+02.2');
    expect(feed.find('cam-health')!.find('fill')!.props.get('width')).toBe('100%');
    expect(feed.find('cam-warning')!.hidden).toBe(true);
    expect(root.props.get('--noise')).toBe(MISSILE_NOISE.toFixed(3));
    overlays.update(frame(WARHEAD, s, { sinceLaunch: 2.7, bodyDamage: 0.9 }));
    expect(feed.find('cam-title')!.className).toBe('cam-title blink');
    expect(feed.find('cam-warning')!.hidden).toBe(false);
    expect(root.props.get('--flash')).toBe('0.900');
  });

  it('shows the static burst, then the WARHEAD DESTROYED message', () => {
    const { root, overlays } = make();
    const s = state(pawn());
    overlays.update(
      frame(target({ overlay: 'static', showViewModel: false }), s, { burstRemaining: 0.2 }),
    );
    expect(overlays.mode).toBe('burst');
    expect(root.find('cam-burst')!.hidden).toBe(false);
    expect(root.find('cam-message')!.hidden).toBe(true);
    overlays.update(frame(target({}), s, { destroyedRemaining: 1.9 }));
    expect(overlays.mode).toBe('message');
    expect(root.find('cam-burst')!.hidden).toBe(true);
    expect(root.find('cam-message')!.hidden).toBe(false);
    expect(root.find('cam-message')!.textContent).toBe('Warhead destroyed');
    overlays.update(frame(target({}), s));
    expect(overlays.mode).toBeNull();
    expect(root.hidden).toBe(true);
  });

  it('calls the warning-tone hook once per new hit while remote', () => {
    const calls: number[] = [];
    const { overlays } = make((hits) => calls.push(hits));
    const s = state(pawn(), projectile());
    overlays.update(frame(DISC, s, { bodyHits: 0 }));
    overlays.update(frame(DISC, s, { bodyHits: 1, bodyDamage: 1 }));
    overlays.update(frame(DISC, s, { bodyHits: 1, bodyDamage: 0.5 }));
    overlays.update(frame(WARHEAD, s, { bodyHits: 3 }));
    // Hits counted while back in first person do not sound.
    overlays.update(frame(target({}), s, { bodyHits: 4 }));
    expect(calls).toEqual([1, 3]);
  });
});
