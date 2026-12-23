#!/usr/bin/env bash
# The whole laundry art chain, end to end (P75, docs/ART.md "Building a map"):
#
#   bash tools/art/build/build-laundry.sh [--quality production|preview] [--only steps] [--from step]
#                                         [--stills] [--atlas N] [--samples N]
#
# Steps, in order (comma list for --only; --from starts the chain at one):
#   setup     npm run art:setup + art:check (Blender, KTX-Software into .tools/)
#   fetch     npm run art:fetch -- --res 1k (CC0 sets into .cache/cc0/)
#   textures  npm run art:textures (public/maps/shared/textures/)
#   props     every tools/art/blender/props/<name>.py (public/maps/<map>/props/)
#   room      rooms/<map>_shell.py (public/maps/<map>/room/)
#   details   tools/art/decals/run.sh (decal KTX2s), then rooms/<map>_scene.py with the
#             detail export (decals.glb, scatter.glb); --stills also renders the six
#             reference stills into docs/art/<map>/
#   bake      npm run art:bake -- <map> --quality <q> --force-scene: lightmaps, probes,
#             environment, pack (public/maps/<map>/art.json and friends), contact sheet
#
# Default quality is production (2 k atlas, 512 spp; about an hour on 4 cores). Every
# step is idempotent and leaves only committed outputs under public/ and docs/art/.
# M6 maps copy this file, change MAP and the shell/scene script names, and add their
# props directory if it differs.
set -euo pipefail

MAP="laundry"
SHELL_PY="rooms/${MAP}_shell.py"
SCENE_PY="rooms/${MAP}_scene.py"
STEPS="setup fetch textures props room details bake"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
RUN="$ROOT/tools/art/blender/run.sh"

quality="production"
only=""
from=""
stills=0
bake_extra=()
while [ $# -gt 0 ]; do
  case "$1" in
    --quality) quality="$2"; shift 2 ;;
    --only) only="$2"; shift 2 ;;
    --from) from="$2"; shift 2 ;;
    --stills) stills=1; shift ;;
    --atlas|--samples) bake_extra+=("$1" "$2"); shift 2 ;;
    -h|--help) sed -n '2,21p' "$0"; exit 0 ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
case "$quality" in preview|production) ;; *) echo "--quality must be preview or production" >&2; exit 2 ;; esac
for s in ${only//,/ } $from; do
  case " $STEPS " in *" $s "*) ;; *) echo "unknown step $s (steps: $STEPS)" >&2; exit 2 ;; esac
done

started=0
want() {
  if [ -n "$only" ]; then
    case ",$only," in *",$1,"*) return 0 ;; *) return 1 ;; esac
  fi
  if [ -n "$from" ] && [ "$started" = 0 ]; then
    [ "$1" = "$from" ] && started=1 || return 1
  fi
  return 0
}
t0=$(date +%s)
step() { echo "[build-$MAP] $1 ($(( $(date +%s) - t0 )) s elapsed)"; }

cd "$ROOT"

if want setup; then
  step "setup"
  npm run -s art:setup
  npm run -s art:check
  [ -x tools/art/node_modules/.bin/gltf-transform ] || npm ci --prefix tools/art
fi

if want fetch; then
  step "fetch CC0 sets (1k)"
  npm run -s art:fetch -- --res 1k
fi

if want textures; then
  step "textures"
  npm run -s art:textures
fi

if want props; then
  for py in tools/art/blender/props/*.py; do
    name="$(basename "$py" .py)"
    case "$name" in _*) continue ;; esac # shared helpers (_appliance, _place)
    step "prop $name"
    "$RUN" "props/$name.py" >/dev/null
  done
fi

if want room; then
  step "room shell"
  "$RUN" "$SHELL_PY" >/dev/null
fi

if want details; then
  step "decal textures"
  bash tools/art/decals/run.sh
  if [ "$stills" = 1 ]; then
    step "scene assembly, detail export and reference stills"
    "$RUN" "$SCENE_PY" >/dev/null
  else
    step "scene assembly and detail export"
    "$RUN" "$SCENE_PY" --no-stills >/dev/null
  fi
fi

if want bake; then
  step "bake ($quality)"
  bash tools/art/pack/art-bake.sh "$MAP" --quality "$quality" --force-scene "${bake_extra[@]}"
fi

step "done"
