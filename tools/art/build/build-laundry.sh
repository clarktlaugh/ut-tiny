#!/usr/bin/env bash
# The laundry room's whole art chain (P75): build-map.sh with its map; same options.
#
#   bash tools/art/build/build-laundry.sh [--quality production|preview] [--only steps] [--from step]
#                                         [--stills] [--atlas N] [--samples N]
#
# M6 maps add a build-<dir>.sh like this one, or call build-map.sh <dir> directly.
set -euo pipefail
exec bash "$(dirname "${BASH_SOURCE[0]}")/build-map.sh" laundry "$@"
