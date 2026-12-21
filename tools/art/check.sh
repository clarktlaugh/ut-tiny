#!/usr/bin/env bash
# Prints tool versions and proves Cycles loads in headless Blender.
set -euo pipefail
# shellcheck source=env.sh
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

for tool in "$BLENDER" "$TOKTX" "$KTX"; do
  [ -x "$tool" ] || { echo "missing $tool; run: npm run art:setup" >&2; exit 1; }
done

"$BLENDER" --version | head -1
"$TOKTX" --version
"$KTX" --version
"$BLENDER" -b --factory-startup --python-expr "
import bpy, addon_utils
addon_utils.enable('cycles', default_set=False)
bpy.context.scene.render.engine = 'CYCLES'
assert bpy.context.scene.render.engine == 'CYCLES'
import cycles
print('CYCLES_OK')
" | grep -E 'CYCLES_OK|Error|Traceback' || { echo "Cycles did not load" >&2; exit 1; }
