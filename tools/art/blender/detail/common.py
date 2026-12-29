"""Run the detail pass inside a scene assembly and export it (P74).

``add(mapdef)`` places the decals and the scatter in the current (assembled)
scene and returns what it made; ``export(made, out_dir)`` writes, in game meters:

- ``decals.glb``: every decal quad, one node each, slots ``decal-<name>``, with
  ``TEXCOORD_1`` (``Lightmap``), meshopt;
- ``scatter.glb``: one ``EXT_mesh_gpu_instancing`` node per kind (one draw call
  each in three.js), meshopt;
- ``detail.json``: the record the tests read (decals by target and material,
  instance counts per kind, triangles, bytes).

The scene objects themselves stay in real meters for the ``.blend`` the bake
opens; the export works on temporary game-scale copies and removes them.

Another map (P105) passes its art directory and scatter layout:
``add(mapdef, map_dir="bedroom", layout=bedroom_scatter)`` and
``export(made, map_dir="bedroom", map_name="kids-bedroom", movers={...})``. ``movers``
maps a decal target (``train:trainEngine``) to its ``MapDef.movers`` index; the record
then names the mover on each such decal, so the renderer can carry the quad with it.
"""

from __future__ import annotations

import json
import os
import subprocess
import time
from pathlib import Path

import bpy
from mathutils import Matrix

from lib import export as lib_export
from lib import mesh, units

from . import decals, scatter

ROOT = lib_export.ROOT
OUT_DIR = Path("public/maps/laundry/decals")


def add(mapdef, map_dir: str = "laundry", layout=None) -> dict:
    """Decals and scatter into the current scene; returns ``{decals, records, scatter, seconds}``."""
    t0 = time.time()
    index_path, png_dir = decals.paths(map_dir)
    objs, records = decals.place(index_path=index_path, png_dir=png_dir, map_dir=map_dir)
    kinds = scatter.place(mapdef, layout=layout)
    return {"decals": objs, "records": records, "scatter": kinds, "layout": scatter._layout(layout),
            "seconds": round(time.time() - t0, 1)}


def _select(objs) -> None:
    view_layer = bpy.context.view_layer
    for o in view_layer.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    view_layer.objects.active = objs[0]


def _gltf(path: Path, instancing: bool) -> None:
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True, export_apply=True,
        export_yup=True, export_texcoords=True, export_normals=True, export_materials="EXPORT",
        export_image_format="NONE", export_cameras=False, export_lights=False,
        export_animations=False, export_skins=False, export_morph=False, export_extras=False,
        export_gpu_instances=instancing,
    )
    lib_export.optimize_glb(path)


def _export_decals(objs, path: Path) -> int:
    col = mesh.collection("export tmp")
    tmp = []
    for o in objs:
        me = o.data.copy()
        me.transform(Matrix.Scale(units.SCALE, 4) @ o.matrix_world)
        me.name = o.name.replace(":", "-")  # decal-label-detergent-0
        c = bpy.data.objects.new(me.name, me)
        col.objects.link(c)
        tmp.append(c)
    _select(tmp)
    _gltf(path, instancing=False)
    tris = sum(mesh.triangle_count(c) for c in tmp)
    for c in tmp:
        mesh.remove(c)
    bpy.data.collections.remove(col)
    return tris


def _export_scatter(kinds: dict, path: Path) -> None:
    col = mesh.collection("export tmp")
    sel = []
    for kind, info in kinds.items():
        info["mesh"].name = f"scatter-{kind}-real"  # free the plain name for the game-scale copy
        me = info["mesh"].copy()
        me.transform(Matrix.Scale(units.SCALE, 4))
        me.name = f"scatter-{kind}"
        root = bpy.data.objects.new(f"scatter-{kind}", None)
        col.objects.link(root)
        sel.append(root)
        for k, o in enumerate(info["objects"]):
            c = bpy.data.objects.new(f"scatter-{kind}-{k}", me)
            col.objects.link(c)
            c.parent = root
            loc = o.matrix_world.to_translation()
            c.location = loc * units.SCALE
            c.rotation_euler = o.matrix_world.to_euler()
            c.scale = o.matrix_world.to_scale()
            sel.append(c)
    _select(sel)
    _gltf(path, instancing=True)
    for o in sel:
        bpy.data.objects.remove(o)
    for kind, info in kinds.items():
        m = bpy.data.meshes.get(f"scatter-{kind}")
        if m is not None and m.users == 0:
            bpy.data.meshes.remove(m)
        info["mesh"].name = f"scatter-{kind}"
    bpy.data.collections.remove(col)


def export(made: dict, out_dir: Path | None = None, map_dir: str = "laundry", map_name: str = "laundry-room",
           generator: str = "rooms/laundry_scene.py", movers: dict | None = None) -> dict:
    """Write ``decals.glb``, ``scatter.glb`` and ``detail.json``; returns the record."""
    out = ROOT / (out_dir or (OUT_DIR if map_dir == "laundry" else Path(f"public/maps/{map_dir}/decals")))
    lay = made.get("layout") or scatter
    out.mkdir(parents=True, exist_ok=True)
    dec_tris = _export_decals(made["decals"], out / "decals.glb")
    kinds = made["scatter"]
    _export_scatter(kinds, out / "scatter.glb")
    placed = made["records"]
    if movers:
        for rec in placed:
            base = rec["target"].split(".")[0]
            if base in movers:
                rec["mover"] = movers[base]
    record = {
        "map": map_name,
        "generator": f"tools/art/blender/detail ({generator})",
        "decals": {
            "file": "decals.glb",
            "bytes": os.path.getsize(out / "decals.glb"),
            "triangles": dec_tris,
            "placed": placed,
        },
        "scatter": {
            "file": "scatter.glb",
            "bytes": os.path.getsize(out / "scatter.glb"),
            "seed": lay.SEED,
            "budget": lay.BUDGET,
            "instances": sum(len(k["objects"]) for k in kinds.values()),
            "triangles": sum(len(i["objects"]) * mesh.triangle_count(i["objects"][0]) for i in kinds.values()),
            "kinds": {
                kind: {
                    "count": len(info["objects"]),
                    "material": info["mesh"].materials[0].name,
                    "triangles": mesh.triangle_count(info["objects"][0]),
                }
                for kind, info in kinds.items()
            },
        },
    }
    path = out / "detail.json"
    path.write_text(json.dumps(record, indent=2) + "\n")
    try:  # `npm run format:check` covers public/: let Prettier settle the layout.
        subprocess.run(["npx", "--no-install", "prettier", "--write", str(path)], cwd=ROOT, check=False,
                       capture_output=True, text=True, timeout=120)
    except (OSError, subprocess.TimeoutExpired):
        pass
    print(f"detail: wrote decals.glb ({record['decals']['bytes']} B), scatter.glb ({record['scatter']['bytes']} B), detail.json")
    return record
