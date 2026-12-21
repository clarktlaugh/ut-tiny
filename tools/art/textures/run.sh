#!/usr/bin/env bash
# Rebuilds public/maps/shared/textures/ (P64). Run it as `npm run art:textures`.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
source tools/art/env.sh
exec node tools/art/textures/pack.ts "$@"
