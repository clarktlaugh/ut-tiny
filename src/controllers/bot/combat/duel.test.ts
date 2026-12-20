/**
 * Headless 1v1 bot-vs-bot acceptance runs on the laundry room. Deterministic
 * seeds.
 *
 * - P22: Godlike beats Novice in at least 90 % of 20 matches.
 * - P50: Novice bots that find each other finish the fight. P35 measured
 *   2.2 frags per 4-minute Novice match (seeds 1–10) with the P22 aim; the
 *   P50 aim retune brings it to about 9. The issue's target of 12 is out of
 *   reach from combat tuning alone: even Godlike combat tuning on a Novice
 *   profile averages about 10, because the rest is perception, navigation
 *   and what a bot does with an empty magazine (follow-up P56, #119).
 */
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../../nav';
import { describeSeries, runSeries } from './duel';

/** Floor for the Novice vs Novice frags per match (measured ≈ 9.1, P35 had 2.2). */
const NOVICE_FRAGS = 7;

describe('bot duel acceptance (laundry room)', () => {
  const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));

  it('Godlike beats Novice in ≥ 90 % of 20 matches', async () => {
    const t0 = performance.now();
    const series = await runSeries(20, { skills: [7, 0], nav, seed: 1000 });
    console.log(describeSeries(series));
    console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s wall`);
    expect(series.wins[0]).toBeGreaterThanOrEqual(18);
  }, 600_000);

  it('Novice vs Novice finishes fights: frags per 4-minute match (P50)', async () => {
    const t0 = performance.now();
    const series = await runSeries(10, { skills: [0, 0], nav, seed: 1 });
    const frags = series.results.map((r) => r.frags[0] + r.frags[1]);
    const mean = frags.reduce((a, b) => a + b, 0) / frags.length;
    console.log(describeSeries(series));
    console.log(
      `Novice vs Novice: ${mean.toFixed(1)} frags per match ` +
        `(${((performance.now() - t0) / 1000).toFixed(1)} s wall)`,
    );
    expect(mean).toBeGreaterThanOrEqual(NOVICE_FRAGS);
  }, 600_000);
});
