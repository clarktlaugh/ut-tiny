/** M4 weapon sounds (P44): event mapping and state-driven cues. */
import { describe, expect, it } from 'vitest';
import {
  NO_ENTITY,
  TICK_DT,
  type EntityId,
  type EntityState,
  type MineState,
  type PawnState,
  type ProjectileState,
  type SimEvent,
  type Vec3,
  type WorldState,
} from '../sim/types';
import { FIZZLE_RADIUS } from '../sim/weapons/core/projectile';
import {
  cuesForEvent,
  cuesForEvents,
  FIRE_SOUNDS,
  FIZZLE_MAX_RADIUS,
  type CueContext,
} from './eventSounds';
import { ANNOUNCER_RECIPES, SOUND_IDS, announcerSynth, soundDef } from './sounds';
import { StateSoundTracker } from './stateSounds';
import { renderSynth } from './synth';

const LOCAL = 1;
const OTHER = 2;
const DISC = 70;
const MINE = 71;
const v = (x: number, y = 0, z = 0): Vec3 => ({ x, y, z });
const positions = new Map<EntityId, Vec3>([
  [LOCAL, v(0)],
  [OTHER, v(10)],
]);
const ctx: CueContext = { localPawn: LOCAL, positionOf: (id) => positions.get(id) };

function pawn(id: number, overrides: Partial<PawnState> = {}): PawnState {
  return {
    id,
    kind: 'pawn',
    playerId: `p${id}`,
    position: positions.get(id) ?? v(0),
    velocity: v(0),
    yaw: 0,
    pitch: 0,
    alive: true,
    health: 100,
    shield: 0,
    grounded: true,
    crouching: false,
    weapon: 'sniper',
    pendingWeapon: null,
    owned: ['sniper'],
    ammo: {},
    spawnProtectedUntil: 0,
    respawnAt: 0,
    guiding: NO_ENTITY,
    disc: NO_ENTITY,
    viewingDisc: false,
    zoom: 1,
    udamageUntil: 0,
    ...overrides,
  };
}

const mine = (armed: boolean): MineState => ({
  id: MINE,
  kind: 'mine',
  owner: OTHER,
  position: v(5, 0.2, 5),
  armed,
});

const disc = (owner: number): ProjectileState => ({
  id: DISC,
  kind: 'projectile',
  projectileType: 'disc',
  owner,
  position: v(3),
  velocity: v(0),
  orientation: { x: 0, y: 0, z: 0, w: 1 },
  health: 0,
  guided: false,
  landed: true,
  disrupted: false,
  detonateAt: 0,
});

const world = (tick: number, entities: EntityState[]): WorldState => ({
  tick,
  time: tick * TICK_DT,
  rngState: 0,
  entities,
  match: { phase: 'playing', fragLimit: 0, timeLimit: 0, elapsed: 0, scores: [], winner: null },
});

const headshot = (pawn: number, weapon: 'sniper' | 'shock', hitPawn = OTHER): SimEvent => ({
  type: 'hitscan',
  tick: 3,
  pawn,
  weapon,
  from: v(0),
  to: v(10, 1.8),
  hitPawn,
  headshot: true,
});

describe('M4 event → sound mapping', () => {
  it('gives the M4 weapons distinct fire sounds and scope sounds for the scope alts', () => {
    expect(FIRE_SOUNDS.sniper.primary).toBe('sniperFire');
    expect(FIRE_SOUNDS.shockScoped.primary).toBe('shockScopedFire');
    expect(FIRE_SOUNDS.sniper.alt).toBe('zoomIn');
    expect(FIRE_SOUNDS.shockScoped.alt).toBe('zoomIn');
    for (const id of [
      'shockScopedFire',
      'zoomIn',
      'zoomOut',
      'mineArm',
      'telefrag',
      'redeemerFlight',
      'guideWarning',
      'redeemerFizzle',
    ] as const) {
      expect(SOUND_IDS).toContain(id);
    }
  });

  it("announces the local pawn's sniper headshots once per batch, nobody else's", () => {
    const own = cuesForEvents([headshot(LOCAL, 'sniper'), headshot(LOCAL, 'sniper')], ctx);
    expect(own.filter((c) => c.sound === 'announcer.headshot')).toHaveLength(1);
    expect(own.find((c) => c.sound === 'announcer.headshot')?.bus).toBe('announcer');
    const theirs = cuesForEvents([headshot(OTHER, 'sniper', LOCAL)], ctx);
    expect(theirs.some((c) => c.sound === 'announcer.headshot')).toBe(false);
    const shock = cuesForEvents([headshot(LOCAL, 'shock')], ctx);
    expect(shock.some((c) => c.sound === 'announcer.headshot')).toBe(false);
    const missed = cuesForEvents([headshot(LOCAL, 'sniper', NO_ENTITY)], ctx);
    expect(missed.some((c) => c.sound === 'announcer.headshot')).toBe(false);
  });

  it('does not double the headshot line when the sim announces it too', () => {
    const cues = cuesForEvents(
      [headshot(LOCAL, 'sniper'), { type: 'announcer', tick: 3, line: 'headshot', toPawn: LOCAL }],
      ctx,
    );
    expect(cues.filter((c) => c.sound === 'announcer.headshot')).toHaveLength(1);
  });

  it('a shot-down warhead fizzles; the real blast roars', () => {
    expect(FIZZLE_MAX_RADIUS).toBe(FIZZLE_RADIUS);
    const blast = (radius: number): SimEvent => ({
      type: 'explosion',
      tick: 1,
      position: v(4),
      radius,
      damageType: 'redeemer',
      instigator: OTHER,
    });
    expect(cuesForEvent(blast(FIZZLE_RADIUS), ctx)[0]?.sound).toBe('redeemerFizzle');
    const [roar] = cuesForEvent(blast(50), ctx);
    expect(roar).toMatchObject({ sound: 'redeemerBlast', bus: 'world', volume: 1 });
  });

  it('adds a telefrag crunch at the destination', () => {
    const tp = (telefragged: number): SimEvent => ({
      type: 'teleport',
      tick: 2,
      pawn: OTHER,
      from: v(10),
      to: v(20),
      telefragged,
    });
    expect(cuesForEvent(tp(NO_ENTITY), ctx).map((c) => c.sound)).toEqual([
      'teleportOut',
      'teleportIn',
    ]);
    const frag = cuesForEvent(tp(LOCAL), ctx).find((c) => c.sound === 'telefrag');
    expect(frag).toMatchObject({ bus: 'world', position: v(20) });
  });

  it('the guide hears the warhead roar and a warning tone when its body is hit', () => {
    const started: SimEvent = { type: 'guidanceStarted', tick: 1, pawn: LOCAL, projectile: 9 };
    expect(cuesForEvent(started, ctx)[0]).toMatchObject({ sound: 'redeemerFlight', bus: 'local' });
    expect(cuesForEvent({ ...started, pawn: OTHER }, ctx)).toEqual([]);

    const hit: SimEvent = {
      type: 'damage',
      tick: 2,
      target: LOCAL,
      instigator: OTHER,
      amount: 20,
      damageType: 'bullet',
      momentum: v(0),
    };
    const guiding: CueContext = { ...ctx, isGuiding: (p) => p === LOCAL };
    expect(cuesForEvent(hit, guiding).map((c) => c.sound)).toEqual(['hurt', 'guideWarning']);
    expect(cuesForEvent(hit, guiding)[1]?.bus).toBe('ui');
    expect(cuesForEvent(hit, ctx).map((c) => c.sound)).toEqual(['hurt']);
  });

  it('has a dedicated headshot announcer placeholder that renders', () => {
    expect(announcerSynth('headshot')).toBe(ANNOUNCER_RECIPES.headshot);
    const samples = renderSynth(soundDef('announcer.headshot').synth, 8000);
    expect(samples.some((s) => Math.abs(s) > 0.1)).toBe(true);
    expect(announcerSynth('play')).not.toBe(ANNOUNCER_RECIPES.headshot);
  });
});

describe('StateSoundTracker', () => {
  it('beeps once when a mine arms, at the mine, and never on first sight', () => {
    const t = new StateSoundTracker();
    expect(t.cues([], world(0, [mine(true)]), LOCAL)).toEqual([]); // first sight, already armed
    t.reset();
    expect(t.cues([], world(0, [mine(false)]), LOCAL)).toEqual([]);
    const armed = t.cues([], world(1, [mine(true)]), LOCAL);
    expect(armed).toHaveLength(1);
    expect(armed[0]).toMatchObject({ sound: 'mineArm', bus: 'world', position: v(5, 0.2, 5) });
    expect(t.cues([], world(2, [mine(true)]), LOCAL)).toEqual([]);
  });

  it('plays zoomIn / zoomOut for the local pawn only, silently on death', () => {
    const t = new StateSoundTracker();
    const tick = (n: number, zoom: number, alive = true, otherZoom = 1) =>
      t.cues([], world(n, [pawn(LOCAL, { zoom, alive }), pawn(OTHER, { zoom: otherZoom })]), LOCAL);
    expect(tick(0, 1)).toEqual([]);
    expect(tick(1, 1, true, 4)).toEqual([]); // someone else zooming
    expect(tick(2, 2).map((c) => c.sound)).toEqual(['zoomIn']);
    expect(tick(3, 5)).toEqual([]); // zooming further is silent
    expect(tick(4, 1).map((c) => c.sound)).toEqual(['zoomOut']);
    expect(tick(5, 3)[0]).toMatchObject({ sound: 'zoomIn', bus: 'local' });
    expect(tick(6, 1, false)).toEqual([]); // died while scoped
  });

  it('plays a disc recall by its owner unless the owner teleported', () => {
    const t = new StateSoundTracker();
    const gone: SimEvent = { type: 'entityDestroyed', tick: 2, id: DISC, kind: 'projectile' };
    t.cues([], world(1, [pawn(LOCAL), disc(LOCAL)]), LOCAL);
    expect(t.cues([gone], world(2, [pawn(LOCAL)]), LOCAL)[0]).toMatchObject({
      sound: 'discRecall',
      bus: 'local',
    });

    t.cues([], world(3, [pawn(OTHER), disc(OTHER)]), LOCAL);
    expect(t.cues([gone], world(4, [pawn(OTHER)]), LOCAL)[0]).toMatchObject({
      sound: 'discRecall',
      bus: 'world',
      position: v(10),
    });

    t.cues([], world(5, [pawn(LOCAL), disc(LOCAL)]), LOCAL);
    const teleport: SimEvent = {
      type: 'teleport',
      tick: 6,
      pawn: LOCAL,
      from: v(0),
      to: v(3),
      telefragged: NO_ENTITY,
    };
    expect(t.cues([teleport, gone], world(6, [pawn(LOCAL)]), LOCAL)).toEqual([]);
  });
});
