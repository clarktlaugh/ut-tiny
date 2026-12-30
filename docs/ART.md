# Art pipeline handbook (M5, M6)

How a grey-box map becomes a realistic room, and the conventions every packet in the chain
codes against. Design: `docs/DESIGN.md` §7 (art direction), §8.3 (realistic look pipeline,
asset pipeline), §12 (performance budget), §17 (routing). Contracts: `MapDef.art` in
`src/sim/types.ts` and the manifest in `src/render/art/manifest.ts`.

Sections 1–10 are the conventions (rules, workflow, units, material ids, layout, budgets,
manifest, lighting, toolchain, decisions); 11–14 are the patterns per stage (props, materials,
rooms, the bake); 15 is the integration and the measured budgets.

## 1. The rules

1. **Art is a render-only layer.** Collision, the navmesh bake, nav links, pickups, spawns and
   every sim behaviour come from `MapDef.brushes` and `props` as today. The art bundle hides
   the brush meshes once it has loaded (`hideBrushes`) and draws GLB geometry in their place.
   A map plays identically with the bundle missing, failed or disabled (`?art=0`); it only
   looks grey. So every prop model must match its brush group on every walkable surface
   (within 0.2 m), or the player stands on air or sinks into enamel.
2. **Art is generated through code.** No model, texture or bake is made by hand in an editor
   and committed as an opaque file. Blender runs headless from Python scripts under
   `tools/art/blender/`; textures are CC0 photoscans fetched and packed by scripts; bakes are
   produced by `npm run art:bake`. Anyone can regenerate the whole bundle on a fresh
   container.
3. **Bakes are committed directly, not through Git LFS.** Enabling LFS on Netlify needs the
   user to change the site's build settings, and hands-off mode (`docs/DESIGN.md` §18.9)
   waits for nobody. The committed bundle therefore has a hard budget (§6) so the repository
   stays clonable: 40 MB per map, 24 MB of shared textures. Blender sources (`.blend`), EXR
   bakes and other intermediates go to `.cache/` and are not committed; only the final KTX2,
   GLB, `probes.bin` and `art.json` are.
4. **The manifest is the only interface** between the bake (Python), the packer (Node) and
   the renderer (TypeScript). Nothing reads the GLB's custom properties or guesses file names.
   The TypeScript parser `parseArtManifest` is the validator the packer runs on its own output.
5. **Nothing waits for the production bake.** A preview-quality bake (fewer samples, 2 k atlas)
   is committed as soon as P70 lands so P72 and P76 can run; P75 replaces it.

## 2. Workflow

```
MapDef (TypeScript) ──art:mapdef──▶ .cache/<key>.mapdef.json (+ .cache/maps.json, every map)
                                        │
   tools/art/blender/props/<map>/*.py ──┼──▶ public/maps/<map>/props/*.glb (+ .bounds.json)
   tools/art/blender/rooms/<map>_shell.py ─▶ public/maps/<map>/room/shell.glb
   tools/art/blender/rooms/<map>_scene.py ─▶ .cache/<map>-scene.blend (assembly + detail)
   tools/art/blender/bake/*.py ─────────────▶ .cache/<map>/{atlas-*.exr, probes.bin, env.exr}
   tools/art/pack/pack-bundle.ts ───────────▶ public/maps/<map>/{scene.glb, lightmaps/, probes.bin, env.ktx2, art.json}
   tools/art/textures/pack.ts ──────────────▶ public/maps/shared/textures/<set>/ (+ index.json)
```

- `npm run art:setup` (P63) downloads Blender 4.5 LTS and KTX-Software into `.tools/` (both
  verified to run headless here: Blender 4.5.18 with Cycles, `toktx` 4.3 from the 4.3.2
  Linux `.deb` extracted without root). `source tools/art/env.sh` puts them on `PATH`.
- `npm run art:fetch` (P63) downloads CC0 sources named in `tools/art/sources.json` (Poly
  Haven, ambientCG) with md5 checks and writes their licenses into the index.
- `npm run art:textures` (P64) resizes, packs ORM and converts to KTX2; the material library
  (P65, section 12) reads the result through `index.json`.
- `npm run art:props -- <name>` (P66) runs one prop script (`washer`, `dryer`, or `laundry/washer`
  for `props/laundry/washer.py`; section 11);
  `tools/art/blender/run.sh rooms/laundry_shell.py` (P69, section 13) the shell and
  `rooms/laundry_scene.py` the assembly, lights and reference stills (P74 adds decals and
  scatter; P70 adds the `art:room` / `art:scene` aliases with `package.json`; since P96 they take
  the map: `npm run art:room -- kitchen`, `npm run art:scene -- kitchen --no-stills`).
- `npm run art:bake -- <map> --quality preview|production` (P70) bakes and packs.
- `tools/art/build/build-map.sh <map>` (P75, generic since P96) runs the whole chain;
  `build-laundry.sh` is the laundry room's one-line wrapper.

Iterate against renders, not against intuition: every Blender script can write a still
(`--still <camera>`), and the `scene` and `materials` hub demos take `?camera=<name>` from
`MapDef.cameras` so a screenshot of the game and a Cycles still of the same view can be put
side by side (the `materials` bench has its own cameras: `gallery`, `wall`, `macro`,
`macro-sphere`).

## 3. Units and conventions

| Convention        | Rule                                                                                                                                                                                                                                                                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Modelling units   | Real meters. A top-loading washer is 0.60 × 0.60 × 0.85 m in Blender.                                                                                                                                                                                                                                                                                           |
| Export scale      | `MapDef.scale` = 40, applied once at export, so 1 m real = 40 m in game. The player is a 1.8 m capsule in game meters, so about 4.5 cm tall against the real furniture (§3).                                                                                                                                                                                    |
| Origin            | The room's floor centre: the floor top is y = 0 and the room is centred on x and z, exactly as `src/maps/laundry-room.ts` lays out the brushes (120 × 100 × 96 m in game, walls at x ±60, z ±50, ceiling at 96).                                                                                                                                                |
| Axes              | Blender is Z-up; the game is +Y up, right-handed, with yaw 0 facing −Z. Export through the glTF exporter with `+Y up` on (the default), which rotates the scene; do not rotate objects by hand. A prop's bounds sidecar is written in game space so tests compare it to brushes directly.                                                                       |
| Prop placement    | Props are modelled at the origin and placed by the scene assembly from the brush groups in the MapDef JSON, so one prop script serves every map.                                                                                                                                                                                                                |
| UV0               | One unit per real meter (P169): the export box-projects in real meters, so a 3 m wall spans 3 units, regardless of the mesh's size in game units. The renderer repeats each material's macro set `scale / tiling` times a unit (five times on that wall for a 0.6 m set). A shell tile grid or a fitted screen declares its own density (`uvTile`, §12 rule 1). |
| UV1 (`Lightmap`)  | A second UV set named `Lightmap`, non-overlapping, packed per object with a margin for bleed; the bake packs objects into the atlas. Exported as `TEXCOORD_1`, read by three.js as `uv1`.                                                                                                                                                                       |
| Material slots    | Named by `MaterialId` (§4). The GLB carries no textures: the material library resolves slot names to texture sets. `gltf-transform` runs with names kept.                                                                                                                                                                                                       |
| Normals           | Shade smooth with auto-smooth (30°) or weighted normals; apply all modifiers on export (`export_apply`). No n-gons left to the exporter.                                                                                                                                                                                                                        |
| Compression       | GLB with meshopt (`gltf-transform meshopt`), dedup, prune and weld first. Draco is not used (the decoder costs more than it saves at these sizes).                                                                                                                                                                                                              |
| Lighting units    | Fixtures in `MapDef.lights` give kelvin and a game intensity; the bake rig converts kelvin to RGB (the `kelvinToRgb` fit in `src/render/scene/materials.ts`) and lumens to Blender watts. Bake in Standard view transform, linear; the game applies ACES with the manifest `exposure`.                                                                          |
| Colour management | Albedo textures are sRGB; everything else (normal, ORM, detail, lightmaps, probes, environment) is linear.                                                                                                                                                                                                                                                      |

## 4. Material ids

A `MaterialId` is `family-variant`, lowercase letters and digits only, hyphen separated, with
the family first (`enamel-washer`, `tile-6x6-white`). The **family** picks the texture set
family and the physical model (enamel has a clearcoat, fabric a sheen, glass is alpha-blended);
the **variant** tells materials of one family apart for tiling, tint and decals. The parser
rejects an id whose family is unknown, so a typo in a slot name fails the bundle test instead
of rendering pink.

Families (`MATERIAL_FAMILIES` in `src/render/art/manifest.ts`, the same list
`src/render/scene/materials.ts` colours for the grey box):

| Family      | Real thing                                                    | Physical model           |
| ----------- | ------------------------------------------------------------- | ------------------------ |
| `floor`     | Vinyl or sheet flooring, the room floor                       | standard                 |
| `tile`      | Ceramic floor and wall tile with grout                        | standard                 |
| `concrete`  | Bare or painted concrete                                      | standard                 |
| `wall`      | Painted wall (any backing)                                    | standard                 |
| `drywall`   | Unpainted or primed drywall                                   | standard                 |
| `ceiling`   | Painted ceiling                                               | standard                 |
| `enamel`    | Appliance cabinets, lids and doors, gloss painted metal       | clearcoat                |
| `metal`     | Painted or raw steel parts: brackets, legs, pipes, vent, iron | metallic                 |
| `chrome`    | Polished chrome: faucet, trim                                 | metallic, low roughness  |
| `steel`     | Stainless or galvanised: drain, drum                          | metallic, brushed detail |
| `wood`      | Shelf, table, door                                            | standard                 |
| `plastic`   | Bottles, caps, baskets                                        | standard, slight sheen   |
| `fabric`    | Clothes, towel, socks, woven basket                           | sheen                    |
| `cardboard` | Dryer-sheet box, cartons                                      | standard                 |
| `rubber`    | Clothesline, hoses, feet                                      | standard                 |
| `glass`     | Window, bottles                                               | blended, opacity 0.25    |
| `water`     | Standing water in the tub or sink                             | blended, opacity 0.6     |
| `porcelain` | Utility sink                                                  | clearcoat                |
| `paper`     | Labels, notes, boxes                                          | standard                 |
| `decal`     | Labels, prints and wear projected onto props (P74)            | standard, alpha-blended  |
| `carpet`    | Bedroom and theater carpet, rugs, the game room floor         | sheen, coarse detail     |
| `leather`   | Couch, stools, shoes                                          | faint clearcoat, sheen   |
| `foam`      | Toy blocks, cushion and mattress foam                         | standard, matte          |
| `felt`      | The pool table's baize, the dartboard surround                | sheen, nap               |
| `stone`     | Counter tops: granite, marble, quartz                         | standard, low roughness  |
| `laminate`  | Flat-pack furniture, laminate counters and desks              | clearcoat                |
| `emissive`  | Screens, LED strips, neon, the pilot light, the night-light   | unlit, self-illuminated  |
| `mirror`    | The dresser and bathroom mirrors                              | metallic, roughness 0    |
| `food`      | Oranges, kibble, cereal, bread, popcorn, pretzels             | standard, slight sheen   |

Adding a family is a contracts change (a Fable packet that edits both lists and this table).

The last nine are the M6 families (P95, DESIGN §7.2–§7.8). Their shared texture sets land with
each map's textures packet (P101, P109, P118, P126, P134, P142, P150); until then an id of such a
family resolves to the procedural fallback and the grey-box colour, and `tests/art/textures.test.ts`
and `src/render/materials/materials.test.ts` list the family as awaiting its set. `emissive` is
unlit and self-illuminated: the renderer wires the glow from the albedo and may animate an
`emissive-screen` slot (the theater's screen loop, §7.2); its row is the glass over the light.
A screen slot (`SCREEN_SLOTS`, P166) is not a diffuser: it draws a generated picture
(`screen-desktop`) as emission over black glass; see "Lit screens" in section 15.
`mirror` is a perfect metal at roughness 0, so in M6 it reflects the environment map; a planar
reflection (and the kitchen's wet floor) is an M7 high-preset option.

`decal` (P81) is the one family without a shared texture set or detail maps: a `decal-*` slot
is a thin quad projected onto a prop (`tools/art/blender/detail/decals.py`), and its texture
is the decal's own KTX2 from the map's decal index (`public/maps/<map>/decals/index.json`,
`file`: sRGB ETC1S RGBA, straight alpha, colour bled under the transparent texels) with a
`roughness` per decal. The renderer draws it transparent, without depth writes, with a
polygon offset (factor −1, units −4) over the quad's own 0.5 mm lift, casting no shadow; it
is lit by the probes like the scatter (the bake drops the detail from the atlas, §14), with
the bulb's real-time light and shadow on top. A manifest's `materials` map does not list
decal ids; the index is their material table.

Ids the laundry room brushes use today (from `src/maps/laundry-room.ts`); every prop and the
shell must name these in their slots so the same material library serves the grey box and
the art:

| Family      | Ids                                                                                  |
| ----------- | ------------------------------------------------------------------------------------ |
| `floor`     | `floor-concrete`                                                                     |
| `ceiling`   | `ceiling-drywall`                                                                    |
| `wall`      | `wall-back`, `wall-front`, `wall-left`, `wall-right`                                 |
| `enamel`    | `enamel-washer`, `enamel-dryer`, `enamel-lid`, `enamel-door`                         |
| `metal`     | `metal-bracket`, `metal-hose`, `metal-iron`, `metal-leg`, `metal-pipe`, `metal-vent` |
| `chrome`    | `chrome-faucet`                                                                      |
| `steel`     | `steel-drain`                                                                        |
| `wood`      | `wood-door`, `wood-shelf`, `wood-table`                                              |
| `plastic`   | `plastic-bleach`, `plastic-detergent`                                                |
| `fabric`    | `fabric-basket`, `fabric-clothes`, `fabric-shirt`, `fabric-sock`, `fabric-towel`     |
| `cardboard` | `cardboard-sheets`                                                                   |
| `rubber`    | `rubber-clothesline`                                                                 |
| `porcelain` | `porcelain-sink`, `porcelain-rim`                                                    |

(`laundry-room`, `small-room`, `dryer-tumble`, `washer-slosh` and `pipe-tick` also appear in
that file but are the map name, the reverb preset and the ambience loops, not materials.)

A prop may add ids its brushes never needed (`steel-drum`, `glass-window`, `paper-label`),
as long as the family is listed. The manifest's `materials` map must name every id the
scene's slots use; the packer checks that.

## 5. Asset layout

```
public/maps/
  README.md
  shared/
    textures/
      index.json                 set → files, source URL, license, real tile size (m)
      <set>/                     e.g. concrete-floor-01/
        albedo.ktx2              sRGB, ETC1S
        normal.ktx2              linear, ETC1S in normal mode (RGB = X, A = Y; the shader rebuilds Z)
        orm.ktx2                 AO, roughness, metalness in R, G, B; linear, ETC1S
      detail/
        <family>-normal.ktx2     512 tiling detail normal, ETC1S normal mode (same packing)
        <family>-rough.ktx2      512 tiling detail roughness in R, ETC1S
  <map>/                         e.g. laundry/
    art.json                     the manifest (§7); MapDef.art.manifest points here
    scene.glb                    all static geometry, meshopt, slots by MaterialId, TEXCOORD_1 = Lightmap
    lightmaps/
      atlas-0.ktx2               RGBM16 UASTC 2 k (4 k only if the bundle fits)
    probes.bin                   SH9 RGB float32, dims × 27 floats
    env.ktx2                     prefiltered reflection cubemap
    props/
      <prop>.glb                 one GLB per prop script, placed by the assembly
      <prop>.bounds.json         game-space bounds of every named part, for the tests
    room/
      shell.glb                  floor, walls, ceiling, fixtures
    decals/                      label and wear decals (P74)
```

Map directory names are the short map name (`laundry`, `kitchen`); `MapDef.name` stays
`laundry-room` and is recorded in the manifest's `map`. The M6 maps (P95, DESIGN §7.2–§7.8),
in §7 build order:

| Map key (`MapDef.name`) | Module `src/maps/<key>.ts` exports | Art directory `public/maps/<dir>/` | Blender scripts (`tools/art/blender/`)                                  | Hub demos                               |
| ----------------------- | ---------------------------------- | ---------------------------------- | ----------------------------------------------------------------------- | --------------------------------------- |
| `laundry-room`          | `LAUNDRY_ROOM`                     | `laundry`                          | `props/laundry/`, `rooms/laundry_shell.py`, `rooms/laundry_scene.py`    | `laundry-walkabout`, `laundry-art-tour` |
| `kids-bedroom`          | `KIDS_BEDROOM`                     | `bedroom`                          | `props/bedroom/`, `rooms/bedroom_shell.py`, `rooms/bedroom_scene.py`    | `bedroom-layout`, `bedroom-art-tour`    |
| `kitchen`               | `KITCHEN`                          | `kitchen`                          | `props/kitchen/`, `rooms/kitchen_shell.py`, `rooms/kitchen_scene.py`    | `kitchen-layout`, `kitchen-art-tour`    |
| `home-theater`          | `HOME_THEATER`                     | `theater`                          | `props/theater/`, `rooms/theater_shell.py`, `rooms/theater_scene.py`    | `theater-layout`, `theater-art-tour`    |
| `bathroom`              | `BATHROOM`                         | `bathroom`                         | `props/bathroom/`, `rooms/bathroom_shell.py`, `rooms/bathroom_scene.py` | `bathroom-layout`, `bathroom-art-tour`  |
| `master-bedroom`        | `MASTER_BEDROOM`                   | `master`                           | `props/master/`, `rooms/master_shell.py`, `rooms/master_scene.py`       | `master-layout`, `master-art-tour`      |
| `game-room`             | `GAME_ROOM`                        | `gameroom`                         | `props/gameroom/`, `rooms/gameroom_shell.py`, `rooms/gameroom_scene.py` | `gameroom-layout`, `gameroom-art-tour`  |
| `basement`              | `BASEMENT`                         | `basement`                         | `props/basement/`, `rooms/basement_shell.py`, `rooms/basement_scene.py` | `basement-layout`, `basement-art-tour`  |

The manifest's `map` is the map key; `MapDef.art.manifest` is `/maps/<dir>/art.json`; the decal
index is `public/maps/<dir>/decals/index.json`. The map key is also the name the registry (P96),
the menus and `?map=` use. Vite serves `public/` from the site
root in dev and preview; Netlify serves it in production with `.ktx2` as `image/ktx2` and
`.glb` as `model/gltf-binary` (`netlify.toml`). The art loader fetches every file from the
root, so the bundle works on the hub, on a deploy preview and under `npm run preview` alike.
Only the committed files above ship; `.cache/` and `.tools/` are ignored.

### The map registry (P96)

Every map is registered once in `src/maps/index.ts`: its `MapDef` in `MAPS` under its key and
a row `{ key, name, dir }` in `MAP_LIST` (§7 build order). The key is `MapDef.name`
(`laundry-room`), `name` the menu label, `dir` the art directory above and the map's tool
folder (`laundry`), from the map table in this section. A registered map is in the bot
deathmatch menu at once, grey box or art, and `scene.html?map=<key>` shows it. When its
`MapDef.art` is set (it must be `/maps/<dir>/art.json`), `tests/art/budget.test.ts` and
`tests/art/bundle.test.ts` hold it to the budgets (a `describe.each` over the maps with art;
the laundry room's own counts are pinned in `PINS`), and the preview smoke checks its manifest
and gives every demo whose registry entry names the map (`map` in `src/demos/registry.ts`)
the art timeout.

The art tools take a map by key or directory, default `laundry`:

| Step                 | Command                                                   | Reads / writes                                                              |
| -------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------- |
| MapDef JSON          | `npm run art:mapdef [-- --map <map>] [--verify]`          | `.cache/<key>.mapdef.json` per map, `.cache/maps.json` (the registry)       |
| Props                | `npm run art:props -- <name>` or `-- <dir>/<name>`        | `tools/art/blender/props/<dir>/<name>.py` → `public/maps/<dir>/props/`      |
| Room shell, assembly | `npm run art:room -- <map>`, `npm run art:scene -- <map>` | `tools/art/blender/rooms/<dir>_shell.py`, `<dir>_scene.py`                  |
| Decals               | `npm run art:decals -- <map> [--only <name>]`             | `tools/art/decals/<dir>.ts` (`MAP`, `DECALS`) → `public/maps/<dir>/decals/` |
| Bake and pack        | `npm run art:bake -- <map> --quality <q>`                 | `.cache/bake/<dir>/` → `public/maps/<dir>/`                                 |
| Everything           | `bash tools/art/build/build-map.sh <map>`                 | the steps above in order (`build-laundry.sh` = `build-map.sh laundry`)      |

`.cache/maps.json` is what the Blender library (`lib/maps.py`) and the shell scripts
(`lib/maps.sh`) read; `run.sh` and the other entry points rewrite it when a file in
`src/maps/` is newer. A Blender script picks its map from `--map`, else its own folder
(`props/<dir>/`, `rooms/<dir>_*.py`), else the first registered map, so `prop.run` exports to
`public/maps/<dir>/props/` and `brushes.load_mapdef()` reads `.cache/<key>.mapdef.json`
without being told. A bare prop name that two maps share needs `--map` or the `<dir>/<name>`
form. The bake scripts' exposure table is `EXPOSURE` in `bake/common.py` (one row per map,
added by its room packet). Shared prop helpers stay in `props/` (`_place.py`); a map's own
helpers live in its folder (`props/laundry/_appliance.py`). The laundry room's decal PNGs stay
in `.cache/decals/`, where `blender/detail/decals.py` reads them; other maps write
`.cache/decals/<dir>/`.

## 6. Budgets

From `docs/DESIGN.md` §12 and the no-LFS decision. The packer writes the measured numbers
into `art.json` (`budget`), and `tests/art/budget.test.ts` (P75) asserts them. The constants
live in `ART_BUDGET` (`src/render/art/manifest.ts`).

| Budget                   | Limit                                                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Committed bundle per map | ≤ 40 MB (`public/maps/<map>/` without the `props/` and `room/` sources; §12 allows 60 MB lazy-loaded, the repository budget is tighter)                                                                                                     |
| Shared textures          | ≤ 24 MB for all of `public/maps/shared/` (8 MB through M5; raised by P95 for the seven M6 maps, §10)                                                                                                                                        |
| Material textures        | 1 k by default; 2 k at most, for the floor and walls only                                                                                                                                                                                   |
| Detail maps              | 1 k                                                                                                                                                                                                                                         |
| Lightmap atlas           | 2 k RGBM16; 4 k (the §12 figure) only if the committed bundle still fits                                                                                                                                                                    |
| Static draw calls        | ≤ 300 (merge by material in the pack step)                                                                                                                                                                                                  |
| Static triangles         | ≤ 400 k on the low preset, ≤ 1 M on high                                                                                                                                                                                                    |
| Per prop                 | ≤ 30 k triangles after meshopt (baskets, hoses and lines ≤ 60 k)                                                                                                                                                                            |
| Room shell               | ≤ 40 k triangles                                                                                                                                                                                                                            |
| Texture formats          | KTX2, mipmaps on: ETC1S for albedo, ORM and detail roughness; ETC1S `--normal_mode` for normals (two-channel, section 12; UASTC `--uastc_quality 2 --zcmp 18` only when `ART_NORMAL_UASTC` is set, 1.1 MB per 1 k map); UASTC for lightmaps |
| Frame time               | §12: 60 fps at 1080p on a 2020-era integrated GPU; 30 fps on a phone on the low preset                                                                                                                                                      |

When a bundle is over budget, in this order: drop the atlas to 2 k, lower ETC1S quality on
albedo, decimate props that are never seen within 5 m, then remove detail decals. Never trade
away the mixed-lighting rule or the probes.

## 7. The manifest (`art.json`)

Written by the packer, validated by `parseArtManifest`, loaded by the renderer. Version 1.
File names are relative to the manifest's URL unless they start with `/`; texture sets are
named, not pathed, and live under `/maps/shared/textures/`. Unknown keys are ignored, so a
writer may add notes; a reader never depends on them.

```json
{
  "version": 1,
  "map": "laundry-room",
  "scene": [
    { "file": "scene.glb", "lightmap": 0 },
    { "file": "decals/decals.glb" },
    { "file": "decals/scatter.glb" }
  ],
  "lightmaps": [
    { "file": "lightmaps/atlas-0.ktx2", "encoding": "rgbm16", "range": 16, "size": 2048 }
  ],
  "probes": {
    "file": "probes.bin",
    "bounds": { "min": { "x": -60, "y": 0, "z": -50 }, "max": { "x": 60, "y": 96, "z": 50 } },
    "dims": { "x": 8, "y": 5, "z": 7 },
    "bytes": 30240
  },
  "environment": { "file": "env.ktx2" },
  "decals": { "index": "decals/index.json" },
  "exposure": 1.2,
  "materials": {
    "floor-concrete": {
      "set": "concrete-floor-01",
      "tiling": 80,
      "detail": { "set": "detail/concrete", "tiling": 4 }
    },
    "enamel-washer": { "set": "enamel-white-01", "tiling": 40 }
  },
  "hideBrushes": true,
  "budget": { "bytes": 31457280, "triangles": 612000, "drawCalls": 214 }
}
```

| Field              | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`          | Always 1. The parser rejects anything else.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `map`              | `MapDef.name` of the map the bundle dresses.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `scene[]`          | Static-geometry GLBs, meshopt-compressed, material slots named by `MaterialId`. `lightmap` is the index of the atlas every mesh in that file samples through `TEXCOORD_1`; a file without one is lit by the probes like a dynamic object. At least one file.                                                                                                                                                                                                                                        |
| `lightmaps[]`      | Atlases as KTX2. `encoding` is `rgbm16` (8-bit RGBM, `rgb × a × range`, `range` 16, survives UASTC) or `hdr` (float or half KTX2, read as-is, no `range`). `size` is the square edge in pixels. May be empty before the first bake.                                                                                                                                                                                                                                                                 |
| `probes`           | A regular grid of SH9 probes over the playable volume. `file` holds `dims.x × dims.y × dims.z` probes of 27 little-endian float32 each: 9 coefficients × RGB in the order `SphericalHarmonics3.fromArray` reads. Probe `(ix, iy, iz)` sits at `min + (i / (dims − 1)) × (max − min)` per axis (at `min` on an axis with one cell), at index `(iz × dims.y + iy) × dims.x + ix`. `bytes` must equal `dims × 108` (`probeByteLength`); the parser rejects a mismatch so a truncated file never ships. |
| `environment.file` | Reflection environment, KTX2, fed to `PMREMGenerator`. P70 ships an equirectangular RGBA16F 2D texture (§14) for `fromEquirectangular`.                                                                                                                                                                                                                                                                                                                                                             |
| `decals`           | Optional (P81). `index` is the map's decal index (`decals/index.json`, written by `tools/art/decals/build.ts`): `decals[]` with `material` (`decal-<name>`), `file` (KTX2 next to the index), `roughness` and sizes. Required when a scene file carries `decal-*` slots; without it those slots render nothing (one warning). The quads are a scene file of their own without a lightmap (`decals/decals.glb`), as is the instanced scatter (`decals/scatter.glb`).                                 |
| `exposure`         | Per-map exposure applied before ACES filmic tonemapping, recorded from the renders the bake needed (P69).                                                                                                                                                                                                                                                                                                                                                                                           |
| `materials`        | For each `MaterialId` the scene uses: the shared texture `set`, `tiling` in game meters per repeat (real tile size × 40; a 0.6 m tile is 24), and the optional `detail` set and its game-meter tiling. Roughness ranges, clearcoat, sheen and transmission come from the material library (P65) by family and id, not from here. Ids must follow §4.                                                                                                                                                |
| `hideBrushes`      | Hide the placeholder brush meshes once the bundle is up. `true` for every M5 bundle; it exists so a partial bundle (say, only the shell) can be inspected over the grey box.                                                                                                                                                                                                                                                                                                                        |
| `budget`           | Measured by the packer: total bytes of every referenced file plus the manifest, triangles across all scene files, meshes across all scene files (one draw call each). Non-negative integers.                                                                                                                                                                                                                                                                                                        |
| `sky`              | Optional (P165). What the window glass shows: `horizon` and `zenith`, each a `kelvin` and a `radiance` (W/m²/sr, the bake's units; the output pass applies the exposure). The packer writes it from its per-map table (`SKY_NOTES` in `tools/art/pack/pack-bundle.ts`, exposed levels divided by the exposure). Absent, the glass shows the flat P88 card (`skyCardColor`, 4 W/m²/sr at 6500 K), as the laundry's does.                                                                             |

### Loading semantics (what P72 implements, `tests/contracts/art.contract.test.ts`)

1. The client fetches `MapDef.art.manifest` unless the page URL has `?art=0`, parses it with
   `parseArtManifest`, then loads the scene files (`GLTFLoader` + `MeshoptDecoder`), the
   atlases and the environment (`KTX2Loader`, transcoder at `/basis/`) and `probes.bin`,
   reporting progress for the loading bar. `data-ready` is set only after the art finished
   or failed, so smoke screenshots show the final scene.
2. On success, brushes are hidden (`hideBrushes`), markers are unaffected, and the real-time
   light list shrinks to the map's bulb.
3. On any failure (404, parse error, decode error), the placeholder brushes stay visible, one
   warning is logged, and no console error, because the preview smoke check fails on errors.
4. Static materials come from the material library by slot name, with `lightMap` from their
   atlas (RGBM decoded by `range`), `envMap` from the prefiltered environment, and **direct
   light from every light except the bulb masked to zero**: the atlas already holds the
   window's direct light and all indirect light, while the bulb's direct term and its shadow
   stay real-time so pawns cast a shadow (the mixed-lighting rule, baked by P70).
5. Dynamic objects (pawns, projectiles, mines, pickups, the view model) are lit by trilinear
   SH9 sampled from the probe grid at their position, with the bulb's real-time light on
   top.
6. A scene file without a `lightmap` (P81: `decals/decals.glb`, `decals/scatter.glb`) is a
   **detail file**: its meshes get the library material of their slot in a probe-lit variant
   (`decal-*` slots the decal material from the index), the direct light masked like a
   static, no lightmap and no diffuse IBL, and the probe grid in two parts: the SH9 of the
   material's centroid in a uniform, and the band-0 (ambient) term per vertex, or per
   instance for an `EXT_mesh_gpu_instancing` node, in a `utProbeL0` attribute sampled once
   at load. So 325 scatter instances are one draw call per kind and the lint under the
   table is still darker than the lint by the window. Shadows are received, never cast.

## 8. Lighting

The laundry room has two light sources by design (§7.1): a bare 2700 K bulb on a cord and a
cool 5500 K daylight slit from the small window above the shelf. The bake splits them:

| Term                         | Where it lives                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------- |
| Window direct + all indirect | Lightmap atlas (static) and probes (dynamic)                                             |
| Bulb direct + shadow         | Real-time `PointLight` with `castShadow`, the only real-time light when art is on        |
| Bulb indirect                | Lightmap atlas and probes                                                                |
| Reflections                  | Prefiltered environment cubemap from the room centre; planar reflections on high (later) |

Bake twice (bulb hidden for the direct pass, visible for an indirect-only pass) and add, so the
bulb's direct term is never baked. Record the exposure the stills needed as `exposure`.

**Per map (P104).** The table is the laundry room's split; the rule is one real-time shadow
light per map, and which one is the room's call. The Kid's Bedroom keeps its **sun through the
blinds** real-time (hard bars that drift, §7.5) and bakes its paper-shade fixture, night-light
and laptop whole, because a drum shade's light is soft and bakes well while a shadow map would
harden it (section 13, "The Kid's Bedroom"). The Kitchen does the same: **the daylight through
the window over the sink** is its real-time shadow light, and the dome fixture, the under-cabinet
strips and the fridge lamp bake whole (section 13, "The Kitchen"). The Home Theater has no window:
**the screen** is its real-time shadow light, the one source whose colour the design shifts over
time (§7.2), and the sconces, the receiver's display and the tealight bake whole. The bake cannot
carry a colour that moves, so the split follows the term, not the fixture: the screen's **direct**
term is the real-time light, tinted each frame with the shader loop's colour, and its **indirect**
term (the bounce off the couch and the carpet) bakes at the loop's **mean colour**, the MapDef's
6500 K. The direct term is what the couch and the trenches see change; the bounce lands on the
dark walls behind, where a tint a few hundred kelvin off the mean is not read (section 13, "The
Home Theater").

**The rule (P160).** The real-time light is the **first `castShadow: true` entry of
`MapDef.lights`, of any kind** (else the first point light). The renderer
(`MapView.realtimeLight`) and the bake (`bake/common.py` `realtime_light_def`,
`realtime_lights`) both apply it, so a room says which light stays live by its MapDef alone:
the laundry's bulb comes first and casts; the bedroom's fixture has `castShadow: false` and its
sun casts; the kitchen's sun comes first. The bake finds the Cycles light by place, not by name
(a point light within 1 cm of the MapDef position, a sun within 0.8° of the MapDef direction),
so every room script's naming works (a Cycles **spot** at the position counts as a point: the
theater's screen is one, section 13), and both the atlas and the probes leave that light's
direct term out (pass A without it, direct + indirect; pass B with it alone, indirect only).
`bake.json` and `probes.json` record the split (`lighting.directExcluded`, `directBaked`).

**A sun as the real-time light** (`src/render/art/sunlight.ts`, `sunAperture.ts`). With the art
on, a `directional` real-time light drives the `DirectionalLight` in the bake's units
(irradiance `lux / 683` over the colour's luminance, `DEFAULT_SUN_LUX` 700 like the bedroom's
`SUN_LUX`), with a 2048 shadow map (the quality preset may resize it) and an orthographic
shadow camera fitted to the **sun footprint**: the window opening (`findSunWindow`, the
`glass-*` brush the sun crosses toward the room) and its four corner rays traced to where they
leave the room, plus a 2 m margin. A camera that tight leaves the rest of the room outside the
shadow frustum, which three.js lights, and the walls are lightmapped statics that cast
nothing, so every art shader (statics, decals and scatter, probe-lit pawns and pickups)
multiplies the directional term by the **window aperture**: the fragment is traced back along
the sun to the window plane and keeps the light only if it leaves through the opening (a
0.6 m soft edge for the frame). On the low preset, which has no shadow maps, the aperture alone
keeps the patch where the window puts it (no bars). The art statics cast the sun's shadow
except glass and the room's slabs (`sunCasterSlot`): the blinds print the bars and the bed
keeps the crawl space dark; decals and scatter only receive, and so do pawns, pickups and
projectiles. The direction drifts ±1° of arc about the MapDef's with a 4 minute period on
simulation time (`driftedSunDirection`), the shadow camera and aperture refitted each frame;
the baked bounce stays put, which at that amplitude nobody sees.

**Highlights and bloom (P88).** The room runs at exposure 19, so anything a light source puts
in the HDR buffer is about 19 times brighter on screen than its buffer value: the sky card
(4 W/m²/sr, `skyCardColor`, the clear color in linear light, not a display color; the output
pass tonemaps it with everything else) and the ceiling next to the globe clip far past white.
The chain's bloom therefore filters in exposed light (`src/render/post/bloomShader.ts`):
it starts at exposed luminance 2, where ACES is already near white, fades in over 2 more, and
no texel blooms brighter than white (`clamp` 1), so a clipped window or globe gets a tight
halo at any exposure and the frame, sash, stool and holder stay readable. A room that needs
a bigger glow should make the source brighter on screen, not raise the bloom; the grey box
(exposure 1.1) has nothing that bright, so its look is unchanged.

**The window sky (P165).** One flat card for every map clipped the Kid's Bedroom pane to white
at exposure 32, so a dusk window read as a white card. A bundle can now carry a `sky` note (§7):
a horizon and a zenith stop. The clear color is the horizon stop (`artSkyBackground`), and the
`glass-window` material (`applySkyPane`, after `opaque_fragment`) replaces the clear color
behind it with the gradient along the pixel's world-space view direction: horizon at height
`SKY_LOW` (−0.15) and below, zenith at `SKY_HIGH` (0.45) and above, smoothstep between.
Since the glass blends `c·a + B·(1 − a)` over the clear color B, adding `(sky − B)(1 − a)/a`
to c gives the glass over the sky, with no sky mesh and no extra draw call. The bedroom's note
is 10 000 K at exposed 0.3 by the horizon and 30 000 K at 1.28 overhead: pale blue, brighter
toward the top, short of ACES white and under the bloom's threshold, so the slats read dark
against it. The bake's 8000 K fill is the light the sky gives the room, not the color the
glass shows: a blackbody that warm tonemaps to white-grey. A map without a note (the laundry)
keeps the P88 card, byte for byte.

## 9. Toolchain notes

- Blender 4.5 LTS from `download.blender.org`, extracted into `.tools/blender/`, runs
  `blender -b -P script.py -- args` with Cycles on CPU. A two-object lightmap bake and GLB
  export ran in under a second here; a room-scale preview bake is minutes, a production bake
  under twenty on four cores.
- KTX-Software 4.3.2 (`toktx`, `ktx info`) from the GitHub release `.deb`, extracted with `ar`
  and `tar` into `.tools/ktx/`, no root needed.
- `gltf-transform` CLI and `sharp` from `tools/art/package.json`. `@gltf-transform/core` and
  `extensions` are also pinned (same version) in the root `devDependencies`, because the CI
  `check` job installs only the root package and `tests/art/` reads the GLBs; the Meshopt
  decoder in the tests is the one three.js ships.
- Three.js 0.186 ships `KTX2Loader`, `MeshoptDecoder`, `GLTFLoader` and `PMREMGenerator`; the
  basis transcoder is copied to `public/basis/`. SwiftShader in CI has no ETC1S or ASTC
  hardware formats, so the transcoder falls back to RGBA8 there, which is fine for tests.
- CC0 sources: Poly Haven and ambientCG, listed with URL, md5 and license in
  `tools/art/sources.json`, copied into `public/maps/shared/textures/index.json`.

## 10. Decisions log

| Date       | Decision                                                                                                                 | Why                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-21 | Collision and the nav bake stay on the brushes; art is a render-only layer that hides them                               | The routes and bot tests already prove the brushes; trimesh collision on baked art would re-open all of it                                                      |
| 2026-12-21 | Bakes committed directly under `public/maps/` within 40 MB per map, no Git LFS                                           | LFS on Netlify needs the user; hands-off mode waits for nobody                                                                                                  |
| 2026-12-21 | One manifest, `art.json`, read by Python, Node and TypeScript; validated by `parseArtManifest`                           | A single boring contract lets P63–P75 run in parallel                                                                                                           |
| 2026-12-21 | `MaterialId` = `family-variant` with a closed family list; the parser rejects unknown families                           | A typo in a slot name fails a test instead of rendering a hashed colour                                                                                         |
| 2026-12-21 | Lightmaps RGBM16 in UASTC KTX2 by default, `hdr` allowed                                                                 | Keeps a 2 k atlas near 4 MB with mipmaps; HDR float atlases blow the budget                                                                                     |
| 2026-12-21 | Bulb direct lighting stays real-time, everything else is baked                                                           | Pawns need a shadow from the key light; one shadow-casting light is within §12                                                                                  |
| 2026-12-21 | meshopt, not Draco                                                                                                       | Smaller decoder, fast enough for these meshes, works with `TEXCOORD_1`                                                                                          |
| 2026-12-21 | Props are modelled at the origin in real meters; the sidecar carries game-space bounds (P66)                             | One script per prop serves every map; tests compare the sidecar to the brushes without Blender                                                                  |
| 2026-12-21 | The dryer drum is a rounded-rectangle tunnel, not a cylinder (P66)                                                       | The sim's drum room is a box with a flat walkable floor; a round drum would put the player on air                                                               |
| 2026-12-21 | Normal maps are two-channel (`toktx --normal_mode`) and the shader rebuilds Z (P65)                                      | P64 packed them that way to fit the budget; three.js reads RGB, so the material shader unpacks per texture                                                      |
| 2026-12-21 | Physical parameters live in code by family and id, not in the manifest or the index (P65)                                | Roughness ranges, clearcoat and sheen are taste; one table in `materialDef.ts` is reviewed, not 34 files                                                        |
| 2026-12-22 | The atlas stores irradiance (E, `lightMapIntensity` 1) with RGBM `range` = 16π / exposure (P70)                          | Matches three.js' `lightMap` convention without a shader change; the range puts reference white at 1/16                                                         |
| 2026-12-24 | RGBM multiplier `a = √m` instead of `m` (P94)                                                                            | UASTC holds low alpha to about one level; at `a = m` that was ±25 % blocks on plain surfaces                                                                    |
| 2026-12-22 | Metals bake with metallic at zero, in a second bake call (P70)                                                           | Cycles' diffuse pass is scaled by 1 − metallic; the duct, drum and faucet baked black                                                                           |
| 2026-12-22 | Probes come from one bake of 336 tiny white spheres, not 336 cubemap renders (P70)                                       | One Cycles call of a minute instead of hundreds of renders; the same light paths as the atlas                                                                   |
| 2026-12-22 | The environment ships as an equirectangular RGBA16F KTX2, not a cube KTX2 (P70)                                          | three's `KTX2Loader` returns uncompressed cubemaps as a 2D texture; `fromEquirectangular` needs no cube                                                         |
| 2026-12-22 | The committed bundle is the preview bake (1 k atlas, 64 spp) until P75 (P70)                                             | Five minutes on four cores, reproducible to the byte; P72 needs real data before production lands                                                               |
| 2026-12-23 | The production atlas stays at 2 k although a 4 k one would fit the 40 MB budget (P75)                                    | 4× the texels is about 5 h of lightmap baking on 4 cores, and about 11 MB more to download on a phone                                                           |
| 2026-12-23 | Every `createClient` demo on the laundry map loads the art and plays its ambience by default (P75)                       | `MapDef.art` is set; `?art=0` and `audio: false` / `ambience: false` turn them off                                                                              |
| 2026-12-23 | The towel gets its own CC0 scan (Fabric020 loops), not a procedural loop pattern (P90)                                   | A photo pile holds up at 0.5 m and 5 m alike; a 0.57 MB set fits the 8 MB shared budget (now 7.2 MB)                                                            |
| 2026-12-24 | The shared texture budget is 24 MB, not 8 MB (P95)                                                                       | Seven M6 maps share one directory with the laundry's 7.2 MB; about 2 MB of new sets a map at M5 sizes                                                           |
| 2026-12-24 | Nine M6 families; `emissive` is unlit, `mirror` reflects the environment map only (P95)                                  | The §7 rooms name them; planar reflections and wet floors cost a second pass and wait for an M7 preset                                                          |
| 2026-12-24 | Map keys are `MapDef.name`, art directories short names (`bedroom`, `master`, `gameroom`) (P95)                          | One §5 table that P96's registry, the Blender scripts and the demos all read; the laundry already did it                                                        |
| 2026-12-25 | The Kid's Bedroom's real-time shadow light is the sun through the blinds; the fixture bakes (P104)                       | A paper drum throws soft light a shadow map would harden; the blinds' bars are hard, directional, meant to move                                                 |
| 2026-12-25 | Shell builders shared in `lib/shell.py`; `Room` reads the walls by position (P104)                                       | Four walls under one id (`wall-paint`) are the M6 norm; the laundry's per-wall ids were the exception                                                           |
| 2026-12-25 | Brushes no prop packet names get pseudo-props in the assembly (P104)                                                     | A loaded prop GLB covers its whole brush group, so an unlisted brush would vanish instead of showing as a box                                                   |
| 2026-12-28 | The Kitchen's real-time shadow light is the daylight through the window; everything else bakes (P113)                    | A frosted dome throws soft light; the sun on the sink and counter is hard and is the design's key light                                                         |
| 2026-12-28 | The MapDef's 4000 K under-cabinet points are area strips in Cycles, sized from the upper over them (P113)                | A point 25 mm under a cabinet lights a hot spot; a strip is what the LED channel in the prop is                                                                 |
| 2026-12-28 | Emissive slots draw for the camera only; the Cycles lights carry all the light (P113)                                    | The placeholder emission (strength 2) lit the counters a second time next to the strips' area lights                                                            |
| 2026-12-28 | The environment cubemap is captured at game (−10, 48, −20), not the room centre (P113)                                   | The steel and the backsplash are on the back and west L; the capture sits where their reflections are seen from                                                 |
| 2026-12-29 | Flat detail pairs get an extra high-gain pair (`detail/pine`, `detail/melamine`), not a stronger `detailStrength` (P163) | ETC1S had already dropped a high pass of a few levels; the shader can only amplify its block noise. An extra pair keeps the laundry's family pair byte for byte |
| 2026-12-29 | Carpet012 is contrast-compressed at pack time (`albedoContrast` 0.6), not tinted darker (P163)                           | `recolor` keeps the scan's 38:1 gap-to-tip ratio and the gain barely clipped; compressing it lifts the mean albedo and softens the tips in the sun bars         |
| 2026-12-29 | The `ceiling` family is PaintedPlaster017 (the walls' roller-painted drywall); OfficeCeiling001 is dropped (P167)        | The drop-ceiling scan put a T-bar grid every 15 cm on every map's ceiling; a house ceiling is painted drywall. Plaster007 is weathered and stained              |
| 2026-12-29 | Tape seams are feathered into the slab's own face (`feather_bands`), never boxes proud of it (P167)                      | Each box was its own lightmap island, so the bake drew every band as a panel of its own brightness with a dark outline; one chart bakes continuous              |
| 2026-12-29 | The theater's screen is the real-time shadow light; its direct term is tinted live, its bounce bakes at 6500 K (P121)    | The bake cannot carry a colour that shifts. The direct term is what the couch sees change; the bounce lands on the walls behind, where the tint is not read     |
| 2026-12-29 | The screen's Cycles light is a 180° spot at the MapDef point (`panel_light`), not an area light on the glass (P121)      | The by-place rule matches a point or spot, never an area, and an omni point threw half its light back at the panel. Cycles 4.5's spot mask has no cosine        |
| 2026-12-29 | The theater's exposure is the middle-grey metering opened down 1.5 stops; its sconces are 60 lm (P121)                   | The design asks for a dim room lit by its screen; the rule alone prints a beige room lit evenly. At −1.5 the dark side's p5 still sits over 0.01 exposed        |
| 2026-12-29 | The theater has no window and no ceiling fixture; its sconces are bare-globe cubes centred on the MapDef lights (P121)   | §7.2 lists neither; the MapDef has no `glass-window` brush and no sun, and its sconce lights sit 2.5 cm in front of their brushes, not inside a shade           |

## 11. The prop pattern (P66)

A prop is one Python script under `tools/art/blender/props/<dir>/` (P96: `props/laundry/`) that builds named parts with the
library in `tools/art/blender/lib/`, and one call to `prop.run`. Blender runs it headless:

```
npm run art:props -- washer                 # public/maps/laundry/props/washer.glb + washer.bounds.json
npm run art:props -- washer --still prop    # plus tools/art/blender/renders/washer-prop.jpg (Cycles)
npm run art:props -- washer --still prop --greybox --no-export   # the brushes from the same camera
npx vitest run tests/art                    # bounds vs brushes, slot names, triangle budget
node tools/art/blender/preview.ts --camera machines   # headless Three.js load + screenshot
```

The whole pipeline for a new prop, in about thirty lines:

```python
"""Detergent bottle on the shelf (plastic-detergent brush)."""
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from lib import materials, mesh, prop  # noqa: E402


def build(col, group, origin):
    # Real meters, Z-up, origin at the footprint center on the floor, front toward -Y.
    # `group` holds the brushes (game meters) so sizes can be read from them: here 6 x 12 x 4 m.
    body = mesh.box("body", (0.15, 0.10, 0.27), (0, 0, 0.135), col, radius=0.012)
    mesh.inset(body, lambda c, n: n.y < -0.9 and abs(c.z - 0.14) < 0.01, 0.01, -0.001)  # label panel
    materials.assign(body, "plastic-detergent")
    materials.assign_where(body, "paper-label", lambda c, n: n.y < -0.9 and abs(c.z - 0.14) < 0.03)
    cap = mesh.cylinder("cap", 0.03, 0.03, (0, 0, 0.285), col, segments=32)
    materials.assign(cap, "plastic-cap")
    return [body, cap]  # one object per named part; names become GLB nodes and sidecar keys


if __name__ == "__main__":
    prop.run("detergent", ("plastic-detergent",), build)
```

What `prop.run` does: reset the scene, load `.cache/<map>.mapdef.json` (`run.sh` refreshes it
from `src/maps/<map>.ts`), select the brush group by material, put the prop origin at the
group's footprint center on its lowest surface (`anchor=` picks a subset when a door or lid
sticks out of the footprint), call `build`, render the still when asked, and hand the parts to
`export.export_prop`, which bakes modifiers, writes both UV sets, scales by 40, exports GLB
(Y-up), runs `gltf-transform dedup` (materials kept apart), `prune`, `weld` and `meshopt`, and
writes the sidecar.

| Module          | What it gives a prop script                                                                                                                                                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/units`     | `SCALE`, Blender ⇄ game axis conversion (`(x, y, z)` real → `(40x, 40z, −40y)` game), `game_bounds`.                                                                                                                                                                        |
| `lib/brushes`   | `load_mapdef`, `by_material`, `group_bounds`, `placement`, `camera`; `greybox` builds the brushes as Blender meshes for a "before" still or a visual fit check.                                                                                                             |
| `lib/mesh`      | `box` (optionally rounded), `cylinder`, `rounded_rect`, `plate`/`polygon`, `loft` (closed or open profiles), `tube` (hoses and cords from a curve), `bevel`, `boolean`, `solidify`, `array`, `inset`, `shade_smooth` (sharp edges by angle), `join` (slots kept), `bounds`. |
| `lib/uv`        | `box_project` (UV0 in real meters; a `tiles` map divides a slot by its cell, the shells' tile grids), `lightmap_unwrap` (UV1 `Lightmap`, packed, checked inside 0..1), `ensure` (both, idempotent; `export_prop` calls it without `tiles`).                                 |
| `lib/materials` | `get`/`assign`/`assign_where` by `MaterialId`; the family is checked against section 4 and gets the grey-box placeholder color for stills. The GLB carries no textures.                                                                                                     |
| `lib/export`    | `export_prop`: the GLB + sidecar step above.                                                                                                                                                                                                                                |
| `lib/render`    | `studio` (neutral lights and a floor) and `still` from a `MapDef` camera or the `prop` three-quarter view, 75° vertical FOV like the game.                                                                                                                                  |
| `lib/prop`      | `run`: the driver and its flags (`--out`, `--mapdef`, `--still`, `--greybox`, `--no-export`, `--samples`).                                                                                                                                                                  |

Rules a prop script keeps:

1. **Walkable surfaces sit on the brushes within 5 mm real (0.2 m game).** Tops, rims, floors
   and ramps the sim lets a pawn stand on are modelled at exactly the brush height and extent;
   bevels on those edges stay at 4 mm or under (`_appliance.EDGE`). Edges nobody stands on can
   be rounder. Detail that would break a walkable plane (a raised control panel on a flat top,
   a drum rib on the drum floor) moves somewhere else or sinks into a recess.
2. **One object per named part.** Object names become GLB node names and sidecar keys, so the
   test can ask for `top`, `drumFloor` or `door` by name. Keep the walkable pieces as their own
   parts (the washer's `top`, `tub`, `water`, `lid`, `console`; the dryer's `top`, `drumFloor`,
   `drumBack`, `door`) and put decoration in others.
3. **Materials by `MaterialId` only** (section 4); a prop may add variants (`steel-tub`,
   `glass-window`, `plastic-knob`) as long as the family exists. Nothing is textured in Blender.
4. **Stay in budget:** 30 k triangles after meshopt per prop (60 k for baskets, hoses, lines).
   The washer is 5.4 k, the dryer 8.3 k.
5. **Check it three ways** before the PR: the sidecar test, a still next to its grey box, and the
   Three.js preview (which also proves `uv1` and the slot names survive the exporter).

The sidecar (`<prop>.bounds.json`) is game meters, Y-up, placed in the map:

```json
{
  "prop": "washer", "map": "laundry-room", "scale": 40,
  "placement": { "x": 20, "y": 0, "z": -32 },
  "bounds": { "min": {...}, "max": {...} },
  "parts": { "top": { "min": { "x": 8, "y": 32.8, "z": -44 }, "max": { "x": 32, "y": 34, "z": -20 } }, ... },
  "materials": ["enamel-lid", "enamel-washer", ...],
  "triangles": 5398, "glbBytes": 131652
}
```

The washer, before (the `enamel-washer` and `enamel-lid` brushes) and after, from the same
`prop` camera:

| Before                                                                   | After                                                         |
| ------------------------------------------------------------------------ | ------------------------------------------------------------- |
| ![washer grey box](../tools/art/blender/renders/washer-prop-greybox.jpg) | ![washer model](../tools/art/blender/renders/washer-prop.jpg) |

And the dryer (`dryer-prop-greybox.jpg`, `dryer-prop.jpg` in the same folder); both machines on
the grey box in Three.js from the `machines` camera: `three-machines.jpg`.

Decisions the two machines made, for the next prop author:

- The washer's control console is the bottom 0.1 m of the lid brush strip and the lid stands on
  it: the brush says the back strip is solid from the top to 0.5 m above it, and a console in
  front of the lid would have risen out of the walkable top. Knobs sit in a recess so they stay
  within a millimetre of the console face.
- The dryer is a front-loader with its controls on the front face, so its top is the flat
  platform the brushes promise (spawn, pickup and jump pad live there). The drum is a
  rounded-rectangle tunnel: the sim room is a box with a flat floor, and ribs and baffles keep
  off the floor. The open door is a slab whose top face is the ramp brush plane, clipped at the
  floor and at the cabinet face.
- Both cabinets float 1 cm on feet, as real ones do; the brushes are solid to the floor, which
  nobody can tell from a 0.4 m gap under a 34 m tower.
- Rear hoses and cords run to the wall 0.15 m behind the machines (`_appliance.WALL_GAP`); they
  are render-only and cross the hose-tunnel slot high above the ribs.

## 12. The material pattern (P65)

`src/render/materials/` turns a `MaterialId` into a PBR material with the macro + detail
layering of DESIGN §8.3. Every later material, map and prop goes through it; nothing textures
anything by hand. The grey-box `MaterialLibrary` (`src/render/scene/materials.ts`) stays as the
no-art fallback. The bench is the `materials` hub demo (`/demos/materials.html`).

```
MaterialId ─▶ resolveMaterialDef(id, { index, ref, scale }) ─▶ MaterialDef
                 exact id (MATERIAL_OVERRIDES) ▸ family (FAMILY_PHYSICS) ▸ placeholder
                 texture set: manifest ref ▸ MATERIAL_SETS[id] ▸ index.families[family]
                 tiling: uvTile × 40 ▸ ref ▸ tileMeters × 40; UV0 is per real meter (rule 1)
MaterialDef + textures ─▶ createPbrMaterial ─▶ MeshStandardMaterial | MeshPhysicalMaterial
                 + attachDetailLayer (onBeforeCompile: detail normal/roughness, range remap)
ArtMaterialLibrary.get(id)  sync: placeholder look now, KTX2 patched in when loaded
ArtMaterialLibrary.load(id) / ready()   await the textures (never rejects)
```

| Module                  | What it holds                                                                                                                                                                                                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `materialDef.ts`        | `MaterialDef`: set, tiling (game meters per repeat), roughness and metalness **ranges**, clearcoat, sheen, transmission, ior, thickness, detail set, detail tiling, detail strength, tint. `FAMILY_PHYSICS` per family, `MATERIAL_OVERRIDES` per id, `resolveMaterialDef`. |
| `detailShader.ts`       | The `onBeforeCompile` extension: replaces four named chunks by string (`DETAIL_HOOK_CHUNKS`), adds a second tiling normal + roughness layer faded from 5 m to 60 m (`DETAIL_FADE`), remaps ORM G and B into the ranges, unpacks two-channel normals.                       |
| `createPbrMaterial.ts`  | `createPbrMaterial(def, textures)`, `applyPbrTextures` (macro set all-or-nothing), `pbrDetailLayer`.                                                                                                                                                                       |
| `ktx2.ts`               | `Ktx2TextureSource`: `KTX2Loader` with the transcoder at `/basis/` (`public/basis/`), repeat wrap, anisotropy, sRGB for albedo only, `--normal_mode` detection from the KTX2 metadata; `TextureSource` is the seam the tests fake.                                         |
| `textureIndex.ts`       | Parser for `public/maps/shared/textures/index.json` (sets, families, detail maps) and `fetchTextureIndex`, which answers `null` on failure.                                                                                                                                |
| `procedural.ts`         | The fallback's noise detail normal and a neutral roughness texel, both `DataTexture`s.                                                                                                                                                                                     |
| `artMaterialLibrary.ts` | Cache per id and per file, fallback on any missing or failed texture, `setDetailEnabled`, `dispose` releases every material and texture.                                                                                                                                   |

**Rules the pattern keeps**

1. **UV0 is one unit per real meter** (section 3, P169), `MapDef.scale` game meters: what
   the Blender export writes, so the bundles need no re-bake. The vertex hook multiplies the
   macro maps' UVs (albedo, normal, ORM; never the lightmap's UV1) by `macroRepeats` =
   `scale / tiling`, with `tiling = tileMeters × MapDef.scale` (a 0.6 m set is 24 m, 1.67
   repeats a unit). The detail layer samples `UV0 × detailRepeats` = `UV0 × scale /
detailTiling`, so both tilings are true game meters of surface (a 4 m detail repeat is
   10 cm real). Textures keep `repeat = 1`; a bench or geometry builder scales its UVs to
   `size / uvGameMeters(def)`. A slot whose geometry writes UV0 in macro repeats says so with
   `uvTile` (real meters a unit, which is also its repeat): the laundry's 12-inch vinyl
   (0.3048) and the kitchen's 0.5 m tiles, whose shells line the set's grout up with the
   modelled seams, and `emissive-screen`, whose UV0 `fitScreenUv` spans once per face.
   `tests/art/uv-density.test.ts` measures every slot of the committed `scene.glb` files
   (area-weighted median of `sqrt(world area / UV area)`): 40 to 52.6 for a box projection,
   the declared density for the tile grids and the duvet (2.5 m a unit, `bed.py`
   `PRINT_TILE`, a print 2.5× the sheet's), and a short list of curves, cords and blobs that
   keep their own unwrap.
   **Before P169** the shader read UV0 as macro repeats, so every set repeated once per
   real meter whatever its `tileMeters` (Wood099 stretched 1.67×, Fabric087 3.3×), and a
   detail repeat was `detailTiling / tileMeters` game meters. P169 made the export's
   convention official instead of re-exporting, and restated every `detailTiling` (rows and
   manifests) as that old on-screen size, so only the macro scale moved: wood grain, fabric
   checks and carpet pile are now at their scan's real size.
2. **Ranges, not factors.** The ORM green channel maps into `[roughness.min, roughness.max]`
   and blue into the metalness range, so one photo set serves a dull bracket and a polished
   iron sole with two rows of numbers. Without textures the material sits at the middle of
   its ranges.
3. **Only named chunks are replaced**: `normalmap_pars_fragment`, `roughnessmap_fragment`,
   `metalnessmap_fragment`, `normal_fragment_maps`, each `#include <...>` swapped for the
   original chunk text plus ours. `materials.test.ts` checks the chunks and the exact lines we
   edit still exist, so a three.js upgrade fails a test instead of silently dropping the layer.
4. **Normals are two-channel.** P64 packs every normal map with `toktx --normal_mode`
   (RGB = X, A = Y). The KTX2 source flags such textures (`userData.packedNormal`, read from the
   file's `KTXwriterScParams`) and the shader rebuilds Z per texture, so a plain RGB map (the
   noise fallback, or a future UASTC pack without the flag) still reads correctly. Read a
   packed map as RGB and you get the hard, blocky light/dark pattern the first bench shots had.
5. **Never black.** A missing index, set or file leaves the placeholder colour (the grey-box
   palette) plus the noise detail, logs one `console.warn` line per material and no error, so
   the preview smoke check stays green and the map plays.
6. **Physical model by family** (section 4): clearcoat for `enamel` and `porcelain`, sheen for
   `fabric` (a little for `plastic`); `MeshPhysicalMaterial` only when one of those is
   non-zero, `MeshStandardMaterial` otherwise. `glass` and `water` are alpha-blended
   (`opacity` 0.25 and 0.6, `transparent`, no depth writes) and keep their low roughness and
   environment reflection; the bulb's globe (`glass-bulb`) is opaque so its glow is not blended
   away. **No transmission** (P86): one visible transmissive material makes three.js draw every
   opaque object again into a transmission target each frame, which doubled the laundry room's
   draw calls and triangles. In a lightmapped room nothing behind the glass changes, and side by
   side the window, the washer and dryer displays and the tub water look the same without it;
   the tub loses only its refraction. `MaterialPhysics.transmission` stays for a future surface
   that needs it, and costs that second pass.
7. **Variants by recolor, not by new scans.** `tintMode: 'recolor'` replaces the albedo with its
   luminance × `tintGain` × `tint`, keeping the scan's wear and weave: appliance white from the
   red `PaintedMetal004`, a blue shirt and a tan basket from `Fabric087` (a white weave with a
   green check), a cream towel from the blue loop pile `Fabric020`,
   product colours on the grey `Plastic010` bottles, galvanised grey on the near-black
   `Metal027` (gains of 12–16 for those). `multiply` (the default) multiplies the colour in.
   A family may also borrow another family's detail maps (`detailFamily`): `floor` and `tile`
   use `detail/porcelain`, because their own P64 detail maps are high-passed grout grids.
   **Keep the gain under the clip**: the shader clamps `luminance × tintGain × tint` to 1, so a
   gain that lifts most texels past 1 flattens the scan to the bare tint, which reads as a flat,
   burnt-out surface under the bulb (P90: Fabric087's mean luminance is 0.45, and the towel's
   gain of 3.2 clipped all of it). Aim the scan's 95th percentile luminance × gain below 1.
   The exception is a surface that should be flat: appliance enamel (P91) clips on purpose.
   `PaintedMetal004`'s paint sits at 0.21 and its chips at 0.45 to 0.57. At gain 4 the chips
   showed as grey smears across the cabinets, so gain 6 lifts the 1st percentile past the clip.
   Every texel becomes the cool white tint `0xf4f6fa`, and only the scan's normal map keeps a
   trace of wear. Discrete wear (fingerprints at the lid, its lip and the dryer front) comes
   from the P74 decals, not the scan.
8. **A per-id set** (`MATERIAL_SETS`, P90) when one id needs a different scan from its family:
   `fabric-towel` draws `fabric-020` (ambientCG Fabric020, terry loops, `tileMeters` 0.15, so a
   loop column is about 1.5 mm real and 6 cm in game) with its own `detail/towel` pair, while
   the other fabrics keep `fabric-087` and its procedural `detail/fabric` weave. The packer
   writes the extra pair from a `sources.json` entry's `detail` name (a set with no
   `families`). The map manifest's reference still wins; the table serves the bench.
9. **A detail pair has to read at 0.5 m** (P163). The P64 high pass of a smooth scan's
   normal map is a few levels of 255 at the default gain (normal xy RMS 0.021 for Wood099,
   0.017 for WoodFloor064), which ETC1S flattens: the bedroom's pine and laminate showed the
   macro blur with the detail on or off, and no `detailStrength` brings back what the encoder
   dropped (strength 4 shows block noise, not grain). Measure the pair (aim for an RMS of 0.2
   to 0.4, as `detail/wall` 0.43 and `detail/carpet` 0.66 are) and, when it is flat, pack an
   extra pair with a higher gain: `detail` plus `detailGain` / `detailRoughGain` in
   `sources.json` apply to that pair only, so the family pair other maps draw stays byte
   for byte. `detail/pine` (Wood099 at gain 36, RMS 0.30) serves the bedroom's own wood ids
   through `detailFamily: 'pine'`; `detail/melamine` (WoodFloor064 at gain 40, RMS 0.29) is
   the `laminate` family's `detailFamily`. The map manifest carries each id's detail set and
   tiling and wins over the rows, so re-derive its `materials` refs (the P75 packer's
   `materialsFor`) after changing a row; `materials.test.ts` checks the laundry and bedroom
   manifests against the rows.
   P163 sized these pairs with the pre-P169 factor (`detailTiling × 40 / tiling`); since
   P169 the rows carry the result directly (pine 3.33 m, 8 cm real; bedding 2 m).
   **A pile scan with near-black gaps** (Carpet012: p5 0.004, p95 0.15 linear luminance)
   reads as blotches whatever the gain, because `recolor` keeps the luminance ratio and the
   clamp only cuts the top. `albedoContrast` in `sources.json` compresses the luminance
   around its mean at pack time (`L' = mean^(1-k) L^k`; 0.6 for Carpet012: p5 0.012, p95
   0.10, p99 0.125), and the gain rises until p99 × gain × the tint's largest channel nears
   1 (`carpet-floor` 10: 0.78; mean albedo about 0.15, it was 0.085).

**Adding a material**

- A new id of an existing family (`plastic-cap`, `metal-exhaust`) needs nothing: it resolves to
  the family row and the family's set. Add a row to `MATERIAL_OVERRIDES` only when its look
  differs (the washer lid is glossier than the cabinet).
- A new texture set: add it to `tools/art/sources.json`, run the P64 packer, and point the
  map's manifest `materials[id].set` at it (or make it the family default in the index).
- A new family is a contracts change (section 4): `MATERIAL_FAMILIES`, the placeholder
  colours, `FAMILY_PHYSICS`, the index and this handbook, in one Fable packet.
- A colour variant of an existing set (`fabric-apron`, `plastic-softener`): a row in
  `MATERIAL_OVERRIDES` with `tint`, `tintMode: 'recolor'` and a `tintGain` that brings the
  scan's luminance to the colour's brightness (check the sphere on the bench against its plane).
- Check it on the bench: `?camera=macro&material=<id>` at 0.5 m with `DETAIL` on and off, the
  `gallery` camera at 5 m, and `node src/demos/materials/capture.ts` for the screenshot set
  (`src/demos/materials/screenshots/`, with `report.json`), which also fails if any material's
  compiled shader lacks the hooks or fell back to the placeholder.

**How P72 uses it.** `new ArtMaterialLibrary({ textures: new Ktx2TextureSource(renderer),
index: await fetchTextureIndex(), scale: map.scale, refs: manifest.materials })`, then
`library.get(slotName)` per GLB material slot, `lightMap` and `envMap` added by the loader,
`await library.ready()` before `data-ready`. The library is the owner: `dispose()` on map unload.

## 13. The room pattern (P69)

A room is two scripts under `tools/art/blender/rooms/` and the light units in
`tools/art/blender/lib/lighting.py`. The laundry room is the first instance; an M6 map copies
`laundry_shell.py` and `laundry_scene.py`, renames the constants and keeps the rules below. The
Kid's Bedroom (P104, "The Kid's Bedroom" at the end of this section) is the second, and the
builders every shell shares live in `lib/shell.py` since then.

```
tools/art/blender/run.sh rooms/laundry_shell.py          # public/maps/laundry/room/shell.glb + shell.bounds.json
tools/art/blender/run.sh rooms/laundry_scene.py          # .cache/laundry-scene.blend, six stills in docs/art/laundry/
tools/art/blender/run.sh rooms/laundry_scene.py --no-stills            # assemble and save only (seconds)
tools/art/blender/run.sh rooms/laundry_scene.py --cameras shelf --samples 16 --size 480x270   # a quick look
npx vitest run tests/art/room.test.ts                    # shell slabs vs the shell brushes, slots, budget
```

(P70 owns `package.json` and adds the `art:room` / `art:scene` aliases of section 2.)

**The shell** (`laundry_shell.py`) is a prop script in every respect of section 11, run with
`origin=(0, 0, 0)` and `out="public/maps/laundry/room"`: the brush group is the six `shell`
brushes and the parts are the slabs those brushes are, so the sidecar can be checked against
them. Rules it keeps, on top of section 11:

1. **The room-side faces are the brush planes.** Floor top at y 0, wall faces at x ±60 and
   z ±50, ceiling at 96, every slab as thick as its brush (1 m game, 25 mm real), read from the
   MapDef with `brushes.local_bounds`, never typed in. `tests/art/room.test.ts` holds each slab
   part (`floor`, `wallBack`, `wallFront`, `wallLeft`, `wallRight`, `ceiling`) to its brush within
   0.2 m and the union of the six to the union of the brushes.
2. **Fixtures sit where the MapDef puts them.** The bulb globe is centred on the `point` light
   (game (0, 90, 0)); the window slit is cut through the wall the `directional` light's
   direction enters by (it travels +z, so the back wall), above the shelf brush; the door jamb
   lines the `wood-door` brush; the vent duct runs through the wall behind the `metal-vent`
   brush. The test checks all four, so a map edit that moves a light or the door fails here.
3. **Render-only trim stays thin.** Collision is the brush plane, so anything proud of a wall
   (baseboard, outlet plates, the window stool) is a few millimetres real and nothing a pawn
   stands on. Pockets (door jamb, window, hookup box, gang boxes) are cut into the slab and
   never through it except the window and the vent, and the vent is capped outside so no
   daylight leaks.
4. **One object per named part, by `MaterialId`.** The per-wall ids of the grey box
   (`wall-back` ... `ceiling-drywall`) name the drywall so the material library serves both; the
   floor adds `floor-vinyl` and `floor-grout` (12-inch tiles centred on the room, so UV0 maps
   one tile per cell), trim is `wood-trim` (P68's casing id), new ids follow section 4.
5. **Budget: 40 k triangles after meshopt.** The laundry shell is 11.4 k: 90 chamfered tiles
   are 4 k, the rest is fixtures. Imperfections are geometry only where a tiny player would see
   relief (tape seams 0.5 mm proud, nail pops, a mop scuff groove above the baseboard);
   colour wear is P74's decals.

**The assembly** (`laundry_scene.py`) builds the whole room in one Blender scene, in real meters,
and never fails on a missing file:

- The shell and every prop GLB under `public/maps/laundry/props/` are imported under an empty
  scaled by 1/40 at the sidecar's `placement`, and their slots are re-pointed at
  `lib/materials` so the stills use one placeholder palette. Blender's importer has no meshopt
  decoder, so `lib/glb-decode.ts` (gltf-transform + three's decoder) first writes plain copies
  under `.cache/glb-plain/`, only for files newer than their copy.
- A prop whose GLB is missing is stood in by its brush boxes: `PROPS` maps each prop to the
  brush materials (and `where` filter) its script selects, mirrored from `props/*.py`. Every
  brush no prop covers is drawn as a box too (today the three P51 catch ledges), so the scene
  is complete whatever has merged. The record (`.cache/laundry-scene.json`) says which.
- `MapDef.lights` become Cycles lights in real units; `cameras` become `cam:<name>` objects.
  The `.blend` is saved before any render, so P70 can open it headless.

**Light units** (`lib/lighting.py`): Cycles' white is 683 lm per radiant watt, so

| Real quantity                   | Cycles                                                                                 | Helper                       |
| ------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------- |
| Bulb of _L_ lumens              | point light power _L_ / 683 W, radius = globe                                          | `point_watts`, `point_light` |
| Sun of _E_ lux                  | sun strength _E_ / 683 W/m², 0.53° disc                                                | `sun_strength`, `sun_light`  |
| Sky fill of _E_ lux at a window | area light of _E_ / 683 × area W in the opening                                        | `area_watts`, `area_light`   |
| Colour temperature              | `kelvinToRgb` (`src/render/scene/materials.ts`) made linear, normalised to luminance 1 | `kelvin_rgb`                 |

The laundry rig: the bulb is a 100 W-equivalent 1600 lm 2700 K A19 (30 mm globe radius, so its
shadow edge is hard but not razor), the daylight is a 5500 K sun of 1500 lx along the MapDef
direction through the slit, with a 6500 K fill of 700 lx at the window plane and a camera-only
sky card behind the glass; the world is near black. A real noon sun is ten stops over a bare
bulb and prints as white, so the sun is a low winter sun through a dusty basement slit: both
sources read in one exposure, which is the design's point. A third, diegetic practical is the
dryer's own drum lamp (80 lm 2700 K at the top of the door opening, `DRUM_LAMP`): neither room
source reaches the drum (the bulb enters the opening at 75°, the sun travels away from it) and
the Super Shield room has to read; it is static, so the bake carries it whole. The grey box's
`ambient` entry is not a light here; the bake carries the indirect light. In the scene the bulb globe glows for the
camera only (an emission material, invisible to diffuse, glossy and shadow rays) and glass
casts no shadow, so the sun and the point light pass through the window and the globe.

**Exposure.** Stills and bakes render in the Standard view transform with no look (Filmic and
AgX off): the game applies three.js' ACES filmic with the manifest's `exposure`, a linear gain,
and Blender's exposure is in stops, so `exposure = 2 ** stops`. The scene script renders each
camera to a linear EXR, picks the stops that put the pooled median luminance of the room
cameras (`overview`, `machines`, `table`, `sink`) at middle grey (`auto_stops`, quarter-stop
steps; `--exposure` overrides), then tonemaps every EXR through `aces_tonemap`, a line-for-line
port of `ACESFilmicToneMapping`, so a reference still is what the game will show at that
exposure. The laundry room needs **exposure 19.03** (+4.25 stops); P70 writes it into
`art.json` and bakes at the same stops.

**Reference stills.** `docs/art/laundry/<camera>.jpg`, 960 × 540, 128 samples, OpenImageDenoise,
one per `LAUNDRY_ROOM.cameras` entry, indexed in `docs/art/laundry/README.md` with the light
list and per-still times. The design's two light sources are the check: the bulb's hard shadow
(the machines on the floor, the towel on the washer), the cool slit of daylight on the shelf
and the back wall, and readable detail inside the dryer drum (lit by the bulb through the open
door and by bounce). Headless here: assembly 1 s, the six stills 11.6 min on four
cores.

Decisions the laundry room made, for the next room author:

- The bulb is a porcelain keyless lampholder with a pull chain, not a pendant: the MapDef light
  is 15 cm under the ceiling, which is exactly a surface-mounted holder plus an A19.
- The baseboard is 9 mm proud of the collision wall (0.36 m game) rather than recessed: a wall
  face set back from the brush plane would move every shot and decal off the surface, and a
  pawn's feet inside a skirting board are invisible at speed.
- The window is 1.2 × 0.35 m with its sill 8 cm above the shelf (1.88 m): with the MapDef's
  34° ray, a sill any higher throws the sun past the shelf's front edge onto the table; this
  low, the band rakes the shelf front and the bottles cast long shadows across it.
- The hose tunnel reads only by its ends and the upper rib gaps at the map exposure: the shelf
  and the machine tops shade the slot, which is what the bake will give too. The `hose` camera
  looks downhill at its darkest stretch; a tunnel practical is a P70 / P76 call, not made here.
- The duplex outlet is under P66's washer plug; the 240 V receptacle is left of the vent plate,
  because P66's dryer plug lands on P68's plate (the dryer cord's x should move; noted on the
  dryer script).
- The washer box is one recessed plastic box with hot and cold bibbs under a single shut-off
  lever, its standpipe elbowing out of the wall: the gap behind the machines is the hose
  tunnel, so nothing plumbed can stand on that floor.

### The Kid's Bedroom (P104)

The second room, built on the pattern above; what it shares with every room after it moved
into `tools/art/blender/lib/shell.py` (`span`, `sphere`, `rotated`, `tape_seams`, `nail_pops`,
`scuff`, `baseboard`, `plate` and `plate_pocket` on any wall, and `Room`, which reads the slab
dimensions off the floor, wall and ceiling brushes by position, so four walls under one id
(`wall-paint`) work like the laundry's named ones).

```
npm run art:room -- bedroom            # public/maps/bedroom/room/shell.glb + shell.bounds.json (7 510 triangles)
npm run art:scene -- bedroom           # .cache/bedroom-scene.blend, nine stills in docs/art/bedroom/
npm run art:scene -- bedroom --no-stills
npm run art:scene -- bedroom --cameras bed,bars --samples 24 --size 480x270 --stills .cache/preview
npx vitest run tests/art/bedroom-room.test.ts
```

**The shell** (`bedroom_shell.py`) stands for the slab brushes (`carpet-floor` ×4, `metal-duct`,
`ceiling-drywall`, `wall-paint` ×4) and the openings and fixtures cut into them (`glass-window`,
`wood-door`, `metal-register`): one carpet slab with the register's opening cut out, the
galvanised duct boot below it down to the kill volume's floor, the three-bar grille flush with
the carpet (the slots between the bars are the trap), four walls with seams, pops and a toy-car
scuff (P167: the tape seams, on the walls and the ceiling, are `lib/shell.py`'s `feather_bands`, a
0.5 mm tent raised out of the slab's own face and feathered over the band's 25 cm, so the
unwrap keeps wall and seams one lightmap chart; separate proud boxes baked as panels with
dark outlines), the baseboard stopped at the door casing, the ceiling with a semi-flush paper-drum
fixture (canopy, stem, socket, a 35 cm paper drum closed by a paper diffuser, the A19 globe
centred on the MapDef light) and a smoke detector, the window (vinyl frame, single-hung sashes
with a meeting rail, 3 mm glass in the wall's middle, stool and apron) with inside-mount 2-inch
faux-wood venetian blinds, two outlets and the switch (the night-light's receptacle is part of
P103's prop, so the shell leaves the `emissive-nightlight` brush alone), and the door (a 35 mm two-panel slab in a blind pocket, casing,
lever, hinges). New ids: `paper-shade`, `plastic-blind`, `plastic-detector`, `metal-hardware`,
`metal-fixture`, `plastic-window`, `plastic-outlet`, `wood-trim`, `glass-bulb`.
`tests/art/bedroom-room.test.ts` holds the slabs to their brushes within 0.2 m, the grille to
the bars, the fixture and bulb to the ceiling light, the window, blinds and door to their
brushes on the wall the sun enters by, and the night-light's brush clear of shell parts.

**The assembly** (`bedroom_scene.py`) is the laundry's with three additions. `PROPS` names the
P102 and P103 props (`bed`, `toy_chest`, `bookshelf`, `desk`, `chair`, `train`, `pads`,
`night_light`) with the brush selections their issues describe, and five **pseudo-props** for
brushes no prop packet names (`dust_bunnies`, `rug`, `moving_box`, `backpack`, `floor_book`):
each stays a brush stand-in until a GLB of that name lands under `props/`, or until the prop
`FOLDED_INTO` says models it is there (P102's bed carries the dust bunnies, its bookshelf the
book on the floor; P103's desk the moving box, its chair the backpack), because a loaded prop GLB marks its whole brush group covered and an
unlisted brush would otherwise vanish instead of showing as a box. The two `jumpPads` and the three train cars are not brushes: they
are drawn as boxes too (`PAD_MATERIALS`; `mover_rest_brush` puts each car `phase` of the way
round its loop, as `MoverSystem` does at tick 0) until `pads.glb` and `train.glb` exist.
`EXTRA_LOOKS` adds three documented views the six cameras do not give (`nightlight`,
`underbed`, `bars`), rendered in a full run and listed in the README as extras; `--look` and
`--look-name` add one more for debugging (write `--look=-40,6,40:-70,12,30`: argparse reads a
bare leading minus as a flag).

**The rig** (`lights()`, `dress_for_cycles()`), a kid's room at dusk with the light on:

| Source                 | Cycles                                                                                                                    | Why                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ceiling fixture        | `Bulb`, 2700 K, 1100 lm, radius 0.10 m inside the paper drum                                                              | A 75 W-equivalent; the drum eats about a stop, so the room sits where a bare 60 W would put it. The drum is the emitter the room sees, so the light's radius is nearly the drum's: soft shadows |
| Paper shade            | `paper-shade` rewired in place: diffuse + translucent for camera and bounce rays, 60 % transparent (warm) for shadow rays | The lampshade cheat: a path-traced translucent drum needs thousands of samples; the slot name is unchanged so the bake exports the same material                                                |
| Sun through the blinds | `Daylight`, 5500 K (the MapDef's), 700 lx along the MapDef direction (33.8° up since P160)                                | About two stops over the fixture's floor light, so the bars print bright and the room still reads at one exposure; a real sun would be seven stops over                                         |
| Dusk sky               | `SkyFill` area light in the opening, 8000 K, 120 lx; `SkyCard` 1.2 W/m²/sr camera-only                                    | The window is seen between slats; a brighter card clips to a white stripe pattern                                                                                                               |
| Night-light            | `NightLight`, 2200 K, 20 lm, radius 12 mm at the MapDef position                                                          | A 1.5 W plug-in LED; 10 lm would not pool in a room lit by the fixture                                                                                                                          |
| Laptop screen          | `LaptopScreen`, 6500 K, 40 lm, radius 30 mm at the MapDef position                                                        | A 13-inch screen at full brightness; the `emissive-screen` slot glows on top                                                                                                                    |

The blinds are 50 mm slats at a 43 mm pitch tilted 18° with the outer edge up: with P104's sun
37.7° up, a slat shadows `50 · sin(37.7° − 18°) / (43 · cos 37.7°)` of each pitch, about one
half, so the carpet gets bars of light and shade of about equal width (2 game m each). The
scene record and the README carry the **sun footprint**. P104's direction (−0.2, −0.6, 0.75)
put the bars between the toy chest and the rug with one corner ray on the bed plateau. **P160
swung it to (−0.5, −0.55, 0.65)**, 33.8° up: the corner rays now land on the carpet at game
(x, z) (−46.7, −17.5), (−6.7, −17.5), (−43.1, 29.8) and on the left wall at (−70, 13.3, 14.1),
the top-left one crosses the bed plateau at (−63.1, 22, 3.8), and 35 % of a 24 × 24 grid of rays
through the opening lands on the plateau, so the bars rake the duvet and then the carpet past the
bed's foot. At 33.8° a slat shadows `50 · sin(15.8°) / (43 · cos 33.8°)`, about 0.38 of each
pitch: the light bars are a little wider than the dark. The duvet ramp gets no direct sun: it
falls away from the window at 35° and the plateau's foot shades it. The routes are untouched
(the direction is render-only), and `tests/art/bedroom-room.test.ts` still holds
`direction.z > 0` (in through the back wall).

**Exposure.** Metered on `overview`, `bed`, `chest`, `bookshelf` and `desk` (`train` is a
floor-level close view): **32.0** (+5.00 stops), the row `bedroom` of `EXPOSURE` in
`bake/common.py`. Headless here: assembly 0.7 s, the six camera stills 9.3 min
and the three extras 3.6 min on four cores at 128 samples.

**Which light stays real-time.** The rule of section 8 holds (one real-time shadow light per
map), but the Kid's Bedroom swaps the roles: **the sun through the blinds is the real-time
shadow light; the fixture, the night-light and the laptop bake whole.** A paper drum throws soft
light that a shadow map would misrepresent as a hard-edged point, while the blinds' bars are
hard, directional, high-contrast, exactly what a shadow map does well, and the design wants them
to move (§7.5). The bake therefore carries the sun's indirect term (bounce off the carpet and
the bed) and the sky fill, and every other light's direct and indirect terms; the direct sun is
the real-time `DirectionalLight`, its shadow camera fitted to the footprint above, drifting ±1°
about the MapDef direction with a 4 minute period (about ±2.4 game m at the far end of the
patch; the static bounce is invisible at that amplitude). Since P160 the MapDef says so: the
fixture has `castShadow: false`, the sun `castShadow: true`, and the renderer and the bake both
follow the first `castShadow` light (section 8). The fixture keeps its Cycles shadows: the flag
picks the real-time light, not whether a light occludes in the bake.

Decisions the Kid's Bedroom made, for the next room author:

- The fixture is a semi-flush drum, not a pendant or a bare holder: the MapDef light is 15 cm
  under the ceiling, which is a drum shade's centre; the globe sits inside it and glows for the
  camera only, as the laundry's does.
- Shadow rays see the paper 60 % through. Without the cheat the drum's light is all indirect and
  128 samples leave the room grainy; with it the bake and the stills agree to a sample count.
- The door slab sits in a blind pocket 22.5 mm into the 25 mm wall, its room face on the brush
  (12.5 mm proud of the wall plane, 3.5 mm behind the casing). A pocket through the wall would
  need a cap outside like the laundry's vent hood.
- The register grille is in the shell: the duct is a shell brush, and the grille's flange laps
  the carpet 12 mm, so the test holds the bars (not the flange) to the brushes.
- Seam boxes never share a volume: a vertical tape band is two boxes stopped at the horizontal
  one, and every band and pop sinks 0.3 mm into the slab. Two coincident boxes rendered as a
  black square at each crossing.
- The sky is a dusk sky at 8000 K and the fill is weak (120 lx): the window is mostly blinds and
  the bars are the daylight the room gets; a bright fill flattens them.
- Brushes no prop packet names get pseudo-props in `PROPS` instead of relying on the uncovered
  list, so they survive the day the real props load.

### The Kitchen (P113)

The third room, built on the pattern above with the `lib/shell.py` builders. It is the design's
material showcase (§7.8): hard, bright and reflective, lit in the afternoon with the lights on.

```
npm run art:room -- kitchen            # public/maps/kitchen/room/shell.glb + shell.bounds.json (10 810 triangles)
npm run art:scene -- kitchen           # .cache/kitchen-scene.blend, nine stills in docs/art/kitchen/
npm run art:scene -- kitchen --no-stills
npm run art:scene -- kitchen --cameras sink,burners --samples 24 --size 480x270 --stills .cache/preview
npx vitest run tests/art/kitchen-room.test.ts
```

**The shell** (`kitchen_shell.py`) stands for the slab brushes (`tile-floor` ×56, `tile-grout`,
`ceiling-drywall`, `wall-paint` ×4) and the openings and fixtures cut into them (`glass-window`,
`wood-door`, `stone-sill`): a grout bed the size of its brush with one chamfered 0.5 m tile per
`tile-floor` brush on it (the tile tops at 0, the grout lines 7.5 mm real deep between them: the
trap the sim defines), four walls with seams, pops and a mop scuff, the baseboard stopped at the
door casing, the ceiling with a flush-mount fixture (a steel canopy and trim ring, an elliptical
frosted dome 34 cm across and 16 cm deep in `emissive-dome`, the glass over the light, and two
A15 bulbs whose globes are centred on the `MapDef` ceiling light) and a smoke detector, the
window over the sink (vinyl frame, single-hung sashes, 3 mm glass in the wall's middle, no blinds:
the daylight across the sink is the design's key light) with the granite sill on the `stone-sill`
brush under it, the door (a 35 mm two-panel slab in a blind pocket, casing, lever, hinges), the
switch inside the door and three duplex outlets on the free wall stretches. The tile backsplash,
the backsplash outlets and the upper cabinets are P110's `cabinets` prop, so the shell leaves the
`tile-backsplash` and `wood-cabinet` brushes alone and `tests/art/kitchen-room.test.ts` checks
that nothing of the shell but the slabs stands on them. New ids: `emissive-dome`,
`plastic-detector`, `metal-hardware`, `metal-fixture`, `plastic-window`, `plastic-outlet`,
`wood-trim`, `glass-bulb`. The test holds the slabs to their brushes within 0.2 m (the tiles'
union to the 56 tile brushes), the dome and bulbs to the ceiling light, the window to its brush
on the wall the sun enters by, the sill to its brush and the door to its brush.

**The assembly** (`kitchen_scene.py`) is the bedroom's with the kitchen's `PROPS`: the seven P110,
P111 and P112 props (`cabinets`, `sink`, `counter_props`, `stove`, `fridge`, `table`, `floor_props`)
with the brush selections their scripts make, and three **pseudo-props** for the brushes no merged
packet names (`spoon`, `cookbook`, `broom`, P163 (#292)), each a brush stand-in until a GLB of
that name lands or one of the names in `FOLDED_INTO` does (a combined `utensils` prop). The
jump pads need no boxes: the flour bag, the sponge and the toaster slot are brushes props model,
and the steam pad is air in the pot. `EXTRA_LOOKS` adds three documented views (`strips`,
`fridgeinside`, `burners`); `--look` adds one more. There is no detail hook yet; P114 adds it.

**The rig** (`lights()`, `dress_for_cycles()`), a kitchen in the afternoon with the lights on:

| Source               | Cycles                                                                                                                                  | Why                                                                                                                                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Daylight             | `Daylight`, 5500 K (the MapDef's), 800 lx along the MapDef direction (45.1° up) through the window over the sink                        | The key light. About five times white at the map exposure on the counter, so the granite under it prints bright with its tone left; a real afternoon sun (30 klx) would be five stops over the room |
| Daytime sky          | `SkyFill` area light in the opening, 7500 K, 300 lx; `SkyCard` 4 W/m²/sr camera-only                                                    | The window is clear glass, so the card is what the sink camera sees; it clips to white as a daytime window does                                                                                     |
| Ceiling fixture      | `Dome`, 3000 K, 2000 lm, radius 0.05 m inside the frosted dome                                                                          | Two 75 W-equivalent A15s; the dome is the emitter the room sees, so the radius covers both globes and the shadows are soft                                                                          |
| Frosted dome         | `emissive-dome` rewired in place: a lit diffuser for camera rays, plain diffuse for bounce rays, 70 % transparent to shadow rays        | The lampshade cheat of P104; the slot keeps its name so the bake exports the same material                                                                                                          |
| Under-cabinet strips | `LedStrip1..3`: area strips 12 mm wide and the length of the upper cabinet over each MapDef 4000 K point, 180 lm/m (297, 72 and 108 lm) | The MapDef gives points; the prop has channels. A strip lights the backsplash evenly where a point would hot-spot; 180 lm/m keeps the counter under them inside white                               |
| Fridge lamp          | `FridgeLamp`, 6500 K (the MapDef's), 250 lm, radius 15 mm at the MapDef position                                                        | A 25 W-equivalent appliance bulb; cold against the 3000 K room, spilling out of the ajar door                                                                                                       |
| Emissive slots       | `emissive-led`, `-hoodlight`, `-fridgelamp`, `-clock`: glow for camera rays only (`EMISSIVE_RADIANCE`), diffuse otherwise               | The placeholder emission lit the counter a second time next to the strips; the Cycles lights alone carry the light, the slots only draw                                                             |
| Hot burner coils     | `steel-burner` rewired: objects with `pass_index` 1 (the stove sidecar's `scheduled` nodes) add a deep-orange camera-only glow          | The two scheduled coils read red-orange in the stills; a real coil lights nothing. Scene-only: the bake should ignore `pass_index`                                                                  |

The scene record and the README carry the **sun footprint**: with the MapDef direction
(0.25, −0.7, 0.65) the window's lower corner rays reach the counter top at game (x, z)
(−42.4, −60.7) and (−10.4, −60.7), across the sink basin and the counter beside it, and the upper
corners pass over the counter's front edge to the floor at (−13.9, 13.6) and (18.1, 13.6): a band
of daylight across the sink and the board, and a patch on the tiles in front of the counter by
the flour bag.

**Exposure.** Metered on `overview`, `sink`, `stove`, `fridge` and `table` (`floor` is a pawn-eye
view across the tiles): **38.05** (+5.25 stops), to go in the row `kitchen` of
`EXPOSURE` in `bake/common.py` (P115). Headless here: assembly 0.4 s, the six camera
stills 6.1 min and the three extras 3.4 min on four cores at 128 samples.

**Which light stays real-time.** As in the Kid's Bedroom, **the daylight is the real-time shadow
light; the dome fixture, the strips and the fridge lamp bake whole.** The frosted dome throws soft
light a shadow map would harden; the sun through the clear window is hard, directional and lands
where the upper-level fighting is (the sink, the rack, the knife bridge, the board), so a pawn up
there casts a real shadow on the granite. The bake carries the sun's indirect term, the sky fill
and every other light whole; the direct sun is the real-time `DirectionalLight` with its shadow
camera fitted to the footprint above. It is also the map's first `castShadow` light, the rule
P160 (#284) implements; the fixture's `castShadow: true` is a grey-box flag the renderer ignores
once P160 lands. If P116 finds pawns on the floor need a shadow, the fixture goes first in
`KITCHEN.lights` and the roles swap.

**Where the environment cubemap is captured.** Stainless steel (the fridge, the sink, the hood,
the pot) and the glossy tile all stand on the back and west L; a cubemap is applied as if infinitely
far, so it should be captured near where those surfaces are seen from. Decision: **game
(−10, 48, −20)** (`bake/environment.py --center -10,48,-20`, 1.2 m up, between the sink and the
table), not the room centre: the window, the strip-lit backsplash and the fixture subtend the right
angles for the counter's metals there, and the floor tile's reflection of the ceiling is nearly
unchanged by the half-metre move. **Proposal, not made here:** a second capture inside the fridge.
A pawn in the fresh-food room sees the liner, the shelf glass and the jug reflect a warm room with a
window instead of the cold box; a manifest extension `environment.extra: [{ file, center, bounds }]`
with the renderer picking the capture whose `bounds` contain the camera would fix it for the fridge
and, later, the pot. It needs a contracts packet (`parseArtManifest`, the renderer, the pack step);
filed for the planner with P115's results.

Notes for P115 (the bake): `bake/common.py`'s `SHELL_PREFIXES` does not match the kitchen's
floor (`tile-floor`, `tile-grout`), so `room_interior` and the lightmap's shell handling need
those prefixes; the `.blend`'s `steel-burner` tree keys a glow on `pass_index`, which the bake
should leave unlit (clear the index or drop the emission); the emissive slots' camera-only glow
means the atlas gets no light from them, as intended.

Decisions the Kitchen made, for the next room author:

- The fixture is a flush dome, not a pendant: the MapDef light is 10 cm under the ceiling, which is
  the bulb line of a 16 cm dome; two bulbs centred on the light, the dome in `emissive`, the §4
  family for the glass over a light.
- The tiles are the brushes: one mesh tile per `tile-floor` brush, chamfered, over a grout bed on
  the `tile-grout` brush, so the sidecar's `tiles` part is the union of the 56 brushes and the
  grout lines are the sim's. UV0 is one tile per 0.5 m cell (`TILES`).
- The sill is stone on its own brush, flush with the frame; no wood stool or apron, and no blinds.
- The under-cabinet points are strips sized from the brushes, so a layout change moves them.
- The exposure is metered without `floor`: a camera lying on the tiles sees mostly the darkest
  surface in the room and would push every counter past white.

### The Home Theater (P121)

The fourth room, built on the pattern above with the `lib/shell.py` builders. It is the design's
dark room (§7.2): dim, lit by its screen, whose colour shifts over time.

```
npm run art:room -- theater            # public/maps/theater/room/shell.glb + shell.bounds.json (6 206 triangles)
npm run art:scene -- theater           # .cache/theater-scene.blend, nine stills in docs/art/theater/
npm run art:scene -- theater --no-stills
npm run art:scene -- theater --cameras couch,trench --samples 24 --size 480x270 --stills .cache/preview
npx vitest run tests/art/theater-room.test.ts
```

**The shell** (`theater_shell.py`) stands for the slab brushes (`carpet-floor`, `ceiling-drywall`,
`wall-paint` ×4) and the fixtures on them (`wood-door`, `metal-sconce` ×2): one carpet slab with
nothing cut into it, four walls with feathered seams, pops and a vacuum scuff behind the couch,
the baseboard stopped at the door casing, the ceiling with its joints feathered in and a smoke
detector, **no ceiling fixture** (`MapDef.lights` has none), **no window** (§7.2 lists none, the
MapDef has no `glass-window` brush and no sun, and the test asserts the absence), the door on the
right wall behind the couch (a 35 mm two-panel slab in a blind pocket, casing, lever, hinges on
the front-wall side) with the switch inside it, two duplex outlets (the gear's, low on the screen
wall past the right sub; one behind the couch), and the two sconces: each `metal-sconce` brush is
a 10 × 10 × 5 cm box 1.65 m up a side wall and its MapDef light sits 2.5 cm **in front of** the
brush, 2.5 cm under its top, so the sconce is a brushed **cube with an exposed 4 cm frosted globe**
(`glass-bulb`) centred on the light over a candelabra socket, not a shaded uplight: the globe is
what the room sees, the body fills the brush. New ids: `metal-fixture`, `plastic-detector`,
`metal-hardware`, `plastic-outlet`, `wood-trim`, `glass-bulb`. `tests/art/theater-room.test.ts`
holds the slabs to their brushes within 0.2 m, each sconce body to its brush and each globe to its
light, the door to its brush, the screen light clear of the glass by the rig's emitter radius, and
nothing of the shell but the slabs and the baseboard on a prop brush (the screen wall and the
furniture are P119's and P120's).

**The assembly** (`theater_scene.py`) is the kitchen's with the theater's `PROPS`: the five P119
and P120 props (`couch`, `coffee_table`, `screen`, `speakers`, `console`) with the brush selections
their scripts make (the couch's `fabric-throw` is the one at z > −30), a `COMBINED` entry for
P171's `soft_floor` (loaded when it lands, never a stand-in itself) and three **pseudo-props** for
its pieces (`bench_blanket`, `bean_bag`, `floor_cushions`), brush stand-ins until `soft_floor.glb`
or a GLB of their own exists (`FOLDED_INTO`). The jump pads need no boxes: the remote's buttons and
the subs' tops are prop parts. `EXTRA_LOOKS` adds three documented views (`trench`, `sconce`,
`door`); `--look` adds one more. There is no detail hook yet; P122 adds it.

**The rig** (`lights()`, `dress_for_cycles()`), a home theater at movie time:

| Source           | Cycles                                                                                                                                                                                         | Why                                                                                                                                                                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The screen       | `Screen`, a **180° spot** (`lighting.panel_light`) at the MapDef point, facing the room, 6500 K (the MapDef's), 1200 lm, emitter radius 0.2 m                                                  | An 88-inch panel at a night setting (about 250 cd/m² over 1.5 m² of glass). The by-place rule of section 8 matches a point or spot, never an area light on the glass; an omni point threw half its light back at the panel and the wall round it |
| The spot's lobe  | `spot_size` 180°, `spot_blend` 1: the mask is `smoothstep(cos θ)`, 0.79 at 45°, 0.5 at 60°; power 4 × a point's watts                                                                          | Measured here: Cycles 4.5's spot mask has no cosine of its own (blend 0 is a point inside the cone). `smoothstep(cos θ)` integrates to π sr, a point to 4π, so 4 × puts the 1200 lm into the room with a near-Lambertian falloff                 |
| The screen glass | `emissive-screen` rewired in place: camera rays see the loop's **mean colour** at **48 cd/m²** (SMPTE dark-room reference white), 45 % of it centre-weighted; every other ray sees black glass | The picture reads with tone at the dim exposure instead of clipping to a card; the `Screen` light carries the light it throws (P113's rule: emissive slots draw, the Cycles lights light)                                                        |
| Sconces          | `SconceLeft`/`Right`, 2700 K, **60 lm**, radius 0.02 m (the globe) at the MapDef points                                                                                                        | A 40 W-equivalent candelabra dimmed to a seventh: the design says the screen is the main light, and at 150 lm the side walls printed as bright as the couch                                                                                      |
| Receiver display | `ReceiverDisplay`, 5000 K, 6 lm, radius 0.01 m at the MapDef point; `emissive-display` glows for the camera                                                                                    | A VFD strip; it marks the receiver on the dark bench and lights nothing else                                                                                                                                                                     |
| Tealight         | `Tealight`, 1850 K, 12 lm, radius 4 mm at the console sidecar's `flame` part (else over the `glass-candle` brush); `emissive-flame` glows                                                      | Not in `MapDef.lights` (the kill volume is); a real flame. Static, so the bake carries it whole, like the laundry's drum lamp                                                                                                                    |
| No sun, no sky   | nothing                                                                                                                                                                                        | The room has no window                                                                                                                                                                                                                           |

**Exposure.** Metered on `overview`, `screen`, `couch`, `table` and `sub` (`bezel` is a close view
of the ledge at the ceiling) by the middle-grey rule: **+6.00 stops**, then **opened down 1.5
stops** (`DIM_STOPS`, `--dim-stops`): **22.6274** (+4.50 stops), the row `theater` of `EXPOSURE` in
`bake/common.py` (P123 adds it). The rule alone prints a beige room lit evenly, which the dim
room of the design is not; at −1.5 the median sits near 6 % grey, the 48 cd/m² screen lands at
the top of the tone curve instead of past it, and the dark side still reads: the record and the
README carry each still's exposed luminance percentiles (`luminance_percentiles`), and the `door`
view from the bench back to the door keeps its 5th percentile over 0.03 exposed (sRGB 0.17), the
`couch` view over 0.01. The trench at pawn height (`trench`) is bounce-lit only and sits near 0.015
at its median: a trench. Headless here: assembly 0.6 s, the six camera stills 7.1 min (425 s) and
the three extras 3.2 min more on four cores at 128 samples (618 s in all).

**Which light stays real-time.** The rule of section 8 holds: **the screen is the real-time shadow
light** (the first `castShadow` entry; a pawn on the couch casts the screen's shadow back into the
trenches), and the sconces, the display and the tealight bake whole. The screen is also the source
whose colour the design shifts, and a bake cannot carry a colour that moves, so the split follows
the term: the screen's **direct** light is the renderer's real-time light, tinted each frame with
the shader loop's colour; its **indirect** light, the bounce off the couch, the carpet and the
table, bakes at the loop's **mean**, the MapDef's 6500 K (`Screen` in Cycles, pass A without it,
pass B with it alone, indirect only). What the couch and the trenches see change is the direct
term; the baked bounce lands on the walls and the ceiling behind, dark and far, where a tint a few
hundred kelvin off the mean is not read. **For P123 (the renderer and the bake):** the MapDef light
is a point, and a `PointLight` 22 cm in front of the glass burns the panel's border and the wall
round it with the half of its light a panel never throws; the real-time light should be a
`SpotLight` facing +z with a 180° cone and the lobe above (or a point whose shadow camera and
cone face the room), at the MapDef's intensity, its colour the loop's mean at tick 0 and the
loop's colour each frame; `EXPOSURE["theater"]` is 22.6274; `SHELL_PREFIXES` already covers
`carpet-floor`; the tealight is a Cycles light the bake carries whole.

**Where the environment cubemap is captured.** The one specular surface the room is seen through
is the screen glass and the bezel, so the capture should stand where they are looked at from: the
room centre (game (0, 40, 0), the default) is right, and no `ENVIRONMENT_CENTER` row is needed.

Decisions the Home Theater made, for the next room author:

- There is no window and no ceiling fixture: the MapDef and §7.2 have neither. The test asserts
  the absence, so a window is a deliberate layout change, not a shell omission.
- The sconce is a bare-globe cube because the MapDef light stands 2.5 cm in front of its brush; a
  shade round that globe would be 4 game metres proud of a walkable top. A room that wants shaded
  sconces moves the light inside the brush.
- A lit panel's light is a 180° spot with full blend, four times a point's watts
  (`lighting.panel_light`): the by-place rule finds it, the lobe is a panel's.
- The screen's glass glows at SMPTE 48 cd/m² for the camera, not at the lumens' own radiance (a
  250 cd/m² panel clips to white at any room exposure); its light is the spot's.
- The exposure is the rule opened down 1.5 stops, recorded as `meteredStops` and `dimStops` in
  the record so the next dim room (the Master Bedroom at dawn, §7.6) can compare.
- `COMBINED` props never stand in: P171's `soft_floor` covers three brush groups that each have a
  pseudo-prop, so without it only the pieces draw boxes, and no brush is drawn twice.

## 14. The bake pattern (P70)

`npm run art:bake -- laundry --quality preview|production` runs the whole chain:

| Step        | Script                                   | Writes (under `.cache/bake/laundry/`)                                     |
| ----------- | ---------------------------------------- | ------------------------------------------------------------------------- |
| scene       | `rooms/laundry_scene.py` (P69, if stale) | `.cache/laundry-scene.blend`                                              |
| lightmaps   | `blender/bake/lightmaps.py`              | `atlas-0.exr`, `scene-raw.glb`, `scene-bake.blend`, `bake.json`           |
| probes      | `blender/bake/probes.py`                 | `probes.bin`, `probes.json`                                               |
| environment | `blender/bake/environment.py`            | `env-{px,nx,py,ny,pz,nz}.exr`, `env.json`                                 |
| pack        | `pack/pack-bundle.ts`                    | `public/maps/laundry/{scene.glb,lightmaps/,probes.bin,env.ktx2,art.json}` |
| sheet       | `blender/bake/contact_sheet.py`          | `docs/art/laundry/bake/contact-sheet.jpg`                                 |

`--only lightmaps,probes,environment,pack,sheet` reruns part of it, `--force-scene` rebuilds
the blend, `--atlas N`, `--samples N` and `--no-denoise` override the preset. `source
tools/art/env.sh` first when you run a step by hand (`blender/run.sh bake/lightmaps.py
laundry --quality preview`, `node tools/art/pack/pack-bundle.ts laundry`); the packer needs
`toktx` and `ktx` on `TOKTX`/`KTX`.

### Quality knobs (`bake/common.py` `QUALITY`)

| Preset       | Atlas | Lightmap spp | Probe spp | Environment spp | Preview run on 4 cores   |
| ------------ | ----- | ------------ | --------- | --------------- | ------------------------ |
| `preview`    | 1024  | 64           | 64        | 64              | about 5 min end to end   |
| `production` | 2048  | 512          | 256       | 384             | 86 min (P75, section 15) |

Both denoise with OpenImageDenoise (a compositor-only scene, `common.denoise`). The committed
bundle is the **production** bake since P75 (section 15); P70 committed the preview bake so P72
had real data. Timings
and every statistic below are recorded in `.cache/bake/laundry/bake.json`, `probes.json`,
`env.json` and `pack.json`, and summarised in `art.json`'s `notes`.

### Lightmaps: what is in the atlas

- **Mixed lighting, as §8 asks.** Pass A hides the map's real-time light (the first
  `castShadow` MapDef light, matched by place, P160: the laundry's bulb, the bedroom's sun)
  and bakes `DIFFUSE` direct + indirect from every other light (the laundry's window sun, sky
  fill and drum lamp). Pass B hides those, sets the world to black and bakes `DIFFUSE`
  indirect from the real-time light alone. The atlas is A + B: the real-time light's direct
  term and its shadow are never baked, so the renderer adds them without double counting. The
  probes split the same way. `bake.json` `lighting` names which lights went where
  (`directExcluded`, `directBaked`, `realtimeRule`).
- **The atlas stores irradiance E**, in the scene's linear units (W/m² at Blender's
  nominal scale), with `lightMapIntensity` 1: Cycles' diffuse pass without `COLOR` is E/π,
  and the bake multiplies by π (`IRRADIANCE_SCALE`) because three.js' `RE_IndirectDiffuse`
  multiplies `lightMap` by albedo/π. Its RGBM `range` is `16π / exposure` (2.6414 at the map
  exposure 19.03): a diffuse white surface at the exposure's reference white maps to RGBM
  (1, 1, 1, 1/16), leaving four stops of headroom for the sun patch. The packer builds the
  full mip chain in linear light before encoding, so mips never average encoded values.
- **The RGBM multiplier is √m (P94).** `m` is a texel's largest channel over `range`; the
  packer stores `a = ⌈255 √m⌉ / 255` and `rgb = E / (a · range)`, so alpha and rgb each carry
  about half of the value and the decode (`rgb × a × range`) is unchanged. With `a = m`, as
  P70 had it, reference white sat at alpha 16/255 and half the atlas at 4/255 or below
  (median 0.26 × white), and UASTC holds alpha only to about one level there: ±25 %
  irradiance, constant over each 4 × 4 block. That was the square blotches on the washer and
  dryer fronts (P91 made the enamel flat white, which uncovered them) and the faint blocks
  on every plain wall. The cabinets' texel density was not the cause: the washer front gets
  156 texels/m against 171 on the walls. Measured on the production EXR, washer front:
  mean error 6.4 % → 1.5 %, texels more than 10 % off 24 % → 0.9 %; over the whole atlas
  (preview bake) 26 % → 3.6 %. What is left sits in deep shadow, where a few levels of rgb
  are a large fraction of a small value. The atlas also shrank from 3.29 to 2.40 MB, as
  zstd likes the smoother alpha. One cost: the GPU filters rgb and alpha separately, so
  midway across a hard shadow edge the bilinear sample is somewhat darker than the mean (at
  a 100:1 step, 0.30 instead of 0.50 of the bright side), invisible at 6 mm texels. Stills
  and atlas crops in `tools/art/pack/screenshots/p94/`.
- **Metals bake as if dielectric.** Cycles scales the diffuse pass by 1 − metallic, so the
  foil duct, the drum, the faucet and the table legs came out black. Objects that use a
  metallic material bake in a second call with that weight at zero (`_bake_groups`) while
  everything else bakes with the real metals, so their bounce onto the room is right and
  their own charts hold the light that reaches them for the renderer's metalness map to
  weigh. Glass and water lose their transmission the same way for the duration.
- **Hidden faces pay nothing.** `hidden_faces` drops the shells' outer skins and every face
  that is enclosed at each of its sample points: five probe rays from the point (the
  normal and four at 60°) all end within 3 cm or on a back face (the insides of closed
  cabinets, the underside of the floor). The sample points are the centre plus a
  barycentric lattice about 20 cm apart (12 divisions per edge at most), pulled 10 % towards
  the centre, so a small triangle gets its centre and three corners. Polygons of 2 m² or
  more are never enclosed: the grout bed under the floor tiles shows through 3 mm seams.
  Hidden loops are parked on one texel in the corner after packing, which bakes dark. The
  laundry scene has 173 k faces, 35 k of them hidden, in 11 212 UV islands (the shell floor
  alone is 2 606 tiles).
- **Why one sample was not enough (P87).** The test used to probe the centre alone. The
  shell's walls are a few big triangles, and the joint-compound tape bands lie 1 mm over
  them: a 25 cm band across the centre of a 1 m² wall triangle hid the whole triangle, which
  then baked on the dark corner texel. The result was the hard-edged dark triangles on the
  back and front walls in the game stills. The 44 646 hidden faces of P75's bake included 14
  shell polygons over 0.05 m² that are in plain sight (the largest the 3.9 m² grout bed and
  wall triangles of 1.55, 1.09 and 0.90 m²). The fix adds 18 m² of visible area to the
  65 m² the atlas held (8 m² of it the grout bed). Density on the big surfaces dropped by
  6 %, less than the 12 % the area alone predicts, because the packer filled more of the
  atlas: 170.8 texels/m (5.9 mm) at 2 k, was 181.7, with coverage 0.56, was 0.49.
- **Packing.** One `uv.average_islands_scale` + `uv.pack_islands` over all visible faces at
  once (concave shapes, rotation, a one-texel margin), after the islands are scaled per
  object by `clamp((area / 0.25 m²)^0.25, 0.4, 1)` and 0.6× more for clutter over a thousand
  islands per m², so the walls, floor, ceiling and machine tops get the full density and
  the knobs, screws and clothes-pins do not. At 1 k the big surfaces get about 85 texels/m
  (12 mm texels; 43 % of the atlas is chart area, the rest is margin and packing loss), at
  2 k twice that. Blender's margin is in UV fraction, so `pack_atlas` halves it and retries
  when a small atlas overflows.
- **P74's detail stays out.** The bake drops the `detail decals` and `detail scatter`
  collections when it opens the blend (`art-bake.sh` assembles it with `--no-detail` in
  the first place): decals and scatter ship in their own GLBs for P81, and an offset decal
  quad a millimetre off a bottle would otherwise make the face under it look enclosed.
- The world-space transforms are baked into the meshes first (`bake_world_transforms`), so
  island scale means real area. `scene-raw.glb` is exported from the same meshes in game
  meters, Y-up, with `Lightmap` as `TEXCOORD_1` and the bulb's glow slot renamed back to
  `glass-bulb`; `pack-bundle.ts` turns it into `scene.glb` with gltf-transform (`dedup`,
  `flatten`, one mesh per material id, `prune`, `weld`, meshopt). The CLI `join` merged
  distinct materials, hence the small `joinByMaterial` in the packer.

### Probes: radiance SH9 from a sphere bake

- The grid is 8 × 6 × 7 over the room inset 4 game m from the shell (`--dims`, `--inset`,
  `--bounds` override it); `probes.json` and `art.json` carry `bounds` and `dims`. Probe
  `(ix, iy, iz)` is at index `(iz × dims.y + iy) × dims.x + ix`, 27 little-endian float32 in
  `SphericalHarmonics3.fromArray` order, game axes (Y up).
- Rather than render 336 tiny cubemaps, `probes.py` drops a 1 cm white cube-sphere of 24 × 16
  quads at every probe, one quad per texel of its tile in one shared image, and **bakes them
  all in one call with every light on** (direct + indirect, bulb included: the probes light
  dynamic objects, and the renderer adds the bulb's real-time term on top for the shadow,
  so P72 should mask the bulb's direct term from the probes as it does for the atlas, or
  accept the small double count on pawns). Each texel is the irradiance E(n) for its face
  normal; projecting E onto the SH basis and dividing by the band factors (π, 2π/3, π/4)
  gives the radiance coefficients `shGetIrradianceAt` expects.
- Probes inside geometry (the inside test casts rays and looks for back faces; 23 of 336 in
  the laundry scene, inside the machines and the sink stand) are filled from their nearest
  valid neighbours ring by ring, so trilinear sampling near a cabinet never blends in black.

### Environment: six faces to one equirect

`environment.py` renders six 90° faces from the room centre at 256 px with everything on,
and the packer resamples them to a 1024 × 512 equirectangular RGBA16F texture in three.js'
convention (`u = atan2(z, x) / 2π + 0.5`, `v = asin(y) / π + 0.5`), zstd in KTX2. It is not a
cube KTX2 because three's `KTX2Loader` (0.186) returns uncompressed cubemaps as a plain
`DataTexture`; `PMREMGenerator.fromEquirectangular` takes this one directly and sizes its
cube from width / 4, so the 1024 width keeps the 256 px the design asks for.

### Checks

`tests/art/bundle.test.ts` parses `art.json`, checks every referenced file exists, the
bundle (sources under `props/` and `room/` excluded) is within `ART_BUDGET.bundleBytes`,
`probes.bin` is `dims × 108` bytes of finite, mostly lit coefficients inside the room, the
atlas is a mipmapped UASTC KTX2 of the manifest size, the environment a `R16G16B16A16_SFLOAT`
2:1 KTX2, every scene material a `MaterialId` with a manifest entry whose texture set exists,
and `scene.glb` has one draw call per material in game meters inside the room. The bake
itself checks its hidden faces (`check_shell` in `lightmaps.py`, P87): from a lattice of
eye points 30 cm apart in the room's air it looks at the sample points of every hidden
wall, floor and ceiling polygon of 0.05 m² or more, and fails if any sight line reaches
one; `bake.json` `atlas.shellCheck` records the counts. Smaller polygons are left out on
purpose: a tile half under a machine is seen only at a grazing angle through the 1 cm foot
gap and bakes as dark as the speck. P75's centre-only test fails this check on 14 polygons.
The contact
sheet (`docs/art/laundry/bake/`) shows the atlas and six probe-lit spheres, rebuilt on every
bake.

## 15. Integration and measured budgets (P75)

### What is on

- `LAUNDRY_ROOM.art = { manifest: '/maps/laundry/art.json' }`, so every hub demo built on
  `createClient` (walkabout, combat sandbox, bot deathmatch, arsenal sandbox) loads the
  bundle behind its loading bar; `?art=0` keeps the grey box. The `scene` demo shows the
  art with `?art=1` (its default is the sketch map). The stopgap `playable` demo has its
  own renderer and stays grey. Collision, the nav bake, routes and links are unchanged.
- `createClient` mounts `ambiencePlugin` by default when the map has `ambience.loops`
  (option `ambience: false` or `audio: false` turns it off; an object passes
  `AmbienceOptions`). The loops start once the audio context runs (the first gesture).

### The production bake

`bash tools/art/build/build-laundry.sh` (since P96 `build-map.sh laundry`) runs the whole
chain: `setup`, `fetch`, `textures`, `props`, `room`, `details`, `bake` (`--only`, `--from`,
`--quality`, `--stills`; default production). An M6 map runs `build-map.sh <map>` once its
scripts exist (section 5, "The map registry"). On a 4-core container
(Blender 4.5.18, 2026-12-23; re-baked by P87, and by P94 on 2026-12-24 with the same result apart from the atlas encoding; its lightmap step took 99 min with the screenshot runs sharing the cores):

| Step        | Result                                                                                                            | Time    |
| ----------- | ----------------------------------------------------------------------------------------------------------------- | ------- |
| assembly    | 140 meshes, 173 447 faces (35 386 hidden since P87), 11 212 islands                                               | 2 s     |
| lightmaps   | 2048² atlas, 170.8 texels/m (5.9 mm) on the big surfaces, coverage 0.56, 512 spp × 2                              | 86 min  |
| probes      | 8 × 6 × 7 grid, 313 of 336 valid, 256 spp                                                                         | 2.5 min |
| environment | six 256² faces at 384 spp to a 1024 × 512 RGBA16F equirect                                                        | 2.3 min |
| pack        | `scene.glb` 3.42 MB, atlas 2.40 MB (12 mips, √m RGBM since P94; was 3.29), `env.ktx2` 2.24 MB, `probes.bin` 36 KB | 34 s    |
| total       | `art.json` `budget.bytes` 9 286 185 (P81's packer counts `decals/` too)                                           | 92 min  |

The `textures` and `details` steps reproduce `public/maps/shared/textures/` and
`public/maps/laundry/decals/` byte for byte; `props` and `room` reproduce the GLBs to the
triangle, with a few bytes of difference in `washer.glb`, `floor_fixtures.glb` and
`shell.glb` (float noise), so the committed sources were kept for the bake.

### Budgets (`tests/art/budget.test.ts`)

| Budget                 | Limit   | Laundry room                                                          |
| ---------------------- | ------- | --------------------------------------------------------------------- |
| Bundle on disk         | ≤ 40 MB | 8.40 MB without `props/` and `room/` (`budget.bytes` 8 402 608, P94)  |
| Static draw calls      | ≤ 300   | 122 in the files; 111 drawn: decals merged per material at load (P92) |
| Static triangles, low  | ≤ 400 k | 207 913: `scene.glb` 173 447, decals 3 110, instanced scatter 31 356  |
| Static triangles, high | ≤ 1 M   | the same: one level of detail, so the low limit is the one that binds |

Since P81 the packer lists the decal and scatter GLBs as scene files and counts them in
`budget`. The test recounts every scene file (one draw call per primitive per node,
instances multiplied out) and the bytes on disk, and checks they match the manifest. It
also asserts the bundle is the production bake with a 2 k–4 k atlas.

### Measured in the browser

`renderer.info.render` on `/demos/scene.html?art=1&camera=<name>&quality=<q>` under `npm run
preview`, headless Chromium with SwiftShader, maximum over about 8 s (P81's decals and scatter
drawn, 2026-12-23). P75 measured the first eight rows with glass and water `transmission`;
P86 took it out (section 12, item 6) and re-measured on a 960 × 540 viewport:

| Viewport                     | Preset | Canvas     | Camera   | Calls | Triangles | Textures | Programs | Frame (median) |
| ---------------------------- | ------ | ---------- | -------- | ----- | --------- | -------- | -------- | -------------- |
| Desktop 1280 × 720           | low    | 960 × 540  | overview | 223   | 410 125   | 98       | 37       | 1.06 s         |
| Desktop 1280 × 720           | low    | 960 × 540  | machines | 171   | 291 577   | 89       | 33       | 0.65 s         |
| Desktop 1280 × 720           | high   | 1280 × 720 | overview | 226   | 411 373   | 101      | 39       | 2.23 s         |
| Desktop 1280 × 720           | high   | 1280 × 720 | machines | 174   | 292 825   | 92       | 35       | 1.44 s         |
| Pixel 7 landscape (emulated) | low    | 1294 × 540 | overview | 223   | 410 125   | 98       | 37       | 1.36 s         |
| Pixel 7 landscape (emulated) | low    | 1294 × 540 | machines | 178   | 380 633   | 89       | 33       | 1.00 s         |
| Pixel 7 landscape (emulated) | high   | 1726 × 720 | overview | 226   | 411 373   | 101      | 39       | 2.87 s         |
| Pixel 7 landscape (emulated) | high   | 1726 × 720 | machines | 181   | 381 881   | 92       | 35       | 1.90 s         |
| P86, 960 × 540               | low    | 960 × 540  | overview | 125   | 206 903   |          | 26       |                |
| P86, 960 × 540               | low    | 960 × 540  | machines | 96    | 146 903   |          | 23       |                |
| P86, 960 × 540               | high   | 960 × 540  | overview | 128   | 208 151   |          | 28       |                |
| P86, 960 × 540               | high   | 960 × 540  | machines | 99    | 148 151   |          | 25       |                |

With P81's 28 decal and scatter meshes hidden in the browser, the P86 overview draws 97 calls
and 172 421 triangles on low (100 and 173 669 on high): the `scene.glb` statics plus the pawns,
as P86's target of about 96 calls and 175 k triangles before P81 expected.

- **Frame times are not GPU numbers.** SwiftShader renders on the CPU (here on 4 cores),
  so they only rank the presets; the §12 frame budget needs a real GPU and a real phone.
- **Within budget since P86.** P75's overview was 410 k triangles on low, above §12's 400 k,
  because five materials (`glass-bulb`, `glass-display`, `glass-lens`, `glass-window`,
  `water-tub`) used `transmission` and three.js drew every opaque object again into a
  transmission target before the main pass (shadows were not the cause). Without it the frame
  is the statics (122 calls, 208 k triangles with P81's decals and scatter, less what the
  camera culls) plus the pawns: 125 calls and 207 k triangles on low, about half the
  §12 limits of 300 and 400 k.
- **Dark triangles on the walls** in the game stills but not in P69's Cycles stills came from
  the lightmap: the hidden-face test judged each polygon from its centre, and a tape band
  over the centre of a big wall triangle parked the whole triangle on the dark corner
  texel. P87 fixed the test and re-baked (section 14, "Why one sample was not enough").
- The scene demo renders once per frame; the client demos add the post chain's passes
  (`PostChain`), so their `renderer.info` resets several times per frame.

### The whole frame (P92)

§12's ≤ 300 draw calls and triangle limits count the **whole frame**, as the art tour's perf
overlay reports it (`renderer.info` with `autoReset` off, reset once per frame): the main
pass, the bulb's cube shadow map, GTAO's normal pass and the post chain's full-screen quads.
P76 measured the overview at 355 calls on low and 748 on high; by P92 (after P86 and P88) it
was 197 and 576. On high the scene was drawn twice (render pass and GTAO's normal pass), the
bulb's six-face shadow map was redrawn on both, and every weapon pickup was 7 to 13 meshes,
each a caster. P92 made three changes:

- **Weapon pickups are one mesh** (`src/render/scene/flatModel.ts`): the world model's parts
  merge into one geometry whose `color`, `utPbr` (roughness, metalness) and `utEmissive`
  attributes carry each part's flat material, read back by `FlatPbrMaterial`, a
  `MeshStandardMaterial` subclass (so the probe-lit clones keep the hook). Nine pickups go
  from 78 draw calls per pass to 9.
- **Static meshes merge per material at load** (`src/render/art/merge.ts`,
  `mergeStaticMeshes`): `scene.glb` already has one mesh per slot; P74's 23 decals become 12.
  `tests/art/budget.test.ts` runs the merge on the committed files and asserts 111 static
  draws and the same triangles.
- **GTAO's normal pass draws only what occludes** (`ScaledGTAOPass` in `postChain.ts`):
  transparent meshes (decals, glass, water) and meshes flagged `userData.noAO` are skipped,
  and the shadow map is not redrawn (the render pass drew it this frame).

Statics cast no real-time shadow (baked), so the bulb's shadow map holds only dynamic
casters (pickups, pawns, gibs). Production build, SwiftShader, art on, whole frame:

| Stop        | low (Pixel 7 landscape) before → after | high (1280 × 720) before → after |
| ----------- | -------------------------------------- | -------------------------------- |
| overview    | 197 / 202 k → 138 / 202 k              | 576 / 421 k → 277 / 415 k        |
| table       | 139 / 186 k → 98 / 185 k               | 428 / 381 k → 194 / 375 k        |
| bulb-shadow | 119 / 186 k → 97 / 186 k               | 438 / 395 k → 213 / 390 k        |
| machines    | 117 / 143 k → 102 / 142 k              | 406 / 299 k → 201 / 294 k        |
| sink        | 71 / 88 k → 59 / 88 k                  | 296 / 187 k → 122 / 183 k        |

Low has no shadows and no GTAO, so its frame is the main pass plus 16 post quads. On high the
frame is shadow (9) + main pass + GTAO normal pass + 22 post quads.

### Smoke

`scripts/preview-smoke.ts` checks, before the demos, that every art manifest is served (since
P96 the list is derived: each registered map with `art` that a demo's `map` names, today
`/maps/laundry/art.json` and, since P106, `/maps/bedroom/art.json`) as `application/json` and parses, and that each file it names is served with its type (`.ktx2`
as `image/ktx2`, `.glb` as `model/gltf-binary`, from `netlify.toml`). The SPA fallback answers
a missing file with `index.html` and a 200, so the type is what proves the file is there. Art
demos (those whose registry `map` has `art`; P96) get 150 s to become ready instead of 60 s. They also wait for the client's
`.ut-art-loading` bar to go, because some demos set `data-ready` after their first frame.
They fail on the loader's "placeholder brushes stay" warning. `scene.html?art=1` runs as an
extra page (`scene-art`). Screenshots get 90 s.

### The Kid's Bedroom (P106)

`bash tools/art/build/build-map.sh bedroom` runs the whole chain on the second map. It needs
no `build-bedroom.sh`: the generic steps were enough once the bake read the room by shape. Two
things in the chain were laundry-only and are now per map:

- **The shell is found by shape** (`bake/common.py` `shell_slabs`, `room_interior`): the
  floor, ceiling and wall slabs are the unrotated brushes whose material starts `floor-`,
  `carpet-floor`, `ceiling-` or `wall-` and that are thin on one axis. On each axis the inner
  faces of the slabs below and above the middle bound the air. The laundry room reads the
  same box as before (`floor-concrete`, `wall-back` ...); the bedroom's carpet comes in pieces
  round the register and its four walls share `wall-paint`.
- **Movers leave the bake** (`common.take_movers`): a prop sidecar's `movers` table (P103's
  train: `trainEngine`, `trainCar1`, `trainCar2`) names scene objects that move. The props
  model all three cars at the rest pose, so baking them would stack three cars at the loop's
  first corner, in the atlas, the probes and the environment. Every bake step drops them; the
  lightmap step first exports them to `movers-raw.glb`, one joined mesh per mover in
  mover-local game meters (world axes, the rest position at the origin).

**`movers.glb`** (`pack-bundle.ts` `packMovers`) is a scene file without a lightmap: one node
per mover, named `mover-<index>`, whose glTF extras hold `mover` (the `MapDef.movers` index)
and `replacesDetail`. P105 put the train's livery on the cars as decals (`detail.json` names
each decal's mover); the packer copies those decal nodes from `decals.glb` onto their car,
moved by the sidecar's `rest`, and lists the static copies in `replacesDetail`. `decals.glb`
itself is not rewritten, so the scene script stays the one writer of `decals/`. The budget
counts the file like the detail files. `SceneView.installArt` drops the replaced decals from
the detail files, takes each tagged node out of the merge, and hangs it on the mover's view
group (P97 made that group for this) with the brush yaw taken back out, hiding the
placeholder brush; a view created later gets its part in `sync`, and `unloadArt` gives the
brushes back. The parts are probe-lit like the scatter, with their probe term sampled once
at load (at the rug, the loop's centre), which is close enough for a toy train on the floor.

**`food-crumb`** (P105's cracker crumbs) is the one scatter slot whose family has no CC0 set
yet. The bundle test needs a shared set for every scatter slot, so `MATERIAL_SETS` lends it
Styrofoam004 (porous white beads) with the `foam` detail, recolored to the family's toasted
orange (`0xd8923a`, gain 1). The `food` family itself stays in the "awaiting set" list.

#### The production bake

`bash tools/art/build/build-map.sh bedroom` on a 4-core container (Blender 4.5, 2026-12-25).
The preset's 512 spp is about 4 h of lightmaps on this map (an 8 spp timing run took
252 s), and the container stops a background task at 2 h; the first production run was
stopped there. The committed bake is the production preset (2048² atlas, the probes' and the
environment's samples) with the lightmaps at **128 spp × 2**, denoised by OpenImageDenoise
like every bake. The contact sheet (`docs/art/bedroom/bake/contact-sheet.jpg`) shows no
grain left in the atlas. A machine that can run 4 h re-bakes at 512 with
`npm run art:bake -- bedroom --quality production` and needs no code change.

| Step        | Result                                                                                                          | Time     |
| ----------- | --------------------------------------------------------------------------------------------------------------- | -------- |
| assembly    | 106 meshes, 62 480 faces (14 187 hidden), 11 092 islands; the three train cars leave the bake as movers         | 1 s      |
| lightmaps   | 2048² atlas, 174.3 texels/m (5.74 mm) on the big surfaces, coverage 0.69, 128 spp × 2; shell check 0 of 59 seen | 28 min   |
| probes      | 8 × 6 × 7 grid, 318 of 336 valid, 256 spp                                                                       | 2.3 min  |
| environment | six 256² faces at 384 spp to a 1024 × 512 RGBA16F equirect                                                      | 3.3 min  |
| pack        | `scene.glb` 1.61 MB, atlas 2.82 MB (12 mips), `env.ktx2` 2.23 MB, `probes.bin` 36 KB, `movers.glb` 57 KB        | 33 s     |
| total       | `art.json` `budget.bytes` 7 660 721 (with `decals/`, 0.90 MB)                                                   | 34.5 min |

P106 baked with P104's rule for the real-time light (the first `Bulb*`, the ceiling
fixture; the sun's direct term baked). P160 (#284) moved the real-time shadow to the sun and
re-baked this bundle with the new rule: see "The sun re-bake (P160)" below.

#### The sun re-bake (P160)

`npm run art:bake -- bedroom --quality production --samples 128 --force-scene` on the same
4-core container (2026-12-28), after the rule change of section 8: the sun (`Daylight`) is the
real-time light, so pass A bakes the fixture (`Bulb`), the night-light, the laptop and the sky
fill whole and pass B the sun's bounce alone; the probes split the same way. `bake.json` and
`probes.json` record `directExcluded: ["Daylight"]` and `directBaked: ["Bulb", "LaptopScreen",
"NightLight", "SkyFill"]`. A preview run first (`--quality preview`, 64 spp) recorded the same
split in 8 min.

| Step        | Result                                                                                               | Time     |
| ----------- | ---------------------------------------------------------------------------------------------------- | -------- |
| lightmaps   | 2048² atlas, 174.3 texels/m, coverage 0.69, 128 spp × 2; pass A median 0.0051, pass B median 0.0008  | 29 min   |
| probes      | 8 × 6 × 7 grid, 318 of 336 valid, 256 spp, two passes                                                | 4.6 min  |
| environment | six 256² faces at 384 spp (every light on: reflections)                                              | 3.3 min  |
| pack        | `scene.glb` unchanged (same geometry), new atlas, `probes.bin`, `env.ktx2`; `budget.bytes` 7 641 321 | 33 s     |
| total       |                                                                                                      | 37.6 min |

Whole frame with the sun on (production build, SwiftShader, art tour frozen at a stop, as
P92): high overview 288 calls / 224 k triangles (P107: 268 / 186 k), blind bars 162 / 174 k,
bed 144 / 170 k; low overview 171 / 122 k (unchanged: no shadow maps on low), blind bars
74 / 88 k. The statics that cast into the sun's single shadow pass cost more than the
fixture's six cube faces of dynamic casters did; the high overview stays inside §12's 300 with
12 to spare.

#### Budgets

| Budget                 | Limit   | Kid's Bedroom                                                                        |
| ---------------------- | ------- | ------------------------------------------------------------------------------------ |
| Bundle on disk         | ≤ 40 MB | 7.66 MB without `props/` and `room/` (`budget.bytes` 7 660 721)                      |
| Static draw calls      | ≤ 300   | 147 in the files: `scene.glb` 85, `movers.glb` 28, decals and scatter 34             |
| Static triangles, low  | ≤ 400 k | 121 758: `scene.glb` 62 570, `movers.glb` 3 860, decals and instanced scatter 55 328 |
| Static triangles, high | ≤ 1 M   | the same: one level of detail                                                        |

`tests/art/budget.test.ts` and `tests/art/bundle.test.ts` pass on the committed bundle; the
bundle test counts `movers.glb` like the detail files.

#### The whole frame

Measured like P92: production build (`npm run preview`), headless Chromium with SwiftShader,
`/demos/bedroom-layout.html?card=0&quality=<q>&touch=0` with art on, the camera held at each
`MapDef` camera pose, `renderer.info` with `autoReset` off and reset once per frame, the
maximum over the run (2026-12-25). No console errors on either run.

| Camera    | low (Pixel 7 landscape, 1294 × 540): calls / triangles | high (1280 × 720): calls / triangles |
| --------- | ------------------------------------------------------ | ------------------------------------ |
| overview  | 178 / 122 k                                            | 275 / 186 k                          |
| bed       | 107 / 91 k                                             | 159 / 136 k                          |
| chest     | 92 / 96 k                                              | 164 / 145 k                          |
| bookshelf | 86 / 78 k                                              | 148 / 116 k                          |
| desk      | 76 / 66 k                                              | 143 / 98 k                           |
| train     | 142 / 114 k                                            | 192 / 167 k                          |

Textures 108 (low) and 121 (high), programs 33 and 42; the median frame under SwiftShader is
0.52–0.77 s on low and 1.33–1.62 s on high (a CPU rasterizer, so only the ratios mean
anything). Every stop is inside §12 on both presets. The first high overview measured 331
calls: GTAO's normal pass drew the train's parts, the 28 instanced scatter batches and the
pickups, none of which occlude enough to matter at AO scale. `SceneView` now flags them
`userData.noAO` (the mover parts and the instanced scatter at install, pickups when their view
is made), which brought GTAO's pass from 137 draws to 81 and the frame to 275.

#### Ambience

`KIDS_BEDROOM.ambience` plays three seamless loops on the music bus (`sounds.ts`,
`ambience.ts`), each placed from the map's landmarks:

| Key               | Sound              | Period | Where                                                        | Recipe                                                                                                                                  |
| ----------------- | ------------------ | ------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `tv-through-wall` | `ambTvThroughWall` | 8 s    | the front wall by the door, 30 m up (x 40, z 59)             | voices as low-passed noise and a 140 Hz triangle under two syllable rates that beat (4.25 and 2.75 Hz), a phrase swell, a low music bed |
| `clock-tick`      | `ambClockTick`     | 2 s    | an alarm clock on the headboard (`bedHead` + 6 m)            | a 20 ms tick at 0.5 s (unfiltered noise and 2.6 kHz) and a darker tock at 1.5 s (3 kHz noise, 1.7 kHz), silence between                 |
| `train-clatter`   | `ambTrainClatter`  | 4 s    | the centre of the track loop at the cars' height (2, 1.8, 2) | a clack pair at every track joint (3 per second, 40 ms apart), a quiet rumble of the wheels and the small motor's whine                 |

Loop voices have a fixed position (`LoopCue`), so the train's source sits at the centre of
its 36 × 68 m loop, the same distance from every stretch of track, with a 30 m reference
distance so the clatter barely changes as you cross the room. A source that follows the
engine needs a position on `VoiceHandle`; it is filed as a follow-up. The reverb is the new
`medium-room` preset (`buses.ts`): decay 0.55 s, pre-delay 14 ms, damping 2.8 kHz, wet 0.8.
The room is bigger than the laundry, so the first reflection comes later, but the carpet,
the bed and the books soak it up: shorter, darker and drier than `small-room`. The sound
board (`/demos/audio.html`) has a map switch for the ambience section
(`?ambience=kids-bedroom`), plays the map's own reverb in the A/B, and lists the three new
loops among the catalog buttons.

#### Bed linens (P164)

The P107 tour found three things wrong with the bed at the `bed`, `bed-dusk`, `blind-bars`
and `under-bed` stops. P164 changes the prop, the three material rows and the bundle:

- **The duvet folds were a step with a foil flank.** P102 rolled the duvet over `FOLD_A`
  (23 m) and `FOLD_B` (24 m) with a smoothstep 0.8 m wide, so the 1 m rise read as a bevelled
  box. Its UV0 was the export's box projection, which switches to a side axis on a steep face
  and stretches the print up the flank. Sheen 0.4 then made that stretched check glint like
  foil. Now `bed.py` rolls each edge in a **2.6 m cosine** centred on the brush edge
  (`soft.cosine01`, `DUVET["roll"]` 1.3 a side, edge wobble 0.15), sampled every 0.3 m across
  the roll. The tops still hold to their brushes: `tests/art/bedroom-props-1.test.ts` checks
  every vertex more than 1.5 m from a fold edge within 0.2 m of its plane, and fails a slope
  over 1.1 across the folds (the cosine peaks near 0.6; P102's smoothstep reached 1.2).
  Collision and the navmesh are untouched, so the §7.5 routes over the bed run as before.
- **UV0 along the surface.** `soft.surface_uv` measures each row and column of a sheet's grid
  by arc length from an anchor, in real meters per tile. A flat region gets the same UVs as a
  top-down projection, and a flank or a hanging edge gets the top's density with no seam.
  `soft.sheet(uvs=)` writes them, and the export keeps a UV0 it finds. The duvet and its ramp
  corner use a **2.5 m print tile** (`PRINT_TILE`): the check is 2.5× the sheet's, a kid's
  bold print rather than a picnic plaid. `fabric-duvet`'s detail tiling drops from 0.6 to
  0.24 so the weave cell stays BEDDING's, and its sheen goes from 0.4 to 0.15.
- **The dust cover was brown burlap.** `fabric-dustcover` had no row, so it took the fabric
  family's Fabric087 check under the bake's warm light. Its new row is near-black (`0x161618`,
  recolor gain 1, so the brightest texel is under a 0.02 albedo), roughness 1, no sheen, and a
  detail strength of 0.15. It reads as black non-woven at 5 m.
- **The dust bunnies were bread rolls.** Fabric087 at gain 3.2 under sheen 0.8 read as beige
  knitted balls. Three iterations on preview bakes, judged at `under-bed`:
  1. A per-vertex radial jitter read as crumpled foil.
  2. Plane-wave tufts (cosines of the direction) made ring ridges that read as stripes.
  3. The box projection broke each ball into patches with a seam wherever the projection
     axis changed.

  What shipped: `soft.blob(fuzz=)` adds 28 round gaussian tufts (sigma 0.3 rad, up to
  1.5 × `fuzz` of the radius, `fuzz` 0.2), and `soft.blob(uv_tile=)` writes UV0 by latitude
  and longitude on the undeformed sphere, seam-corrected, at a 0.25 m tile. At a 1 m tile the
  towel's loop rows were large enough to read as a check. The material is the towel's
  Fabric020 loops and `detail/towel` (`MATERIAL_SETS`) at gain 11 under a cool grey
  (`0xd0d3da`, an albedo of about 0.29), roughness 0.95 to 1, sheen 0.5 at sheen roughness 1,
  and detail strength 0.25. A full white sheen with a 0.85 roughness floor glinted. There is
  no transmission: P86 found that one transmissive material redraws every opaque object.

**Re-bake.** `bash tools/art/build/build-map.sh bedroom --from details --samples 128 --stills`
rendered the stills and a first bake (128 spp × 2 lightmaps as P106; the decals and scatter came
out byte-identical). The roll was then thinned from 0.3 m to 0.4 m stations for the triangle
budget below, and `npm run art:bake -- bedroom --quality production --samples 128 --force-scene`
re-baked the committed bundle. The stills were then rendered again on the final props with
`npm run art:scene -- bedroom --exposure 32 --samples 128`. Like P160's, they are tonemapped
at the map exposure; build-map's auto metering gave 38.05 with the sun's patch on the bed:

| Step        | Result                                                                                                       | Time     |
| ----------- | ------------------------------------------------------------------------------------------------------------ | -------- |
| stills      | the nine reference stills at 128 samples, final bundle, `art:scene -- bedroom --exposure 32` as P160         | 12.4 min |
| lightmaps   | 2048² atlas, 175.2 texels/m (5.71 mm), coverage 0.69, 128 spp × 2; shell check 0 of 59 seen                  | 21.2 min |
| probes      | 8 × 6 × 7 grid, 318 of 336 valid, 256 spp, two passes                                                        | 3.4 min  |
| environment | six 256² faces at 384 spp                                                                                    | 2.4 min  |
| pack        | `scene.glb` 63 882 triangles (P160: 62 570), 85 draw calls (unchanged), 1.61 MB; `budget.bytes` 7 625 963    | 26 s     |
| total       | static triangles 123 070 (P160: 121 758), static draw calls 147 (unchanged); `bed.glb` 18 768 (P102: 17 456) | 27.5 min |

**Whole frame** at the four stops, measured like P107 (production build, SwiftShader,
`?camera=<stop>&perf=1`, the maximum over ten frames), on `main` before and on the P164
bundle. High draws the bed three times (the main pass, the sun's shadow and GTAO's normals),
so the first bake's 0.3 m roll (+3.8 k static triangles) put the high `bed` stop 6.5 % over
`main`. At 0.4 m:

| Stop       | low, `main` → P164: calls / triangles  | high, `main` → P164: calls / triangles |
| ---------- | -------------------------------------- | -------------------------------------- |
| bed        | 98 → 97 / 91 016 → 92 258 (+1.4 %)     | 172 → 172 / 173 978 → 177 914 (+2.3 %) |
| bed-dusk   | 103 → 103 / 108 698 → 110 010 (+1.2 %) | 241 → 243 / 214 178 → 218 230 (+1.9 %) |
| blind-bars | 102 → 102 / 91 682 → 92 994 (+1.4 %)   | 181 → 181 / 176 974 → 180 910 (+2.2 %) |
| under-bed  | 95 → 95 / 90 408 → 91 720 (+1.5 %)     | 162 → 162 / 172 622 → 176 558 (+2.3 %) |

Before and after stills of the four stops are in `docs/art/bedroom/p164/` (before on top).

The Cycles stills use the flat placeholder colour per family (`lib/materials.py`), so the
dust cover and the bunnies are not dark or grey there. Only their shapes changed in
`docs/art/bedroom/bed.jpg` and `underbed.jpg`.

### The Kitchen (P115)

`KITCHEN.art = { manifest: '/maps/kitchen/art.json' }`: `kitchen-layout` and every client demo on
the map load the bundle behind the loading bar (`?art=0` keeps the grey box). The kitchen has no
movers. Its scheduled pieces (the two back burners, the toaster's toast and lever) are static in the
bundle: the coils are plain steel and the toast stays at the toasting pose. The game does not light a
coil while its damage volume is on: that needs a scheduled-node table in the manifest, filed as P173
(#321). Collision, the nav bake, routes and links are unchanged.

#### The production bake

`bash tools/art/build/build-map.sh kitchen` on a 4-core container (Blender 4.5.18, 2026-12-29), at
the full production preset (2048² atlas, **512 spp × 2**). The container stops a background task at
2 h, so the chain ran detached (`setsid nohup`) and was polled. The `textures`, `props` and `details`
steps reproduced the committed files byte for byte. `room` rebuilt `shell.glb` with the same 10 810
triangles and 40 bytes of float noise, so the committed shell was kept, as for the laundry room.
No `build-kitchen.sh` is needed, but the generic chain needed five changes for this map:

- **The floor is tiles** (`bake/common.py` `SHELL_PREFIXES`): `room_interior` found no floor slab
  among the kitchen's shell brushes and stopped the lightmap step. `tile-floor` (the 56 tiles) and
  `tile-grout` (the bed under them) are now shell prefixes; the air box reads (−80, 0, −70) to
  (80, 104, 70). No other map has either material.
- **The exposure row** (`EXPOSURE["kitchen"] = 38.0546`, P113's metered figure): a `--no-stills`
  scene run leaves none in `.cache/kitchen-scene.json`, and the bake stops without one.
- **The hot coils bake as steel** (`common.clear_pass_index`): the scene keys the two scheduled
  coils' camera-only glow on `pass_index` 1 (P113's note for this packet). The environment capture is
  a camera render and would show them lit for good; every bake step now zeroes `pass_index` on load.
- **The capture point is per map** (`common.ENVIRONMENT_CENTER`, read by `environment.py` when there
  is no `--center`): the kitchen's is game (−10, 48, −20), P113's decision (section 13). The laundry
  room and the bedroom have no row and keep the room centre.
- **The contact sheet's spheres** (`contact_sheet.py` `SPOTS["kitchen"]`) stand at six landmarks
  instead of the laundry's sample points: floor centre, cutting board, table top, in the fridge,
  in the pot, hood top (`docs/art/kitchen/bake/contact-sheet.jpg`).

| Step        | Result                                                                                                                          | Time    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- | ------- |
| assembly    | 103 meshes, 70 725 faces (15 085 hidden), 9 169 islands; no movers                                                              | 1 s     |
| lightmaps   | 2048² atlas, 134.3 texels/m (7.44 mm) on the big surfaces, coverage 0.70, 512 spp × 2; shell check 0 of 68 seen from 1 512 eyes | 72 min  |
| probes      | 8 × 6 × 7 grid, 290 of 336 valid, 256 spp, two passes (the sun's direct term left to the renderer)                              | 3.3 min |
| environment | six 256² faces at 384 spp at game (−10, 48, −20) to a 1024 × 512 RGBA16F equirect                                               | 61 s    |
| pack        | `scene.glb` 1.87 MB, atlas 2.36 MB (12 mips), `env.ktx2` 2.26 MB, `probes.bin` 36 KB, `decals/` 0.92 MB                         | 29 s    |
| total       | `art.json` `budget.bytes` 7 456 658                                                                                             | 77 min  |

The lighting split follows section 8: the daylight (`Daylight`, the first `castShadow` MapDef light)
is the real-time light, so pass A bakes the dome, the three LED strips, the fridge lamp and the sky
fill whole (median irradiance 0.0024) and pass B the sun's bounce alone. Pass B's median is 0: the
sun through the window lands on a strip of counter and a patch of floor, and most texels get no
measurable bounce from it. The kitchen's atlas density (134 texels/m) is lower than the laundry's
(171) and the bedroom's (175) because the kitchen has about twice the lit surface (164 m² of
unhidden area at the 40× scale). The contact sheet shows no grain or dark triangles.

#### Budgets

| Budget                 | Limit   | Kitchen                                                                     |
| ---------------------- | ------- | --------------------------------------------------------------------------- |
| Bundle on disk         | ≤ 40 MB | 7.46 MB without `props/` and `room/` (`budget.bytes` 7 456 658)             |
| Static draw calls      | ≤ 300   | 152 in the files: `scene.glb` 131 (one per material), decals and scatter 21 |
| Static triangles, low  | ≤ 400 k | 91 703: `scene.glb` 70 725, decals and instanced scatter 20 978             |
| Static triangles, high | ≤ 1 M   | the same: one level of detail                                               |

`tests/art/budget.test.ts` and `tests/art/bundle.test.ts` pass on the committed bundle.

#### The whole frame

Measured like P106: production build (`npm run preview`), headless Chromium with SwiftShader,
`/demos/kitchen-layout.html?card=0&quality=<q>&touch=0&perf=1` with art on, the pawn sent to each
camera's Go-to place (`window.__tour.goTo('camera:<name>')`), `renderer.info` with `autoReset` off
and reset once per frame, the maximum over ten frames (2026-12-29). Low is the emulated Pixel 7 in
landscape, high a 1280 × 720 desktop viewport. No console errors on either run.

| Camera   | low (Pixel 7 landscape, 1294 × 540): calls / triangles | high (1280 × 720): calls / triangles |
| -------- | ------------------------------------------------------ | ------------------------------------ |
| overview | 54 / 37 k                                              | 186 / 119 k                          |
| sink     | 40 / 15 k                                              | 104 / 60 k                           |
| stove    | 64 / 30 k                                              | 161 / 96 k                           |
| fridge   | 66 / 29 k                                              | 150 / 88 k                           |
| table    | 131 / 70 k                                             | 290 / 164 k                          |
| floor    | 132 / 68 k                                             | 253 / 160 k                          |

Textures 119–124 (low) and 137–143 (high), programs 31 and 40. The bundle loads in 25 s on the
emulated phone and 67 s on the desktop viewport under SwiftShader. The median frame is 0.25–0.52 s
on low and 0.84–1.08 s on high (a CPU rasterizer, so only the ratios mean anything).

The first high run measured **304 calls at `table`**, over §12's 300. That stop looks across the
floor under the table at both counters and the fridge. It is the sun's shadow pass (38), the main
pass (138), GTAO's normal pass (99), the view model (7) and 22 post quads. The normal pass drew
about 96 static meshes, a third of them knobs, rivets, magnets, labels and stems with a few square
centimetres of surface each. `applyArtScene` now flags two kinds of static mesh `userData.noAO`
(skipped by `ScaledGTAOPass`, P92):

- the lit panels (`emissive-*`) and glass (`skipsAmbientOcclusion`): light sources, and glass
  passes the ambient light;
- meshes with under `AO_MIN_AREA` (40 game m², a 16 cm square at the 40× scale) of world-space
  surface (`meshArea`, after the per-material merge): too small to occlude at AO scale.

`table` went from 304 to 290 on high, `floor` from 270 to 253 and the overview from 191 to 186. Low
has no GTAO and is unchanged. The laundry room and the bedroom get the same flags, so their high
frames lose a few normal-pass draws.

#### Lit panels

The `emissive` family's slots were drawn as plain lightmapped surfaces. Only the bulb's globe had a
glow (`applyGlobeGlow`), and the bake puts no light from the panels in the atlas (P113's decision:
the Cycles lights carry the light). The kitchen's LED strips, hood lamps, fridge lamp, dome and
clock therefore rendered dark. `applyPanelGlow` (`lightmapped.ts`) gives every `emissive-*` slot its
albedo as emissive (tint × map) at the radiance the stills draw for camera rays (`PANEL_GLOW`, from
`rooms/kitchen_scene.py` `EMISSIVE_RADIANCE`: LED strips 8, hood lamps and fridge lamp 6, dome 2.5,
clock 0.5 W/m²/sr). The renderer's exposure is the map exposure, so the lamps clip to white as in the
stills. A slot without a figure glows at `DEFAULT_PANEL_GLOW` (2, the placeholder strength of
`lib/materials.py`), so the bedroom's laptop screen and night-light now glow as its stills show them.

#### Lit screens (P166)

At `DEFAULT_PANEL_GLOW` the bedroom's laptop screen was a white field: 2 W/m²/sr × exposure 32 clips
every texel, so neither the `emissive-screen` tint nor the panel's smudges showed, and at 5 m it was
the brightest thing in the room. Its light in the bake is only 40 lm next to the drum's 1100 lm.
Screens now have their own path, written for every screen (the Home Theater's TV is on the same slot):

- **The picture.** `pack.ts` generates `screen-desktop` (`SCREENS`, `desktopAlbedo`): a 1 k desktop
  with a wallpaper, three windows with title bars, text-like glyph lines and colour blocks, icons and a
  taskbar. It has no family, so `emissive` stays `emissive-panel`, and `MATERIAL_SETS` gives it to
  `emissive-screen`. It is a 35 KB ETC1S albedo plus a flat 16 px normal and ORM. Shared textures
  went from 10.29 to 10.32 MB of the 24 MB budget. `--procedural <id>` packs one generated set and
  merges it into `index.json`, so no CC0 set has to be fetched and every other file stays
  byte-identical. A new screen takes a seed, a wallpaper and an accent colour.
- **The frame.** The bake's UV0 is a box projection in real meters, which crops and foreshortens a
  picture on the laptop's 42° face. `fitScreenUv` (`lightmapped.ts`) rewrites each screen mesh's UV0
  to span its face once, upright: up is world +Y projected onto the face, and `v` is 0 at the top.
- **The glow.** `applyScreenHooks` reads the picture after `color_fragment`, so it does not depend
  on when the textures arrive: they load after `applyArtScene`, and `applyPbrTextures` resets the
  colour. The picture becomes the emission at `SCREEN_GLOW` (0.04). The window paper (sRGB 0.92) is
  then 1.07 exposed at exposure 32, which ACES shows at 0.89, under the clip and under the bloom
  threshold (2). The diffuse term is dropped (`SCREEN_GLASS_ALBEDO` 0), because the atlas lights the
  screen face with the bake's own `LaptopScreen` light, which washed the picture to white as an
  albedo. The room still shows in the glass through the environment reflection.
- **The pixels.** One texel is one panel pixel (`SCREEN_PIXELS`, 1024 across 0.23 m, a 0.22 mm
  pitch). The shader multiplies the emission by a procedural pixel mask: a black matrix taking 20 %
  of each cell and of each subpixel stripe, and R, G, B stripes at half strength (`SCREEN_MASK`),
  normalised to a mean of 1. The mask fades to 1 as a panel pixel drops under a screen pixel
  (`fwidth`, 0.3 to 0.9), so Macro at 0.5 m shows the grid and the stripes, and from across the
  room the screen keeps its brightness without moiré. This replaces the detail pair the issue
  suggested: a detail normal and roughness cannot modulate emission, and the shader mask costs no
  texture bytes.
- **The bezel.** `plastic-laptop` is graphite (`0x303236`, albedo about 0.02) instead of silver, so
  the lit screen has a dark frame at 5 m.

The night-light (`emissive-nightlight`) and the receiver display keep `emissive-panel` and
`applyPanelGlow`, unchanged. Before and after stills of the tour's `laptop-screen`, `desk`,
`bookshelf` and `night-light` stops are in the P166 PR.

#### Screenshots beside the stills

`docs/art/kitchen/p115/<camera>.jpg`: the P113 Cycles still on the left and the game on the right,
at the six `MapDef` camera poses (`node scripts/screenshot.ts --map kitchen --art --width 960
--height 540`, the scene demo with the art on). The layout and the light match. The P113 stills
use the flat placeholder colour per family, and the game shows the CC0 sets. Three looks for the art
tour (P116) to judge: the dishwasher front and the hood read as a dark, rough scan rather than
brushed steel; the oranges' pitted `food-orange` skin has dark speckles; the granite reads busier
than the stills' flat counter.

#### Ambience

`KITCHEN.ambience` plays three seamless loops on the music bus (`sounds.ts`, `ambience.ts`), each
placed from `KITCHEN_LANDMARKS`:

| Key              | Sound             | Period | Where                                                    | Recipe                                                                                                                                   |
| ---------------- | ----------------- | ------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `fridge-hum`     | `ambFridgeHum`    | 4 s    | low at the back of the fridge (`fridgeTop` at 6 m)       | the compressor's 120 Hz hum with a second line half a hertz off (a slow beat), 60, 240 and 360 Hz, and the condenser fan's soft hiss     |
| `range-hood-fan` | `ambRangeHoodFan` | 4 s    | in the hood, 4 m under its top (`hood`, y 68)            | a dull rush of air (300 Hz low-passed noise with a slight 0.5 Hz wobble), the 90 Hz blade-pass tone and the shaft rate under it          |
| `faucet-drip`    | `ambFaucetDrip`   | 4 s    | at the water standing in the basin (`basin` + 6 m, y 34) | three drops a period at 0.4, 1.6 and 2.8 s, each a 30 ms plink that rises in pitch (`chirp`) over the tick of the impact, silent between |

`LoopLayer.chirp` (`synth.ts`) is new: a tonal layer's frequency becomes `freq × (1 + chirp ×
pulse)`, with the pulse following the layer's LFO. With full depth the layer is silent between
pulses, so the loop's seam stays clean. The hood fan was first a two-band noise (1.4 kHz hiss over a
260 Hz rumble). At 8 kHz its seam step was 0.29, over the seamless-loop test's 0.15, because any
second noise band in the seed-11 render landed a large step on the seam. It is one 300 Hz band now,
the sound of air through the mesh filters.

The reverb is the new `tiled-room` preset (`buses.ts`): decay 1.1 s, pre-delay 7 ms, damping
6.5 kHz, wet 1.3. The kitchen is the laundry room's size, but its tiles, tiled backsplash, granite,
steel and glass leave little to soak the sound up. It is the longest, brightest and wettest tail of
the three presets, with its first reflection a touch earlier than the laundry's. The sound board
(`/demos/audio.html?ambience=kitchen`) has the kitchen in its map switch, and the three loops are
among the catalog buttons.

The issue named a stove igniter click; `KITCHEN.ambience` has the range hood fan instead, and the
stove is an electric coil range (no igniter). The map's keys were kept.

#### Smoke

The preview smoke derives its manifests from the registry, so `/maps/kitchen/art.json` and its
files are checked by type, and `kitchen-layout` runs as an art page (150 s, the loading bar
must go). A 1v3 match on the map (`kitchen-layout?bots=3&skill=3`, production build, art on, 120 s)
had no console errors. The same match with `?art=0` logged `findPath` errors from the bot route
graph (`routeGraph.ts`: an edge in a chain with no matching entry, `reading 'detour'`). They come and
go between runs, so they don't depend on the art; filed as P172 (#320).

### The Home Theater (P123)

`HOME_THEATER.art = { manifest: '/maps/theater/art.json' }`: `theater-layout` and every client demo
on the map load the bundle behind the loading bar (`?art=0` keeps the grey box). The theater has no
movers and no scheduled render nodes: the subwoofer pads fire on their schedule in the game, and the
subs' cones stay still in the bundle. The `emissive-*` slots (the screen, the receiver display, the
tealight flame) light up through P115's `applyPanelGlow` and P166's screen path, unchanged.
Collision, the nav bake, routes, links and the bot tests are unchanged.

#### The production bake

`bash tools/art/build/build-map.sh theater --stills` on a 4-core container (Blender 4.5.18,
2026-12-30), at the full production preset (2048² atlas, **512 spp × 2**), detached (`setsid
nohup`). The first run stopped at the bake with "no exposure for theater": the stills record keeps
none, and P121 left the `EXPOSURE` row to this packet. With `EXPOSURE["theater"] = 22.6274`
(`bake/common.py`, P121's metered +6.00 stops opened down 1.5) the chain re-ran `--from bake`. The
`textures`, `props` and `details` steps reproduced the committed files byte for byte. `room` rebuilt
`shell.glb` with 36 bytes of float noise and `--stills` re-rendered the nine reference stills at the
same luminance percentiles (±0.002), so the committed shell and stills were kept, as for the laundry
room and the kitchen. No `build-theater.sh` is needed: `carpet-floor` was already a shell prefix and
the room centre is the capture point P121 chose. `contact_sheet.py` `SPOTS["theater"]` puts the six
spheres at the carpet centre, the popcorn bowl, the right trench, the back lane, the bench and a
tower top (`docs/art/theater/bake/contact-sheet.jpg`).

| Step        | Result                                                                                                                           | Time    |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------- | ------- |
| assembly    | 98 meshes, 54 687 faces (12 471 hidden), 5 495 islands; no movers                                                                | 1 s     |
| lightmaps   | 2048² atlas, 152.4 texels/m (6.56 mm) on the big surfaces, coverage 0.67, 512 spp × 2; shell check 0 of 186 seen from 1 620 eyes | 77 min  |
| probes      | 8 × 6 × 7 grid, 309 of 336 valid, 256 spp; the screen's direct term left to the renderer                                         | 4.0 min |
| environment | six 256² faces at 384 spp at the room centre to a 1024 × 512 RGBA16F equirect                                                    | 47 s    |
| pack        | `scene.glb` 1.33 MB, atlas 1.46 MB (12 mips), `env.ktx2` 2.00 MB, `probes.bin` 36 KB, `decals/` 0.53 MB                          | 23 s    |
| total       | `art.json` `budget.bytes` 5 361 913                                                                                              | 83 min  |

The split follows P121's rule (section 13): the screen is the real-time light (the first
`castShadow` MapDef light), so pass A bakes the sconces, the receiver display and the tealight whole
(median irradiance 0.00043: a dark room) and pass B the screen's bounce alone (median 0.0030). The
atlas is the smallest of the four maps (median irradiance 0.008, max 2.27 at the sconce globes), and
its RGBM range (2.22) is set by the sconces. The contact sheet shows no grain or dark triangles. The
trench sphere is near black, as P121's `trench` still is: bounce light only.

#### Budgets

| Budget                 | Limit   | Home Theater                                                              |
| ---------------------- | ------- | ------------------------------------------------------------------------- |
| Bundle on disk         | ≤ 40 MB | 5.36 MB without `props/` and `room/` (`budget.bytes` 5 361 913)           |
| Static draw calls      | ≤ 300   | 95 in the files: `scene.glb` 80 (one per material), decals and scatter 15 |
| Static triangles, low  | ≤ 400 k | 73 166: `scene.glb` 54 708, decals and instanced scatter 18 458           |
| Static triangles, high | ≤ 1 M   | the same: one level of detail                                             |

`tests/art/budget.test.ts` and `tests/art/bundle.test.ts` pass on the committed bundle.

#### The whole frame

Production build (`npm run preview`), headless Chromium with SwiftShader,
`/demos/theater-layout.html?card=0&quality=<q>&touch=0&perf=1` with art on, the pawn sent to each
camera's Go-to place (`window.__tour.goTo('camera:<name>')`), 3 s to settle, then the maximum over
ten frames (2026-12-30). The layout demo does not reset `renderer.info` once per frame (only the art
tours do), so the count wraps the page's WebGL `drawArrays`/`drawElements` (and the instanced forms)
and resets on each animation frame: every pass, shadow maps and post quads included. Low is the
emulated Pixel 7 in landscape, high a 1280 × 720 desktop viewport. No console errors on either run.

| Camera   | low (Pixel 7 landscape, 1294 × 540): calls / triangles | high (1280 × 720): calls / triangles |
| -------- | ------------------------------------------------------ | ------------------------------------ |
| overview | 71 / 58 k                                              | 174 / 120 k                          |
| screen   | 133 / 73 k                                             | 202 / 124 k                          |
| couch    | 98 / 64 k                                              | 195 / 122 k                          |
| table    | 122 / 73 k                                             | 194 / 123 k                          |
| sub      | 91 / 59 k                                              | 164 / 101 k                          |
| bezel    | 97 / 66 k                                              | 171 / 117 k                          |

All six are within §12 (300 calls, 400 k triangles on low) on both presets: the worst is `screen` at
202 calls on high. Textures 97–102 (low) and 112 (high). The bundle loads in 26 s on the emulated
phone and 72 s on the desktop viewport under SwiftShader. The median frame is 0.38–0.57 s on low and
1.12–1.33 s on high (a CPU rasterizer, so only the ratios mean anything). On high the screen's
point light renders a six-face cube shadow map each frame. A spot facing the room (P185) would need
one face.

#### Screenshots beside the stills

`docs/art/theater/p123/<camera>.jpg`: the P121 Cycles still on the left and the game on the right,
at the six `MapDef` camera poses (`node scripts/screenshot.ts --map home-theater --art --width 960
--height 540`). The layout, the dim exposure and the sconce pools match. The stills use the flat
placeholder colour per family, and the game shows the CC0 sets (the blue carpet, the plaid floor
cushions, the wood grain of the table and bench). Two gaps, filed as packets:

- **The wall round the screen glows** (P185, #343). The screen's real-time light is a
  `PointLight` 9 m in front of the glass, so it lights the wall above the panel and the panel's
  border, which a panel never does. P121 predicted this. The fix is a forward spot in the renderer.
  The MapDef light has to stay a `point` because the Cycles rig and `theater-room.test.ts` read it,
  so it is outside this packet's paths.
- **The screen shows a computer desktop** (P186, #344). `emissive-screen` gets P166's
  `screen-desktop` picture on every map. The theater needs a film frame of its own.

#### Ambience

`HOME_THEATER.ambience` plays three seamless loops on the music bus (`sounds.ts`, `ambience.ts`), each
placed from `HOME_THEATER_LANDMARKS`:

| Key               | Sound               | Period | Where                                                                  | Recipe                                                                                                                                                                                   |
| ----------------- | ------------------- | ------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `film-soundtrack` | `ambFilmSoundtrack` | 8 s    | the centre speaker's grille on the bench under the screen (0, 22, −60) | a minor chord of strings (A, E, A, C) swelling over the period, their bowing as a 500 Hz band of noise, dialogue as a 900 Hz murmur at two beating syllable rates under a sentence swell |
| `subwoofer-beat`  | `ambSubwooferBeat`  | 1.5 s  | between the two sub pads, halfway up the cubes (0, 9, −61)             | a kick at the start of each pad's active window (0 and 0.75 s): a 90 Hz punch, a 45 Hz thump, the port's chuff and a 35 Hz body ringing 0.15 s in                                        |
| `receiver-fan`    | `ambReceiverFan`    | 4 s    | inside the receiver under its vents (35, 22, −64)                      | a 40 mm fan's airflow (noise to 1.8 kHz), its 350 Hz blade pass and a harmonic, the transformer's 100 Hz hum; steady                                                                     |

The subs' loop follows the pads' schedule (`SUB_SCHEDULE`, P117: 0.6 s of every 1.5 s, the right
pad half a cycle on) in its shape: one 1.5 s cycle whose LFO, at two cycles a period, peaks 50 ms
into each window. The test reads the period, the active time and the phases from the map's pads.
The ambience starts its loops when the audio context runs, not on a tick, so the kick is not locked
to the pad's phase in a match: it keeps the pads' tempo. Locking it needs a start offset on
`LoopCue` and the sim time in the ambience plugin (`audioSystem.ts`, `client/plugins.ts`). That is a
small change if the art tour (P124) finds the drift matters. Bass does not localize, so one source
between the two subs stands for both.

The reverb is the new `soft-room` preset (`buses.ts`): decay 0.4 s, pre-delay 16 ms, damping 2.2
kHz, wet 0.6. The room has wall-to-wall carpet, a deep couch, a bean bag, cushions and blankets, and
it is built to kill reflections: the shortest, darkest and driest tail of the four presets, with its
first reflection the latest. The sound board (`/demos/audio.html?ambience=home-theater`) has the
theater in its map switch, and the three loops are among the catalog buttons.

#### Smoke

The preview smoke derives its manifests from the registry, so `/maps/theater/art.json` and its
files are checked by type, and `theater-layout` runs as an art page (150 s, the loading bar must
go). A 1v3 match on the map (`theater-layout?bots=3&skill=3`, production build, art on, 120 s) had
no console errors.
