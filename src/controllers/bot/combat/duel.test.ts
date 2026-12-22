/**
 * Headless 1v1 bot-vs-bot acceptance runs on the laundry room. Deterministic
 * seeds.
 *
 * - P22: Godlike beats Novice in at least 90 % of 20 matches.
 * - P50/P56: Novice bots find each other and finish the fight: at least 12
 *   frags per 4-minute Novice match (seeds 1–10). P35 measured 2.2 with the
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
 *   13.1 / 11.5 / 11.4). The floor was 11 until P78.
 * - P78 (#155): route length was not the cause (height already counts
 *   double, which matched the route estimate within ~5 % for the beam), the
 *   weapon was: below Skilled a bot never settles or scopes, and Novice duels
 *   with the scoped shock in hand average 9.9 frags against 13.7 with the
 *   plain shock. Pickup rating now halves the priority of precision weapons
 *   below `TACTICS_LEVEL`, and the mean is 12.8 on seeds 1–10 (13.4 on seeds
 *   1–40, blocks 12.8 / 13.8 / 13.9 / 13.0), so the floor is back to 12.
 * - P82 (#172): pickups are rated by the route estimate (`RouteCostField`)
 *   and below `TACTICS_LEVEL` weapon choice halves precision weapons too.
 *   Both are neutral here: 13.3 on seeds 1–40 (blocks 13.4 / 13.4 / 13.6 /
 *   12.9; route alone 13.3, weapon choice alone 13.4, neither 13.4), since
 *   after P78 a Novice rarely picks up a precision weapon. With the
 *   `assault, shock, shockScoped` loadout the weapon choice is worth 12.5 →
 *   15.4 frags (seeds 1–40).
 */
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../../nav';
import { describeSeries, runSeries } from './duel';

/** Floor for the Novice vs Novice frags per match (P82 measured 13.4; P78 12.8; P51 12.1; P56 14.4; P50 8.6). */
const NOVICE_FRAGS = 12;

describe('bot duel acceptance (laundry room)', () => {
  const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));

  it('Godlike beats Novice in ≥ 90 % of 20 matches', async () => {
    const t0 = performance.now();
    const series = await runSeries(20, { skills: [7, 0], nav, seed: 1000 });
    console.log(describeSeries(series));
    console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s wall`);
    expect(series.wins[0]).toBeGreaterThanOrEqual(18);
  }, 600_000);

  it('Novice vs Novice finishes fights: ≥ 12 frags per 4-minute match (P50, P56, P78, P82)', async () => {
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
