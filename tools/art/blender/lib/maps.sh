# The map registry for the art shell scripts (P96, docs/ART.md section 5). Source it with
# ROOT set to the repository root:
#
#   source "$ROOT/tools/art/blender/lib/maps.sh"
#   art_maps_refresh                 # .cache/maps.json + every .cache/<key>.mapdef.json, when stale
#   art_map laundry key              # -> laundry-room   (look up by key or dir)
#   art_map laundry-room dir         # -> laundry
#   art_map_dirs                     # every registered dir, build order, one per line
#
# `npm run art:mapdef` writes the table from src/maps/index.ts; fields are key, name, dir,
# mapdef (.cache/<key>.mapdef.json) and art (the manifest URL, or null).

# Rewrites the table and the MapDef JSONs when one is missing or a map module is newer.
art_maps_refresh() {
  local table="$ROOT/.cache/maps.json" stale=0 f
  [ -f "$table" ] || stale=1
  if [ "$stale" = 0 ]; then
    for f in "$ROOT"/src/maps/*.ts "$ROOT"/src/sim/types.ts; do
      [ "$f" -nt "$table" ] && { stale=1; break; }
    done
  fi
  if [ "$stale" = 0 ]; then
    while IFS= read -r f; do
      [ -f "$ROOT/$f" ] || { stale=1; break; }
    done < <(node -e 'for (const m of require(process.argv[1])) console.log(m.mapdef)' "$table")
  fi
  if [ "$stale" = 1 ]; then
    (cd "$ROOT" && npm run -s art:mapdef >/dev/null)
  fi
}

# art_map <key|dir> <field>: prints the field of that map; fails (status 2) for an unknown map.
art_map() {
  node -e '
    const [table, want, field] = process.argv.slice(1);
    const rows = require(table);
    const row = rows.find((m) => m.key === want || m.dir === want);
    if (!row) {
      console.error(`no registered map ${want}; have ${rows.map((m) => `${m.key} (${m.dir})`).join(", ")} (src/maps/index.ts)`);
      process.exit(2);
    }
    console.log(row[field] ?? "");
  ' "$ROOT/.cache/maps.json" "$1" "$2"
}

# Every registered art directory, in build order.
art_map_dirs() {
  node -e 'for (const m of require(process.argv[1])) console.log(m.dir)' "$ROOT/.cache/maps.json"
}
