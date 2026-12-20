# Bot combat (P22, P47)

The `CombatBehavior` for `BotController` (docs/DESIGN.md §9 "Combat"):
per-weapon ranges, strafe and dodge patterns, projectile leading, skill-based
aim error and reaction, and projectile dodging. It replaces P21's
`BasicCombat`. P47 added the M4 weapon tactics: sniper and scoped shock
(long rings, head aim, patience, settling), mines (laid at chokepoints,
tossed at pursuers, set off under the target) and the Redeemer (unguided, at
far targets or clusters, never inside the shooter's own safe distance).

## Wiring

```ts
import { createCombatBot } from '../../controllers/bot/combat';

const bot = createCombatBot({ pawnId, nav, senses, skill: 5, seed: 1, map });
session.addController(bot);
session.onTick((events, state) => bot.observe(events, state));
```

`createCombatBot` takes the same options as `BotController` and returns a
`CombatBotController`: a `BotController` with `SkilledCombat` plugged in that
also hands the behavior each tick's snapshot (the combat seam only sees the
enemy being fought; the snapshot's projectiles are what dodging reacts to,
its pawns tell clusters apart, its mines are what alt fire sets off), honours
the settled stance, runs the `MineLayer` at a `layMines` goal, and carries a
sensible weapon while nobody is around instead of whatever was picked up last.

## Pieces

| File               | What it does                                                                                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tuning.ts`        | `combatTuning(skill)`: three hand-tuned anchors (Novice, Adept, Godlike) interpolated over the 0–7 slider. `WEAPON_RANGES`: ring, engage and safe distances per weapon, `precision` flag; `rangeFit`. P47 constants: settle, head aim, Redeemer rules. |
| `aim.ts`           | `aimPoint`: capsule center, the head zone for headshot weapons when asked, or, for splash weapons at a grounded target, the feet; led by projectile travel time and lifted for lob drop. `AimTracker`: rate-limited chase with feed-forward and a smooth skill-sized wander, wider while the shooter moves. |
| `weaponChoice.ts`  | `chooseWeapon`: power × range fit × ammo, with a margin before switching; `redeemerSafeDistance` / `redeemerShot` (far or cluster, outside the health-based safe distance); mines boosted while retreating. |
| `evade.ts`         | `incomingThreat`: closest approach of enemy projectiles, with the direction away from the path.                                                                                                 |
| `skilledCombat.ts` | The behavior: weapon, aim, fire discipline (reaction, range band, angular tolerance; rocket tap or hold-to-load; assault bursts at range; precision patience), strafe ring with dodges, hops and projectile dodges; settling and scoping for long precision shots; mine detonation. |
| `mineLayer.ts`     | `MineLayer`: at a `layMines` goal spot, stop, switch to mines, line up, throw the skill's count, blend the view back.                                                                           |
| `controller.ts`    | `CombatBotController`, `createCombatBot`, `idleWeaponSlot`.                                                                                                                                     |
| `duel.ts`          | Headless bot-vs-bot matches (`runDuel`, `runSeries`) for acceptance and tuning; `loadout` hands both bots weapons every spawn, results carry per-weapon shots and the longest still stretch. |

## Skill

| Level   | Aim wander | Turn rate | Lead | Fire within       | Dodges | Projectile dodge |
| ------- | ---------- | --------- | ---- | ----------------- | ------ | ---------------- |
| Novice  | 0.10 rad   | 3 rad/s   | 25 % | 5 radii or 0.12 rad | never  | never            |
| Adept   | 0.035 rad  | 9 rad/s   | 80 % | 2 radii or 0.03 rad | 35 %   | 50 % after 0.3 s |
| Godlike | 0.008 rad  | 24 rad/s  | 100 % | 1.2 radii        | 70 %   | 85 % after 0.15 s |

Reaction time, vision and hearing come from `../skill.ts`. On the virtual
range (`skilledCombat.test.ts`) a crossing target at 15 m is hit by about 8 %
of Novice, 36 % of Adept and 100 % of Godlike assault-rifle shots.

## M4 tactics (P47)

From Skilled (`TACTICS_LEVEL` = 3) up:

- **Sniper, scoped shock** (`precision` rows): the ring runs 20–55 m (sniper)
  and 18–60 m (scoped shock, so it beats the plain shock rifle past 55 m).
  Headshot weapons aim at the head while `aimNoise × distance` is under
  1.5 head heights (Godlike to about 55 m, Adept to about 13 m); the fire
  tolerance is then the head's, and after the skill's `patience` (0.45–1.2 s)
  without a clean shot the body will do. Beyond `SETTLE_DISTANCE` (25 m) the
  bot settles: stands still for up to `settleSeconds` (1.5–2.5 s), scopes in,
  then strafes for at least a second; its own movement widens the wander by
  up to `MOVE_NOISE` (×2.5 at full speed), so settling pays.
- **Mines**: `goals.ts` scores `layMines` (approaches of valuable pickups
  without one of the bot's own mines within 8 m, nearer and hint-adjacent
  first; never with an enemy in sight or four mines out); the `MineLayer`
  throws one (two at Inhuman+). Retreating, mines score ×4 so they go at the
  pursuer; holding mines, alt fire sets off an armed one the target stands
  on when the bot is outside the blast.
- **Redeemer**: primary only (unguided). A shot needs the target beyond
  `redeemerSafeDistance` (own halved splash at most 35 % of health + shield:
  36 m at 100 hp, the table floor of 28 m with full shield) and either beyond
  `REDEEMER_FAR` (50 m) or at a cluster of two or more within 15 m.

## Tests

`duel.test.ts` is the P22 acceptance run: 20 headless 1v1 matches,
Godlike vs Novice, 10 frags or 4 minutes each, Godlike must win at least 18.
`m4duels.test.ts` (P47) runs one Godlike vs Skilled duel per M4 weapon with
both bots carrying it from every spawn: it must complete, the weapon must be
fired, and no bot may stand within a meter for 5 s while alive. The unit
tests drive `SkilledCombat` and `MineLayer` without a world.
