import { describe, expect, it } from 'vitest';
import { Box3, Euler, Mesh, Object3D, Vector3 } from 'three';
import { NO_ENTITY, WeaponIds, type WeaponId } from '../../sim/types';
import { MOTION_LIMITS } from './motion';
import { DEFAULT_FLASH_STRETCH, FLASH_STYLES, MuzzleFlash } from './muzzleFlash';
import {
  DISC_OUT_POSE,
  HOLD_POSES,
  SCOPE_IN_TIME,
  SCOPE_POSES,
  ZERO_POSE,
  composePose,
  ease,
  hasScopePose,
  stepBlend,
  type WeaponPose,
} from './poses';
import { VIEWMODEL_NEAR, ViewModel, WEAPON_REST, type ViewModelPawn } from './viewModel';
import { WEAPON_MODELS, WeaponModelLibrary } from './weaponModels';

const DT = 1 / 60;
const M4: readonly WeaponId[] = ['teleporter', 'mines', 'sniper', 'shockScoped', 'redeemer'];

function pawn(overrides: Partial<ViewModelPawn> = {}): ViewModelPawn {
  return {
    alive: true,
    velocity: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    grounded: true,
    crouching: false,
    weapon: 'sniper',
    pendingWeapon: null,
    zoom: 1,
    guiding: NO_ENTITY,
    viewingDisc: false,
    ...overrides,
  };
}

/** Pose equality up to float rounding. */
function expectPose(actual: WeaponPose, expected: WeaponPose): void {
  for (const k of ['x', 'y', 'z', 'pitch', 'yaw', 'roll'] as const) {
    expect(actual[k], k).toBeCloseTo(expected[k], 9);
  }
}

/** Run `vm` for `seconds` on a fixed pawn. */
function run(vm: ViewModel, p: ViewModelPawn, seconds: number): void {
  for (let t = 0; t < seconds; t += DT) vm.update(p, DT);
}

/** Every state pose a weapon can be drawn in. */
function posesFor(id: WeaponId): { name: string; pose: WeaponPose }[] {
  const list = [{ name: 'hold', pose: composePose(id, 0, 0) }];
  if (hasScopePose(id)) list.push({ name: 'scope', pose: composePose(id, 1, 0) });
  if (id === 'teleporter') list.push({ name: 'discOut', pose: composePose(id, 0, 1) });
  return list;
}

describe('M4 weapon models', () => {
  const lib = new WeaponModelLibrary();

  it('give each M4 weapon more detail than a stub and keep the muzzle at the barrel tip', () => {
    for (const id of M4) {
      const def = WEAPON_MODELS[id];
      expect(def.parts.length, id).toBeGreaterThanOrEqual(8);
      const minZ = Math.min(...def.parts.map((p) => p.at[2] - p.size[2] / 2));
      // The muzzle sits at (or just past) the front-most part.
      expect(def.muzzle[2], id).toBeLessThanOrEqual(minZ + 0.02);
      expect(def.muzzle[2], id).toBeGreaterThan(minZ - 0.06);
    }
  });

  it('tag the translocator disc and link light, and the scope lenses', () => {
    const t = lib.get('teleporter');
    expect(t.tagged.get('disc')?.length).toBeGreaterThan(0);
    expect(t.tagged.get('link')?.length).toBeGreaterThan(0);
    for (const id of ['sniper', 'shockScoped'] as const) {
      expect(lib.get(id).tagged.get('lens')?.length, id).toBe(1);
    }
    t.setTag('disc', false);
    expect(t.tagged.get('disc')!.every((m) => !m.visible)).toBe(true);
    t.setTag('disc', true);
    expect(t.tagged.get('disc')!.every((m) => m.visible)).toBe(true);
    // Unknown tags on a model are a no-op.
    expect(() => lib.get('assault').setTag('disc', false)).not.toThrow();
  });

  it('stay clear of the near plane in every state pose at every motion extreme', () => {
    const P = MOTION_LIMITS.position;
    const R = MOTION_LIMITS.rotation;
    for (const id of WeaponIds) {
      const root = lib.get(id).root.clone();
      for (const { name, pose } of posesFor(id)) {
        for (const s of [-1, 1])
          for (const r of [-R, R]) {
            const rig = new Object3D();
            rig.position.set(
              WEAPON_REST.x + pose.x + s * P,
              WEAPON_REST.y + pose.y + s * P,
              WEAPON_REST.z + pose.z + P,
            );
            rig.rotation.copy(new Euler(pose.pitch + r, pose.yaw + r, pose.roll + r, 'YXZ'));
            rig.add(root);
            rig.updateMatrixWorld(true);
            const b = new Box3().setFromObject(rig, true);
            expect(b.max.z, `${id} ${name}`).toBeLessThan(-VIEWMODEL_NEAR - 0.05);
            root.removeFromParent();
          }
      }
    }
  });

  it('keep the muzzle on screen in the hold and disc poses', () => {
    const vm = new ViewModel();
    vm.camera.updateMatrixWorld(true);
    for (const id of WeaponIds) {
      for (const { name, pose } of posesFor(id).filter((p) => p.name !== 'scope')) {
        const rig = new Object3D();
        rig.position.set(WEAPON_REST.x + pose.x, WEAPON_REST.y + pose.y, WEAPON_REST.z + pose.z);
        rig.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
        const model = lib.get(id).root.clone();
        rig.add(model);
        rig.updateMatrixWorld(true);
        const p = model
          .getObjectByName('muzzle')!
          .getWorldPosition(new Vector3())
          .project(vm.camera);
        expect(Math.abs(p.x), `${id} ${name}`).toBeLessThan(1);
        expect(Math.abs(p.y), `${id} ${name}`).toBeLessThan(1);
      }
    }
    vm.dispose();
  });
});

describe('state poses', () => {
  it('compose the hold pose, and only scoped weapons scope', () => {
    expect(composePose('assault', 1, 1)).toEqual({ ...ZERO_POSE });
    expect(composePose(null, 1, 1)).toEqual({ ...ZERO_POSE });
    expect(composePose('teleporter', 0, 0)).toEqual({ ...HOLD_POSES.teleporter });
    expectPose(composePose('teleporter', 0, 1), DISC_OUT_POSE);
    expect(composePose('sniper', 1, 1)).toEqual({ ...SCOPE_POSES.sniper });
    expect(hasScopePose('sniper')).toBe(true);
    expect(hasScopePose('shockScoped')).toBe(true);
    expect(hasScopePose('shock')).toBe(false);
    expect(hasScopePose(null)).toBe(false);
    const half = composePose('sniper', 0.5, 0);
    expect(half.x).toBeCloseTo(SCOPE_POSES.sniper!.x / 2);
  });

  it('put each scope axis on the camera axis when scoped in', () => {
    const lib = new WeaponModelLibrary();
    for (const id of ['sniper', 'shockScoped'] as const) {
      const pose = composePose(id, 1, 0);
      const lens = lib.get(id).tagged.get('lens')![0]!;
      const rig = new Object3D();
      rig.position.set(WEAPON_REST.x + pose.x, WEAPON_REST.y + pose.y, WEAPON_REST.z + pose.z);
      const model = lib.get(id).root.clone();
      rig.add(model);
      rig.updateMatrixWorld(true);
      const p = model.getObjectByName(lens.name)!.getWorldPosition(new Vector3());
      expect(Math.abs(p.x), id).toBeLessThan(0.002);
      expect(Math.abs(p.y), id).toBeLessThan(0.002);
    }
    lib.dispose();
  });

  it('blend linearly and ease smoothly', () => {
    expect(stepBlend(0, 1, 0.1, 0.05)).toBeCloseTo(0.5);
    expect(stepBlend(0.9, 1, 0.1, 0.05)).toBe(1);
    expect(stepBlend(1, 0, 0.1, 0.05)).toBeCloseTo(0.5);
    expect(stepBlend(0.3, 1, 0, 0.01)).toBe(1);
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5);
    expect(ease(-1)).toBe(0);
    expect(ease(2)).toBe(1);
  });
});

describe('ViewModel scope-in', () => {
  it('raises the scope to the eye, then hides while zoomed', () => {
    const vm = new ViewModel();
    run(vm, pawn(), 0.5);
    expect(vm.visible).toBe(true);
    expect(vm.scopeAmount).toBe(0);
    vm.update(pawn({ zoom: 2 }), DT);
    expect(vm.visible).toBe(true);
    expect(vm.scopeAmount).toBeGreaterThan(0);
    expect(vm.scopeAmount).toBeLessThan(1);
    run(vm, pawn({ zoom: 2 }), SCOPE_IN_TIME + 2 * DT);
    expect(vm.scopeAmount).toBe(1);
    expect(vm.visible).toBe(false);
    vm.dispose();
  });

  it('plays the raise back down when the scope drops', () => {
    const vm = new ViewModel();
    run(vm, pawn(), 0.5);
    run(vm, pawn({ zoom: 4 }), 0.5);
    expect(vm.visible).toBe(false);
    vm.update(pawn(), DT);
    expect(vm.visible).toBe(true);
    expect(vm.scopeAmount).toBeGreaterThan(0.8);
    // The switch lower does not replay: the weapon comes straight down from the eye.
    expect(vm.motion.lower).toBe(0);
    run(vm, pawn(), SCOPE_IN_TIME + DT);
    expect(vm.scopeAmount).toBe(0);
    expect(vm.pose).toEqual({ ...ZERO_POSE });
    vm.dispose();
  });

  it('hides weapons without a scope pose as soon as they zoom', () => {
    const vm = new ViewModel();
    run(vm, pawn({ weapon: 'shock' }), 0.5);
    vm.update(pawn({ weapon: 'shock', zoom: 2 }), DT);
    expect(vm.visible).toBe(false);
    vm.dispose();
  });

  it('moves the rig to the scope pose during the raise', () => {
    const vm = new ViewModel();
    const rig = vm.scene.getObjectByName('viewmodelRig')!;
    run(vm, pawn(), 0.5);
    const restX = rig.position.x;
    // Stop one frame short of the eye so the model is still drawn.
    const frames = Math.floor(SCOPE_IN_TIME / DT) - 1;
    for (let i = 0; i < frames; i++) vm.update(pawn({ zoom: 2 }), DT);
    expect(vm.visible).toBe(true);
    expect(rig.position.x).toBeLessThan(restX - 0.1);
    vm.dispose();
  });
});

describe('ViewModel translocator poses', () => {
  it('holds the disc in hand, then shows the empty launcher and link light once thrown', () => {
    const vm = new ViewModel();
    const lib = vm as unknown as { current: { tagged: Map<string, Mesh[]> } };
    run(vm, pawn({ weapon: 'teleporter' }), 0.5);
    const tagged = lib.current.tagged;
    expect(vm.discOutAmount).toBe(0);
    expect(vm.pose).toEqual({ ...HOLD_POSES.teleporter });
    expect(tagged.get('disc')!.every((m) => m.visible)).toBe(true);
    expect(tagged.get('link')!.every((m) => !m.visible)).toBe(true);

    run(vm, pawn({ weapon: 'teleporter', disc: 42 }), 0.5);
    expect(vm.discOutAmount).toBe(1);
    expectPose(vm.pose, DISC_OUT_POSE);
    expect(tagged.get('disc')!.every((m) => !m.visible)).toBe(true);
    expect(tagged.get('link')!.every((m) => m.visible)).toBe(true);

    run(vm, pawn({ weapon: 'teleporter', disc: NO_ENTITY }), 0.5);
    expect(vm.discOutAmount).toBe(0);
    expect(tagged.get('disc')!.every((m) => m.visible)).toBe(true);
    vm.dispose();
  });
});

describe('M4 muzzle flashes', () => {
  it('give the sniper a long jet and the Redeemer and mines a round puff', () => {
    expect(FLASH_STYLES.sniper.primary!.stretch).toBeGreaterThan(DEFAULT_FLASH_STRETCH);
    expect(FLASH_STYLES.redeemer.primary!.stretch).toBeLessThan(DEFAULT_FLASH_STRETCH);
    expect(FLASH_STYLES.mines.primary!.stretch).toBeLessThan(DEFAULT_FLASH_STRETCH);
    const f = new MuzzleFlash();
    expect(f.stretch).toBe(DEFAULT_FLASH_STRETCH);
    f.trigger(FLASH_STYLES.sniper.primary);
    expect(f.stretch).toBe(FLASH_STYLES.sniper.primary!.stretch);
    f.trigger(FLASH_STYLES.assault.primary);
    expect(f.stretch).toBe(DEFAULT_FLASH_STRETCH);
    f.dispose();
  });
});
