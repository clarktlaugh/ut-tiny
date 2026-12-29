#!/usr/bin/env bash
# A map's room shell or scene assembly (P96): `npm run art:room -- <map>`, `npm run art:scene -- <map>`.
#
#   bash tools/art/build/room.sh shell|scene [<key|dir>] [script args]
#
# Runs tools/art/blender/rooms/<dir>_shell.py or <dir>_scene.py; <map> defaults to laundry,
# so `npm run art:scene -- --no-stills` is still the laundry room.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
# shellcheck source=../blender/lib/maps.sh
source "$ROOT/tools/art/blender/lib/maps.sh"
part="${1:-}"
case "$part" in shell|scene) shift ;; *) echo "usage: room.sh shell|scene [<key|dir>] [args]" >&2; exit 2 ;; esac
dir="laundry"
if [ $# -gt 0 ] && [[ "$1" != -* ]]; then
  art_maps_refresh
  dir="$(art_map "$1" dir)"
  shift
fi
exec bash "$ROOT/tools/art/blender/run.sh" "rooms/${dir}_${part}.py" "$@"
