# Art toolchain

Offline tools for the M5/M6 art packets; nothing here ships in the Vite build. Handbook: [`docs/ART.md`](../../docs/ART.md) (P62).

1. `npm run art:setup` downloads Blender 4.5 LTS and KTX-Software 4.3.2 into `.tools/` (gitignored, idempotent, no root).
2. `npm run art:check` prints versions and proves Cycles loads headless (`CYCLES_OK`).
3. `source tools/art/env.sh` exports `BLENDER`, `TOKTX`, `KTX`, `LD_LIBRARY_PATH`.
4. `npm ci --prefix tools/art` installs gltf-transform, meshoptimizer and sharp (pinned).
5. `npm run art:fetch -- --set <id> --res 1k` downloads a CC0 set from `sources.json` into `.cache/cc0/<id>/` (md5-verified; re-runs are no-ops). Omit `--set` for all.
6. `npm run art:mapdef -- --verify` dumps every map registered in `src/maps/index.ts` to `.cache/<key>.mapdef.json` for Blender, writes the registry to `.cache/maps.json` (key, name, art `dir`, MapDef JSON, manifest) and checks brush, spawn and pickup counts; `-- --map <key|dir>` dumps one. The other tools refresh it when a map module changes.
7. Every art tool takes a map by key or art directory (`laundry-room` or `laundry`, docs/ART.md §5; default `laundry`): Blender scripts get it from `--map` or their folder (`props/<dir>/`, `rooms/<dir>_*.py`) through `blender/lib/maps.py`, shell scripts through `blender/lib/maps.sh`.
8. Run Blender scripts with `tools/art/blender/run.sh <script.py|<dir>/<prop>|<prop>> [args]` (it refreshes the MapDef JSONs), or `"$BLENDER" -b --python <script.py> -- <args>`.
9. Process glTF with `npx --prefix tools/art gltf-transform ...`; compress textures with `"$TOKTX"`.
10. Downloads and bakes under `.cache/` are never committed; commit only final assets.
11. Build scripts (see `package.json`): `art:textures` packs the CC0 sets, `art:props -- <name>` (or `-- <dir>/<name>`) exports a prop from `blender/props/<dir>/`, `art:room -- <map>` the room shell, `art:scene -- <map>` the assembled scene, `art:decals -- <map>` the decal KTX2s from `decals/<dir>.ts`, `art:bake -- <map> --quality preview|production` the lightmaps, probes and environment. `<map>` defaults to `laundry`.
12. `bash tools/art/build/build-map.sh <map>` runs one map's whole chain (`build-laundry.sh` is the laundry room's wrapper; `--only`, `--from`, `--quality`, `--stills`).
