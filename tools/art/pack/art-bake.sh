#!/usr/bin/env bash
# The whole bake chain for one map (issue #143, docs/ART.md "The bake pattern"):
#
#   npm run art:bake -- <key|dir> --quality preview|production [--only lightmaps,probes,environment,pack,sheet]
#                                                          [--atlas 2048] [--samples N] [--force-scene]
#
# Any registered map (src/maps/index.ts) by key or art directory (laundry-room or laundry;
# default laundry): the directory names the scene script and the output, the key the MapDef.
# 1. MapDef JSON (art:mapdef) and the assembled scene (rooms/<map>_scene.py --no-stills
#    --no-detail: P74's decals and scatter ship in their own GLBs and stay out of the bake),
#    rebuilt when the sources are newer;
# 2. bake/lightmaps.py, bake/probes.py, bake/environment.py into .cache/bake/<map>/;
# 3. pack/pack-bundle.ts into public/maps/<map>/;
# 4. bake/contact_sheet.py into docs/art/<map>/bake/contact-sheet.jpg.
# Needs `npm run art:setup` once; installs tools/art/node_modules when missing.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
# shellcheck source=../env.sh
source "$ROOT/tools/art/env.sh"
RUN="$ROOT/tools/art/blender/run.sh"
# shellcheck source=../blender/lib/maps.sh
source "$ROOT/tools/art/blender/lib/maps.sh"

map=""
quality="preview"
only="lightmaps,probes,environment,pack,sheet"
force_scene=0
extra=()
while [ $# -gt 0 ]; do
  case "$1" in
    --quality) quality="$2"; shift 2 ;;
    --only) only="$2"; shift 2 ;;
    --force-scene) force_scene=1; shift ;;
    --atlas|--samples) extra+=("$1" "$2"); shift 2 ;;
    --no-denoise) extra+=("$1"); shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    --*) echo "unknown option $1" >&2; exit 2 ;;
    *) map="$1"; shift ;;
  esac
done
map="${map:-laundry}"
case "$quality" in preview|production) ;; *) echo "--quality must be preview or production" >&2; exit 2 ;; esac
for tool in "$BLENDER" "$TOKTX" "$KTX"; do
  [ -x "$tool" ] || { echo "missing $tool; run: npm run art:setup" >&2; exit 1; }
done
[ -x "$ROOT/tools/art/node_modules/.bin/gltf-transform" ] || npm ci --prefix "$ROOT/tools/art"

want() { case ",$only," in *",$1,"*) return 0 ;; *) return 1 ;; esac; }
t_start=$(date +%s)
lap() { echo "[art:bake] $1 ($(( $(date +%s) - t_start )) s elapsed)"; }

cd "$ROOT"
# The registry (.cache/maps.json from src/maps/index.ts): key or dir -> dir and MapDef JSON.
art_maps_refresh
map="$(art_map "$map" dir)" || exit 2
mapdef="$(art_map "$map" mapdef)"
scene_py="tools/art/blender/rooms/${map}_scene.py"
blend=".cache/${map}-scene.blend"
[ -f "$scene_py" ] || { echo "no scene script $scene_py for map $map" >&2; exit 2; }
stale=0
if [ "$force_scene" = 1 ] || [ ! -f "$blend" ]; then stale=1; fi
for f in "$scene_py" "$mapdef" public/maps/"$map"/room/*.glb public/maps/"$map"/props/*.glb tools/art/blender/lib/*.py; do
  [ -f "$blend" ] && [ "$f" -nt "$blend" ] && stale=1
done
if [ "$stale" = 1 ]; then
  lap "assembling $blend"
  "$RUN" "rooms/${map}_scene.py" --no-stills --no-detail --mapdef "$mapdef" >/dev/null
fi

if want lightmaps; then lap "lightmaps ($quality)"; "$RUN" bake/lightmaps.py "$map" --quality "$quality" "${extra[@]}" | grep -E "^(packed|baked|wrote|exported|lightmaps done|pack attempt)"; fi
if want probes; then lap "probes"; "$RUN" bake/probes.py "$map" --quality "$quality" | grep -E "^(baked|wrote|ambient)"; fi
if want environment; then lap "environment"; "$RUN" bake/environment.py "$map" --quality "$quality" | grep -E "^(rendered|environment done)"; fi
if want pack; then lap "pack"; node tools/art/pack/pack-bundle.ts "$map"; fi
if want sheet; then lap "contact sheet"; "$RUN" bake/contact_sheet.py "$map" | grep -E "^wrote"; fi
lap "done"
