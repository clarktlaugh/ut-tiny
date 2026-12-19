import { describe, expect, it } from 'vitest';
import { MemoryStorage, SettingsStore } from '../app/settings';
import type { OverlayKind, OrientationRule, ViewTargetKind } from '../render/viewTarget';
import type { FrameScheduler } from '../session/gameLoop';
import { createInventoryState, giveWeapon } from '../sim/inventory';
import {
  NO_ENTITY,
  type PawnState,
  type ProjectileState,
  type Quat,
  type SimEvent,
  type WorldState,
} from '../sim/types';
import { eyePosition } from '../sim/weapons/core/geometry';
import type { SimWorld } from '../sim/world';
import { createClient, type ClientRenderer, type ClientWindow } from './client';
import {
  BODY_DAMAGE_FLASH_SECONDS,
  DEFAULT_VIEW_TARGET_SETTINGS,
  DESTROYED_MESSAGE_SECONDS,
  DefaultViewTargetResolver,
  FREE_LOOK_PITCH_LIMIT,
  STATIC_BURST_SECONDS,
  VELOCITY_LOOK_SMOOTHING,
  ViewTargetController,
  cameraPoseFor,
  clampFreeLookPitch,
  findPawn,
  listenerPoseFor,
  quatForward,
  smoothAngles,
  type ViewFrameInput,
} from './viewTarget';
import { cameraFov, defaultPixelRatio, verticalFov, wantsTouch } from './viewport';

function pawn(over: Partial<PawnState> = {}): PawnState {
  return {
    id: 1,
    kind: 'pawn',
    playerId: 'local',
    position: { x: 1, y: 2, z: 3 },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    alive: true,
    health: 100,
    shield: 0,
    grounded: true,
    crouching: false,
    weapon: 'assault',
    pendingWeapon: null,
    owned: ['assault'],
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
    position: { x: 10, y: 1, z: 0 },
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

const resolver = new DefaultViewTargetResolver();
const settings = DEFAULT_VIEW_TARGET_SETTINGS;
const look = { yaw: 0.4, pitch: -0.1 };

describe('DefaultViewTargetResolver', () => {
  it('looks through the pawn eyes, with the view model while alive', () => {
    const t = resolver.resolve(state(pawn()), 1, settings);
    expect(t).toMatchObject({ kind: 'pawn', entityId: 1, orientation: 'eye', showViewModel: true });
    expect(resolver.resolve(state(pawn({ zoom: 4 })), 1, settings).overlay).toBe('zoom');
    expect(resolver.resolve(state(pawn({ alive: false })), 1, settings).showViewModel).toBe(false);
  });

  it('is a spectator without a local pawn', () => {
    expect(resolver.resolve(state(), 1, settings).kind).toBe('spectator');
  });

  it('follows the guided warhead', () => {
    const warhead = projectile({ id: 7, projectileType: 'redeemer', guided: true });
    const t = resolver.resolve(state(pawn({ guiding: 7 }), warhead), 1, settings);
    expect(t).toMatchObject({ kind: 'warhead', orientation: 'nose', overlay: 'redeemerCam' });
    expect(t.showViewModel).toBe(false);
    // The mouse steers the missile through the pawn's aim; the nose cam has no PiP (§5.1).
    expect(t.mouseLook).toBe(false);
    expect(t.listener).toBe('target');
    expect(t.bodyPip).toBe(false);
  });

  it('follows the disc while the disc camera is held', () => {
    const p = pawn({ disc: 9, viewingDisc: true });
    const flying = resolver.resolve(state(p, projectile()), 1, settings);
    expect(flying).toMatchObject({ kind: 'disc', orientation: 'velocity', mouseLook: false });
    expect(flying.listener).toBe('body');
    const landed = resolver.resolve(state(p, projectile({ landed: true })), 1, settings);
    expect(landed).toMatchObject({ orientation: 'freeLook', mouseLook: true });
    const disrupted = resolver.resolve(state(p, projectile({ disrupted: true })), 1, settings);
    expect(disrupted.overlay).toBe('static');
    // Disc gone: back to the eyes.
    expect(resolver.resolve(state(p), 1, settings).kind).toBe('pawn');
  });
});

describe('cameraPoseFor', () => {
  it('puts the camera at the eyes with the player look angles', () => {
    const p = pawn();
    const s = state(p);
    const target = resolver.resolve(s, 1, settings);
    const pose = cameraPoseFor({ target, state: s, position: undefined, look, previous: null })!;
    expect(pose.position).toEqual(eyePosition(p));
    expect(pose.yaw).toBe(look.yaw);
    expect(pose.pitch).toBe(look.pitch);
    const lerped = cameraPoseFor({
      target,
      state: s,
      position: { x: 5, y: 2, z: 3 },
      look,
      previous: null,
    })!;
    expect(lerped.position.x).toBe(5);
  });

  it('keeps the last pose while dead (death cam)', () => {
    const s = state(pawn({ alive: false }));
    const target = resolver.resolve(s, 1, settings);
    const previous = { position: { x: 1, y: 1, z: 1 }, yaw: 1, pitch: 0 };
    expect(cameraPoseFor({ target, state: s, position: undefined, look, previous })).toBe(previous);
    expect(cameraPoseFor({ target, state: s, position: undefined, look, previous: null })).toBe(
      null,
    );
  });

  it('looks along the disc velocity, keeping the last direction when slow', () => {
    const p = pawn({ disc: 9, viewingDisc: true });
    const s = state(p, projectile({ velocity: { x: -10, y: 0, z: 0 } }));
    const target = resolver.resolve(s, 1, settings);
    const pose = cameraPoseFor({ target, state: s, position: undefined, look, previous: null })!;
    expect(pose.position).toEqual({ x: 10, y: 1, z: 0 });
    expect(pose.yaw).toBeCloseTo(Math.PI / 2);
    const slow = state(p, projectile({ velocity: { x: 0, y: 0, z: 0.1 } }));
    const kept = cameraPoseFor({
      target: resolver.resolve(slow, 1, settings),
      state: slow,
      position: undefined,
      look,
      previous: pose,
    })!;
    expect(kept.yaw).toBeCloseTo(Math.PI / 2);
  });

  it('looks along the warhead nose', () => {
    const half = Math.PI / 4; // 90° about +Y: nose turns from −Z to −X.
    const q: Quat = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
    const f = quatForward(q);
    expect(f.x).toBeCloseTo(-1);
    expect(f.z).toBeCloseTo(0);
    const s = state(
      pawn({ guiding: 7 }),
      projectile({ id: 7, projectileType: 'redeemer', orientation: q }),
    );
    const target = resolver.resolve(s, 1, settings);
    const pose = cameraPoseFor({ target, state: s, position: undefined, look, previous: null })!;
    expect(pose.yaw).toBeCloseTo(Math.PI / 2);
    expect(pose.pitch).toBeCloseTo(0);
  });
});

describe('viewport helpers', () => {
  it('converts horizontal FOV to vertical and caps portrait', () => {
    expect(verticalFov(90, 1)).toBeCloseTo(90);
    expect(cameraFov(100, 16 / 9)).toBeLessThan(100);
    expect(cameraFov(100, 0.45)).toBe(110);
    expect(cameraFov(100, Number.NaN)).toBeCloseTo(verticalFov(100, 16 / 9));
  });

  it('caps the pixel ratio and applies render scale', () => {
    expect(defaultPixelRatio(3, 1)).toBe(2);
    expect(defaultPixelRatio(1, 0.75)).toBe(0.75);
    expect(defaultPixelRatio(Number.NaN, 0)).toBe(1);
    expect(defaultPixelRatio(1, 0.1)).toBe(0.25);
  });

  it('chooses touch from the pointer with a query override', () => {
    expect(wantsTouch(true, '')).toBe(true);
    expect(wantsTouch(false, '')).toBe(false);
    expect(wantsTouch(false, '?touch=1')).toBe(true);
    expect(wantsTouch(true, '?touch=0')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Every pawn state combination (§5.1)
// ---------------------------------------------------------------------------

type DiscCase = 'none' | 'missing' | 'flying' | 'landed' | 'disrupted' | 'landedDisrupted';
type GuideCase = 'none' | 'missing' | 'present';

interface Expectation {
  kind: ViewTargetKind;
  orientation: OrientationRule;
  overlay: OverlayKind;
  mouseLook: boolean;
  showViewModel: boolean;
  listener: 'body' | 'target';
  bodyPip: boolean;
}

/** The §5.1 rules written out independently of the resolver. */
function expected(
  alive: boolean,
  guide: GuideCase,
  viewing: boolean,
  disc: DiscCase,
  zoom: number,
  allowPip: boolean,
): Expectation {
  if (alive && guide === 'present') {
    return {
      kind: 'warhead',
      orientation: 'nose',
      overlay: 'redeemerCam',
      mouseLook: false,
      showViewModel: false,
      listener: 'target',
      bodyPip: false,
    };
  }
  if (alive && viewing && disc !== 'none' && disc !== 'missing') {
    const landed = disc === 'landed' || disc === 'landedDisrupted';
    const disrupted = disc === 'disrupted' || disc === 'landedDisrupted';
    return {
      kind: 'disc',
      orientation: landed ? 'freeLook' : 'velocity',
      overlay: disrupted ? 'static' : 'translocatorCam',
      mouseLook: landed,
      showViewModel: false,
      listener: 'body',
      bodyPip: allowPip,
    };
  }
  return {
    kind: 'pawn',
    orientation: 'eye',
    overlay: zoom > 1 ? 'zoom' : 'none',
    mouseLook: true,
    showViewModel: alive,
    listener: 'body',
    bodyPip: false,
  };
}

describe('DefaultViewTargetResolver, every pawn state combination', () => {
  const discs: DiscCase[] = ['none', 'missing', 'flying', 'landed', 'disrupted', 'landedDisrupted'];
  const guides: GuideCase[] = ['none', 'missing', 'present'];
  let cases = 0;
  for (const alive of [true, false]) {
    for (const guide of guides) {
      for (const viewing of [false, true]) {
        for (const disc of discs) {
          for (const zoom of [1, 4]) {
            for (const allowPip of [false, true]) {
              cases++;
              it(`alive=${alive} guiding=${guide} viewing=${viewing} disc=${disc} zoom=${zoom} pip=${allowPip}`, () => {
                const entities: WorldState['entities'] = [];
                const p = pawn({
                  alive,
                  zoom,
                  guiding: guide === 'none' ? NO_ENTITY : 7,
                  viewingDisc: viewing,
                  disc: disc === 'none' ? NO_ENTITY : 9,
                });
                entities.push(p);
                if (guide === 'present') {
                  entities.push(projectile({ id: 7, projectileType: 'redeemer', guided: true }));
                }
                if (disc !== 'none' && disc !== 'missing') {
                  entities.push(
                    projectile({
                      id: 9,
                      landed: disc === 'landed' || disc === 'landedDisrupted',
                      disrupted: disc === 'disrupted' || disc === 'landedDisrupted',
                    }),
                  );
                }
                const t = resolver.resolve(state(...entities), 1, {
                  discCamListener: 'body',
                  allowPip,
                });
                expect(t).toMatchObject(expected(alive, guide, viewing, disc, zoom, allowPip));
                const attached = t.kind === 'pawn' ? 1 : t.kind === 'disc' ? 9 : 7;
                expect(t.entityId).toBe(attached);
              });
            }
          }
        }
      }
    }
  }
  it('covers the whole matrix', () => {
    expect(cases).toBe(2 * 3 * 2 * 6 * 2 * 2);
  });

  it('honours the disc cam listener setting', () => {
    const s = state(pawn({ disc: 9, viewingDisc: true }), projectile());
    expect(resolver.resolve(s, 1, { discCamListener: 'target', allowPip: false }).listener).toBe(
      'target',
    );
  });
});

// ---------------------------------------------------------------------------
// Mouse-look rules and helpers
// ---------------------------------------------------------------------------

describe('mouse-look rules', () => {
  it('free look clamps pitch to ±80°', () => {
    expect(clampFreeLookPitch(0.3)).toBeCloseTo(0.3);
    expect(clampFreeLookPitch(2)).toBeCloseTo(FREE_LOOK_PITCH_LIMIT);
    expect(clampFreeLookPitch(-2)).toBeCloseTo(-FREE_LOOK_PITCH_LIMIT);
    expect(FREE_LOOK_PITCH_LIMIT).toBeCloseTo((80 * Math.PI) / 180);
  });

  it('smooths angles across the wrap and converges', () => {
    const prev = { yaw: Math.PI - 0.1, pitch: 0 };
    const goal = { yaw: -Math.PI + 0.1, pitch: 0.5 };
    const one = smoothAngles(prev, goal, 0.016, VELOCITY_LOOK_SMOOTHING);
    // Moves the short way round (through π), not back across the full circle.
    expect(Math.abs(one.yaw)).toBeGreaterThan(Math.PI - 0.1);
    expect(one.pitch).toBeGreaterThan(0);
    expect(one.pitch).toBeLessThan(0.5);
    let cur = prev;
    for (let i = 0; i < 60; i++) cur = smoothAngles(cur, goal, 0.016, VELOCITY_LOOK_SMOOTHING);
    expect(cur.yaw).toBeCloseTo(goal.yaw, 2);
    expect(cur.pitch).toBeCloseTo(goal.pitch, 2);
    expect(smoothAngles(prev, goal, 0, VELOCITY_LOOK_SMOOTHING)).toEqual(goal);
  });

  it('puts the listener at the body on the disc cam and at the camera otherwise', () => {
    const p = pawn({ disc: 9, viewingDisc: true, yaw: 1, pitch: 0.2 });
    const cam = { position: { x: 50, y: 5, z: 50 }, yaw: 2, pitch: 0 };
    const disc = resolver.resolve(state(p, projectile()), 1, settings);
    expect(listenerPoseFor(disc, cam, p)).toEqual({ position: eyePosition(p), yaw: 1, pitch: 0.2 });
    // Interpolated body position wins when given.
    expect(listenerPoseFor(disc, cam, p, { x: 2, y: 2, z: 3 })!.position.x).toBe(2);
    const atDisc = resolver.resolve(state(p, projectile()), 1, {
      discCamListener: 'target',
      allowPip: false,
    });
    expect(listenerPoseFor(atDisc, cam, p)).toEqual(cam);
    const warhead = resolver.resolve(
      state(pawn({ guiding: 7 }), projectile({ id: 7, projectileType: 'redeemer' })),
      1,
      settings,
    );
    expect(listenerPoseFor(warhead, cam, p)).toEqual(cam);
    expect(listenerPoseFor(resolver.resolve(state(p), 1, settings), cam, p)).toEqual(cam);
    // A dead body hears from the camera; no camera yet means no listener.
    expect(listenerPoseFor(disc, cam, pawn({ alive: false }))).toEqual(cam);
    expect(listenerPoseFor(disc, null, pawn({ alive: false }))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// ViewTargetController
// ---------------------------------------------------------------------------

function frameInput(
  s: WorldState,
  over: Partial<ViewFrameInput> = {},
  positions: Record<number, { x: number; y: number; z: number }> = {},
): ViewFrameInput {
  return {
    state: s,
    localPawn: 1,
    dt: 1 / 60,
    look,
    positionOf: (id) => positions[id],
    width: 1280,
    height: 720,
    settings: { discCamListener: 'body', allowPip: true },
    ...over,
  };
}

describe('ViewTargetController', () => {
  it('applies the mouse-look rules per target: eyes, flight, free look, nose', () => {
    const c = new ViewTargetController();
    // Eyes: the player's look angles.
    const eyes = c.frame(frameInput(state(pawn())));
    expect(eyes.target.mouseLook).toBe(true);
    expect(eyes.pose).toMatchObject({ yaw: look.yaw, pitch: look.pitch });
    expect(eyes.look).toBeNull();
    expect(eyes.status.pip).toBeNull();

    // Flight: along the velocity, the mouse ignored, snapping in on the first frame.
    const p = pawn({ disc: 9, viewingDisc: true });
    const flying = state(p, projectile({ velocity: { x: -10, y: 0, z: 0 } }));
    const f1 = c.frame(frameInput(flying));
    expect(f1.target.mouseLook).toBe(false);
    expect(f1.pose!.yaw).toBeCloseTo(Math.PI / 2);
    expect(f1.pose!.position).toEqual({ x: 10, y: 1, z: 0 });
    expect(f1.look).toBeNull();
    expect(f1.status.pip).not.toBeNull();
    expect(f1.listener).toEqual({ position: eyePosition(p), yaw: 0, pitch: 0 });

    // A bounce turns the velocity around: the look follows with mild smoothing, not a snap.
    const bounced = state(p, projectile({ velocity: { x: 10, y: 0, z: 0 } }));
    const f2 = c.frame(frameInput(bounced));
    const turned = Math.abs(f2.pose!.yaw - Math.PI / 2);
    expect(turned).toBeGreaterThan(0.05);
    expect(turned).toBeLessThan(Math.PI - 0.05);
    for (let i = 0; i < 60; i++) c.frame(frameInput(bounced));
    expect(Math.abs(c.cameraPose!.yaw)).toBeCloseTo(Math.PI / 2, 1);

    // Landed: free look re-based on the flight direction, pitch clamped to ±80°.
    const landed = state(p, projectile({ landed: true, velocity: { x: 0, y: 0, z: 0 } }));
    const f3 = c.frame(frameInput(landed, { look: { yaw: 3, pitch: 1.5 } }));
    expect(f3.target.mouseLook).toBe(true);
    expect(f3.look).not.toBeNull();
    expect(f3.look!.yaw).toBeCloseTo(c.cameraPose!.yaw);
    expect(Math.abs(f3.pose!.yaw)).toBeCloseTo(Math.PI / 2, 1);
    const f4 = c.frame(frameInput(landed, { look: { yaw: 0.5, pitch: 1.5 } }));
    expect(f4.pose!.yaw).toBeCloseTo(0.5);
    expect(f4.pose!.pitch).toBeCloseTo(FREE_LOOK_PITCH_LIMIT);
    expect(f4.look).toEqual({ yaw: 0.5, pitch: FREE_LOOK_PITCH_LIMIT });
    const f5 = c.frame(frameInput(landed, { look: { yaw: 0.6, pitch: 0.2 } }));
    expect(f5.look).toBeNull();
    expect(f5.pose).toMatchObject({ yaw: 0.6, pitch: 0.2 });

    // Nose: along the warhead, the mouse steers through the sim, listener at the target.
    const half = Math.PI / 4;
    const q: Quat = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
    const guiding = state(
      pawn({ guiding: 7 }),
      projectile({
        id: 7,
        projectileType: 'redeemer',
        orientation: q,
        position: { x: 0, y: 9, z: 0 },
      }),
    );
    const f6 = c.frame(frameInput(guiding));
    expect(f6.target.mouseLook).toBe(false);
    expect(f6.pose!.yaw).toBeCloseTo(Math.PI / 2);
    expect(f6.listener).toEqual(f6.pose);
    expect(f6.status.pip).toBeNull();
  });

  it('uses interpolated positions and the quality gate for the PiP', () => {
    const c = new ViewTargetController();
    const p = pawn({ disc: 9, viewingDisc: true });
    const s = state(p, projectile());
    const r = c.frame(frameInput(s, {}, { 9: { x: 11, y: 1, z: 0 }, 1: { x: 1.5, y: 2, z: 3 } }));
    expect(r.pose!.position.x).toBe(11);
    expect(r.listener!.position.x).toBe(1.5);
    expect(r.status.pip).toMatchObject({ width: expect.any(Number) });
    const low = c.frame(frameInput(s, { settings: { discCamListener: 'body', allowPip: false } }));
    expect(low.status.pip).toBeNull();
  });

  it('runs the launch clock from guidanceStarted', () => {
    const c = new ViewTargetController();
    const warhead = projectile({ id: 7, projectileType: 'redeemer', guided: true });
    const s0 = { ...state(pawn({ guiding: 7 }), warhead), time: 10 };
    c.handleEvents([{ type: 'guidanceStarted', tick: 600, pawn: 1, projectile: 7 }], s0, 1);
    expect(c.frame(frameInput(s0)).status.sinceLaunch).toBe(0);
    const s1 = { ...s0, time: 12.5 };
    expect(c.frame(frameInput(s1)).status.sinceLaunch).toBeCloseTo(2.5);
    // Not on the nose cam: no clock.
    expect(c.frame(frameInput(state(pawn()))).status.sinceLaunch).toBeNull();
  });

  it('cuts to static for 0.3 s when the viewed warhead is shot down, then shows the message', () => {
    const c = new ViewTargetController();
    const warhead = projectile({
      id: 7,
      projectileType: 'redeemer',
      guided: true,
      position: { x: 30, y: 9, z: -30 },
    });
    const guiding = state(pawn({ guiding: 7 }), warhead);
    c.handleEvents([{ type: 'guidanceStarted', tick: 1, pawn: 1, projectile: 7 }], guiding, 1);
    const atNose = c.frame(frameInput(guiding));
    expect(atNose.target.kind).toBe('warhead');

    const after = state(pawn());
    const events: SimEvent[] = [
      { type: 'projectileDestroyed', tick: 2, id: 7, byPawn: 2 },
      { type: 'guidanceEnded', tick: 2, pawn: 1, projectile: 7 },
      { type: 'entityDestroyed', tick: 2, id: 7, kind: 'projectile' },
    ];
    c.handleEvents(events, after, 1);
    const burst = c.frame(frameInput(after, { dt: 0.05 }));
    expect(burst.target).toMatchObject({
      kind: 'pawn',
      overlay: 'static',
      showViewModel: false,
      mouseLook: false,
    });
    // The last frame is held under the static.
    expect(burst.pose).toEqual(atNose.pose);
    expect(burst.status.burstRemaining).toBeCloseTo(STATIC_BURST_SECONDS - 0.05);
    expect(burst.status.destroyedRemaining).toBe(0);
    expect(burst.status.sinceLaunch).toBeNull();

    for (let i = 0; i < 5; i++) c.frame(frameInput(after, { dt: 0.05 }));
    const back = c.frame(frameInput(after, { dt: 0.05 }));
    expect(back.target).toMatchObject({ kind: 'pawn', overlay: 'none', showViewModel: true });
    expect(back.status.burstRemaining).toBe(0);
    expect(back.status.destroyedRemaining).toBeGreaterThan(0);
    expect(back.status.destroyedRemaining).toBeLessThanOrEqual(DESTROYED_MESSAGE_SECONDS);
    expect(back.pose!.position).toEqual(eyePosition(pawn()));
    for (let i = 0; i < 50; i++) c.frame(frameInput(after, { dt: 0.05 }));
    expect(c.camStatus.destroyedRemaining).toBe(0);
  });

  it('does not burst when the warhead detonates on impact, nor for someone else’s shoot-down', () => {
    const c = new ViewTargetController();
    const guiding = state(pawn({ guiding: 7 }), projectile({ id: 7, projectileType: 'redeemer' }));
    c.handleEvents([{ type: 'guidanceStarted', tick: 1, pawn: 1, projectile: 7 }], guiding, 1);
    c.frame(frameInput(guiding));
    const after = state(pawn());
    c.handleEvents(
      [
        { type: 'projectileDestroyed', tick: 2, id: 8, byPawn: 2 }, // another projectile
        {
          type: 'explosion',
          tick: 2,
          position: { x: 0, y: 0, z: 0 },
          radius: 50,
          damageType: 'redeemer',
          instigator: 1,
        },
        { type: 'guidanceEnded', tick: 2, pawn: 1, projectile: 7 },
      ],
      after,
      1,
    );
    const r = c.frame(frameInput(after));
    expect(r.target.overlay).toBe('none');
    expect(r.status.burstRemaining).toBe(0);
    expect(r.status.destroyedRemaining).toBe(0);
  });

  it('flashes and counts hits on the body only while viewing remotely', () => {
    const c = new ViewTargetController();
    const hit: SimEvent = {
      type: 'damage',
      tick: 1,
      target: 1,
      instigator: 2,
      amount: 20,
      damageType: 'bullet',
      momentum: { x: 0, y: 0, z: 0 },
    };
    const eyes = state(pawn());
    c.frame(frameInput(eyes));
    c.handleEvents([hit], eyes, 1);
    expect(c.frame(frameInput(eyes)).status).toMatchObject({ bodyDamage: 0, bodyHits: 0 });

    const p = pawn({ disc: 9, viewingDisc: true });
    const remote = state(p, projectile());
    c.frame(frameInput(remote));
    c.handleEvents([hit, { ...hit, target: 2 }], remote, 1);
    const flashed = c.frame(frameInput(remote, { dt: 0 }));
    expect(flashed.status.bodyHits).toBe(1);
    expect(flashed.status.bodyDamage).toBe(1);
    const later = c.frame(frameInput(remote, { dt: BODY_DAMAGE_FLASH_SECONDS / 2 }));
    expect(later.status.bodyDamage).toBeCloseTo(0.5);
    c.frame(frameInput(remote, { dt: 1 }));
    expect(c.camStatus.bodyDamage).toBe(0);
    expect(c.camStatus.bodyHits).toBe(1);
  });

  it('returns from a remote cam to a dead body with the death cam at the body', () => {
    const c = new ViewTargetController();
    const p = pawn({ disc: 9, viewingDisc: true });
    c.frame(frameInput(state(p, projectile())));
    const dead = pawn({ alive: false, yaw: 1.2, pitch: -0.3 });
    const r = c.frame(frameInput(state(dead)));
    expect(r.target.kind).toBe('pawn');
    expect(r.pose).toEqual({ position: eyePosition(dead), yaw: 1.2, pitch: -0.3 });
    // Still dead next frame: the pose holds.
    expect(c.frame(frameInput(state(dead))).pose).toEqual(r.pose);
  });

  it('starts with no pose and falls through to the caller', () => {
    const c = new ViewTargetController();
    expect(c.target).toBeNull();
    const r = c.frame(frameInput(state()));
    expect(r.target.kind).toBe('spectator');
    expect(r.pose).toBeNull();
    expect(r.listener).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Client integration: disc cam and nose cam through the shell
// ---------------------------------------------------------------------------

class FakeRenderer implements ClientRenderer {
  autoClear = true;
  renders = 0;
  scissorRects: number[][] = [];
  scissorTest: boolean[] = [];
  viewports: number[][] = [];
  setPixelRatio(): void {}
  setSize(): void {}
  clearDepth(): void {}
  render(): void {
    this.renders++;
  }
  dispose(): void {}
  setViewport(x: number, y: number, w: number, h: number): void {
    this.viewports.push([x, y, w, h]);
  }
  setScissor(x: number, y: number, w: number, h: number): void {
    this.scissorRects.push([x, y, w, h]);
  }
  setScissorTest(on: boolean): void {
    this.scissorTest.push(on);
  }
}

class FakeWindow extends EventTarget {
  innerWidth = 1280;
  innerHeight = 720;
  devicePixelRatio = 1;
}

const MANUAL: FrameScheduler = { request: () => 0, cancel: () => {} };

describe('client shell with the view-target controller', () => {
  it('rides the translocator disc and the Redeemer warhead', async () => {
    const renderer = new FakeRenderer();
    const client = await createClient({
      canvas: {} as HTMLCanvasElement,
      seed: 41,
      touch: false,
      renderer,
      audio: false,
      window: new FakeWindow() as unknown as ClientWindow,
      settings: new SettingsStore(new MemoryStorage()),
      scheduler: MANUAL,
      pauseOnBlur: false,
    });
    const run = (frames: number): SimEvent[] => {
      const events: SimEvent[] = [];
      const off = client.session.onTick((ev) => events.push(...ev));
      for (let i = 0; i < frames; i++) client.session.advance(1 / 60);
      off();
      return events;
    };
    const pawnNow = () => findPawn(client.world.getState(), client.localPawn)!;
    try {
      // Medium quality by default: PiP allowed.
      expect(client.viewTargetSettings.allowPip).toBe(true);
      run(150);
      expect(pawnNow().alive).toBe(true);
      const world = client.world as SimWorld;
      const live = world.weapons.host.pawn(client.localPawn)!;
      for (const id of ['teleporter', 'redeemer'] as const) {
        giveWeapon(live, createInventoryState(), id, world.tick, world.options.weapons, false);
      }

      // Throw the disc, then hold primary to look through it.
      client.player.input.press('Digit1', 0);
      run(2);
      client.player.input.release('Digit1');
      run(30);
      expect(pawnNow().weapon).toBe('teleporter');
      client.player.input.press('Mouse0', 100);
      run(2);
      client.player.input.release('Mouse0');
      run(4);
      const discId = pawnNow().disc;
      expect(discId).not.toBe(NO_ENTITY);
      client.player.input.press('Mouse0', 200);
      run(20);
      const flying = pawnNow();
      expect(flying.viewingDisc).toBe(true);
      expect(client.target?.kind).toBe('disc');
      const discObj = client.view.objectFor(discId)!;
      expect(client.camera.position.distanceTo(discObj.position)).toBeLessThan(0.01);
      expect(client.viewModel.visible).toBe(false);
      expect(discObj.visible).toBe(false);
      expect(client.view.objectFor(client.localPawn)?.visible).toBe(true);
      // Listener stays with the body while the camera is away.
      const eye = eyePosition(flying);
      const lp = client.listenerPose!.position;
      expect(Math.hypot(lp.x - eye.x, lp.y - eye.y, lp.z - eye.z)).toBeLessThan(0.5);
      expect(client.camera.position.distanceTo(eye as never)).toBeGreaterThan(2);
      // The PiP pass drew into a scissored corner, then restored the full viewport.
      const pip = client.cam.pip!;
      expect(pip.width).toBeGreaterThan(100);
      expect(renderer.scissorTest.at(-2)).toBe(true);
      expect(renderer.scissorTest.at(-1)).toBe(false);
      expect(renderer.viewports.at(-2)).toEqual([
        pip.x,
        720 - pip.y - pip.height,
        pip.width,
        pip.height,
      ]);
      expect(renderer.viewports.at(-1)).toEqual([0, 0, 1280, 720]);

      // Keep holding until it lands: free look, with the player's look re-based to the camera.
      let flight = 0;
      while (flight < 900) {
        run(1);
        flight++;
        const d = client.world.getEntity(discId);
        if (d?.kind === 'projectile' && d.landed) break;
      }
      const landed = client.world.getEntity(discId);
      expect(landed?.kind === 'projectile' && landed.landed).toBe(true);
      expect(client.target).toMatchObject({ orientation: 'freeLook', mouseLook: true });
      expect(client.player.view.yaw).toBeCloseTo(client.camera.rotation.y, 5);

      // Release: back to the eyes, the disc visible again, no PiP.
      client.player.input.release('Mouse0');
      run(5);
      expect(client.target?.kind).toBe('pawn');
      expect(discObj.visible).toBe(true);
      expect(client.cam.pip).toBeNull();
      expect(client.viewModel.visible).toBe(true);

      // Guided Redeemer: the nose cam, with the launch clock running.
      client.player.input.press('Digit8', 300);
      run(2);
      client.player.input.release('Digit8');
      run(30);
      expect(pawnNow().weapon).toBe('redeemer');
      client.player.input.press('Mouse2', 400);
      run(3);
      client.player.input.release('Mouse2');
      const guiding = pawnNow();
      expect(guiding.guiding).not.toBe(NO_ENTITY);
      expect(client.target).toMatchObject({ kind: 'warhead', overlay: 'redeemerCam' });
      const warhead = client.view.objectFor(guiding.guiding)!;
      expect(client.camera.position.distanceTo(warhead.position)).toBeLessThan(0.01);
      expect(warhead.visible).toBe(false);
      // Launched a couple of ticks ago: the clock runs from the guidanceStarted tick.
      expect(client.cam.sinceLaunch).toBeGreaterThan(0.01);
      expect(client.cam.sinceLaunch).toBeLessThan(0.1);
      expect(client.cam.pip).toBeNull();
      expect(client.listenerPose!.position.x).toBeCloseTo(client.camera.position.x);

      // Fly until impact: back to the body with no static burst (it was not shot down).
      let frames = 0;
      while (pawnNow().guiding !== NO_ENTITY && frames < 1200) {
        run(1);
        frames++;
      }
      expect(frames).toBeLessThan(1200);
      run(2);
      expect(client.target?.kind).toBe('pawn');
      expect(client.cam.burstRemaining).toBe(0);
      expect(client.cam.destroyedRemaining).toBe(0);
    } finally {
      client.dispose();
    }
  });
});
