/**
 * Cam overlay fixture: `?case=` picks a fixed state and the page renders the
 * laundry room from that state's camera under the matching overlay, with the
 * body view drawn into the PiP corner the same way the client does. Used for
 * the screenshot set in `screenshots/`; `document.body.dataset.ready` is `1`
 * once the first frame is drawn.
 *
 * Cases: disc-flight, disc-landed, disc-disrupted, disc-low (no PiP),
 * disc-hit (body damage flash), missile, missile-warning, missile-static,
 * missile-destroyed.
 */
import { WebGLRenderer } from 'three';
import { IDLE_CAM_STATUS, bodyEyePose, type CamStatus } from '../../client/viewTarget';
import { cameraFov } from '../../client/viewport';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import {
  NO_ENTITY,
  type PawnState,
  type Pose,
  type ProjectileState,
  type WorldState,
} from '../../sim/types';
import { applyPoseToCamera } from '../scene/debugCamera';
import { SceneView } from '../scene/sceneView';
import type { ViewTarget } from '../viewTarget';
import { CamOverlays } from './camOverlays';
import type { OverlayNode } from './dom';
import { pipRect } from './layout';
import type { CamOverlayFrame } from './model';
import { injectCamOverlayStyle } from './style';

const LOCAL = 1;
const DISC = 9;
const WARHEAD = 7;

function pawn(over: Partial<PawnState> = {}): PawnState {
  const spawn = LAUNDRY_ROOM.spawns[0]!;
  return {
    id: LOCAL,
    kind: 'pawn',
    playerId: 'local',
    position: { x: spawn.position.x, y: spawn.position.y + 1.1, z: spawn.position.z },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: spawn.yaw,
    pitch: 0,
    alive: true,
    health: 100,
    shield: 0,
    grounded: true,
    crouching: false,
    weapon: 'teleporter',
    pendingWeapon: null,
    owned: ['teleporter', 'redeemer'],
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

function projectile(over: Partial<ProjectileState>): ProjectileState {
  return {
    id: DISC,
    kind: 'projectile',
    projectileType: 'disc',
    owner: LOCAL,
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    health: 0,
    guided: false,
    landed: false,
    disrupted: false,
    detonateAt: 0,
    ...over,
  };
}

function camera(name: string): Pose {
  const cam = LAUNDRY_ROOM.cameras.find((c) => c.name === name);
  return cam ? cam.pose : LAUNDRY_ROOM.cameras[0]!.pose;
}

interface Case {
  pose: Pose;
  target: ViewTarget;
  entities: WorldState['entities'];
  cam: Partial<CamStatus>;
}

const base: Omit<ViewTarget, 'kind' | 'entityId' | 'orientation' | 'overlay'> = {
  showViewModel: false,
  mouseLook: false,
  listener: 'body',
  bodyPip: true,
};

function discCase(
  state: 'flight' | 'landed' | 'disrupted',
  options: { pip?: boolean; health?: number; flash?: number } = {},
): Case {
  const pose = camera('machines');
  const disc = projectile({
    position: { ...pose.position },
    velocity: state === 'flight' ? { x: 9, y: 2, z: -24 } : { x: 0, y: 0, z: 0 },
    landed: state !== 'flight',
    disrupted: state === 'disrupted',
  });
  return {
    pose,
    target: {
      ...base,
      kind: 'disc',
      entityId: DISC,
      orientation: state === 'flight' ? 'velocity' : 'freeLook',
      overlay: state === 'disrupted' ? 'static' : 'translocatorCam',
      mouseLook: state !== 'flight',
      bodyPip: options.pip !== false,
    },
    entities: [pawn({ disc: DISC, viewingDisc: true, health: options.health ?? 100 }), disc],
    cam: { bodyDamage: options.flash ?? 0 },
  };
}

function missileCase(options: { flash?: number; health?: number; since?: number } = {}): Case {
  const pose = camera('table');
  const warhead = projectile({
    id: WARHEAD,
    projectileType: 'redeemer',
    position: { ...pose.position },
    velocity: { x: 0, y: 0, z: 20 },
    health: 50,
    guided: true,
  });
  return {
    pose,
    target: {
      ...base,
      kind: 'warhead',
      entityId: WARHEAD,
      orientation: 'nose',
      overlay: 'redeemerCam',
      listener: 'target',
      bodyPip: false,
    },
    entities: [
      pawn({ guiding: WARHEAD, weapon: 'redeemer', health: options.health ?? 100 }),
      warhead,
    ],
    cam: { sinceLaunch: options.since ?? 4.2, bodyDamage: options.flash ?? 0 },
  };
}

function firstPersonCase(cam: Partial<CamStatus>): Case {
  const p = pawn();
  return {
    pose: bodyEyePose(p),
    target: {
      kind: 'pawn',
      entityId: LOCAL,
      orientation: 'eye',
      overlay: cam.burstRemaining ? 'static' : 'none',
      showViewModel: !cam.burstRemaining,
      mouseLook: !cam.burstRemaining,
      listener: 'body',
      bodyPip: false,
    },
    entities: [p],
    cam,
  };
}

const CASES: Record<string, () => Case> = {
  'disc-flight': () => discCase('flight'),
  'disc-landed': () => discCase('landed'),
  'disc-disrupted': () => discCase('disrupted'),
  'disc-low': () => discCase('landed', { pip: false, health: 64 }),
  'disc-hit': () => discCase('landed', { health: 27, flash: 0.8 }),
  missile: () => missileCase(),
  'missile-warning': () => missileCase({ flash: 0.9, health: 41, since: 7.8 }),
  'missile-static': () => firstPersonCase({ burstRemaining: 0.2 }),
  'missile-destroyed': () => firstPersonCase({ destroyedRemaining: 1.5 }),
};

const canvas = document.querySelector<HTMLCanvasElement>('#feed');
const overlayRoot = document.querySelector<HTMLDivElement>('#overlay');
if (!canvas || !overlayRoot) throw new Error('demo.html is missing #feed or #overlay');

const name = new URLSearchParams(location.search).get('case') ?? 'disc-flight';
const make = CASES[name] ?? CASES['disc-flight']!;
const fixture = make();

const renderer = new WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
const view = new SceneView(LAUNDRY_ROOM, { showMarkers: false, fov: 75 });
injectCamOverlayStyle(document);
const overlays = new CamOverlays(overlayRoot as unknown as OverlayNode, document);
const pipCamera = view.camera.clone();

function draw(): void {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  view.resize(width, height);
  view.camera.fov = cameraFov(100, width / height);
  view.camera.updateProjectionMatrix();
  view.setCameraPose(fixture.pose);

  const state: WorldState = {
    tick: 0,
    time: 0,
    rngState: 0,
    entities: fixture.entities,
    match: { phase: 'playing', scores: [], timeLeft: 0, winner: null } as never,
  };
  view.sync(null, state, 1);
  const pawnState = fixture.entities.find((e): e is PawnState => e.kind === 'pawn');
  const body = view.objectFor(LOCAL);
  if (body) body.visible = fixture.target.kind !== 'pawn';
  const attached = view.objectFor(fixture.target.entityId);
  if (attached && fixture.target.kind !== 'pawn') attached.visible = false;

  const pip =
    fixture.target.kind === 'disc' && fixture.target.bodyPip ? pipRect(width, height, true) : null;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, width, height);
  renderer.render(view.scene, view.camera);
  if (pip && pawnState) {
    const eye = bodyEyePose(pawnState);
    pipCamera.aspect = pip.width / pip.height;
    pipCamera.fov = cameraFov(100, pipCamera.aspect);
    pipCamera.updateProjectionMatrix();
    applyPoseToCamera(pipCamera, eye);
    if (body) body.visible = false;
    if (attached) attached.visible = true;
    const y = height - pip.y - pip.height;
    renderer.setScissorTest(true);
    renderer.setViewport(pip.x, y, pip.width, pip.height);
    renderer.setScissor(pip.x, y, pip.width, pip.height);
    renderer.render(view.scene, pipCamera);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
  }

  const frame: CamOverlayFrame = {
    target: fixture.target,
    state,
    pawn: pawnState,
    pose: fixture.pose,
    cam: { ...IDLE_CAM_STATUS, ...fixture.cam, pip },
  };
  overlays.update(frame);
  document.body.dataset.ready = '1';
}

draw();
window.addEventListener('resize', draw);
