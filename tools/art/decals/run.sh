#!/usr/bin/env bash
# Rebuilds public/maps/laundry/decals/ (P74): SVG -> PNG (sharp) -> KTX2 (toktx) + index.json.
#   bash tools/art/decals/run.sh [--only <name>]
# Needs `npm run art:setup` (toktx) and `npm ci --prefix tools/art` (sharp).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
source tools/art/env.sh
[ -d tools/art/node_modules/sharp ] || npm ci --prefix tools/art
exec node tools/art/decals/build.ts "$@"
