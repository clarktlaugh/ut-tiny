import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../data/weapons';
import type { MineState, ProjectileState, SimEvent } from '../../sim/types';
import type { HudDocument, HudNode } from './dom';
import { Hud } from './hud';
import { formatClock, readoutFor, statusFor, weaponBarFor } from './model';
import { ENEMY_PAWN, LOCAL_PAWN, mockPawn, mockState } from './mockState';

class FakeNode implements HudNode {
  className = '';
  textContent: string | null = '';
  hidden = false;
  props = new Map<string, string>();
  attrs = new Map<string, string>();
  children: FakeNode[] = [];
  style = { setProperty: (n: string, v: string) => void this.props.set(n, v) };
  appendChild(c: HudNode) {
    this.children.push(c as FakeNode);
  }
  replaceChildren(...c: HudNode[]) {
    this.children = c as FakeNode[];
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
const doc: HudDocument = { createElement: () => new FakeNode() };

function make() {
  const root = new FakeNode();
  const hud = new Hud(root, doc, { weapons: WEAPONS, localPawn: LOCAL_PAWN });
  return { root, hud };
}

describe('Hud', () => {
  it('renders vitals, ammo, weapon bar, status and crosshair from a mocked state', () => {
    const { root, hud } = make();
    hud.update(mockState());
    expect(root.find('hud-health')!.find('num')!.textContent).toBe('100');
    expect(root.find('hud-shield')!.find('num')!.textContent).toBe('50');
    expect(root.find('hud-ammo')!.find('num')!.textContent).toBe('14');
    expect(root.find('hud-ammo')!.find('name')!.textContent).toBe('Rocket Launcher');
    const bar = root.find('hud-bar')!;
    expect(bar.children).toHaveLength(8);
    const selected = bar.children.filter((c) => c.className.includes('selected'));
    expect(selected.map((c) => c.attrs.get('data-weapon'))).toEqual(['rocket']);
    expect(bar.children[0]!.textContent).toBe('1');
    expect(bar.children[3]!.textContent).toBe('4 · 14');
    expect(root.find('frags')!.textContent).toBe('Frags 7 / 20');
    expect(root.find('clock')!.textContent).toBe('7:55');
    expect(root.find('hud-cross')!.className).toBe('hud-cross bracket');
  });

  it('shows low health, hides shield at zero, and the dead prompt', () => {
    const { root, hud } = make();
    hud.update(mockState({ health: 20, shield: 0 }));
    expect(root.find('hud-health')!.className).toContain('low');
    expect(root.find('hud-shield')!.hidden).toBe(true);
    expect(root.find('hud-dead')!.hidden).toBe(true);
    hud.update(mockState({ alive: false, health: 0 }));
    expect(root.find('hud-dead')!.hidden).toBe(false);
    expect(root.find('hud-cross')!.className).toBe('hud-cross none');
    expect(root.find('hud-ammo')!.hidden).toBe(true);
  });

  it('shows a scope crosshair and magnification when zoomed', () => {
    const { root, hud } = make();
    hud.update(mockState({ weapon: 'sniper', owned: ['sniper'], ammo: { sniper: 8 }, zoom: 4 }));
    expect(root.find('hud-cross')!.className).toBe('hud-cross scope');
    expect(root.find('hud-zoom')!.textContent).toBe('4.0x');
  });

  it('shows infinity for the translocator', () => {
    const { root, hud } = make();
    hud.update(mockState({ weapon: 'teleporter' }));
    expect(root.find('hud-ammo')!.find('num')!.textContent).toBe('∞');
  });

  it('adds kill feed entries from death events and expires them', () => {
    const { root, hud } = make();
    const state = mockState();
    const events: SimEvent[] = [
      {
        type: 'death',
        tick: 1,
        victim: ENEMY_PAWN,
        killer: LOCAL_PAWN,
        damageType: 'rocket',
        weapon: 'rocket',
      },
      { type: 'death', tick: 1, victim: LOCAL_PAWN, killer: 0, damageType: 'fall', weapon: null },
    ];
    hud.handleEvents(events, state);
    hud.update(state);
    const feed = root.find('hud-feed')!;
    expect(feed.children.map((c) => c.textContent)).toEqual([
      'You fragged Sock Bot [Rocket Launcher]',
      'You fell too far',
    ]);
    expect(feed.children[0]!.className).toContain('mine');
    expect(feed.children[1]!.className).toContain('against');
    hud.update(mockState({}, 200));
    expect(feed.children).toHaveLength(0);
  });

  it('caps the kill feed length', () => {
    const { root, hud } = make();
    const state = mockState();
    const death: SimEvent = {
      type: 'death',
      tick: 1,
      victim: ENEMY_PAWN,
      killer: LOCAL_PAWN,
      damageType: 'bullet',
      weapon: 'assault',
    };
    hud.handleEvents(Array(9).fill(death), state);
    hud.update(state);
    expect(root.find('hud-feed')!.children).toHaveLength(5);
  });

  it('shows announcer text addressed to everyone or the local pawn, then clears it', () => {
    const { root, hud } = make();
    const state = mockState();
    hud.handleEvents(
      [{ type: 'announcer', tick: 1, line: 'firstBlood', toPawn: ENEMY_PAWN }],
      state,
    );
    hud.update(state);
    expect(root.find('hud-announcer')!.hidden).toBe(true);
    hud.handleEvents([{ type: 'announcer', tick: 1, line: 'godlike', toPawn: 0 }], state);
    hud.update(state);
    expect(root.find('hud-announcer')!.textContent).toBe('Godlike');
    expect(root.find('hud-announcer')!.hidden).toBe(false);
    hud.update(mockState({}, 110));
    expect(root.find('hud-announcer')!.hidden).toBe(true);
  });
});

const ALL = [
  'teleporter',
  'assault',
  'mines',
  'rocket',
  'sniper',
  'shock',
  'shockScoped',
  'redeemer',
] as const;

describe('remote cam', () => {
  it('marks the root while a remote cam is up and clears it after', () => {
    const { hud, root } = make();
    expect(root.className).toBe('hud');
    hud.setRemoteCam(true);
    expect(root.className).toBe('hud remote-cam');
    hud.setRemoteCam(false);
    expect(root.className).toBe('hud');
  });
});

describe('M4 HUD', () => {
  it('shows all eight weapon slots with ammo and the selected one', () => {
    const { root, hud } = make();
    hud.update(
      mockState({
        weapon: 'sniper',
        owned: [...ALL],
        ammo: {
          assault: 50,
          mines: 8,
          rocket: 10,
          sniper: 12,
          shock: 20,
          shockScoped: 20,
          redeemer: 1,
        },
      }),
    );
    const bar = root.find('hud-bar')!;
    expect(bar.children.map((c) => c.attrs.get('data-weapon'))).toEqual([...ALL]);
    expect(bar.children.filter((c) => c.className.includes('selected'))).toHaveLength(1);
    expect(bar.children[4]!.className).toContain('selected');
    expect(bar.children[2]!.textContent).toBe('3 · 8');
  });

  it('shows the scope overlay and magnification for both scoped weapons', () => {
    for (const w of ['sniper', 'shockScoped'] as const) {
      const { root, hud } = make();
      hud.update(mockState({ weapon: w, owned: [w], ammo: { [w]: 5 }, zoom: 6 }));
      expect(root.find('hud-scope')!.hidden).toBe(false);
      expect(root.find('hud-zoom')!.textContent).toBe('6.0x');
      expect(root.find('hud-cross')!.className).toBe('hud-cross scope');
      hud.update(mockState({ weapon: w, owned: [w], ammo: { [w]: 5 }, zoom: 1 }));
      expect(root.find('hud-scope')!.hidden).toBe(true);
    }
  });

  it('shows the live mine count while the Mine Layer is held', () => {
    const { root, hud } = make();
    const state = mockState({ weapon: 'mines', owned: ['mines'], ammo: { mines: 5 } });
    const mine = (id: number, owner: number): MineState => ({
      id,
      kind: 'mine',
      position: { x: 0, y: 0, z: 0 },
      owner,
      armed: true,
    });
    state.entities.push(mine(10, LOCAL_PAWN), mine(11, LOCAL_PAWN), mine(12, ENEMY_PAWN));
    hud.update(state);
    expect(root.find('hud-mines')!.hidden).toBe(false);
    expect(root.find('hud-mines')!.textContent).toBe('Mines 2/4');
    hud.update(mockState());
    expect(root.find('hud-mines')!.hidden).toBe(true);
  });

  it('shows disc state and the teleport recharge', () => {
    const { root, hud } = make();
    const disc = (over: Partial<ProjectileState>): ProjectileState => ({
      id: 20,
      kind: 'projectile',
      position: { x: 0, y: 0, z: 0 },
      projectileType: 'disc',
      owner: LOCAL_PAWN,
      velocity: { x: 0, y: 0, z: 0 },
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      health: 0,
      guided: false,
      landed: false,
      disrupted: false,
      detonateAt: 0,
      ...over,
    });
    const withDisc = (pawn: object, d: ProjectileState, time = 100) => {
      const st = mockState({ weapon: 'teleporter', disc: 20, ...pawn }, time);
      st.entities.push(d);
      return st;
    };
    hud.update(withDisc({}, disc({})));
    expect(root.find('hud-disc')!.textContent).toBe('Disc out');
    hud.update(withDisc({}, disc({ landed: true })));
    expect(root.find('hud-disc')!.textContent).toBe('Disc landed');
    hud.update(withDisc({ viewingDisc: true }, disc({ landed: true })));
    expect(root.find('hud-disc')!.textContent).toBe('Disc cam');
    hud.update(withDisc({}, disc({ disrupted: true, landed: true })));
    expect(root.find('hud-disc')!.textContent).toBe('Disc disrupted');
    hud.update(mockState({ weapon: 'teleporter' }));
    expect(root.find('hud-disc')!.hidden).toBe(true);

    expect(root.find('hud-recharge')!.hidden).toBe(true);
    hud.handleEvents(
      [
        {
          type: 'teleport',
          tick: 1,
          pawn: LOCAL_PAWN,
          from: { x: 0, y: 0, z: 0 },
          to: { x: 1, y: 0, z: 0 },
          telefragged: 0,
        },
      ],
      mockState({}, 100),
    );
    hud.update(mockState({ weapon: 'teleporter' }, 100.5));
    expect(root.find('hud-recharge')!.hidden).toBe(false);
    expect(root.find('hud-recharge')!.find('fill')!.props.get('width')).toBe('50%');
    hud.update(mockState({ weapon: 'teleporter' }, 101.2));
    expect(root.find('hud-recharge')!.hidden).toBe(true);
  });

  it('shows Redeemer ready and guiding states', () => {
    const { root, hud } = make();
    hud.update(mockState({ weapon: 'redeemer', owned: ['redeemer'], ammo: { redeemer: 1 } }));
    expect(root.find('hud-redeemer')!.textContent).toBe('Redeemer Ready');
    hud.update(
      mockState({ weapon: 'redeemer', owned: ['redeemer'], ammo: { redeemer: 0 }, guiding: 30 }),
    );
    expect(root.find('hud-redeemer')!.textContent).toBe('Redeemer Guiding');
    expect(root.find('hud-redeemer')!.className).toContain('guiding');
    hud.update(mockState());
    expect(root.find('hud-redeemer')!.hidden).toBe(true);
  });

  it('announces headshots and Redeemer availability', () => {
    const { root, hud } = make();
    const state = mockState();
    hud.handleEvents([{ type: 'announcer', tick: 1, line: 'headshot', toPawn: LOCAL_PAWN }], state);
    hud.update(state);
    expect(root.find('hud-announcer')!.textContent).toBe('Headshot');
    hud.handleEvents([{ type: 'announcer', tick: 2, line: 'redeemerAvailable', toPawn: 0 }], state);
    hud.update(state);
    expect(root.find('hud-announcer')!.textContent).toBe('Redeemer Available');
  });
});

describe('model', () => {
  it('marks the pending weapon as selected in the bar', () => {
    const bar = weaponBarFor(mockPawn({ pendingWeapon: 'shock' }), WEAPONS);
    expect(bar.filter((s) => s.selected).map((s) => s.weapon)).toEqual(['shock']);
    expect(bar.filter((s) => s.owned)).toHaveLength(4);
  });

  it('flags power-ups from ticks', () => {
    const r = readoutFor(mockPawn({ udamageUntil: 500 }), WEAPONS, 100);
    expect(r.udamage).toBe(true);
    expect(readoutFor(mockPawn({ udamageUntil: 50 }), WEAPONS, 100).udamage).toBe(false);
  });

  it('formats clocks and counts up without a time limit', () => {
    expect(formatClock(65)).toBe('1:05');
    const m = mockState().match;
    expect(statusFor({ ...m, timeLimit: 0, fragLimit: 0 }, 'you')).toMatchObject({
      frags: 'Frags 7',
      clock: '2:05',
    });
  });
});
