"""Bake the lightmap atlas of a room (issue #143, docs/ART.md "The bake pattern").

From the assembled scene (``rooms/<map>_scene.py`` → ``.cache/<map>-scene.blend``) this script

1. bakes every object's world transform into its mesh (real meters) and makes sure each has
   the two UV sets of docs/ART.md section 3 (``UVMap`` and ``Lightmap``);
2. repacks every ``Lightmap`` island of every static mesh into **one atlas** with Blender's
   packer: ``uv.average_islands_scale`` first, so one texel covers the same patch of the room
   on a wall as on a screw, then ``uv.pack_islands`` into 0..1 with a margin of a few texels;
3. bakes the diffuse lighting **without colour** (irradiance, so the game multiplies it by the
   real albedo) in two Cycles passes and adds them, the **mixed-lighting rule**:

   - pass A, the map's real-time light hidden: direct + indirect light from every other
     light (the laundry's window, sky fill and drum lamp; the bedroom's fixture, night-light,
     laptop and sky fill);
   - pass B, only the real-time light on: its indirect light alone. Its direct term and
     shadow stay real-time so pawns cast a shadow from the key light. The real-time light is
     the first ``castShadow`` entry of ``MapDef.lights`` of any kind (P160,
     ``common.realtime_lights``): the laundry's bulb, the bedroom's sun through the blinds.

   The sum is multiplied by π so the atlas holds irradiance in three.js' convention (a
   ``lightMap`` texel is what ``RE_IndirectDiffuse`` multiplies by ``albedo / π``), flooded
   past the chart edges, denoised with OpenImageDenoise and written as
   ``.cache/bake/<map>/atlas-0.exr`` (linear half float);
4. exports every static mesh, scaled to game meters, as ``.cache/bake/<map>/scene-raw.glb``
   (slots named by ``MaterialId``, ``Lightmap`` as ``TEXCOORD_1``) for the packer, saves the
   repacked scene as ``scene-bake.blend`` and records sizes, times and the chart density in
   ``bake.json``.

    tools/art/blender/run.sh bake/lightmaps.py -- laundry --quality preview
    tools/art/blender/run.sh bake/lightmaps.py -- laundry --quality production --atlas 4096
    tools/art/blender/run.sh bake/lightmaps.py -- laundry --atlas 256 --samples 4   # a smoke run
"""

from __future__ import annotations

import math
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

from bake import common  # noqa: E402
from lib import materials, mesh, units  # noqa: E402

#: Texels between islands. With ten thousand islands (the laundry room) every texel of
#: margin costs a fifth of the atlas; one, plus the bake's own margin, keeps bleed to the
#: filtered edge.
MARGIN_TEXELS = 1
#: Bake margin (``ADJACENT_FACES`` dilation) in texels per 1 k of atlas.
BAKE_MARGIN_PER_1K = 2
#: Objects of this world area (m²) or more get the full texel density.
FULL_DENSITY_AREA = 0.25
MIN_WEIGHT = 0.4
CLUTTER_ISLANDS_PER_M2 = 1000.0
CLUTTER_FACTOR = 0.6
#: UV size of the speck the hidden faces of an object share.
SPECK = 1e-4
#: A face is enclosed when every ray from it ends within this distance (a sandwich: the slab
#: top under a tile) or on a back face (the inside of a closed cabinet) within ``ENCLOSED_REACH``.
ENCLOSED_DISTANCE = 0.03
ENCLOSED_REACH = 10.0
RAY_OFFSET = 0.0005
#: ``hidden_faces`` probes each polygon on a lattice this fine (m), at most this many
#: divisions per triangle edge, with every point pulled this fraction towards the centre.
SAMPLE_SPACING = 0.2
MAX_SAMPLE_DIVISIONS = 12
SAMPLE_INSET = 0.1
#: Polygons this large (m²) are never enclosed, only outward: the grout bed under the floor
#: tiles shows through 3 mm seams that no lattice finds on both of its triangles.
ENCLOSED_MAX_AREA = 2.0
#: ``check_shell`` looks at the hidden faces of these shell objects (walls, floor, ceiling)
#: from a lattice of eye points this far apart, inset this far from the room's walls.
SHELL_SURFACES = ("shell:floor", "shell:ceiling", "shell:wallBack", "shell:wallFront", "shell:wallLeft",
                  "shell:wallRight")
EYE_SPACING = 0.3
EYE_INSET = 0.12
#: ... polygons of at least this area (m²): a dark triangle someone notices. Smaller ones are
#: by design: a floor-tile half (0.046 m²) under a machine is seen only at a grazing angle
#: through its 1 cm foot gap, and bakes as dark as the speck it sits on.
CHECK_MIN_AREA = 0.05
#: Cycles' diffuse pass is radiance per unit albedo (E / π); three.js wants E.
IRRADIANCE_SCALE = math.pi


def _extra(p):
    p.add_argument("--atlas", type=int, default=None, help="atlas edge in texels (preset: 1024 / 2048)")
    p.add_argument("--no-export", action="store_true", help="skip the GLB export")


# ---------------------------------------------------------------------------
# Atlas packing
# ---------------------------------------------------------------------------


def island_count(obj) -> int:
    """UV islands of the ``Lightmap`` set (faces joined where their shared edge's UVs agree)."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    layer = bm.loops.layers.uv[common.LIGHTMAP_UV]
    seen = set()
    n = 0
    for f in bm.faces:
        if f.index in seen:
            continue
        n += 1
        seen.add(f.index)
        stack = [f]
        while stack:
            for loop in stack.pop().loops:
                for other in loop.link_loops:
                    g = other.face
                    if g.index in seen:
                        continue
                    if ((loop[layer].uv - other.link_loop_next[layer].uv).length < 1e-5
                            and (loop.link_loop_next[layer].uv - other[layer].uv).length < 1e-5):
                        seen.add(g.index)
                        stack.append(g)
    bm.free()
    return n


def density_weight(world_area: float, islands: int) -> float:
    """Relative texel density for an object: large surfaces keep the full density, small
    parts taper to ``MIN_WEIGHT`` (a screw needs no 6 mm texels), and extreme clutter (a
    weave, a pile of garments: over ``CLUTTER_ISLANDS_PER_M2`` islands per m²) loses a bit
    more, because every island costs a margin."""
    w = min(1.0, max(MIN_WEIGHT, (world_area / FULL_DENSITY_AREA) ** 0.25))
    if islands / max(world_area, 1e-9) > CLUTTER_ISLANDS_PER_M2:
        w *= CLUTTER_FACTOR
    return w


def hidden_faces(obj, interior_lo, interior_hi, margin: float = 0.001) -> np.ndarray:
    """Boolean mask of the faces nobody can see from inside the room: faces outside the
    room's air that face away from it (slab undersides, outer skins, the corner edges behind
    a neighbouring wall), and enclosed faces (the inside of a closed cabinet, the slab top
    under a tile). A face is enclosed only when it is enclosed at every one of its sample
    points (``sample_points``): every ray from the point, along the normal and at 60° around
    it, hits something within ``ENCLOSED_DISTANCE`` or a back face. One point is not enough:
    the shell's walls are a few big triangles, and a 25 cm trim band laid 1 mm over the
    centre of one hid the whole 1 m² triangle, which then baked on the dark speck (P87).
    Polygons of ``ENCLOSED_MAX_AREA`` or more are never enclosed."""
    me = obj.data
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mask = np.zeros(len(me.polygons), dtype=bool)
    co = [v.co.copy() for v in me.vertices]
    for poly in me.polygons:
        c = poly.center
        n = poly.normal
        if n.length_squared < 0.5:
            continue
        outward = False
        for axis in range(3):
            if c[axis] > interior_hi[axis] + margin and n[axis] > 0.7:
                outward = True
            elif c[axis] < interior_lo[axis] - margin and n[axis] < -0.7:
                outward = True
        if outward:
            mask[poly.index] = True
            continue
        if poly.area >= ENCLOSED_MAX_AREA:
            continue
        dirs = _probe_directions(n)
        mask[poly.index] = all(_enclosed_at(scene, depsgraph, p + n * RAY_OFFSET, n, dirs)
                               for p in sample_points([co[i] for i in poly.vertices], c))
    return mask


def _enclosed_at(scene, depsgraph, origin, n, dirs) -> bool:
    for d in dirs:
        hit, loc, hn, _idx, _obj, _m = scene.ray_cast(depsgraph, origin, d, distance=ENCLOSED_REACH)
        # Open air, or a front face further than a sandwich gap (measured along the
        # normal, so the slanted rays across a 2 cm door recess count as the recess):
        if not hit or ((loc - origin).dot(n) > ENCLOSED_DISTANCE and hn.dot(d) <= 0):
            return False
    return True


def sample_points(verts, centre) -> list:
    """Where ``hidden_faces`` probes a polygon: the centre first (most visible faces stop
    there), then a barycentric lattice over each triangle of the polygon's fan with about
    ``SAMPLE_SPACING`` between points (``MAX_SAMPLE_DIVISIONS`` at most), pulled
    ``SAMPLE_INSET`` towards the centre so a point never sits on the edge a neighbour shares.
    A small triangle gets its centre and its three corners."""
    out = [centre]
    for k in range(1, len(verts) - 1):
        tri = (verts[0], verts[k], verts[k + 1])
        edge = max((tri[0] - tri[1]).length, (tri[1] - tri[2]).length, (tri[2] - tri[0]).length)
        div = max(1, min(MAX_SAMPLE_DIVISIONS, math.ceil(edge / SAMPLE_SPACING)))
        for i in range(div + 1):
            for j in range(div + 1 - i):
                p = (tri[0] * i + tri[1] * j + tri[2] * (div - i - j)) / div
                out.append(p + (centre - p) * SAMPLE_INSET)
    return out


def check_shell(objs, masks: dict, interior_lo, interior_hi) -> dict:
    """Independent check on ``hidden_faces`` (P87): look from a lattice of eye points in the
    room's air at the sample points of every hidden polygon of the walls, floor and ceiling
    (``CHECK_MIN_AREA`` or larger) that faces the eye; a sight line that reaches the polygon
    means a visible face would bake on the dark speck. Raises when any does; returns the counts for ``bake.json``."""
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eyes = []
    axes = []
    for lo, hi in zip(interior_lo, interior_hi):
        lo, hi = lo + EYE_INSET, hi - EYE_INSET
        k = max(1, round((hi - lo) / EYE_SPACING))
        axes.append([lo + (hi - lo) * i / k for i in range(k + 1)])
    for x in axes[0]:
        for y in axes[1]:
            for z in axes[2]:
                eyes.append(Vector((x, y, z)))
    checked = 0
    rays = 0
    seen = []
    by_name = {o.name: o for o in objs}
    for name in SHELL_SURFACES:
        o = by_name.get(name)
        if o is None:
            continue
        me = o.data
        co = [v.co.copy() for v in me.vertices]
        for poly in me.polygons:
            if not masks[name][poly.index] or poly.area < CHECK_MIN_AREA:
                continue
            checked += 1
            n = poly.normal
            hit_by = None
            for p in sample_points([co[i] for i in poly.vertices], poly.center):
                for e in eyes:
                    to = p - e
                    dist = to.length
                    if to.dot(n) >= 0 or dist < 1e-6:  # the eye is behind the face
                        continue
                    rays += 1
                    d = to / dist
                    hit, loc, _hn, idx, ob, _m = scene.ray_cast(depsgraph, e, d, distance=dist + 0.01)
                    if not hit or (ob.name == name and idx == poly.index) or (loc - p).length < 1e-4:
                        hit_by = e
                        break
                if hit_by is not None:
                    break
            if hit_by is not None:
                seen.append({"object": name, "face": poly.index, "areaM2": round(poly.area, 4),
                             "center": [round(x, 3) for x in poly.center], "eye": [round(x, 3) for x in hit_by]})
    report = {"eyes": len(eyes), "hiddenShellFaces": checked, "rays": rays, "visibleHidden": len(seen)}
    if seen:
        worst = sorted(seen, key=lambda r: -r["areaM2"])[:10]
        err = RuntimeError(f"hidden_faces hid {len(seen)} shell faces an eye in the room can see: {worst}")
        err.seen = seen
        raise err
    return report


def _probe_directions(n):
    """The normal and four directions 60° off it."""
    n = n.normalized()
    t = n.cross(Vector((0.0, 0.0, 1.0)) if abs(n.z) < 0.9 else Vector((1.0, 0.0, 0.0))).normalized()
    b = n.cross(t)
    cos60, sin60 = 0.5, math.sqrt(3) / 2
    return [n, (n * cos60 + t * sin60), (n * cos60 - t * sin60), (n * cos60 + b * sin60), (n * cos60 - b * sin60)]


def visible_areas(obj, hidden: np.ndarray) -> tuple[float, float]:
    """(world m², UV area) of the visible faces of ``obj``'s ``Lightmap`` set."""
    me = obj.data
    uvs = me.uv_layers[common.LIGHTMAP_UV].data
    world = 0.0
    tex = 0.0
    for poly in me.polygons:
        if hidden[poly.index]:
            continue
        world += poly.area
        loops = poly.loop_indices
        for i in range(1, len(loops) - 1):
            u0, u1, u2 = uvs[loops[0]].uv, uvs[loops[i]].uv, uvs[loops[i + 1]].uv
            tex += abs((u1.x - u0.x) * (u2.y - u0.y) - (u2.x - u0.x) * (u1.y - u0.y)) / 2
    return world, tex


def collapse_faces(obj, hidden: np.ndarray, atlas: int) -> None:
    """Park every hidden face's UVs in the atlas corner texel (a speck), after the pack, so
    they overlap nothing that matters and cost no atlas at all."""
    if not hidden.any():
        return
    uvs = _uvs(obj)
    corner = np.array([[0.25, 0.25], [0.25 + SPECK, 0.25], [0.25, 0.25 + SPECK]], dtype=np.float32) / atlas
    for poly in obj.data.polygons:
        if not hidden[poly.index]:
            continue
        for k, li in enumerate(poly.loop_indices):
            uvs[li] = corner[k % 3]
    _set_uvs(obj, uvs)


def select_faces(objs, masks: dict) -> None:
    """Mesh face selection = visible faces: with UV sync on, the UV operators act on those."""
    for o in objs:
        hidden = masks[o.name]
        me = o.data
        for poly in me.polygons:
            poly.select = not hidden[poly.index]
        for e in me.edges:
            e.select = False
        for v in me.vertices:
            v.select = False
        for poly in me.polygons:
            if poly.select:
                for vi in poly.vertices:
                    me.vertices[vi].select = True
                for ei in poly.edge_keys:
                    pass
        me.update()


def pack_atlas(objs, atlas: int, interior) -> dict:
    """Repack the ``Lightmap`` sets of ``objs`` into one 0..1 square at (weighted) uniform texel
    density with Blender's packer. Returns the packing report."""
    lo_g, hi_g = interior
    lo_b = units.blender_from_game(lo_g)
    hi_b = units.blender_from_game(hi_g)
    interior_lo = tuple(min(a, b) for a, b in zip(lo_b, hi_b))
    interior_hi = tuple(max(a, b) for a, b in zip(lo_b, hi_b))
    census = {}
    hidden_masks = {}
    for o in objs:
        hidden = hidden_faces(o, interior_lo, interior_hi)
        hidden_masks[o.name] = hidden
        world, _ = visible_areas(o, hidden)
        n = island_count(o)
        census[o.name] = {"areaM2": round(world, 4), "faces": len(hidden), "hidden": int(hidden.sum()),
                          "islands": n, "weight": round(density_weight(world, n), 3)}
        o.data.uv_layers.active = o.data.uv_layers[common.LIGHTMAP_UV]

    common.select_only(objs)
    scene = bpy.context.scene
    scene.tool_settings.use_uv_select_sync = True
    scene.tool_settings.mesh_select_mode = (False, False, True)
    select_faces(objs, hidden_masks)  # the UV operators work on the selected (visible) faces
    bpy.ops.object.mode_set(mode="EDIT")
    try:
        bpy.ops.uv.average_islands_scale(scale_uv=False, shear=False)
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")

    # Weight each object about its UV centroid, then move everything into tile 0..1 so the
    # packer's "closest UDIM" is the first tile for every island (the active-tile mode is
    # undefined without a UV editor).
    lo = np.array([np.inf, np.inf])
    hi = -lo
    for o in objs:
        a = _uvs(o)
        c = a.mean(axis=0)
        a = (a - c) * census[o.name]["weight"] + c
        _set_uvs(o, a)
        lo = np.minimum(lo, a.min(axis=0))
        hi = np.maximum(hi, a.max(axis=0))
    s = 0.98 / max(float((hi - lo).max()), 1e-9)
    for o in objs:
        _set_uvs(o, (_uvs(o) - lo) * s + 0.01)

    # Pack. When the margin boxes alone outgrow the tile (a smoke run at a tiny atlas), the
    # packer spills islands into the next UDIM tiles; halve the margin and try again.
    normalized = {o.name: _uvs(o).copy() for o in objs}
    margin = MARGIN_TEXELS / atlas
    packed_margin = margin
    for attempt in range(4):
        bpy.ops.object.mode_set(mode="EDIT")
        try:
            bpy.ops.uv.pack_islands(udim_source="CLOSEST_UDIM", rotate=True, rotate_method="ANY", scale=True,
                                    merge_overlap=False, margin_method="FRACTION", margin=margin, pin=False,
                                    shape_method="CONCAVE")
        finally:
            bpy.ops.object.mode_set(mode="OBJECT")
        extent = max(_visible_uv_bounds(o, hidden_masks[o.name])[1] for o in objs)
        if extent <= 1.0 + 1e-3:
            packed_margin = margin
            break
        print(f"pack attempt {attempt + 1}: islands reach {extent:.2f}, retrying with half the margin")
        for o in objs:
            _set_uvs(o, normalized[o.name])
        margin *= 0.5
    else:
        raise RuntimeError("the atlas is too small for this room's islands; use a bigger --atlas")
    shell_check = check_shell(objs, hidden_masks, interior_lo, interior_hi)
    for o in objs:
        collapse_faces(o, hidden_masks[o.name], atlas)

    world = 0.0
    tex = 0.0
    full = []
    for o in objs:
        w, t = visible_areas(o, hidden_masks[o.name])
        world += w
        tex += t
        census[o.name]["texelsPerMeter"] = round(atlas * math.sqrt(t / w), 1) if w > 0 and t > 0 else 0.0
        if census[o.name]["weight"] >= 1.0 and w > 0 and t > 0:
            full.append(atlas * math.sqrt(t / w))
        lo_uv, hi_uv = _uv_bounds(o)
        if lo_uv < -1e-3 or hi_uv > 1 + 1e-3:
            raise RuntimeError(f"{o.name}: Lightmap UV outside the atlas ({lo_uv:.4f}..{hi_uv:.4f})")
    density = float(np.median(full)) if full else 0.0
    return {"size": atlas, "marginTexels": round(packed_margin * atlas, 3), "coverage": round(tex, 4),
            "worldAreaM2": round(world, 3), "hiddenFaces": int(sum(c["hidden"] for c in census.values())),
            "faces": int(sum(c["faces"] for c in census.values())),
            "islands": sum(c["islands"] for c in census.values()),
            "texelsPerMeter": round(density, 1), "texelMm": round(1000.0 / density, 2) if density else None,
            "shellCheck": shell_check, "objects": census}


def _uvs(obj) -> np.ndarray:
    data = obj.data.uv_layers[common.LIGHTMAP_UV].data
    a = np.empty(len(data) * 2, dtype=np.float32)
    data.foreach_get("uv", a)
    return a.reshape(-1, 2)


def _set_uvs(obj, a: np.ndarray) -> None:
    obj.data.uv_layers[common.LIGHTMAP_UV].data.foreach_set("uv", np.ascontiguousarray(a, dtype=np.float32).ravel())


def _visible_uv_bounds(obj, hidden: np.ndarray) -> tuple[float, float]:
    uvs = _uvs(obj)
    keep = np.array([not hidden[p.index] for p in obj.data.polygons for _ in p.loop_indices], dtype=bool)
    if not keep.any():
        return 0.0, 0.0
    return float(uvs[keep].min()), float(uvs[keep].max())


def _uv_bounds(obj) -> tuple[float, float]:
    data = obj.data.uv_layers[common.LIGHTMAP_UV].data
    if not data:
        return 0.0, 0.0
    arr = np.empty(len(data) * 2, dtype=np.float32)
    data.foreach_get("uv", arr)
    return float(arr.min()), float(arr.max())


# ---------------------------------------------------------------------------
# Lighting passes
# ---------------------------------------------------------------------------


def _set_transmission(mats, enabled: bool) -> None:
    """Glass and water are opaque diffuse while baking so their charts hold the light that
    reaches the pane instead of the zero a transmissive BSDF's diffuse pass returns."""
    for m in mats:
        fam = m.name.split("-", 1)[0]
        if fam not in ("glass", "water") or not m.use_nodes:
            continue
        bsdf = m.node_tree.nodes.get("Principled BSDF")
        if bsdf is None:
            continue
        sock = bsdf.inputs.get("Transmission Weight")
        if sock is None:
            continue
        if not enabled:
            m["bake_transmission"] = sock.default_value
            sock.default_value = 0.0
        elif "bake_transmission" in m:
            sock.default_value = m["bake_transmission"]
            del m["bake_transmission"]


def _metal_materials(objs) -> list:
    """Principled materials with a metallic weight: their diffuse pass is scaled by
    1 - metallic, so a chrome faucet or the foil duct would bake to zero."""
    seen = []
    for o in objs:
        for slot in o.material_slots:
            m = slot.material
            if m is None or m in seen or not m.use_nodes:
                continue
            bsdf = m.node_tree.nodes.get("Principled BSDF")
            if bsdf is not None and bsdf.inputs["Metallic"].default_value > 0:
                seen.append(m)
    return seen


def _set_metallic(mats, enabled: bool) -> None:
    for m in mats:
        sock = m.node_tree.nodes["Principled BSDF"].inputs["Metallic"]
        if not enabled:
            m["bake_metallic"] = sock.default_value
            sock.default_value = 0.0
        elif "bake_metallic" in m:
            sock.default_value = m["bake_metallic"]
            del m["bake_metallic"]


def _bake_groups(scene, objs, image, pass_filter: set[str], margin_px: int) -> np.ndarray:
    """One diffuse bake of ``objs`` as irradiance: objects without a metallic material bake
    with the scene as it is; objects that use one bake in a second call with those materials'
    metallic weight at zero, so the atlas measures the light that reaches the surface and
    leaves the metal response to the renderer. Metals stay metals while everything else
    bakes, so their bounce onto the room is the real one."""
    metals = _metal_materials(objs)
    metal_objs = [o for o in objs if any(s.material in metals for s in o.material_slots)]
    plain_objs = [o for o in objs if o not in metal_objs]
    out = None
    if plain_objs:
        out = common.bake_diffuse(scene, plain_objs, image, pass_filter, common.LIGHTMAP_UV, margin_px)
    if metal_objs:
        _set_metallic(metals, False)
        try:
            m = common.bake_diffuse(scene, metal_objs, image, pass_filter, common.LIGHTMAP_UV, margin_px)
        finally:
            _set_metallic(metals, True)
        if out is None:
            out = m
        else:
            hit = m[..., 3] > 0
            out[hit] = m[hit]
    if out is None:
        raise RuntimeError("nothing to bake")
    return out


def bake_passes(scene, objs, image, samples: int, margin_px: int,
                mapdef: dict) -> tuple[np.ndarray, np.ndarray, dict]:
    """Pass A (everything but the real-time light, direct + indirect) and pass B (the
    real-time light only, indirect)."""
    lights = common.scene_lights()
    bulbs = common.realtime_lights(mapdef)
    if not bulbs:
        raise RuntimeError("no Cycles light matches the MapDef's real-time light "
                           f"({common.realtime_record(mapdef, [])})")
    others = [o for o in lights.values() if o not in bulbs]
    world = scene.world
    world_strength = world.node_tree.nodes["Background"].inputs["Strength"].default_value if world and world.use_nodes else None
    common.configure_cycles(scene, samples)

    for o in bulbs:
        o.hide_render = True
    a = _bake_groups(scene, objs, image, {"DIRECT", "INDIRECT"}, margin_px)
    for o in bulbs:
        o.hide_render = False

    for o in others:
        o.hide_render = True
    if world_strength is not None:
        world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.0
    b = _bake_groups(scene, objs, image, {"INDIRECT"}, margin_px)
    for o in others:
        o.hide_render = False
    if world_strength is not None:
        world.node_tree.nodes["Background"].inputs["Strength"].default_value = world_strength

    report = {"realtime": [o.name for o in bulbs], "baked": [o.name for o in others],
              "realtimeRule": common.realtime_record(mapdef, bulbs),
              "directExcluded": [o.name for o in bulbs], "directBaked": [o.name for o in others],
              "metalMaterials": sorted(m.name for m in _metal_materials(objs)),
              "passA": _stats(a), "passB": _stats(b)}
    return a, b, report


def _stats(rgba: np.ndarray) -> dict:
    mask = rgba[..., 3] > 0
    rgb = rgba[..., :3][mask]
    luma = rgb @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32) if rgb.size else np.zeros(1)
    return {"coverage": round(float(mask.mean()), 4), "mean": round(float(luma.mean()), 6),
            "median": round(float(np.median(luma)), 6), "p99": round(float(np.percentile(luma, 99)), 5),
            "max": round(float(luma.max()), 4)}


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------


def export_scene_glb(objs, path: Path, scale: float = units.SCALE) -> dict:
    """Every static mesh in game meters, Y-up, slots by ``MaterialId``. The bulb globe gets
    its ``glass-bulb`` slot back; the atlas UVs ride along as ``TEXCOORD_1``."""
    glass_bulb = materials.get(common.GLOW_SLOT)
    for o in objs:
        for slot in o.material_slots:
            if slot.material and slot.material.name == common.GLOW_MATERIAL:
                slot.material = glass_bulb
        o.data.transform(Matrix.Scale(scale, 4))
        o.data.uv_layers.active = o.data.uv_layers[0]
        _set_uvs(o, np.clip(_uvs(o), 0.0, 1.0))  # sub-texel overshoot from the packer
    common.select_only(objs)
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True, export_apply=True,
        export_yup=True, export_texcoords=True, export_normals=True, export_materials="EXPORT",
        export_image_format="NONE", export_cameras=False, export_lights=False,
        export_animations=False, export_skins=False, export_morph=False, export_extras=False,
    )
    for o in objs:  # back to real meters for the saved scene
        o.data.transform(Matrix.Scale(1.0 / scale, 4))
    return {"file": str(path.relative_to(common.ROOT)), "bytes": path.stat().st_size,
            "objects": len(objs), "triangles": sum(mesh.triangle_count(o) for o in objs)}


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def main() -> None:
    args = common.parse_args("lightmaps.py", _extra)
    timer = common.Timer()
    movers_glb = None if args.no_export else args.out_dir / "movers-raw.glb"
    scene = common.open_scene(args, movers_glb=movers_glb)
    atlas = args.atlas or args.preset["atlas"]
    samples = args.preset["samples"]
    exposure = common.exposure_for(args)

    objs = common.static_meshes()
    common.bake_world_transforms(objs)
    for o in objs:
        common.ensure_lightmap_uv(o)
    timer.mark("prepare")
    mapdef = common.load_mapdef(args)
    packing = pack_atlas(objs, atlas, common.room_interior(mapdef))
    print(f"packed {len(objs)} meshes ({packing['islands']} islands, {packing['hiddenFaces']} of {packing['faces']} faces hidden) "
          f"into {atlas}²: {packing['texelsPerMeter']} texels/m ({packing['texelMm']} mm) on the big surfaces, "
          f"coverage {packing['coverage']:.2f}, in {timer.mark('pack')} s")
    sc = packing["shellCheck"]
    print(f"packed: shell check saw none of {sc['hiddenShellFaces']} large hidden wall, floor and ceiling faces "
          f"from {sc['eyes']} eyes ({sc['rays']} rays)")

    image = common.new_float_image("Lightmap", atlas, atlas)
    mats = common.point_materials_at(objs, image)
    _set_transmission(mats, False)
    margin_px = max(1, round(BAKE_MARGIN_PER_1K * atlas / 1024))
    try:
        a, b, lighting = bake_passes(scene, objs, image, samples, margin_px, mapdef)
    finally:
        _set_transmission(mats, True)
    print(f"baked two passes at {samples} spp in {timer.mark('bake')} s: "
          f"A median {lighting['passA']['median']}, B median {lighting['passB']['median']}")

    rgba = a.copy()
    rgba[..., :3] = (a[..., :3] + b[..., :3]) * IRRADIANCE_SCALE
    rgba[..., 3] = np.maximum(a[..., 3], b[..., 3])
    rgba = common.dilate(rgba)
    if not args.no_denoise:
        rgba = common.denoise(rgba, "atlas")
    timer.mark("post")
    exr = common.write_exr(args.out_dir / "atlas-0.exr", rgba[..., :3], half=True)
    atlas_stats = _stats(rgba)
    print(f"wrote {exr} ({exr.stat().st_size} bytes): irradiance median {atlas_stats['median']}, "
          f"p99 {atlas_stats['p99']}, max {atlas_stats['max']}")

    glb = None if args.no_export else export_scene_glb(objs, args.out_dir / "scene-raw.glb")
    if glb:
        print(f"exported {glb['file']} ({glb['bytes']} bytes, {glb['triangles']} triangles)")
    for m in mats:  # the bake node is scene plumbing, not something the blend should keep
        node = m.node_tree.nodes.get("BakeTarget")
        if node:
            m.node_tree.nodes.remove(node)
    bpy.ops.wm.save_as_mainfile(filepath=str(args.out_dir / "scene-bake.blend"), compress=True)
    timer.mark("export")

    record = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "map": args.map, "mapName": args.map_info["name"], "quality": args.quality,
        "blend": str(args.blend_path.relative_to(common.ROOT)),
        "exposure": exposure, "samples": samples, "atlas": packing, "marginPx": margin_px,
        "irradianceScale": IRRADIANCE_SCALE, "lighting": lighting, "atlasStats": atlas_stats,
        "denoised": not args.no_denoise, "scene": glb,
        "movers": str(movers_glb.relative_to(common.ROOT)) if movers_glb and movers_glb.exists() else None,
        "objects": [{"name": o.name, "triangles": mesh.triangle_count(o),
                     "materials": common.material_names(o)} for o in objs],
        "seconds": timer.marks, "totalSeconds": timer.total(),
    }
    common.write_json(args.out_dir / "bake.json", record)
    print(f"lightmaps done in {record['totalSeconds']} s; {args.out_dir / 'bake.json'}")


if __name__ == "__main__":
    main()
