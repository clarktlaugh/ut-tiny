/**
 * P47 acceptance: headless duels with each M4 weapon both bots carry from
 * every spawn (sniper, scoped shock, mines, Redeemer) complete without stuck
 * bots, and the weapon actually gets used. Skilled vs Godlike, so the
 * tactics (head aim, settling, mine laying, Redeemer rules) all run.
 *
 * "Stuck" is measured while fighting or laying mines, which is what this
 * packet's behavior can jam. The laundry room's dead-end ledges can wedge a
 * roaming bot for far longer on `main` as well (P51, #97); that stretch is
 * logged, not asserted.
 */
import { describe, expect, it } from 'vitest';
import { LAUNDRY_ROOM } from '../../../maps/laundry-room';
import { NavMesh, bakeNavMesh } from '../../../nav';
import type { WeaponId } from '../../../sim/types';
import { runDuel } from './duel';

/** A bot standing within a meter for longer than this while fighting or laying is stuck, s. */
const STUCK_SECONDS = 5;

describe('M4 weapon duels (laundry room)', () => {
  const nav = new NavMesh(bakeNavMesh(LAUNDRY_ROOM));
  const cases: { weapon: WeaponId; seed: number }[] = [
    { weapon: 'sniper', seed: 4701 },
    { weapon: 'shockScoped', seed: 4702 },
    { weapon: 'mines', seed: 4703 },
    { weapon: 'redeemer', seed: 4704 },
  ];

  for (const { weapon, seed } of cases) {
    it(`${weapon}: Godlike vs Skilled completes, nobody stuck, the weapon is fired`, async () => {
      const r = await runDuel({
        skills: [7, 3],
        seed,
        nav,
        fragLimit: 6,
        timeLimit: 120,
        loadout: [weapon],
      });
      const used = (r.weaponShots[0][weapon] ?? 0) + (r.weaponShots[1][weapon] ?? 0);
      console.log(
        `${weapon}: ${r.frags[0]} vs ${r.frags[1]} in ${r.seconds.toFixed(0)} s, ` +
          `${weapon} shots ${r.weaponShots[0][weapon] ?? 0}/${r.weaponShots[1][weapon] ?? 0}, ` +
          `still fighting ${r.longestStillFighting[0].toFixed(1)}/${r.longestStillFighting[1].toFixed(1)} s ` +
          `(any ${r.longestStill[0].toFixed(1)}/${r.longestStill[1].toFixed(1)} s)`,
      );
      expect(r.frags[0] + r.frags[1]).toBeGreaterThan(0);
      expect(r.longestStillFighting[0]).toBeLessThan(STUCK_SECONDS);
      expect(r.longestStillFighting[1]).toBeLessThan(STUCK_SECONDS);
      expect(used).toBeGreaterThan(0);
    }, 300_000);
  }
});
