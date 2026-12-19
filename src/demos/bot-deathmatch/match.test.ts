/**
 * P33 acceptance: a headless bots-only deathmatch with the demo's rules
 * reaches the frag limit (docs/BACKLOG.md P33). Deterministic seed.
 */
import { describe, expect, it } from 'vitest';
import { NULL_INPUT, type Controller, type WorldState } from '../../sim/types';
import {
  botName,
  gate,
  holdCommand,
  phaseAllowsInput,
  runHeadlessMatch,
  DEMO_SETUP,
} from './match';

describe('bot deathmatch match setup', () => {
  it('names bots and wraps past the list', () => {
    expect(botName(0)).toBe('Lint');
    expect(botName(8)).toBe('Lint 2');
  });

  it('gates input to the playing phases', () => {
    expect(phaseAllowsInput('countdown')).toBe(false);
    expect(phaseAllowsInput('warmup')).toBe(false);
    expect(phaseAllowsInput('ended')).toBe(false);
    expect(phaseAllowsInput('playing')).toBe(true);
    expect(phaseAllowsInput('overtime')).toBe(true);
  });

  it('a gated controller holds still and keeps its look while disabled', () => {
    const state = {
      entities: [{ id: 4, kind: 'pawn', yaw: 1.5, pitch: -0.2 }],
    } as unknown as WorldState;
    let calls = 0;
    const inner: Controller = {
      pawnId: 4,
      produce: () => {
        calls++;
        return { ...NULL_INPUT, moveY: 1, buttons: 1 };
      },
    };
    let on = false;
    const g = gate(inner, () => on);
    expect(g.produce(1, state)).toEqual(holdCommand(4, state));
    expect(g.produce(1, state)).toMatchObject({ moveY: 0, buttons: 0, yaw: 1.5, pitch: -0.2 });
    expect(calls).toBe(0);
    on = true;
    expect(g.produce(2, state).moveY).toBe(1);
    expect(calls).toBe(1);
  });

  it('a headless 1v3 bots-only match reaches the frag limit', async () => {
    const t0 = performance.now();
    const result = await runHeadlessMatch({ seed: 33, bots: 4 });
    const rows = result.scoreboard.rows.map((r) => `${r.name} ${r.frags}/${r.deaths}`).join(', ');
    console.log(
      `${result.phase} after ${result.seconds.toFixed(0)} s sim, winner ${result.winner}: ${rows}; ` +
        `${((performance.now() - t0) / 1000).toFixed(1)} s wall`,
    );
    expect(result.phase).toBe('ended');
    expect(result.topFrags).toBe(DEMO_SETUP.fragLimit);
    expect(result.scoreboard.rows).toHaveLength(4);
    expect(result.winner).not.toBeNull();
  }, 300_000);
});
