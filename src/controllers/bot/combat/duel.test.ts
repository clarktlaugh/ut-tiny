/**
 * Headless 1v1 bot-vs-bot acceptance runs on the laundry room. Deterministic
 * seeds.
 *
 * - P22: Godlike beats Novice in at least 90 % of 20 matches.
 * - P50/P56: Novice bots find each other and finish the fight: at least 11
 *   frags per 4-minute Novice match (seeds 1–10; 12 before P51, see below). P35 measured 2.2 with the
 *   P22 aim; the P50 aim retune brought it to 8.6, about the ceiling of
 *   combat tuning. P56 adds the rest: a bot whose guns are all empty breaks
 *   off to rearm instead of hugging its enemy with the translocator, a
 *   Novice sees 90 m and hears 65 m (was 40 m and 25 m), so it stops roaming
 *   past fights, and a bot with only its spawn gun grabs a nearby upgrade.
 *   Measured 14.4 on seeds 1–10 (13.0 on seeds 1–40; single blocks of ten
 *   swing about ±1.5).
 * - P51: the clothesline's drop links make the Scoped Shock on the beam a
 *   reachable pickup, and Novices detour up to it (washer pad, cap pad,
 *   towel, beam) because pickup scoring rates distance as the crow flies, so
 *   the mean fell to 12.1 on seeds 1–10 (12.0 on seeds 1–40, blocks 12.1 /
 *   13.1 / 11.5 / 11.4). The floor is 11 until the bot-side packet P78 (#155) scores
 *   pickups by route length; it then goes back to 12.
 */
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../../nav';
import { describeSeries, runSeries } from './duel';

/** Floor for the Novice vs Novice frags per match (P51 measured 12.1; P56 14.4; P50 8.6, P35 2.2). */
const NOVICE_FRAGS = 11;

describe('bot duel acceptance (laundry room)', () => {
  const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));

  it('Godlike beats Novice in ≥ 90 % of 20 matches', async () => {
    const t0 = performance.now();
    const series = await runSeries(20, { skills: [7, 0], nav, seed: 1000 });
    console.log(describeSeries(series));
    console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s wall`);
    expect(series.wins[0]).toBeGreaterThanOrEqual(18);
  }, 600_000);

  it('Novice vs Novice finishes fights: ≥ 11 frags per 4-minute match (P50, P56, P51)', async () => {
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
