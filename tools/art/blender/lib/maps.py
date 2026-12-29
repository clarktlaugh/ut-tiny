"""The map registry for the Blender scripts (P96, docs/ART.md section 5).

``npm run art:mapdef`` (``run.sh`` keeps it fresh) writes ``.cache/maps.json`` from
``src/maps/index.ts``: one row per registered map with its ``key`` (``laundry-room``,
the ``MapDef.name``), display ``name``, art directory ``dir`` (``laundry``), the MapDef
JSON path and the art manifest. A script picks its map, in this order, from

1. ``--map <key|dir>`` on the command line (after ``--``);
2. its own path: ``props/<dir>/<name>.py`` or ``rooms/<dir>_<part>.py``;
3. the first registered map (the laundry room), so the bare names of M5 keep working.

    from lib import maps
    m = maps.current()              # {"key", "name", "dir", "mapdef", "art"}
    maps.public_dir(m) / "props"    # public/maps/<dir>/props (absolute)
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
TABLE = ROOT / ".cache" / "maps.json"
BLENDER = ROOT / "tools" / "art" / "blender"


def table() -> list[dict]:
    """Every registered map, in build order."""
    if not TABLE.exists():
        raise FileNotFoundError(f"{TABLE} missing; run `npm run art:mapdef` (or tools/art/blender/run.sh)")
    return json.loads(TABLE.read_text())


def resolve(key_or_dir: str) -> dict:
    """The row whose ``key`` or ``dir`` is ``key_or_dir``; exits with the known maps if none."""
    rows = table()
    for row in rows:
        if key_or_dir in (row["key"], row["dir"]):
            return row
    known = ", ".join(f"{r['key']} ({r['dir']})" for r in rows)
    raise SystemExit(f"no registered map {key_or_dir!r}; have {known} (src/maps/index.ts)")


def dir_of_script(path: str | Path) -> str | None:
    """The art directory a script's location names: ``props/<dir>/x.py`` or ``rooms/<dir>_x.py``."""
    p = Path(path).resolve()
    try:
        rel = p.relative_to(BLENDER)
    except ValueError:
        return None
    parts = rel.parts
    if len(parts) == 3 and parts[0] == "props":
        return parts[1]
    if len(parts) == 2 and parts[0] == "rooms" and "_" in p.stem:
        return p.stem.split("_", 1)[0]
    return None


def running_script() -> str | None:
    """The script Blender was started with (``--python <path>``)."""
    argv = sys.argv
    for flag in ("--python", "-P"):
        if flag in argv:
            i = argv.index(flag)
            if i + 1 < len(argv):
                return argv[i + 1]
    return None


def map_arg() -> str | None:
    """``--map <key|dir>`` or ``--map=<key|dir>`` among the script's own arguments."""
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    for i, a in enumerate(argv):
        if a == "--map" and i + 1 < len(argv):
            return argv[i + 1]
        if a.startswith("--map="):
            return a.split("=", 1)[1]
    return None


def current(explicit: str | None = None) -> dict:
    """The map this run is for: ``explicit``, ``--map``, the script's folder, else the first."""
    choice = explicit or map_arg()
    if choice:
        return resolve(choice)
    script = running_script()
    found = dir_of_script(script) if script else None
    if found:
        return resolve(found)
    return table()[0]


def public_dir(row: dict) -> Path:
    """``public/maps/<dir>`` (absolute)."""
    return ROOT / "public" / "maps" / row["dir"]


def mapdef_path(row: dict) -> Path:
    """``.cache/<key>.mapdef.json`` (absolute)."""
    return ROOT / row["mapdef"]
