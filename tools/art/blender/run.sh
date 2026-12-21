#!/usr/bin/env bash
# Runs a Blender prop script headless with the .tools Blender (docs/ART.md, "The prop pattern").
#
#   tools/art/blender/run.sh props/washer.py [--still machines] [--out public/maps/laundry/props]
#   tools/art/blender/run.sh washer            # same: a bare name means props/<name>.py
#   npm run art:props -- washer
#
# Keeps .cache/laundry-room.mapdef.json fresh (npm run art:mapdef) and installs
# tools/art/node_modules (gltf-transform) when missing.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
# shellcheck source=../env.sh
source "$ROOT/tools/art/env.sh"

[ -x "$BLENDER" ] || { echo "Blender missing at $BLENDER; run: npm run art:setup" >&2; exit 1; }
[ $# -ge 1 ] || { echo "usage: run.sh <script.py|prop-name> [args]" >&2; exit 2; }
[ -x "$ROOT/tools/art/node_modules/.bin/gltf-transform" ] || npm ci --prefix "$ROOT/tools/art"

script="$1"; shift
case "$script" in
  /*) ;;
  *.py) script="$HERE/$script" ;;
  *) script="$HERE/props/$script.py" ;;
esac
[ -f "$script" ] || { echo "no script $script" >&2; exit 2; }

mapdef="$ROOT/.cache/laundry-room.mapdef.json"
src="$ROOT/src/maps/laundry-room.ts"
if [ ! -f "$mapdef" ] || [ "$src" -nt "$mapdef" ]; then
  (cd "$ROOT" && npm run -s art:mapdef >/dev/null)
fi

cd "$ROOT"
exec "$BLENDER" -b --factory-startup --python-exit-code 1 --python "$script" -- "$@"
