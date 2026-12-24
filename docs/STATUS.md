# Status

Always current. Every PR updates its own line. Last updated by the docs refresh after M5 (P77, 2026-12-23).

Mode: **hands-off** (`docs/DESIGN.md` §18.9). No PR waits for the user; the backlog plans itself.

## Merged

- Plan: design, backlog, demo plan (PRs #1, #48), playable stopgap demo (PR #59).
- M0: P1 scaffold, P2 contracts, P3 game loop, P4 CI, P5 screenshot and smoke scripts.
- M1: P6 physics, P7 character controller, P8 player controller, P9 laundry grey box, P10 scene view, P11 jump pads and volumes, P31 laundry walkabout demo (PR #73).
- M2: P12 damage, P13 weapon framework, P14 core weapons, P15 view model, P16 FX, P17 audio, P18 pickups, P19 HUD.
- M3: P20 navmesh, P21 bot controller, P22 bot combat, P23 deathmatch rules, P24 menus, P33 bot deathmatch demo (PR #80).
- Demo track: P26 demo hub, P27 touch controls, P28 preview smoke, P29 World v1, P30 client shell, P32 combat sandbox demo (PR #77), P34 preview smoke fix; clock-guard test cleanup.
- M4: P36–P49 (#81–#94): Sniper Rifle, scoped Super Shock Rifle, proximity mines, translocator, Redeemer, view-target system and cam overlays, M4 view models, FX and audio, pickups and announcer, HUD and touch buttons, bot tactics for the new weapons, ending in the arsenal sandbox demo P49. Follow-ups merged with it: P50 low-skill bot lethality, P51 and P54 laundry ledges and translocator route, P52 world meshes, P53, P55, P56, P57, P58, P59, P60 Rapier ray-cast fallback.
- M5: P62–P77 (#135–#150): laundry room realistic art pass. P62 contracts (`MapDef.art`, art manifest), P63 art toolchain (`tools/art/`), P64 CC0 textures, P65 PBR materials, P66–P68 and P80 Blender props, P69 room shell and Cycles rig, P70 bake pipeline, P71 post-processing and quality presets, P72 art renderer, P73 ambience, P74 detail decals, P75 integration (production bake committed, budgets measured), P76 Demo D5 `/demos/laundry-art-tour.html` (PR #195), P77 this docs refresh. Follow-ups merged with it: P64b, P78, P79, P81–P87, P93 (route-graph build budget, PR #198).

## In flight

- P88–P92 (#190–#194) are filed and ready or in progress (see Known issues); none has a PR open yet.
- P77 docs refresh after M5 (#150): this PR, `packet/77-docs-refresh`.
- P89 detail at 0.5 m on smooth families and label decals (#191): PR open, `packet/89-detail-smooth-families`. New procedural detail sets: enamel orange peel and dust, porcelain glaze crackle, metal brushed lines (chrome's fine brushed kept); floor and tile keep the old porcelain grain as `detail/glaze`. Detail tiling 0.8 to 1.2 m on those four families, so the 512 px maps sit near 5× magnification at 0.5 m. The detail roughness map also darkens the albedo (`detailAlbedo`), and the clearcoat takes the detail normal, because the bake ignores the shading normal. Paper decals (`substrate: "paper"`: both bottle labels and the sheets box) are 1024 px wide and carry the paper detail layer. `art.json` detail refs and `budget.bytes` regenerated. Cost: +0.1 MB shared, +0.1 MB bundle, about +6.3 MB of GPU texture memory.
- P90 towel weave scale and exposure (#192): PR open, `packet/90-towel-weave`. `fabric-towel` draws a new CC0 set, ambientCG Fabric020 (terry loop columns, `fabric-020`, 1 k, `tileMeters` 0.15 so a loop column is about 1.5 mm real), with its own `detail/towel` pair from the scan's high-pass; the other fabrics keep Fabric087 and the `detail/fabric` weave. The clip was the recolor: Fabric087's mean luminance is 0.45, so gain 3.2 pushed every texel past the clamp to the flat tint; the towel now uses gain 11 over Fabric020's 0.041 (albedo about 0.29, 95th percentile 0.72 before the tint) and keeps sheen 0.8. `MATERIAL_SETS` in `materialDef.ts` gives the bench the same set without a manifest; `pack.ts` writes an extra detail pair from a `sources.json` entry's `detail` name. Shared textures 6.5 → 7.2 MB (budget 8); the rest of the repack is byte-identical. Before/after stills in `tools/art/textures/screenshots/p90/`.
- P91 appliance enamel (#193): PR open, `packet/91-appliance-enamel`. The grey smears were PaintedMetal004's chipped paint: at recolor gain 4 the chips (luminance 0.45 to 0.57) stood out against the paint (0.21). Gain 6 clips every texel to a cool white tint (`0xf4f6fa`), so the cabinets read as white enamel. Roughness is now [0.14, 0.24], so the clearcoat highlight is even. Fingerprints are five discrete decals: the washer top, its lid and the lip under it, the dryer front beside the badge (moved up from knee height), and the dryer top. The panel prints are larger, near-black and bold, with a printed red START button. The dryer's dial labels flank the dial, because the cabinet lip hides the top of the band. The badge has bright letters on a black plate. `art.json` budget: bytes 9 298 764, triangles 207 913, draw calls unchanged at 122. Stills in `tools/art/decals/screenshots/p91/`.
- P88 window and bulb glare (#190): PR open, `packet/88-window-bulb-glare`. The cause was the bloom pass, which thresholded and added light in buffer units before the output pass's exposure (19 in the laundry room): the window and the ceiling round the globe reached it at 15 to 4000 times white and the halo came back ×19. `ExposedBloomPass` (`src/render/post/bloomShader.ts`) filters in exposed light (starts at 2, knee 2, a texel never blooms past white, radius 0); the grey box is unchanged. `skyCardColor` is now the card's linear radiance (it was tonemapped twice). Frame, sash, stool, globe outline and holder read; draw calls and triangles unchanged.
- P92 draw calls (#194): PR open, `packet/92-draw-calls`. §12 now says the budget counts the whole frame (shadow maps, GTAO's normal pass, post quads). Weapon pickups are one mesh each (`FlatPbrMaterial` reads per-part color, roughness, metalness and emissive from vertex attributes), decals merge per material at load (23 → 12), and GTAO's normal pass skips transparent meshes and no longer redraws the bulb's cube shadow map. Overview, whole frame: low 197 → 138 calls, high 576 → 277; every tour stop is under 300 on both presets, triangles unchanged (202 k low, 415 k high). Table in `docs/ART.md` "The whole frame (P92)".

## Known issues

Filed by the P76 art tour (#149) as tuning packets, all tier:opus:

- Window and bulb glare: the window is a flat white rectangle whose bloom washes out the shelf, plank and drywall for 20 m around it; the frame and stool are invisible (P88, #190).
- Detail at 0.5 m on smooth families and label decals is still soft up close (P89, #191; PR open, see In flight).
- The towel and hung cloth read as a coarse basket weave and burn out to near white under the bulb (P90, #192).
- Appliance enamel reads warm beige with grey smears instead of white enamel with a clearcoat highlight (P91, #193).
- Draw calls exceed the §12 budget (300) at the overview on low and on every wide stop on high; triangles are a hair over 400 k at the overview on low (P92, #194).

## Next

1. Land the five P76 tuning packets (P88–P92, #190–#194).
2. The planner files M6 (seven more maps, each copying the M5 Blender-by-script pattern from `docs/ART.md`) when the ready queue is nearly empty; M7–M9 follow, each planned one milestone ahead.
