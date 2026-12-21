#!/usr/bin/env bash
# Rebuilds public/maps/shared/textures/ (P64). `npm run art:textures` should call this once
# package.json can carry the script: "art:textures": "bash tools/art/textures/run.sh".
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
source tools/art/env.sh
exec node tools/art/textures/pack.ts "$@"
