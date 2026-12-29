import { describe, expect, it, vi } from 'vitest';
import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Quaternion,
  Vector3,
  type Object3D,
} from 'three';
import { rampLocalVertices } from '../../sim/physics/shapes';
import type {
  Brush,
  EntityState,
  MapDef,
  MoverDef,
  PawnState,
  PickupState,
  SimEvent,
  WorldState,
} from '../../sim/types';
import { brushGeometry, rampGeometry } from './brushGeometry';
import {
  DebugCameraControls,
  applyPoseToCamera,
  lookAtPose,
  stepDebugCamera,
  viewDirection,
  IDLE_INPUT,
} from './debugCamera';
import {
  createEntityView,
  EntityAssets,
  lerpAngle,
  MINE_REST_DROP,
  PAWN_HEIGHT,
  PAWN_RADIUS,
  placeEntityView,
  playerColor,
} from './entityViews';
import { pickupMotion, PICKUP_HOVER, WorldModelLibrary } from '../viewmodel/worldModels';
import { LAUNDRY_SKETCH } from './fixtures/laundrySketch';
import { KIDS_BEDROOM } from '../../maps/kids-bedroom';
import { LAUNDRY_ROOM } from '../../maps/laundry-room';
import { SUN_UNIFORMS, apertureAt } from '../art/sunAperture';
import { DEFAULT_SUN_LUX, SUN_DRIFT_PERIOD, findSunWindow, sunFootprint } from '../art/sunlight';
import { luminance } from '../art/lightmapped';
import { MapView, mapBounds, DEFAULT_LIGHTS } from './mapView';
import { MaterialLibrary, kelvinToRgb, placeholderColor, PLACEHOLDER_COLORS } from './materials';
import { SceneView } from './sceneView';
import { fakeArtSource, fakeManifest } from '../art/fakeArtSource';

const EMPTY_MAP: MapDef = {
  name: 'empty',
  scale: 40,
  brushes: [],
  props: [],
  spawns: [],
  pickups: [],
  jumpPads: [],
  volumes: [],
  lights: [],
  navLinks: [],
  cameras: [],
  ambience: { loops: [], reverb: '' },
};

function pawn(id: number, overrides: Partial<PawnState> = {}): PawnState {
  return {
    id,
    kind: 'pawn',
    playerId: `p${id}`,
    position: { x: 0, y: 0.9, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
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
    ...overrides,
  };
}

function state(tick: number, entities: EntityState[]): WorldState {
  return {
    tick,
    time: tick / 60,
    rngState: 0,
    entities,
    match: { phase: 'playing', fragLimit: 0, timeLimit: 0, elapsed: 0, scores: [], winner: null },
  };
}

function worldBox(obj: Object3D): Box3 {
  obj.updateWorldMatrix(true, true);
  return new Box3().setFromObject(obj);
}

function expectVecClose(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
  digits = 5,
): void {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
  expect(a.z).toBeCloseTo(b.z, digits);
}

describe('brush geometry', () => {
  it('box and cylinder match the brush extents', () => {
    const boxGeo = brushGeometry({
      shape: 'box',
      position: { x: 0, y: 0, z: 0 },
      size: { x: 4, y: 2, z: 6 },
      material: 'wood',
    });
    boxGeo.computeBoundingBox();
    expectVecClose(boxGeo.boundingBox!.max, { x: 2, y: 1, z: 3 });

    const cylGeo = brushGeometry({
      shape: 'cylinder',
      position: { x: 0, y: 0, z: 0 },
      size: { x: 6, y: 10, z: 999 },
      material: 'metal',
    });
    cylGeo.computeBoundingBox();
    expectVecClose(cylGeo.boundingBox!.max, { x: 3, y: 5, z: 3 }, 3);
  });

  it('ramp uses the same corners as the physics wedge, wound outward', () => {
    const size = { x: 4, y: 3, z: 8 };
    const geo = rampGeometry(size);
    const pos = geo.getAttribute('position');
    expect(pos.count).toBe(8 * 3); // 3 quads × 2 + 2 triangles

    const corners = rampLocalVertices(size);
    const key = (x: number, y: number, z: number): string =>
      `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    const cornerKeys = new Set<string>();
    for (let i = 0; i < 6; i++) {
      cornerKeys.add(key(corners[i * 3]!, corners[i * 3 + 1]!, corners[i * 3 + 2]!));
    }
    const used = new Set<string>();
    for (let i = 0; i < pos.count; i++) used.add(key(pos.getX(i), pos.getY(i), pos.getZ(i)));
    expect(used).toEqual(cornerKeys);

    // Every face normal points away from the wedge's interior, and the slope faces up and toward −Z.
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    const n = new Vector3();
    const centroid = new Vector3(0, -size.y / 6, size.z / 6);
    let slopeSeen = false;
    for (let t = 0; t < pos.count; t += 3) {
      a.fromBufferAttribute(pos, t);
      b.fromBufferAttribute(pos, t + 1);
      c.fromBufferAttribute(pos, t + 2);
      n.crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
      const mid = a.clone().add(b).add(c).divideScalar(3).sub(centroid);
      expect(n.dot(mid)).toBeGreaterThan(0);
      if (n.y > 0.1 && n.z < -0.1) slopeSeen = true;
    }
    expect(slopeSeen).toBe(true);
  });
});

describe('materials', () => {
  it('resolves families, prefixes and unknown ids', () => {
    expect(placeholderColor('wood')).toBe(PLACEHOLDER_COLORS.wood);
    expect(placeholderColor('enamel-washer')).toBe(PLACEHOLDER_COLORS.enamel);
    expect(placeholderColor('mystery-goo')).toBe(placeholderColor('mystery-goo'));
    expect(placeholderColor('mystery-goo')).not.toBe(placeholderColor('other-goo'));
  });

  it('caches one material per id and disposes them', () => {
    const lib = new MaterialLibrary();
    const a = lib.get('wood-table');
    expect(lib.get('wood-table')).toBe(a);
    lib.get('metal');
    expect(lib.size).toBe(2);
    lib.dispose();
    expect(lib.size).toBe(0);
  });

  it('converts color temperature: warm is red-heavy, daylight near white', () => {
    const warm = kelvinToRgb(2700);
    expect(warm.r).toBe(1);
    expect(warm.b).toBeLessThan(0.6);
    const day = kelvinToRgb(6500);
    expect(day.r).toBeGreaterThan(0.95);
    expect(day.g).toBeGreaterThan(0.9);
    expect(day.b).toBeGreaterThan(0.9);
    const cool = kelvinToRgb(10000);
    expect(cool.b).toBe(1);
    expect(cool.r).toBeLessThan(cool.b);
  });
});

describe('MapView', () => {
  it('dims scheduled volume and pad markers while inactive and draws push arrows (P98)', () => {
    const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 2, y: 2, z: 2 } };
    const schedule = { period: 2, active: 1 };
    const view = new MapView({
      ...EMPTY_MAP,
      volumes: [
        { kind: 'damage', box, damagePerSecond: 5, schedule },
        { kind: 'push', box, push: { x: 0, y: 30, z: 0 } },
        { kind: 'slippery', box, frictionScale: 0.3 },
      ],
      jumpPads: [
        {
          position: { x: 5, y: 0, z: 0 },
          size: { x: 1, y: 1, z: 1 },
          launch: { x: 0, y: 9, z: 0 },
          schedule,
        },
        {
          position: { x: 8, y: 0, z: 0 },
          size: { x: 1, y: 1, z: 1 },
          launch: { x: 0, y: 9, z: 0 },
        },
      ],
    });
    const names = view.markers.children.map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining(['volume:1:push', 'volume:1:push:direction', 'volume:2:slippery']),
    );
    const base = { position: { x: 0, y: 0, z: 0 } };
    const states = (active: boolean): EntityState[] => [
      { ...base, id: 1, kind: 'volume', placementIndex: 0, volumeKind: 'damage', active },
      { ...base, id: 2, kind: 'volume', placementIndex: 1, volumeKind: 'push', active },
      { ...base, id: 3, kind: 'jumpPad', placementIndex: 0, active },
      { ...base, id: 4, kind: 'jumpPad', placementIndex: 1, active },
    ];
    view.syncMarkerStates(states(false));
    expect(view.markerDimmed('volume', 0)).toBe(true);
    expect(view.markerDimmed('jumpPad', 0)).toBe(true);
    // Unscheduled markers keep their look (the shared pad material is untouched).
    expect(view.markerDimmed('volume', 1)).toBe(false);
    expect(view.markerDimmed('jumpPad', 1)).toBe(false);
    view.syncMarkerStates(states(true));
    expect(view.markerDimmed('volume', 0)).toBe(false);
    expect(view.markerDimmed('jumpPad', 0)).toBe(false);
    view.dispose();
  });

  it('builds one mesh per brush, placed where the brush says', () => {
    const view = new MapView(LAUNDRY_SKETCH);
    expect(view.stats.brushes).toBe(LAUNDRY_SKETCH.brushes.length);
    expect(view.stats.skippedBrushes).toBe(0);

    LAUNDRY_SKETCH.brushes.forEach((brush, i) => {
      const mesh = view.brushes.children[i] as Mesh<BufferGeometry, MeshStandardMaterial>;
      expect(mesh.userData).toMatchObject({ kind: 'brush', index: i });
      expect(mesh.material.name).toBe(brush.material);
      const box = worldBox(mesh);
      const center = box.getCenter(new Vector3());
      if (brush.shape !== 'ramp') expectVecClose(center, brush.position, 3);
      expect(box.min.y).toBeCloseTo(brush.position.y - brush.size.y / 2, 3);
      expect(box.max.y).toBeCloseTo(brush.position.y + brush.size.y / 2, 3);
    });
    view.dispose();
  });

  it('washer and dryer tops sit at 34 m with a 4 m gap (§7.1 layout)', () => {
    const view = new MapView(LAUNDRY_SKETCH);
    const find = (mat: string): Box3 => {
      const mesh = view.brushes.children.find(
        (m) => ((m as Mesh).material as MeshStandardMaterial).name === mat,
      );
      if (!mesh) throw new Error(`no brush ${mat}`);
      return worldBox(mesh);
    };
    const washer = find('enamel-washer');
    const dryer = find('enamel-dryer');
    expect(washer.max.y).toBeCloseTo(34);
    expect(dryer.max.y).toBeCloseTo(34);
    expect(dryer.min.x - washer.max.x).toBeCloseTo(4);
    view.dispose();
  });

  it('applies yaw the same way the physics glue does (+X turns toward −Z)', () => {
    const brush: Brush = {
      shape: 'box',
      position: { x: 10, y: 1, z: 0 },
      size: { x: 4, y: 2, z: 2 },
      yaw: Math.PI / 2,
      material: 'wood',
    };
    const view = new MapView({ ...EMPTY_MAP, brushes: [brush] });
    const mesh = view.brushes.children[0]!;
    mesh.updateWorldMatrix(true, false);
    const tip = new Vector3(2, 0, 0).applyMatrix4(mesh.matrixWorld);
    expectVecClose(tip, { x: 10, y: 1, z: -2 });
    // Bounds account for yaw: 4 m long along Z after the turn.
    const b = mapBounds({ ...EMPTY_MAP, brushes: [brush] });
    expect(b.max.z - b.min.z).toBeCloseTo(4);
    expect(b.max.x - b.min.x).toBeCloseTo(2);
    view.dispose();
  });

  it('skips degenerate brushes instead of throwing', () => {
    const view = new MapView({
      ...EMPTY_MAP,
      brushes: [
        { shape: 'box', position: { x: 0, y: 0, z: 0 }, size: { x: 0, y: 1, z: 1 }, material: 'x' },
      ],
    });
    expect(view.stats).toMatchObject({ brushes: 0, skippedBrushes: 1 });
    view.dispose();
  });

  it('adds markers for spawns, pickups, pads, volumes and nav links', () => {
    const m = LAUNDRY_SKETCH;
    const view = new MapView(m);
    const names = view.markers.children.map((c) => c.name);
    const count = (prefix: string): number => names.filter((n) => n.startsWith(prefix)).length;
    expect(count('spawn:')).toBe(m.spawns.length);
    expect(count('pickup:')).toBe(m.pickups.length);
    expect(count('volume:')).toBe(m.volumes.length);
    expect(count('navLink:')).toBe(m.navLinks.length);
    expect(names.filter((n) => /^jumpPad:\d+$/.test(n))).toHaveLength(m.jumpPads.length);
    expect(names).toContain('volume:0:water');
    view.setMarkersVisible(false);
    expect(view.markers.visible).toBe(false);
    view.dispose();
  });

  it('uses the map lights, or a directional + ambient rig when there are none', () => {
    const withLights = new MapView(LAUNDRY_SKETCH);
    expect(withLights.stats.lights).toBe(LAUNDRY_SKETCH.lights.length);
    withLights.dispose();

    const bare = new MapView(EMPTY_MAP);
    expect(bare.stats.lights).toBe(DEFAULT_LIGHTS.length);
    let directional: DirectionalLight | undefined;
    let ambient = 0;
    bare.lights.traverse((o) => {
      if (o instanceof DirectionalLight) directional = o;
      if (o.type === 'AmbientLight') ambient++;
    });
    expect(directional?.castShadow).toBe(true);
    expect(ambient).toBe(1);
    bare.dispose();
  });

  it('draws props as their scaled placeholder box', () => {
    const view = new MapView({
      ...EMPTY_MAP,
      props: [
        {
          asset: 'models/bottle.glb',
          position: { x: 1, y: 2, z: 3 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 2, y: 4, z: 2 },
          collision: 'box',
        },
      ],
    });
    expect(view.stats.props).toBe(1);
    const box = worldBox(view.props.children[0]!);
    expectVecClose(box.getSize(new Vector3()), { x: 2, y: 4, z: 2 });
    view.dispose();
  });
});

describe('entity helpers', () => {
  it('lerps angles along the shortest arc', () => {
    expect(lerpAngle(0, Math.PI / 2, 0.5)).toBeCloseTo(Math.PI / 4);
    // From just below +π to just above −π goes through π, not through 0.
    const mid = lerpAngle(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
    expect(Math.abs(Math.cos(mid) - -1)).toBeLessThan(1e-6);
  });

  it('gives each player a stable color', () => {
    expect(playerColor('bot:1')).toBe(playerColor('bot:1'));
    expect(playerColor('bot:1')).not.toBe(playerColor('bot:2'));
  });
});

describe('SceneView', () => {
  it('creates a 1.8 m pawn capsule centered on the pawn position', () => {
    const view = new SceneView(LAUNDRY_SKETCH);
    view.sync(null, state(0, [pawn(7, { position: { x: 3, y: 0.9, z: -2 } })]), 0);
    const obj = view.objectFor(7);
    expect(obj).toBeDefined();
    const body = obj!.getObjectByName('body')!;
    const box = worldBox(body);
    expect(box.max.y - box.min.y).toBeCloseTo(PAWN_HEIGHT, 3);
    expect(box.max.x - box.min.x).toBeCloseTo(PAWN_RADIUS * 2, 2);
    expectVecClose(box.getCenter(new Vector3()), { x: 3, y: 0.9, z: -2 }, 3);
    view.dispose();
  });

  it('interpolates position and yaw between ticks', () => {
    const view = new SceneView(EMPTY_MAP);
    const prev = state(0, [pawn(1, { position: { x: 0, y: 0, z: 0 }, yaw: 0 })]);
    const curr = state(1, [pawn(1, { position: { x: 10, y: 2, z: -4 }, yaw: 1 })]);
    view.sync(prev, curr, 0.25);
    const obj = view.objectFor(1)!;
    expectVecClose(obj.position, { x: 2.5, y: 0.5, z: -1 });
    expect(obj.rotation.y).toBeCloseTo(0.25);
    view.sync(prev, curr, 1);
    expectVecClose(obj.position, { x: 10, y: 2, z: -4 });
    view.dispose();
  });

  it('snaps instead of interpolating after a respawn or teleport event', () => {
    const view = new SceneView(EMPTY_MAP);
    const prev = state(0, [pawn(1, { position: { x: 0, y: 0, z: 0 } })]);
    const curr = state(1, [pawn(1, { position: { x: 50, y: 0, z: 0 } })]);
    const events: SimEvent[] = [
      {
        type: 'respawn',
        tick: 1,
        pawn: 1,
        pose: { position: { x: 50, y: 0, z: 0 }, yaw: 0, pitch: 0 },
      },
    ];
    view.handleEvents(events);
    view.sync(prev, curr, 0.1);
    expect(view.objectFor(1)!.position.x).toBeCloseTo(50);
    // The snap only lasts one sync.
    view.sync(prev, curr, 0.1);
    expect(view.objectFor(1)!.position.x).toBeCloseTo(5);
    view.dispose();
  });

  it('adds and removes views as entities come and go', () => {
    const view = new SceneView(EMPTY_MAP);
    const pickup: PickupState = {
      id: 9,
      kind: 'pickup',
      position: { x: 0, y: 1, z: 0 },
      placementIndex: 0,
      type: 'healthVial',
      available: false,
      respawnAt: 0,
      takenBy: [],
    };
    view.sync(null, state(0, [pawn(1), pawn(2), pickup]), 0);
    expect(view.entityCount).toBe(3);
    expect(view.objectFor(9)!.visible).toBe(false);
    expect(view.objectFor(1)!.parent).toBe(view.scene);
    // Pickups hover: GTAO's normal pass leaves them out (P106); pawns stay in.
    view.objectFor(9)!.traverse((o) => {
      if ((o as Mesh).isMesh) expect(o.userData.noAO).toBe(true);
    });
    view.objectFor(1)!.traverse((o) => {
      if ((o as Mesh).isMesh) expect(o.userData.noAO).toBeUndefined();
    });

    view.sync(null, state(1, [pawn(2, { alive: false })]), 0);
    expect(view.entityCount).toBe(1);
    expect(view.objectFor(1)).toBeUndefined();
    expect(view.objectFor(2)!.visible).toBe(false);

    view.handleEvents([{ type: 'entityDestroyed', tick: 2, id: 2, kind: 'pawn' }]);
    expect(view.entityCount).toBe(0);
    view.dispose();
  });

  it('ignores entity kinds that are drawn from the map', () => {
    const view = new SceneView(EMPTY_MAP);
    view.sync(
      null,
      state(0, [{ id: 4, kind: 'jumpPad', position: { x: 0, y: 0, z: 0 }, placementIndex: 0 }]),
      0,
    );
    expect(view.entityCount).toBe(0);
    view.dispose();
  });

  it('frames the map: default pose is the first named camera; named cameras resolve', () => {
    const view = new SceneView(LAUNDRY_SKETCH);
    expectVecClose(view.camera.position, LAUNDRY_SKETCH.cameras[0]!.pose.position);
    expect(view.useNamedCamera('sink')).toBe(true);
    expect(view.useNamedCamera('nope')).toBe(false);
    view.resize(800, 400);
    expect(view.camera.aspect).toBe(2);
    view.dispose();
  });

  it('overview pose looks down at the map from outside its footprint', () => {
    const view = new SceneView({ ...LAUNDRY_SKETCH, cameras: [] });
    const pose = view.defaultPose();
    expect(pose.pitch).toBeLessThan(0);
    expect(pose.position.y).toBeGreaterThan(view.mapView.bounds.max.y);
    view.dispose();
  });

  it('every named camera in the sketch looks toward the room interior', () => {
    const bounds = mapBounds(LAUNDRY_SKETCH);
    for (const cam of LAUNDRY_SKETCH.cameras) {
      const d = viewDirection(cam.pose.yaw, cam.pose.pitch);
      const p = cam.pose.position;
      // A point 20 m ahead stays inside the room's footprint.
      const ahead = new Vector3(p.x + d.x * 20, p.y + d.y * 20, p.z + d.z * 20);
      expect(bounds.containsPoint(ahead), cam.name).toBe(true);
    }
  });

  it('dispose is idempotent and sync after dispose is a no-op', () => {
    const view = new SceneView(LAUNDRY_SKETCH);
    view.sync(null, state(0, [pawn(1)]), 0);
    view.dispose();
    view.dispose();
    view.sync(null, state(1, [pawn(1)]), 0);
    expect(view.entityCount).toBe(0);
  });
});

describe('M4 world meshes', () => {
  const at = { x: 1, y: 2, z: 3 };
  const projectile = (
    type: 'disc' | 'redeemer',
    v: { x: number; y: number; z: number },
    landed = false,
  ): EntityState => ({
    id: 20,
    kind: 'projectile',
    position: at,
    projectileType: type,
    owner: 1,
    velocity: v,
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    health: 0,
    guided: false,
    landed,
    disrupted: false,
    detonateAt: 0,
  });
  const mine: EntityState = { id: 21, kind: 'mine', position: at, owner: 1, armed: true };
  const weaponPickup = (weapon: 'sniper' | 'mines' = 'sniper'): PickupState => ({
    id: 22,
    kind: 'pickup',
    position: at,
    placementIndex: 0,
    type: 'weapon',
    weapon,
    available: true,
    respawnAt: 0,
    takenBy: [],
  });

  it('gives each M4 kind its world mesh, not the generic marker', () => {
    const assets = new EntityAssets();
    const names = (e: EntityState): string[] => {
      const names: string[] = [];
      createEntityView(e, assets)!.object.traverse((o) => names.push(o.name));
      return names;
    };
    expect(names(mine)).toContain('sensor');
    expect(names(projectile('disc', { x: 0, y: 0, z: -1 }))).toContain('rim');
    expect(names(projectile('redeemer', { x: 0, y: 0, z: -1 }))).toContain('nose');
    // The weapon's parts, merged into one mesh (P92).
    expect(names(weaponPickup()).some((n) => n.startsWith('pickup-model:'))).toBe(true);
    // Other pickups and projectiles keep their markers.
    const vial = { ...weaponPickup(), type: 'healthVial' as const, weapon: undefined };
    expect(createEntityView(vial, assets)!.object.type).toBe('Mesh');
    expect(createEntityView(projectile('disc', at), assets)!.kind).toBe('projectile');
    assets.dispose();
  });

  it('weapon pickups spin and bob deterministically', () => {
    const assets = new EntityAssets();
    const e = weaponPickup();
    const view = createEntityView(e, assets)!;
    placeEntityView(view, undefined, e, 0, 0.5);
    const first = { y: view.object.position.y, yaw: view.object.rotation.y };
    placeEntityView(view, undefined, e, 0, 0.5);
    expect(view.object.position.y).toBe(first.y);
    expect(view.object.rotation.y).toBe(first.yaw);
    const m = pickupMotion(0.5, e.id * 0.9);
    expect(first.yaw).toBeCloseTo(m.yaw);
    expect(first.y).toBeCloseTo(at.y + m.y);
    expect(m.y).toBeGreaterThan(PICKUP_HOVER - 0.1);
    placeEntityView(view, undefined, e, 0, 1.5);
    expect(view.object.rotation.y).not.toBeCloseTo(first.yaw);
    assets.dispose();
  });

  it('points the warhead along its velocity and keeps the disc flat', () => {
    const assets = new EntityAssets();
    const w = projectile('redeemer', { x: 10, y: 0, z: 0 });
    const wv = createEntityView(w, assets)!;
    placeEntityView(wv, undefined, w, 0);
    const nose = new Vector3(0, 0, -1).applyQuaternion(wv.object.quaternion);
    expectVecClose(nose, { x: 1, y: 0, z: 0 }, 5);
    const d = projectile('disc', { x: 0, y: 0, z: -8 });
    const dv = createEntityView(d, assets)!;
    placeEntityView(dv, undefined, d, 0);
    const up = new Vector3(0, 1, 0).applyQuaternion(dv.object.quaternion);
    expectVecClose(up, { x: 0, y: 1, z: 0 }, 5);
    assets.dispose();
  });

  it('seats the mine on its surface', () => {
    const assets = new EntityAssets();
    const view = createEntityView(mine, assets)!;
    placeEntityView(view, undefined, mine, 0);
    expect(view.object.position.y).toBeCloseTo(at.y - MINE_REST_DROP);
    assets.dispose();
  });

  it('disposes the world library with the scene view', () => {
    const view = new SceneView(EMPTY_MAP);
    view.sync(null, state(0, [mine, weaponPickup()]), 0);
    expect(view.entityCount).toBe(2);
    const spy = vi.spyOn(WorldModelLibrary.prototype, 'dispose');
    view.dispose();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe('debug camera', () => {
  it('yaw 0 looks down −Z and positive yaw turns toward −X', () => {
    const d0 = viewDirection(0, 0);
    expect(d0.z).toBeCloseTo(-1);
    const d90 = viewDirection(Math.PI / 2, 0);
    expect(d90.x).toBeCloseTo(-1);
  });

  it('applyPoseToCamera matches viewDirection', () => {
    const cam = new PerspectiveCamera();
    const pose = { position: { x: 1, y: 2, z: 3 }, yaw: 0.7, pitch: -0.3 };
    applyPoseToCamera(cam, pose);
    const dir = cam.getWorldDirection(new Vector3());
    expectVecClose(dir, viewDirection(pose.yaw, pose.pitch));
  });

  it('lookAtPose inverts viewDirection', () => {
    const pose = lookAtPose({ x: 0, y: 10, z: 0 }, { x: -5, y: 5, z: -5 });
    const d = viewDirection(pose.yaw, pose.pitch);
    const want = new Vector3(-5, -5, -5).normalize();
    expectVecClose(new Vector3(d.x, d.y, d.z), want);
  });

  it('moves forward, strafes right, climbs, and clamps pitch', () => {
    const start = { position: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 };
    const settings = { speed: 10, sensitivity: 0.01 };
    const fwd = stepDebugCamera(start, { ...IDLE_INPUT, forward: 1 }, 1, settings);
    expectVecClose(fwd.position, { x: 0, y: 0, z: -10 });
    const right = stepDebugCamera(start, { ...IDLE_INPUT, right: 1, boost: 2 }, 0.5, settings);
    expect(right.position.x).toBeCloseTo(10);
    const up = stepDebugCamera(start, { ...IDLE_INPUT, up: 1 }, 1, settings);
    expect(up.position.y).toBeCloseTo(10);
    const look = stepDebugCamera(start, { ...IDLE_INPUT, lookDX: 10, lookDY: -1000 }, 1, settings);
    expect(look.yaw).toBeCloseTo(-0.1);
    expect(look.pitch).toBeLessThan(Math.PI / 2);
    expect(look.pitch).toBeGreaterThan(1.5);
  });

  it('controls cycle named cameras and clean up their listeners', () => {
    const element = new EventTarget() as unknown as HTMLElement;
    const keys = new EventTarget();
    const g = globalThis as unknown as { window?: EventTarget; document?: unknown };
    const hadWindow = 'window' in g;
    const prevWindow = g.window;
    g.window = new EventTarget();
    try {
      const selected: string[] = [];
      let toggles = 0;
      const controls = new DebugCameraControls({
        element,
        keyTarget: keys,
        cameras: LAUNDRY_SKETCH.cameras,
        onSelectCamera: (c) => selected.push(c.name),
        onToggleMarkers: () => toggles++,
      });
      const press = (code: string): void => {
        keys.dispatchEvent(Object.assign(new Event('keydown'), { code }));
        keys.dispatchEvent(Object.assign(new Event('keyup'), { code }));
      };
      press('BracketRight');
      press('BracketRight');
      press('BracketLeft');
      press('BracketLeft');
      press('KeyM');
      expect(selected).toEqual(['overview', 'machines', 'overview', 'drain']);
      expect(toggles).toBe(1);
      expect(controls.pose.position).toEqual(LAUNDRY_SKETCH.cameras.at(-1)!.pose.position);

      keys.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }));
      const before = controls.pose.position.z;
      controls.update(0.1);
      expect(controls.pose.position.z).not.toBe(before);

      controls.dispose();
      press('BracketRight');
      expect(selected).toHaveLength(4);
    } finally {
      if (hadWindow) g.window = prevWindow;
      else delete g.window;
    }
  });
});

describe('MapView art layer', () => {
  const lit: MapDef = {
    ...LAUNDRY_SKETCH,
    lights: [
      { kind: 'ambient', temperatureK: 6500, intensity: 0.3 },
      { kind: 'point', position: { x: 10, y: 50, z: 0 }, temperatureK: 2700, intensity: 1.4 },
      {
        kind: 'point',
        position: { x: 0, y: 90, z: 0 },
        temperatureK: 2700,
        intensity: 1.4,
        castShadow: true,
      },
      { kind: 'directional', direction: { x: 0, y: -1, z: 0.5 }, temperatureK: 5500, intensity: 1 },
    ],
  };

  it('hides the brushes and shows the art root, leaving the markers alone', () => {
    const view = new MapView(lit, { showMarkers: true });
    expect(view.art.visible).toBe(false);
    expect(view.artVisible).toBe(false);
    const root = new Mesh(new BufferGeometry(), new MeshStandardMaterial());
    view.addArt(root);
    expect(view.art.children).toEqual([root]);
    view.setArtVisible(true);
    expect(view.artVisible).toBe(true);
    expect(view.art.visible).toBe(true);
    expect(view.brushes.visible).toBe(false);
    expect(view.props.visible).toBe(false);
    expect(view.markers.visible).toBe(true);
    view.setMarkersVisible(false);
    expect(view.markers.visible).toBe(false);
    expect(view.brushes.visible).toBe(false);
    view.setArtVisible(false);
    expect(view.brushes.visible).toBe(true);
    expect(view.art.visible).toBe(false);
    // The manifest can keep the grey box under the art.
    view.setArtVisible(true, { hideBrushes: false });
    expect(view.brushes.visible).toBe(true);
    expect(view.art.visible).toBe(true);
    view.dispose();
  });

  it('reduces the real-time lights to the shadow-casting bulb in physical units, and back', () => {
    const view = new MapView(lit);
    const bulb = view.bulb!;
    expect(bulb.castShadow).toBe(true);
    expect(bulb.position.y).toBe(90);
    expect(bulb.decay).toBe(0);
    view.setArtVisible(true, { bulbLumens: 800 });
    const visible = view.lights.children.filter((l) => l.visible);
    expect(visible).toEqual([bulb]);
    expect(bulb.decay).toBe(2);
    expect(bulb.intensity).toBeGreaterThan(100); // 800 lm at 40× is hundreds of three.js candela
    const half = bulb.intensity;
    view.setArtVisible(true, { bulbLumens: 1600 });
    expect(bulb.intensity).toBeCloseTo(half * 2, 6);
    view.setArtVisible(false);
    expect(view.lights.children.every((l) => l.visible)).toBe(true);
    expect(bulb.decay).toBe(0);
    expect(bulb.intensity).toBe(1.4);
    view.dispose();
  });

  /** An art root with one mesh per slot, tagged the way `applyArtScene` and `applyDetailScene` do. */
  function artRoot(slots: readonly string[], detail: readonly string[] = []): Group {
    const root = new Group();
    for (const slot of slots) {
      const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
      mesh.name = slot;
      mesh.userData = { art: { slot } };
      root.add(mesh);
    }
    for (const slot of detail) {
      const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
      mesh.name = `detail:${slot}`;
      mesh.userData = { art: { slot, detail: true } };
      root.add(mesh);
    }
    return root;
  }

  const visibleLights = (view: MapView) => {
    const out: Object3D[] = [];
    for (const child of view.lights.children) {
      if (!child.visible) continue;
      child.traverse((o) => {
        if ((o as { isLight?: boolean }).isLight) out.push(o);
      });
    }
    return out;
  };

  it("keeps a map's first castShadow light real-time whatever its kind: the bedroom's sun (P160)", () => {
    const view = new MapView(KIDS_BEDROOM);
    const sun = view.realtimeLight;
    expect(sun).toBeInstanceOf(DirectionalLight);
    expect(view.bulb).toBeNull();
    const root = artRoot(
      ['plastic-blind', 'glass-window', 'carpet-floor', 'wall-paint', 'fabric-duvet'],
      ['fabric-dustbunny'],
    );
    view.addArt(root);
    view.setArtVisible(true);
    // One real-time light: the sun with its shadow; no shadow-casting point light is live.
    const live = visibleLights(view);
    expect(live).toEqual([sun]);
    expect(live.some((l) => l instanceof PointLight && l.castShadow)).toBe(false);
    const light = sun as DirectionalLight;
    expect(light.castShadow).toBe(true);
    expect(light.shadow.mapSize.x).toBe(2048);
    expect(light.intensity).toBeCloseTo(DEFAULT_SUN_LUX / 683 / luminance(light.color), 6);
    expect(view.artSun).toBe(light);
    // The blinds and the bed cast; glass, the room's slabs and the detail only receive.
    const casts = (name: string) => (root.getObjectByName(name) as Mesh).castShadow;
    expect(casts('plastic-blind')).toBe(true);
    expect(casts('fabric-duvet')).toBe(true);
    expect(casts('glass-window')).toBe(false);
    expect(casts('carpet-floor')).toBe(false);
    expect(casts('wall-paint')).toBe(false);
    expect(casts('detail:fabric-dustbunny')).toBe(false);

    // The shadow camera holds the whole beam: every footprint corner projects inside it.
    const window = findSunWindow(KIDS_BEDROOM, KIDS_BEDROOM.lights[1]!.direction!)!;
    expect(window).not.toBeNull();
    const dir = light.target.position.clone().sub(light.position).normalize();
    light.shadow.camera.position.copy(light.position);
    light.shadow.camera.lookAt(light.target.position);
    light.shadow.camera.updateMatrixWorld();
    for (const p of sunFootprint(window, dir, view.bounds)) {
      const ndc = p.clone().project(light.shadow.camera);
      for (const c of [ndc.x, ndc.y, ndc.z]) expect(Math.abs(c)).toBeLessThanOrEqual(1);
    }
    // The aperture is on and passes the beam only: the bed plateau in it, the desk corner not.
    expect(SUN_UNIFORMS.utSunOn.value).toBe(1);
    expect(apertureAt(new Vector3(-40, 22, -10), window, dir)).toBe(true);
    expect(apertureAt(new Vector3(60, 0, 40), window, dir)).toBe(false);

    // The bars drift: a quarter period swings the direction a degree about the vertical.
    view.updateSun(SUN_DRIFT_PERIOD / 4);
    const drifted = light.target.position.clone().sub(light.position).normalize();
    expect((drifted.angleTo(dir) * 180) / Math.PI).toBeCloseTo(1, 1);
    expect(drifted.y).toBeCloseTo(dir.y, 6);

    view.setArtVisible(false);
    expect(SUN_UNIFORMS.utSunOn.value).toBe(0);
    expect(view.artSun).toBeNull();
    expect(view.lights.children.every((l) => l.visible)).toBe(true);
    expect(light.intensity).toBe(1.1);
    view.dispose();
  });

  it('still keeps the laundry room its bulb, with the aperture off', () => {
    const view = new MapView(LAUNDRY_ROOM);
    view.addArt(artRoot(['plastic-blind', 'wood-shelf']));
    view.setArtVisible(true);
    const live = visibleLights(view);
    expect(live).toHaveLength(1);
    expect(live[0]).toBeInstanceOf(PointLight);
    expect((live[0] as PointLight).castShadow).toBe(true);
    expect(view.realtimeLight).toBe(live[0]);
    expect(view.artSun).toBeNull();
    expect(SUN_UNIFORMS.utSunOn.value).toBe(0);
    // A bulb map leaves the statics casting nothing, as before.
    view.art.traverse((o) => {
      if (o instanceof Mesh) expect(o.castShadow).toBe(false);
    });
    view.dispose();
  });

  it('picks the first point light as the bulb when none casts a shadow, and none without point lights', () => {
    const noShadow = new MapView({ ...lit, lights: lit.lights.filter((l) => !l.castShadow) });
    expect(noShadow.bulb?.position.y).toBe(50);
    noShadow.setArtVisible(true);
    expect(noShadow.lights.children.filter((l) => l.visible)).toHaveLength(1);
    noShadow.dispose();
    const dark = new MapView({ ...lit, lights: [lit.lights[0]!] });
    expect(dark.bulb).toBeNull();
    dark.setArtVisible(true);
    expect(dark.lights.children.filter((l) => l.visible)).toHaveLength(0);
    dark.setArtVisible(false);
    expect(dark.lights.children.filter((l) => l.visible)).toHaveLength(dark.lights.children.length);
    dark.dispose();
  });
});

describe('movers (P97)', () => {
  const MOVER_MAP: MapDef = {
    ...EMPTY_MAP,
    movers: [
      {
        brush: {
          shape: 'box',
          position: { x: 0, y: 1, z: 0 },
          size: { x: 4, y: 0.5, z: 2 },
          material: 'wood',
        },
        motion: {
          kind: 'path',
          waypoints: [
            { x: 0, y: 1, z: 0 },
            { x: 10, y: 1, z: 0 },
            { x: 10, y: 1, z: 10 },
          ],
          speed: 2,
          mode: 'loop',
        },
      },
      {
        brush: {
          shape: 'cylinder',
          position: { x: 3, y: 5, z: 0 },
          size: { x: 1, y: 0.2, z: 0 },
          material: 'metal',
        },
        motion: {
          kind: 'spin',
          pivot: { x: 0, y: 5, z: 0 },
          axis: { x: 0, y: 1, z: 0 },
          rate: 1,
        },
      },
    ],
  };

  function moverState(
    id: number,
    placementIndex: number,
    position: { x: number; y: number; z: number },
    yaw = 0,
  ): EntityState {
    return {
      id,
      kind: 'mover',
      placementIndex,
      position,
      rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
      velocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
    };
  }

  it('draws each mover with its brush geometry and placeholder material, interpolated', () => {
    const view = new SceneView(MOVER_MAP);
    const a = state(1, [
      moverState(5, 0, { x: 0, y: 1, z: 0 }),
      moverState(6, 1, { x: 3, y: 5, z: 0 }),
    ]);
    const b = state(2, [
      moverState(5, 0, { x: 2, y: 1, z: 0 }),
      moverState(6, 1, { x: 0, y: 5, z: -3 }, Math.PI / 2),
    ]);
    view.sync(null, a, 1);
    view.sync(a, b, 0.5);
    const platform = view.objectFor(5)!;
    expect(platform.name).toBe('mover:5:0');
    const mesh = platform.getObjectByName('brush') as Mesh;
    expect(mesh).toBeInstanceOf(Mesh);
    expect((mesh.material as MeshStandardMaterial).color.getHex()).toBe(placeholderColor('wood'));
    expectVecClose(worldBox(platform).getSize(new Vector3()), { x: 4, y: 0.5, z: 2 });
    expectVecClose(platform.position, { x: 1, y: 1, z: 0 });
    // Half way through a quarter turn.
    const disc = view.objectFor(6)!;
    expect(disc.rotation.y).toBeCloseTo(Math.PI / 4, 5);
    expect(view.entityCount).toBe(2);
    view.dispose();
  });

  it('skips a mover state the map does not describe', () => {
    const view = new SceneView(EMPTY_MAP);
    view.sync(null, state(1, [moverState(5, 0, { x: 0, y: 1, z: 0 })]), 1);
    expect(view.entityCount).toBe(0);
    view.dispose();
  });

  it('marks a path with a line through its waypoints and a spin with its axis', () => {
    const mv = new MapView(MOVER_MAP);
    const path = mv.markers.getObjectByName('mover:0:path') as Mesh;
    expect(path?.type).toBe('LineLoop');
    expect((path.geometry as BufferGeometry).getAttribute('position').count).toBe(3);
    const axis = mv.markers.getObjectByName('mover:1:axis') as Mesh;
    expect(axis?.type).toBe('Line');
    const box = new Box3().setFromObject(axis);
    expect(box.min.x).toBeCloseTo(0);
    expect(box.max.x).toBeCloseTo(0);
    expect(box.max.y - box.min.y).toBeGreaterThan(1);
    // Movers are entities, not static brushes.
    expect(mv.stats.brushes).toBe(0);
    mv.dispose();
  });
  /**
   * A bundle with a movers file (P106): `movers.glb` holds a part tagged `mover: 0` that
   * replaces the decal `decal-livery-0` of the detail file, whose other decal stays.
   */
  function moverArtSource() {
    const base = fakeArtSource({
      manifest: fakeManifest({
        scene: [
          { file: 'scene.glb', lightmap: 0 },
          { file: 'movers.glb' },
          { file: 'decals/decals.glb' },
        ],
      }),
    });
    const box = (name: string, slot: string) => {
      const m = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ name: slot }));
      m.name = name;
      return m;
    };
    return {
      ...base,
      gltf(url: string, signal?: AbortSignal, onBytes?: (n: number) => void) {
        if (/movers\.glb$/.test(url)) {
          return Promise.resolve().then(() => {
            onBytes?.(1000);
            const root = new Group();
            const part = new Group();
            part.name = 'mover-0';
            part.userData = { mover: 0, replacesDetail: ['decal-livery-0'] };
            part.add(box('car', 'wood-train'), box('decal-livery-0', 'wood-trainstripe'));
            root.add(part);
            // A part for a mover the map does not have stays where it is (merged, drawn still).
            const stray = new Group();
            stray.userData = { mover: 7 };
            stray.add(box('stray', 'wood-train'));
            root.add(stray);
            return root;
          });
        }
        if (/decals\.glb$/.test(url)) {
          return Promise.resolve().then(() => {
            onBytes?.(1000);
            const root = new Group();
            root.add(box('decal-livery-0', 'wood-trainstripe'), box('decal-other-0', 'wood-trim'));
            return root;
          });
        }
        return base.gltf(url, signal, onBytes);
      },
    };
  }

  it('hangs a mover art part on its view in place of the brush, and gives it back on unload (P106)', async () => {
    const view = new SceneView(MOVER_MAP);
    // One mover view exists before the art, the other appears after it.
    view.sync(null, state(1, [moverState(5, 0, { x: 2, y: 1, z: 0 })]), 1);
    const result = await view.loadArt({
      manifestUrl: '/maps/test/art.json',
      source: moverArtSource(),
      textureIndex: null,
      warn: () => {},
    });
    expect(result.ok).toBe(true);
    const platform = view.objectFor(5)!;
    const part = platform.getObjectByName('mover-0')!;
    expect(part).toBeDefined();
    expect(part.parent).toBe(platform);
    expectVecClose(part.position, { x: 0, y: 0, z: 0 });
    expect(platform.getObjectByName('brush')!.visible).toBe(false);
    expect(view.art!.movers.get(0)).toBe(part);
    expect(view.art!.movers.has(7)).toBe(false);
    // Out of GTAO's normal pass: the moving parts are too small to occlude (whole-frame budget).
    part.traverse((o) => {
      if ((o as Mesh).isMesh) expect(o.userData.noAO, o.name).toBe(true);
    });
    // The static copy of the livery decal is gone; the other decal stays.
    const names: string[] = [];
    view.mapView.art.traverse((o) => names.push(o.name));
    expect(names).not.toContain('mover-0');
    expect(names).not.toContain('car');
    expect(names.filter((n) => n === 'decal-livery-0')).toHaveLength(0);
    expect(names.join(' ')).toMatch(/wood-trim|decal-other-0/);
    // The part follows the mover.
    view.sync(null, state(2, [moverState(5, 0, { x: 6, y: 1, z: 0 })]), 1);
    platform.updateWorldMatrix(true, true);
    expectVecClose(part.getWorldPosition(new Vector3()), { x: 6, y: 1, z: 0 });
    // A view made after the art (mover 0 again under a new id) gets the part.
    view.sync(null, state(3, [moverState(9, 0, { x: 1, y: 1, z: 0 })]), 1);
    expect(view.objectFor(9)!.getObjectByName('mover-0')).toBe(part);
    expect(view.objectFor(9)!.getObjectByName('brush')!.visible).toBe(false);
    view.unloadArt();
    expect(part.parent).toBeNull();
    expect(view.objectFor(9)!.getObjectByName('brush')!.visible).toBe(true);
    view.dispose();
  });

  it('takes the brush yaw back out of a part on a turned mover', async () => {
    const turned: MapDef = {
      ...MOVER_MAP,
      movers: [
        { ...MOVER_MAP.movers![0]!, brush: { ...MOVER_MAP.movers![0]!.brush, yaw: Math.PI / 2 } },
      ],
    };
    const view = new SceneView(turned);
    await view.loadArt({
      manifestUrl: '/maps/test/art.json',
      source: moverArtSource(),
      textureIndex: null,
      warn: () => {},
    });
    view.sync(null, state(1, [moverState(5, 0, { x: 0, y: 1, z: 0 }, Math.PI / 2)]), 1);
    const part = view.objectFor(5)!.getObjectByName('mover-0')!;
    part.updateWorldMatrix(true, false);
    // The group turns by the brush yaw; the part, modelled in world axes, ends up unturned.
    const q = part.getWorldQuaternion(new Quaternion());
    expect(Math.abs(q.w)).toBeCloseTo(1, 5);
    view.dispose();
  });

  it('turns the art part with a facing mover round a corner (P162)', async () => {
    const facing: MapDef = {
      ...MOVER_MAP,
      movers: [
        {
          ...MOVER_MAP.movers![0]!,
          motion: { ...MOVER_MAP.movers![0]!.motion, faceTravel: true } as MoverDef['motion'],
        },
      ],
    };
    const view = new SceneView(facing);
    await view.loadArt({
      manifestUrl: '/maps/test/art.json',
      source: moverArtSource(),
      textureIndex: null,
      warn: () => {},
    });
    // On the first leg the heading is the brush yaw (0); a quarter turn later the part has turned with it.
    const a = state(1, [moverState(5, 0, { x: 10, y: 1, z: 0 }, 0)]);
    const b = state(2, [moverState(5, 0, { x: 10, y: 1, z: 1 }, -Math.PI / 2)]);
    view.sync(null, a, 1);
    const part = view.objectFor(5)!.getObjectByName('mover-0')!;
    part.updateWorldMatrix(true, false);
    expect(Math.abs(part.getWorldQuaternion(new Quaternion()).w)).toBeCloseTo(1, 5);
    view.sync(a, b, 1);
    part.updateWorldMatrix(true, false);
    const q = part.getWorldQuaternion(new Quaternion());
    expect(2 * Math.atan2(q.y, q.w)).toBeCloseTo(-Math.PI / 2, 5);
    // Half way between the ticks the part is half way through the turn.
    view.sync(a, b, 0.5);
    part.updateWorldMatrix(true, false);
    const h = part.getWorldQuaternion(new Quaternion());
    expect(2 * Math.atan2(h.y, h.w)).toBeCloseTo(-Math.PI / 4, 5);
    view.dispose();
  });
});
