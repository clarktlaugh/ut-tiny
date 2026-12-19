# Bot combat (P22)

The `CombatBehavior` for `BotController` (docs/DESIGN.md §9 "Combat"):
per-weapon ranges, strafe and dodge patterns, projectile leading, skill-based
aim error and reaction, and projectile dodging. It replaces P21's
`BasicCombat`; nothing outside this directory changed.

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
enemy being fought; the snapshot's projectiles are what dodging reacts to) and
carries a sensible weapon while nobody is around instead of whatever was
picked up last.

## Pieces

| File               | What it does                                                                                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tuning.ts`        | `combatTuning(skill)`: three hand-tuned anchors (Novice, Adept, Godlike) interpolated over the 0–7 slider. `WEAPON_RANGES`: ring, engage and safe distances per weapon; `rangeFit`.         |
| `aim.ts`           | `aimPoint`: capsule center or, for splash weapons at a grounded target, the feet; led by projectile travel time and lifted for lob drop. `AimTracker`: rate-limited chase with feed-forward and a smooth skill-sized wander. |
| `weaponChoice.ts`  | `chooseWeapon`: power × range fit × ammo, with a margin before switching.                                                                                                                       |
| `evade.ts`         | `incomingThreat`: closest approach of enemy projectiles, with the direction away from the path.                                                                                                 |
| `skilledCombat.ts` | The behavior: weapon, aim, fire discipline (reaction, range band, angular tolerance; rocket tap or hold-to-load; assault bursts at range), strafe ring with dodges, hops and projectile dodges. |
| `controller.ts`    | `CombatBotController`, `createCombatBot`, `idleWeaponSlot`.                                                                                                                                     |
| `duel.ts`          | Headless bot-vs-bot matches (`runDuel`, `runSeries`) for acceptance and tuning.                                                                                                                 |

## Skill

| Level   | Aim wander | Turn rate | Lead | Fire within       | Dodges | Projectile dodge |
| ------- | ---------- | --------- | ---- | ----------------- | ------ | ---------------- |
| Novice  | 0.10 rad   | 3 rad/s   | 25 % | 5 radii or 0.12 rad | never  | never            |
| Adept   | 0.035 rad  | 9 rad/s   | 80 % | 2 radii or 0.03 rad | 35 %   | 50 % after 0.3 s |
| Godlike | 0.008 rad  | 24 rad/s  | 100 % | 1.2 radii        | 70 %   | 85 % after 0.15 s |

Reaction time, vision and hearing come from `../skill.ts`. On the virtual
range (`skilledCombat.test.ts`) a crossing target at 15 m is hit by about 8 %
of Novice, 36 % of Adept and 100 % of Godlike assault-rifle shots.

## Tests

`duel.test.ts` is the packet's acceptance run: 20 headless 1v1 matches,
Godlike vs Novice, 10 frags or 4 minutes each, Godlike must win at least 18.
The unit tests drive `SkilledCombat` without a world.
