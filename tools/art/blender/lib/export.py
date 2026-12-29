"""GLB export with the game scale applied, gltf-transform cleanup and the bounds sidecar.

``export_prop`` is the last call of every prop script. It bakes modifiers,
makes sure both UV sets exist, scales the meshes by ``MapDef.scale`` (40),
writes ``<out_dir>/<name>.glb`` through Blender's glTF exporter (Y-up), runs
``gltf-transform dedup``, ``prune``, ``weld`` and ``meshopt`` from
``tools/art/package.json``, and writes ``<name>.bounds.json`` with the
game-space bounds of every named part, placed at ``placement``.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import bpy
from mathutils import Matrix

from . import materials, mesh, units, uv

ROOT = Path(__file__).resolve().parents[4]
GLTF_TRANSFORM = ROOT / "tools" / "art" / "node_modules" / ".bin" / "gltf-transform"


def _run(*args: str) -> None:
    cmd = [str(a) for a in args]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        sys.stderr.write(res.stdout + res.stderr)
        raise RuntimeError(f"{cmd[0]} failed ({res.returncode}): {' '.join(cmd[1:3])}")


def optimize_glb(path: Path) -> None:
    """``gltf-transform dedup``, ``prune``, ``weld``, ``meshopt`` in place (names kept)."""
    if not GLTF_TRANSFORM.exists():
        raise FileNotFoundError(f"{GLTF_TRANSFORM} missing; run `npm ci --prefix tools/art`")
    tmp = path.with_suffix(".tmp.glb")
    # Materials are never merged: two slots with the same placeholder color are still two ids.
    for step in (("dedup", "--materials", "false"), ("prune", "--keep-attributes", "true"), ("weld",),
                 ("meshopt", "--level", "medium")):
        _run(GLTF_TRANSFORM, *step, path, tmp)
        shutil.move(tmp, path)


def _prettier_json(data: dict, print_width: int = 100) -> str:
    """``json.dumps(indent=2)`` as Prettier prints it (``npm run format:check`` covers the
    sidecars): the ``materials`` list goes on one line when that line fits ``print_width``."""
    text = json.dumps(data, indent=2) + "\n"
    expanded = '  "materials": ' + json.dumps(data["materials"], indent=2).replace("\n", "\n  ")
    inline = '  "materials": ' + json.dumps(data["materials"])
    if len(inline) + 1 <= print_width:
        text = text.replace(expanded, inline)
    return text


def export_prop(name: str, objects: list, placement, out_dir, mapdef: dict | None = None,
                scale: float = units.SCALE, tiles: dict[str, float] | None = None,
                extra: dict | None = None) -> dict:
    """Write ``<name>.glb`` and ``<name>.bounds.json`` for ``objects`` (one named part each).

    ``placement`` is the game-space position of the prop origin (``brushes.placement``).
    Returns the sidecar dict. Object names become the GLB node names. ``extra`` adds keys
    to the sidecar after ``glbBytes`` (the train's ``movers`` table).
    """
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    glb = out_dir / f"{name}.glb"
    side = out_dir / f"{name}.bounds.json"

    parts: dict[str, dict] = {}
    used: set[str] = set()
    triangles = 0
    all_points = []
    for obj in objects:
        if obj.type != "MESH":
            raise TypeError(f"{obj.name} is not a mesh")
        if obj.name in parts:
            raise ValueError(f"duplicate part name {obj.name!r}")
        mesh.apply_modifiers(obj)
        if not obj.data.materials:
            raise ValueError(f"{obj.name} has no material slot")
        for mid in materials.slot_names(obj):
            materials.family_of(mid)
            used.add(mid)
        uv.ensure(obj, tiles)
        mesh.transform(obj, obj.matrix_world @ Matrix.Scale(scale, 4))
        obj.matrix_world = Matrix.Identity(4)
        pts = [v.co for v in obj.data.vertices]
        parts[obj.name] = units.game_bounds(pts, 1.0, placement)
        all_points.extend(pts)
        triangles += mesh.triangle_count(obj)

    view_layer = bpy.context.view_layer
    for o in view_layer.objects:
        o.select_set(o in objects)
    view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=str(glb), export_format="GLB", use_selection=True, export_apply=True,
        export_yup=True, export_texcoords=True, export_normals=True, export_materials="EXPORT",
        export_image_format="NONE", export_cameras=False, export_lights=False,
        export_animations=False, export_skins=False, export_morph=False, export_extras=False,
    )
    optimize_glb(glb)

    sidecar = {
        "prop": name,
        "map": (mapdef or {}).get("name"),
        "scale": scale,
        "placement": {"x": placement[0], "y": placement[1], "z": placement[2]},
        "bounds": units.game_bounds(all_points, 1.0, placement),
        "parts": parts,
        "materials": sorted(used),
        "triangles": triangles,
        "glbBytes": os.path.getsize(glb),
        "generator": Path(sys.argv[sys.argv.index("--python") + 1]).name if "--python" in sys.argv else None,
    }
    for key, value in (extra or {}).items():
        if key in sidecar:
            raise ValueError(f"sidecar key {key!r} is reserved")
        sidecar[key] = value
    side.write_text(_prettier_json(sidecar))
    print(f"wrote {glb} ({sidecar['glbBytes']} bytes, {triangles} triangles) and {side.name}")
    return sidecar
