#!/usr/bin/env bash
# Source me: `source tools/art/env.sh`. Exports BLENDER, TOKTX, KTX and LD_LIBRARY_PATH.
_art_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export BLENDER="$_art_root/.tools/blender/blender"
export TOKTX="$_art_root/.tools/ktx/usr/bin/toktx"
export KTX="$_art_root/.tools/ktx/usr/bin/ktx"
export LD_LIBRARY_PATH="$_art_root/.tools/ktx/usr/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
unset _art_root
