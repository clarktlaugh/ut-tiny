"""UV sets (docs/ART.md section 3).

``UV0`` (``UVMap``) is one unit per real meter (P169): a box projection in real
meters, so the same texture repeats at the same physical pitch on every prop
regardless of its game size; the renderer repeats each material's set
``scale / tiling`` times a unit. ``export_prop`` passes no ``tiles``. A ``tiles``
map (the shells' tile grids) divides a slot by its cell instead, one set repeat
per cell, which the material declares as ``uvTile``. ``UV1`` (``Lightmap``) is a
non-overlapping smart unwrap packed per object, exported as ``TEXCOORD_1``.
"""

from __future__ import annotations

import math

import bmesh
import bpy

from . import materials

UV0 = "UVMap"
LIGHTMAP = "Lightmap"


def box_project(obj, tiles: dict[str, float] | None = None, default_tile: float = 1.0) -> None:
    """Write ``UV0`` by projecting each face onto its dominant axis plane, in real meters / tile.

    ``tiles`` maps a material id to its tile size in meters (``{"enamel-washer": 0.6}``).
    """
    me = obj.data
    layer = me.uv_layers.get(UV0) or me.uv_layers.new(name=UV0)
    me.uv_layers.active = layer
    slots = materials.slot_names(obj)
    bm = bmesh.new()
    bm.from_mesh(me)
    uv = bm.loops.layers.uv.get(UV0)
    for f in bm.faces:
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        u_i, v_i = {0: (1, 2), 1: (0, 2), 2: (0, 1)}[ax]
        flip = -1.0 if n[ax] < 0 else 1.0
        mat_id = slots[f.material_index] if f.material_index < len(slots) else ""
        tile = (tiles or {}).get(mat_id, default_tile)
        for loop in f.loops:
            co = loop.vert.co
            loop[uv].uv = (flip * co[u_i] / tile, co[v_i] / tile)
    bm.to_mesh(me)
    bm.free()
    me.update()


def lightmap_unwrap(obj, margin: float = 0.02, angle_deg: float = 66.0) -> None:
    """Add ``UV1`` named ``Lightmap``: smart-projected islands packed into 0..1 with ``margin``."""
    me = obj.data
    if LIGHTMAP not in me.uv_layers:
        me.uv_layers.new(name=LIGHTMAP)
    me.uv_layers.active = me.uv_layers[LIGHTMAP]
    view_layer = bpy.context.view_layer
    for o in view_layer.objects:
        o.select_set(False)
    obj.select_set(True)
    view_layer.objects.active = obj
    try:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(angle_deg), island_margin=margin,
                                 correct_aspect=True, scale_to_bounds=False)
        bpy.ops.uv.pack_islands(margin=margin, rotate=True)
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")
    # UV0 stays the active (first, TEXCOORD_0) layer for the exporter.
    me.uv_layers.active = me.uv_layers[UV0] if UV0 in me.uv_layers else me.uv_layers[LIGHTMAP]
    _assert_non_overlapping(obj)


def _assert_non_overlapping(obj, tolerance: float = 1e-4) -> None:
    """Cheap sanity check: Lightmap UVs stay inside 0..1."""
    uv = obj.data.uv_layers[LIGHTMAP]
    for d in uv.data:
        u, v = d.uv
        if u < -tolerance or u > 1 + tolerance or v < -tolerance or v > 1 + tolerance:
            raise RuntimeError(f"{obj.name}: Lightmap UV outside 0..1 ({u:.3f}, {v:.3f})")


def ensure(obj, tiles: dict[str, float] | None = None) -> None:
    """Both UV sets on ``obj`` (box-projected UV0, packed Lightmap), idempotent."""
    if UV0 not in obj.data.uv_layers:
        box_project(obj, tiles)
    if LIGHTMAP not in obj.data.uv_layers:
        lightmap_unwrap(obj)
