/**
 * P22 acceptance: headless 1v1 bot-vs-bot, Godlike vs Novice, Godlike wins
 * at least 90 % of 20 matches (docs/BACKLOG.md P22). Deterministic seeds.
 */
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../../nav';
import { describeSeries, runSeries } from './duel';

describe('bot duel acceptance (laundry room)', () => {
  it('Godlike beats Novice in ≥ 90 % of 20 matches', async () => {
    const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
    const t0 = performance.now();
    const series = await runSeries(20, { skills: [7, 0], nav, seed: 1000 });
    console.log(describeSeries(series));
    console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s wall`);
    expect(series.wins[0]).toBeGreaterThanOrEqual(18);
  }, 600_000);
});
