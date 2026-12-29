#!/usr/bin/env bash
# Rebuilds one map's decals (P74, P96): SVG -> PNG (sharp) -> KTX2 (toktx) + index.json.
#   bash tools/art/decals/run.sh [<key|dir>] [--only <name>]     (npm run art:decals -- <map>)
# <map> defaults to laundry; the spec module is tools/art/decals/<dir>.ts and the output
# public/maps/<dir>/decals/. Needs `npm run art:setup` (toktx) and `npm ci --prefix tools/art` (sharp).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"
source tools/art/env.sh
# shellcheck source=../blender/lib/maps.sh
source tools/art/blender/lib/maps.sh
[ -d tools/art/node_modules/sharp ] || npm ci --prefix tools/art
dir="laundry"
if [ $# -gt 0 ] && [[ "$1" != --* ]]; then
  art_maps_refresh
  dir="$(art_map "$1" dir)"
  shift
fi
exec node tools/art/decals/build.ts "$dir" "$@"
