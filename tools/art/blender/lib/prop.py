"""The driver every prop script calls: ``prop.run(name, brush_materials, build)``.

It resets the scene, loads the MapDef JSON, finds the prop's brush group,
computes the placement, calls ``build(col, group, origin)`` for the parts,
renders a still when asked (``--still <camera>``, ``--greybox`` for the
brushes instead of the model), and exports the GLB and bounds sidecar.

    run.sh props/laundry/washer.py              # export only (or: run.sh washer, laundry/washer)
    run.sh washer --still machines              # export and a Cycles still
    run.sh washer --still machines --greybox --no-export

The map (P96) comes from ``--map <key|dir>``, else the script's folder
(``props/<dir>/``), else the first registered map (``lib/maps.py``): its MapDef JSON is
``.cache/<key>.mapdef.json`` and the GLBs go to ``public/maps/<dir>/props/``.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import bpy

from . import brushes, export, maps, materials, mesh, render, units


def map_dir(explicit: str | None = None) -> str:
    """Repo-relative ``public/maps/<dir>`` of this run's map (see the module docstring)."""
    return f"public/maps/{maps.current(explicit)['dir']}"


def _args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="run.sh <prop>.py")
    p.add_argument("--map", default=None, help="map key or art directory (default: the script's folder, else the first registered map)")
    p.add_argument("--out", default=None, help="GLB and sidecar directory (repo-relative; default public/maps/<dir>/props, or the script's own)")
    p.add_argument("--mapdef", default=None, help="MapDef JSON (default .cache/<key>.mapdef.json of the map)")
    p.add_argument("--still", default=None, metavar="CAMERA",
                   help="render a still from this MapDef camera, `prop` for a three-quarter view, or `fit` to frame the parts")
    p.add_argument("--still-out", default=None, help="image path for --still (default tools/art/blender/renders/<name>-<camera>[-greybox].jpg)")
    p.add_argument("--greybox", action="store_true", help="with --still: render the brushes, not the model")
    p.add_argument("--no-export", action="store_true", help="skip the GLB export")
    p.add_argument("--samples", type=int, default=48)
    return p.parse_args(argv)


def reset_scene() -> None:
    """Empty the factory scene of its cube, light and camera."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.curves, bpy.data.lights, bpy.data.cameras):
        for datum in list(block):
            if datum.users == 0:
                block.remove(datum)


def run(name: str, brush_materials: tuple[str, ...], build, tiles: dict[str, float] | None = None,
        anchor: tuple[str, ...] | None = None, where=None,
        origin: tuple[float, float, float] | None = None, out: str | None = None,
        view: tuple[float, float, float] | None = None, sidecar: dict | None = None) -> None:
    """Build, optionally render and export the prop ``name``; see the module docstring.

    ``brush_materials`` select the brush group handed to ``build``; ``anchor`` (default: the
    first material) selects the brushes whose footprint center is the prop origin, so a door
    or lid that sticks out does not shift it. ``where(brush) -> bool`` narrows the group when
    a material is shared with brushes elsewhere in the map (``metal-bracket``).
    ``origin`` (game meters) overrides the computed placement, for a prop such as the
    clothesline whose brushes float far above the floor. ``out`` is the script's default
    output directory (the room shell writes to ``map_dir() + "/room"``); ``--out`` wins.
    ``view`` is the game-space direction from the prop toward the ``--still fit`` camera
    (default ``render.FIT_VIEW``); ``sidecar`` adds keys to the bounds sidecar (the train's
    ``movers`` table).
    """
    args = _args()
    root = export.ROOT
    reset_scene()
    mapdef = brushes.load_mapdef(args.mapdef, args.map)
    group = [b for b in brushes.by_material(mapdef, *brush_materials) if where is None or where(b)]
    if not group:
        raise SystemExit(f"{name}: no brushes with materials {brush_materials}")
    if origin is None:
        origin = brushes.placement([b for b in group if b.material in (anchor or brush_materials[:1])])
    col = mesh.collection(name)
    parts = build(col, group, origin)
    print(f"{name}: {len(parts)} parts at game {origin}, "
          f"{sum(mesh.triangle_count(p) for p in parts)} triangles before export")

    if args.still:
        still_out = args.still_out or root / "tools" / "art" / "blender" / "renders" / (
            f"{name}-{args.still}-greybox.jpg" if args.greybox else f"{name}-{args.still}.jpg"
        )
        lo, hi = _parts_bounds(parts)
        render.studio(floor_z=min(0.0, lo[2]))
        if args.greybox:
            for p in parts:
                p.hide_render = True
            for b, obj in zip(group, brushes.greybox(group, mesh.collection("GreyBox"), origin)):
                materials.assign(obj, b.material)
        pose = None
        if args.still == "fit":
            s = units.SCALE
            glo = (origin[0] + lo[0] * s, origin[1] + lo[2] * s, origin[2] - hi[1] * s)
            ghi = (origin[0] + hi[0] * s, origin[1] + hi[2] * s, origin[2] - lo[1] * s)
            pose = render.fit_pose(glo, ghi, view or render.FIT_VIEW)
        render.still(mapdef, args.still, still_out, origin=origin, samples=args.samples, pose=pose)

    if not args.no_export:
        export.export_prop(name, parts, origin, root / (args.out or out or f"{map_dir(args.map)}/props"), mapdef,
                           tiles=tiles, extra=sidecar)


def _parts_bounds(parts):
    """Blender-space (real meters, relative to the origin) bounds of the parts' world vertices."""
    pts = [p.matrix_world @ v.co for p in parts for v in p.data.vertices]
    lo = tuple(min(q[i] for q in pts) for i in range(3))
    hi = tuple(max(q[i] for q in pts) for i in range(3))
    return lo, hi
