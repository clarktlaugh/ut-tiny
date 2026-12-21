# Status

Always current. Every PR updates its own line. Last updated by the hands-off plan update (P25, 2026-12-19).

Mode: **hands-off** (`docs/DESIGN.md` §18.9). No PR waits for the user; the backlog plans itself.

## Merged

- Plan: design, backlog, demo plan (PRs #1, #48), playable stopgap demo (PR #59).
- M0: P1 scaffold, P2 contracts, P3 game loop, P4 CI, P5 screenshot and smoke scripts.
- M1: P6 physics, P7 character controller, P8 player controller, P9 laundry grey box, P10 scene view, P11 jump pads and volumes, P31 laundry walkabout demo (PR #73).
- M2: P12 damage, P13 weapon framework, P14 core weapons, P15 view model, P16 FX, P17 audio, P18 pickups, P19 HUD.
- M3: P20 navmesh, P21 bot controller, P22 bot combat, P23 deathmatch rules, P24 menus, P33 bot deathmatch demo (PR #80).
- Demo track: P26 demo hub, P27 touch controls, P28 preview smoke, P29 World v1, P30 client shell, P32 combat sandbox demo (PR #77), P34 preview smoke fix; clock-guard test cleanup.

## In flight

- P61 plan M5 (#134): PR open, `packet/61-plan-m5`. M5 (laundry room realistic art pass) is filed as P62–P77 (#135–#150): a Fable contracts packet, the art toolchain, CC0 textures, the first PBR material set, washer and dryer Blender scripts and two Opus prop batches, the room shell and lighting, the bake pipeline, post-processing and quality presets, the art renderer, ambience, detail decals and scatter, integration, the laundry art tour demo and a docs refresh. Collision stays on the brushes; bakes are committed directly (no LFS). Rows in `docs/BACKLOG.md`.
- P25 docs refresh (#27): PR open, `packet/25-docs-refresh`.
- P35 bot encounter rate (#78): PR open, `packet/35-bot-encounter-rate`. Novice duels now meet every ~16 s of searching (was ~66 s); Novice frags stay low until P50 (#96) fixes low-skill aim. Follow-up P51 (#97): laundry room dead-end ledges.
- P36 Sniper Rifle behavior and zoom (#81): PR open, `packet/36-sniper`.
- M4 filed and ready: P36–P49 (#81–#94), ending in the arsenal sandbox demo P49 (#94).
- P49 arsenal sandbox demo (#94): PR open, `packet/49-arsenal-sandbox`. All eight weapons with GIVE ALL / REFILL, six dummies (a long-range Sniper post added), one Skilled sparring bot whose BOT button cycles focused loadouts (with everything it mostly uses the scoped shock). Headless test drives every weapon's primary and alt plus headshot, mines, telefrag, guided Redeemer and shoot-down. Follow-ups: P57 (#122) refire cooldown across switches, P58 (#123) HUD and PiP under the remote cams on phones.
- P38 proximity mines behavior (#83): PR open, `packet/38-mines`.
- P37 Scoped Super Shock Rifle (#82): PR open, `packet/37-shock-scoped`.
- P43 M4 view models (#88): PR open, `packet/43-m4-viewmodels`. Refined sniper, scoped shock, mines, translocator and Redeemer models; scope-in raise, disc-in-hand / disc-out poses; world meshes for pickups, mine, disc and warhead (`worldModels.ts`), not yet used by `entityViews.ts`.
- P40 Redeemer behavior (#85): PR open, `packet/40-redeemer`. Alt-fire guidance has inertia (70°/s yaw, 50°/s pitch clamps); the shooter takes the usual halved self-splash, so a 100 hp shooter dies within ~10 m of the center.
- P39 translocator behavior (#84): PR open, `packet/39-translocator`. Real disc module replaces the placeholder; `discPlaceholder.ts` is now an alias kept only for the `src/sim/world.ts` export.
- P42 M4 pickups and announcer (#87): PR open, `packet/42-m4-pickups`. Per-weapon pickup data and placement tests; `redeemerAvailable` comes from P40, mapped to its sound here; ammo pickups only for assault, mines, rocket, sniper.
- P46 touch buttons for M4 weapons (#91): PR open, `packet/46-touch-m4`. Context buttons (scope/zoom ±, disc cam, detonate, guide) appear only for the matching weapon and set the same `InputCommand` bits as the keyboard. The combat sandbox only stocks three weapons, so phone-emulation proof of the buttons waits for the arsenal demo P49.
- P45 HUD for the M4 weapons (#90): PR open, `packet/45-m4-hud`. Scope mask behind the HUD, mine count, disc state, teleport recharge (timed from the `teleport` event, since the sim exposes no cooldown), Redeemer ready/guiding; demo `?case=` adds shockScoped, mines, redeemer, guiding.

- P44 FX and audio for the M4 weapons (#89): PR open, `packet/44-m4-fx-audio`. Sniper vapor line, mine arm light/blink and green blast, red disrupted-disc glow, fizzle for shot-down warheads (no whiteout), 1.5 s nuke whiteout; sounds for scoped shock, zoom in/out, mine arm beep, telefrag, warhead roar, guide warning tone, fizzle, longer nuke roar and a "headshot" announcer (local sniper headshots). FX demo timeline extended (1380 ticks).
- P47 bot tactics for sniper, scoped shock, mines and Redeemer (#92): PR open, `packet/47-bot-m4-tactics`. Skilled+ bots aim sniper headshots with patience, settle and scope for long shots, lay mines at pickup approaches (`layMines` goal) and toss them when retreating, and fire the Redeemer unguided only at far targets or clusters outside a health-based safe distance.
- P41 view-target system and cam overlays (#86): PR open, `packet/41-view-target`. `ViewTargetController` in the client (disc cam in flight and at rest, nose cam, listener rig, PiP body view on medium+, static burst and WARHEAD DESTROYED on shoot-down); DOM overlays in `src/render/overlays/` with a screenshot set; not yet mounted by any hub demo (P49 does).
- P48 bot translocator use and Redeemer camping (#93): PR open, `packet/48-bot-translocator`. Skilled+ bots traverse `translocate` nav links (switch, aim the lob, throw, teleport; `TranslocatorUse`) and teleport away when retreating from a stronger enemy; Adept+ camping paces at the pickup and steps onto it when it returns. The laundry clothesline → shelf translocate link is out of the disc's reach (44 m at +10 m vs 29.5 m) and is blocked for good; follow-up map packet P54 (#116) filed.
- P50 low-skill bot combat lethality (#96): PR open, `packet/50-novice-lethality`. The aim tracker now follows target motion by a new `trackFraction` (separate from projectile lead), and starts its chase from the followed view, which removes a one-tick overshoot. The Novice anchor is retuned. Novice vs Novice goes from 2.2 to 8.6 frags per 4-minute duel; the target of 12 is out of reach from combat tuning (about 10 is the ceiling), so the rest moved to P56 (#119). Rapier can panic in a world raycast during long duels: P55 (#118).
- P55 Rapier raycast panic (#118): PR open, `packet/55-rapier-raycast-panic`. The panic did not reproduce (issue recipe on d39ae88 and 9e48324; 300 duels on main, 60 seeds × 5 skill pairs; a physics-layer fuzz; wasm memory flat, so no leak). `PhysicsWorld` now survives one: on a Rapier panic or leftover borrow error it rebuilds a fresh Rapier world from its own records and retries the call (a bot duel with a panic injected into a line-of-sight ray ends identically). A failure that survives the rebuild is kept and rethrown by `dispose()` (`SimWorld.dispose` too) in place of the borrow error.
- P52 world meshes for M4 entities (#106): PR open, `packet/52-world-meshes`. `entityViews.ts` draws weapon pickups (spin/bob via `pickupMotion`), mines (seated `MINE_REST_DROP` below the sim position), discs and warheads (nose along velocity) with `WorldModelLibrary`, owned by `EntityAssets`. `SceneView` still calls `placeEntityView` without a time, so pickups animate on the wall clock until a packet that owns `sceneView.ts` passes sim time.
- P53 robust bot encounter-rate test (#115): PR open, `packet/53-robust-encounter-test`. The P35 test pools 40 duels instead of 10 (16.3 s per contact on `main`, 17.0–17.2 s with the basket slats 0.25 m thicker or thinner); the test takes ~3 min instead of ~45 s.
- P58 HUD and PiP under the remote cams on phones (#123): PR open, `packet/58-hud-pip-layout`. `Hud.setRemoteCam` (driven by `hudPlugin` from `frame.target.kind`) hides the health block, frags/clock, kill feed and power line under the disc and nose cams; with touch controls the client puts the PiP top left (`pipRect(..., 'top-left')`), below the cam title. Desktop layout unchanged. The demo's `as-remote` HUD rules can go in a demo touch-up.
- P57 refire cooldown across switches (#122): PR open, `packet/57-refire-cooldown`. When the held weapon changes, `nextFireTick` is clamped to that tick, so the incoming weapon is ready as soon as it is up; both modes of one weapon still share a cooldown.
- P59 map-agnostic laundry translocate-link test (#127): PR open, `packet/59-translocate-test-map-agnostic`. Split from P54 (#116) to clear PR #126's owned-paths block: the P48 case now asserts that `PathFollower` blocks exactly the `translocate` links the disc cannot reach (true on `main` and after P54), and a shelf-arena case with an out-of-reach link keeps the blocking branch covered.
- P54 laundry room translocator route (#116): PR open, `packet/54-translocator-perch`. A second clothesline (the cross line, x −40, y 60) runs front to back and joins the main line; the `translocate` link now leaves its back half (x −40, z −26) for the shelf's left end (x −26, z −45): 23.6 m at +10 m, both arcs clear. Skilled bots on the clotheslines teleport to the shelf (Redeemer in 6.5 s from the link start); `PathFollower` blocks no laundry link. The towel → beam step still needs P51's drop links before bots walk from the towel onto the lines.
- P56 low-skill bots (#119): PR open, `packet/56-novice-deadlock`. A bot whose guns are all empty (the translocator does not count) no longer attacks or hunts and breaks off to rearm; perception starts at 90 m vision / 65 m hearing for Novice (Godlike 110 / 85); a bot with only its spawn gun grabs a nearby better weapon (needed to keep the P21 smoke run at 6 pickups once bots meet more often). Novice vs Novice 8.6 → 14.4 frags per duel on seeds 1–10 (13.0 on seeds 1–40), encounter test 16.3 → 8.9 s per contact, Godlike vs Novice 20/20. Found a deterministic Rapier ray-cast panic that survives the P55 rebuild: P60 (#131).
- P60 deterministic Rapier ray-cast panic (#131): PR open, `packet/60-rapier-raycast-fallback`. Rapier 0.21 (latest) panics on the issue's laundry ray on a fresh world too. Queries (`raycast`, `castShape`, `overlap`) no longer go fatal: after the rebuilt world fails the same query, it is retried with the origin nudged 0.1–1 mm (rebuilding after each panic), else answered as no hit; counted in `queryFailures` / `droppedQueries`, and remembered per exact query so a repeat does not panic (or leak a world) again. The issue's ray now hits brush 33 at 44.02 m. Steps and changes stay fatal.
- P63 art toolchain (#136): PR open, `packet/63-art-toolchain`. `tools/art/`: `npm run art:setup` (Blender 4.5 LTS and KTX-Software 4.3.2 into `.tools/`), `art:check` (versions, `CYCLES_OK`), `art:fetch` (CC0 sets from `sources.json`, md5-verified, into `.cache/cc0/`), `art:mapdef` (`MapDef` to JSON with `--verify`); gltf-transform, meshoptimizer and sharp pinned in `tools/art/package.json`.

## Known issues

- None recorded.

## Next

1. Build M4 (P36–P49); P35 tunes bot encounters in parallel.
2. Build M5 (P62–P77, #135–#150): Fable chain P62 → P66 → P69 → P70 → P72, then P75 → P76 → P77; P63, P64, P71, P73 in parallel.
3. The planner files M6 (more maps) when M5's ready queue is nearly empty; M7–M9 follow, each planned one milestone ahead.
