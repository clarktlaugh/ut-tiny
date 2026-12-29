import { describe, expect, it } from 'vitest';
import {
  Buttons,
  DODGE_BUTTONS,
  NULL_INPUT,
  NO_ENTITY,
  PAWN_STATS,
  TICK_DT,
  TICK_RATE,
  WeaponIds,
} from '../../src/sim/types';
import type {
  DamageType,
  EntityKind,
  EntityState,
  InputCommand,
  JumpPadDef,
  MapDef,
  MoverDef,
  MoverState,
  ScheduleDef,
  SimEvent,
  VolumeDef,
  VolumeKind,
  VolumeState,
  WeaponDef,
  WorldState,
} from '../../src/sim/types';

describe('constants', () => {
  it('ticks at 60 Hz', () => {
    expect(TICK_RATE).toBe(60);
    expect(TICK_DT * TICK_RATE).toBeCloseTo(1, 12);
  });

  it('button bits are distinct powers of two', () => {
    const bits = Object.values(Buttons);
    for (const b of bits) expect(b & (b - 1)).toBe(0);
    expect(new Set(bits).size).toBe(bits.length);
    expect(DODGE_BUTTONS).toBe(
      Buttons.DodgeForward | Buttons.DodgeBack | Buttons.DodgeLeft | Buttons.DodgeRight,
    );
  });

  it('null input does nothing and is frozen', () => {
    expect(NULL_INPUT.buttons).toBe(0);
    expect(NULL_INPUT.weapon).toBe(0);
    expect(NULL_INPUT.moveX).toBe(0);
    expect(NULL_INPUT.moveY).toBe(0);
    expect(Object.isFrozen(NULL_INPUT)).toBe(true);
  });

  it('has eight weapons in UT slot order and a reserved null entity id', () => {
    expect(WeaponIds).toHaveLength(8);
    expect(WeaponIds[0]).toBe('teleporter');
    expect(WeaponIds[7]).toBe('redeemer');
    expect(NO_ENTITY).toBe(0);
  });

  it('pawn stats match DESIGN §6', () => {
    expect(PAWN_STATS.health).toBe(100);
    expect(PAWN_STATS.healthMax).toBe(199);
    expect(PAWN_STATS.shieldMax).toBe(150);
    expect(PAWN_STATS.selfDamageScale).toBe(0.5);
  });
});

describe('type shapes compile', () => {
  it('accepts literal values of the contract types', () => {
    const cmd: InputCommand = { ...NULL_INPUT, seq: 1, buttons: Buttons.Fire | Buttons.Jump };
    const weapon: WeaponDef = {
      id: 'rocket',
      slot: 4,
      primary: {
        behavior: 'projectile',
        rate: 0.9,
        ammoPerShot: 1,
        damage: 90,
        projectileSpeed: 27,
        splashRadius: 4.4,
        momentum: 1,
        loadMax: 3,
        loadTime: 0.95,
      },
      alt: { behavior: 'projectile', rate: 0.9, ammoPerShot: 1, damage: 90, loadMax: 3 },
      ammo: { start: 12, max: 30, perPickup: 9 },
      switchTime: 0.3,
      weaponStay: true,
      priority: 7,
    };
    const map: MapDef = {
      name: 'test',
      scale: 40,
      brushes: [],
      props: [],
      spawns: [{ position: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0 }],
      pickups: [],
      jumpPads: [],
      volumes: [],
      lights: [],
      navLinks: [],
      cameras: [],
      ambience: { loops: [], reverb: 'room' },
    };
    const event: SimEvent = { type: 'matchPhase', tick: 0, phase: 'warmup' };
    const state: WorldState = {
      tick: 0,
      time: 0,
      rngState: 0,
      entities: [],
      match: {
        phase: 'warmup',
        fragLimit: 20,
        timeLimit: 600,
        elapsed: 0,
        scores: [],
        winner: null,
      },
    };
    expect(cmd.buttons & Buttons.Fire).toBeTruthy();
    expect(weapon.slot).toBe(4);
    expect(map.spawns).toHaveLength(1);
    expect(map.movers).toBeUndefined();
    expect(event.type).toBe('matchPhase');
    expect(state.match.phase).toBe('warmup');
  });

  it('accepts the M6 additions (P95): movers, schedules, push and slippery volumes', () => {
    const schedule: ScheduleDef = { period: 8, active: 3, phase: 1 };
    const burner: VolumeDef = {
      kind: 'damage',
      box: { min: { x: 0, y: 36, z: 0 }, max: { x: 8, y: 40, z: 8 } },
      damagePerSecond: 20,
      schedule,
    };
    const vent: VolumeDef = {
      kind: 'push',
      box: { min: { x: 0, y: 0, z: 0 }, max: { x: 4, y: 30, z: 4 } },
      push: { x: 0, y: 30, z: 0 },
    };
    const spill: VolumeDef = {
      kind: 'slippery',
      box: { min: { x: 10, y: 0, z: 10 }, max: { x: 20, y: 1, z: 20 } },
      frictionScale: 0.2,
    };
    const tub: VolumeDef = {
      kind: 'water',
      box: { min: { x: 0, y: 0, z: 0 }, max: { x: 60, y: 20, z: 30 } },
      schedule: { period: 60, active: 30 },
    };
    const toaster: JumpPadDef = {
      position: { x: 0, y: 36, z: 0 },
      size: { x: 4, y: 1, z: 4 },
      launch: { x: 0, y: 24, z: 0 },
      schedule: { period: 6, active: 0.25 },
    };
    const train: MoverDef = {
      brush: {
        shape: 'box',
        position: { x: 0, y: 1, z: 0 },
        size: { x: 6, y: 2, z: 4 },
        material: 'plastic-train',
      },
      motion: {
        kind: 'path',
        waypoints: [
          { x: 0, y: 1, z: 0 },
          { x: 40, y: 1, z: 0 },
          { x: 40, y: 1, z: 40 },
          { x: 0, y: 1, z: 40 },
        ],
        speed: 6,
        mode: 'loop',
      },
      contactDamage: 20,
      knockback: 12,
    };
    const fan: MoverDef = {
      brush: {
        shape: 'box',
        position: { x: 12, y: 90, z: 0 },
        size: { x: 24, y: 0.5, z: 6 },
        material: 'wood-blade',
      },
      motion: { kind: 'spin', pivot: { x: 0, y: 90, z: 0 }, axis: { x: 0, y: 1, z: 0 }, rate: 0.8 },
      phase: 0.25,
      carry: true,
    };
    const map: MapDef = {
      name: 'm6-shapes',
      scale: 40,
      brushes: [],
      props: [],
      spawns: [],
      pickups: [],
      jumpPads: [toaster],
      volumes: [burner, vent, spill, tub],
      movers: [train, fan],
      lights: [],
      navLinks: [],
      cameras: [],
      ambience: { loops: [], reverb: 'room' },
    };
    const mover: MoverState = {
      id: 7,
      kind: 'mover',
      placementIndex: 1,
      position: { x: 0, y: 90, z: 12 },
      rotation: { x: 0, y: 0.7071, z: 0, w: 0.7071 },
      velocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0.8, z: 0 },
    };
    const dormant: VolumeState = {
      id: 8,
      kind: 'volume',
      placementIndex: 0,
      position: { x: 4, y: 38, z: 4 },
      volumeKind: 'damage',
      active: false,
    };
    const entities: EntityState[] = [mover, dormant];
    const kinds: VolumeKind[] = ['kill', 'damage', 'water', 'push', 'slippery'];
    const entityKinds: EntityKind[] = [
      'pawn',
      'projectile',
      'mine',
      'pickup',
      'jumpPad',
      'volume',
      'mover',
    ];
    const crushed: DamageType = 'mover';
    const spawned: SimEvent = { type: 'entitySpawned', tick: 0, id: 7, kind: 'mover' };

    expect(map.movers).toHaveLength(2);
    expect(map.volumes.map((v) => v.kind)).toEqual(['damage', 'push', 'slippery', 'water']);
    expect(map.jumpPads[0]?.schedule?.period).toBe(6);
    expect(burner.schedule?.phase).toBe(1);
    expect(train.motion.kind === 'path' && train.motion.waypoints).toHaveLength(4);
    expect(fan.motion.kind === 'spin' && fan.motion.rate).toBe(0.8);
    expect(entities.map((e) => e.kind)).toEqual(['mover', 'volume']);
    expect(dormant.active).toBe(false);
    expect(kinds).toHaveLength(5);
    expect(entityKinds).toContain('mover');
    expect(crushed).toBe('mover');
    expect(spawned.type).toBe('entitySpawned');
  });
});
