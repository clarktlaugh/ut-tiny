#!/usr/bin/env bash
# Runs a Blender script headless with the .tools Blender (docs/ART.md, "The prop pattern").
#
#   tools/art/blender/run.sh props/laundry/washer.py [--still machines] [--out public/maps/laundry/props]
#   tools/art/blender/run.sh laundry/washer     # same: <dir>/<name> means props/<dir>/<name>.py
#   tools/art/blender/run.sh washer             # same: a bare name finds props/*/<name>.py
#   tools/art/blender/run.sh rooms/laundry_shell.py
#   npm run art:props -- washer
#
# A bare name that two maps share needs `--map <key|dir>` (or the <dir>/<name> form). The
# script's map is its folder (props/<dir>/, rooms/<dir>_*.py) or --map (tools/art/blender/lib/maps.py).
# Keeps .cache/maps.json and every .cache/<key>.mapdef.json fresh (npm run art:mapdef) and
# installs tools/art/node_modules (gltf-transform) when missing.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
# shellcheck source=../env.sh
source "$ROOT/tools/art/env.sh"
# shellcheck source=lib/maps.sh
source "$HERE/lib/maps.sh"

[ -x "$BLENDER" ] || { echo "Blender missing at $BLENDER; run: npm run art:setup" >&2; exit 1; }
[ $# -ge 1 ] || { echo "usage: run.sh <script.py|<dir>/<prop>|prop-name> [args]" >&2; exit 2; }
[ -x "$ROOT/tools/art/node_modules/.bin/gltf-transform" ] || npm ci --prefix "$ROOT/tools/art"

art_maps_refresh

script="$1"; shift
# --map among the script's arguments narrows a bare prop name to that map's folder.
map_dir=""
prev=""
for a in "$@"; do
  case "$a" in --map=*) map_dir="$(art_map "${a#--map=}" dir)" ;; esac
  [ "$prev" = "--map" ] && map_dir="$(art_map "$a" dir)"
  prev="$a"
done

case "$script" in
  /*) ;;
  *.py)
    if [ -f "$HERE/$script" ]; then
      script="$HERE/$script"
    elif [[ "$script" == props/*.py && "$script" != props/*/*.py ]]; then
      script="${script#props/}"; script="${script%.py}"   # props/<name>.py from before P96
    else
      script="$HERE/$script"
    fi
    ;;
  */*) script="$HERE/props/$script.py" ;;
esac
case "$script" in
  /*) ;;
  *)
    # A bare prop name: the map's folder when --map names one, else the one folder that has it.
    if [ -n "$map_dir" ]; then
      script="$HERE/props/$map_dir/$script.py"
    else
      found=()
      for f in "$HERE"/props/"$script".py "$HERE"/props/*/"$script".py; do
        [ -f "$f" ] && found+=("$f")
      done
      if [ ${#found[@]} -gt 1 ]; then
        echo "prop $script is in ${found[*]#"$HERE/"}; pass --map <key|dir> or <dir>/$script" >&2
        exit 2
      fi
      script="${found[0]:-$HERE/props/$script.py}"
    fi
    ;;
esac
[ -f "$script" ] || { echo "no script $script" >&2; exit 2; }

cd "$ROOT"
exec "$BLENDER" -b --factory-startup --python-exit-code 1 --python "$script" -- "$@"
