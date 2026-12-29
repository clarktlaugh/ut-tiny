"""Label, print and wear decals as thin projected quads (P74).

Reads ``public/maps/laundry/decals/index.json`` (written by
``tools/art/decals/build.ts``) and, for every placement, builds a small grid
mesh in front of its target object, projects each vertex onto the target along
the face normal (so a label follows the bottle's waist and a panel print steps
into the console's recess), lifts it ``OFFSET`` off the surface and parents it to
the target. Each decal has:

- one material slot ``decal-<name>`` (alpha-blended; the renderer adds a polygon
  offset for ``decal-*`` slots, P72), textured in Blender from the PNG the
  generator leaves in ``.cache/decals/`` so stills show it;
- ``UVMap`` spanning the texture once and a packed ``Lightmap`` set, so it bakes
  with the scene;
- no collision (art is render-only; nothing reads it for physics) and no shadow.

Placement hints are game meters (see ``spec.ts``): ``target`` is the imported
object ``<prop>:<part>``, ``face`` the outward normal (``+x -x +y +z -z``), ``at``
a point near the centre, ``rotate`` degrees about the normal, ``scale`` a size
multiplier. An entry may carry ``grid`` (cells across and up, P105), which replaces
the ``CELLS_PER_DM`` density for a decal over a fine relief, such as a row of book spines, and
``minHitShare`` (P114), the share of rays that must hit (default 0.5), for one round a hole.

Other maps (P105): ``place(index_path=..., png_dir=...)`` reads
``public/maps/<dir>/decals/index.json`` and the PNGs in ``.cache/decals/<dir>/``;
``paths(dir)`` gives both. The defaults are the laundry room's.
"""

from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

from lib import export, mesh, units, uv

ROOT = export.ROOT
INDEX = Path("public/maps/laundry/decals/index.json")
PNG_DIR = Path(".cache/decals")
#: Lift off the surface, real meters: 0.5 mm (0.02 game m), far under the 0.2 m walkable tolerance.
OFFSET = 0.0005
#: Rays start this far in front of the hint (real meters) and may travel twice as far.
REACH = 0.06
#: Grid cells per 10 cm of decal edge (at least 1, at most 24 per edge).
CELLS_PER_DM = 6
#: Most cells per edge a ``grid`` hint may ask for.
MAX_GRID = 400

FACES = {
    # game face -> (normal, up) in Blender axes; game (x, y, z) is Blender (x, -z, y) (lib/units).
    "+x": (Vector((1, 0, 0)), Vector((0, 0, 1))),
    "-x": (Vector((-1, 0, 0)), Vector((0, 0, 1))),
    "+z": (Vector((0, -1, 0)), Vector((0, 0, 1))),
    "-z": (Vector((0, 1, 0)), Vector((0, 0, 1))),
    "+y": (Vector((0, 0, 1)), Vector((0, 1, 0))),  # a top: "up" points at the back wall (game -z)
}


def paths(map_dir: str) -> tuple[Path, Path]:
    """``(index, png_dir)`` of a map's decals, by art directory (``build.ts``'s layout)."""
    if map_dir == "laundry":
        return INDEX, PNG_DIR
    return Path(f"public/maps/{map_dir}/decals/index.json"), PNG_DIR / map_dir


def load_index(path: Path | None = None) -> dict:
    return json.loads((ROOT / (path or INDEX)).read_text())


def ensure_pngs(index: dict, png_dir: Path | None = None, map_dir: str = "laundry") -> None:
    """Blender cannot read KTX2: make sure the generator's PNGs exist (re-running it if not)."""
    png_dir = png_dir or PNG_DIR
    missing = [d["name"] for d in index["decals"] if not (ROOT / png_dir / f"{d['name']}.png").exists()]
    if not missing:
        return
    print(f"decals: PNGs missing for {', '.join(missing)}; running tools/art/decals/run.sh {map_dir}")
    res = subprocess.run(["bash", str(ROOT / "tools/art/decals/run.sh"), map_dir], cwd=ROOT, capture_output=True,
                         text=True)
    if res.returncode != 0:
        sys.stderr.write(res.stdout + res.stderr)
        print("decals: generator failed; decals get flat placeholder colours")


def material(entry: dict, png_dir: Path | None = None) -> bpy.types.Material:
    """``decal-<name>``: the PNG's colour and alpha over a Principled BSDF, alpha-blended."""
    name = entry["material"]
    mat = bpy.data.materials.get(name)
    if mat is not None:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    mat.blend_method = "BLEND"  # Eevee/viewport; Cycles reads the alpha socket
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = float(entry.get("roughness", 0.5))
    png = ROOT / (png_dir or PNG_DIR) / f"{entry['name']}.png"
    if png.exists():
        img = bpy.data.images.load(str(png), check_existing=True)
        img.colorspace_settings.name = "sRGB"
        img.alpha_mode = "STRAIGHT"
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        tex.interpolation = "Cubic"
        tex.extension = "CLIP"
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    else:
        bsdf.inputs["Base Color"].default_value = (0.8, 0.2, 0.6, 1.0)
        bsdf.inputs["Alpha"].default_value = 0.6
    return mat


def find_target(name: str) -> bpy.types.Object:
    """The imported mesh object ``<prop>:<part>`` (Blender may have added a ``.001``)."""
    obj = bpy.data.objects.get(name)
    if obj is None or obj.type != "MESH":
        cands = [o for o in bpy.data.objects if o.type == "MESH" and o.name.split(".")[0] == name]
        if not cands:
            raise LookupError(f"decal target {name!r} is not in the scene (is its GLB missing?)")
        obj = cands[0]
    return obj


def _cast(obj, origin: Vector, direction: Vector, distance: float):
    """``obj.ray_cast`` in world space; returns the world hit point or None."""
    inv = obj.matrix_world.inverted()
    o = inv @ origin
    d_end = inv @ (origin + direction * distance)
    d = d_end - o
    hit, loc, _normal, _index = obj.ray_cast(o, d.normalized(), distance=d.length)
    return obj.matrix_world @ loc if hit else None


def frame(placement: dict, size: tuple[float, float]):
    """Centre, normal, right, up (Blender, real meters) and half extents of a placement."""
    n, up = FACES[placement["face"]]
    n, up = n.copy(), up.copy()
    right = up.cross(n)
    ang = math.radians(float(placement.get("rotate", 0.0)))
    rot = Matrix.Rotation(ang, 3, n)
    right, up = rot @ right, rot @ up
    s = float(placement.get("scale", 1.0))
    centre = units.blender_from_game(placement["at"])
    return centre, n, right, up, (size[0] * s / 2, size[1] * s / 2)


def build_one(entry: dict, placement: dict, index: int, col,
              png_dir: Path | None = None) -> tuple[bpy.types.Object, dict]:
    """One projected decal for ``placement``; returns the object and its record."""
    target = find_target(placement["target"])
    size = (float(entry["size"]["w"]), float(entry["size"]["h"]))
    centre, n, right, up, (hw, hh) = frame(placement, size)
    if entry.get("grid"):
        nu, nv = (max(1, min(MAX_GRID, int(c))) for c in entry["grid"])
    else:
        nu = max(1, min(24, round(2 * hw * 10 * CELLS_PER_DM)))
        nv = max(1, min(24, round(2 * hh * 10 * CELLS_PER_DM)))

    points: list[Vector | None] = []
    for j in range(nv + 1):
        for i in range(nu + 1):
            u, v = i / nu, j / nv
            p = centre + right * ((u - 0.5) * 2 * hw) + up * ((v - 0.5) * 2 * hh)
            points.append(_cast(target, p + n * REACH, -n, 2 * REACH))
    hits = [p for p in points if p is not None]
    if len(hits) < float(entry.get("minHitShare", 0.5)) * len(points):
        raise RuntimeError(f"decal {entry['name']}#{index}: only {len(hits)}/{len(points)} rays hit "
                           f"{target.name}; check its `at` and `face`")
    # A vertex that missed (off an edge) takes the depth of the nearest hit in its column, else
    # in its row, else the mean, so a strip over a bevel or a recess does not sink or float.
    depth = sum((p - centre).dot(n) for p in hits) / len(hits)

    def fallback_depth(i: int, j: int) -> float:
        col_hits = [(abs(jj - j), points[jj * (nu + 1) + i]) for jj in range(nv + 1)]
        row_hits = [(abs(ii - i), points[j * (nu + 1) + ii]) for ii in range(nu + 1)]
        for cands in (col_hits, row_hits):
            cands = [c for c in cands if c[1] is not None]
            if cands:
                return (min(cands, key=lambda c: c[0])[1] - centre).dot(n)
        return depth

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new(uv.UV0)
    verts = []
    for k, p in enumerate(points):
        j, i = divmod(k, nu + 1)
        if p is None:
            p = (centre + right * ((i / nu - 0.5) * 2 * hw) + up * ((j / nv - 0.5) * 2 * hh)
                 + n * fallback_depth(i, j))
        verts.append(bm.verts.new(p + n * OFFSET))
    for j in range(nv):
        for i in range(nu):
            corners = ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))
            f = bm.faces.new([verts[jj * (nu + 1) + ii] for ii, jj in corners])
            for loop, (ii, jj) in zip(f.loops, corners):
                loop[uv_layer].uv = (ii / nu, jj / nv)
    name = f"decal:{entry['name']}:{index}"
    obj = mesh.from_bmesh(name, bm, col)
    obj.data.materials.append(material(entry, png_dir))
    for poly in obj.data.polygons:
        poly.use_smooth = True
    uv.lightmap_unwrap(obj)
    obj.visible_shadow = False
    # Parent to the prop part, keeping the world placement.
    obj.parent = target
    obj.matrix_parent_inverse = target.matrix_world.inverted()
    record = {
        "name": entry["name"],
        "material": entry["material"],
        "target": target.name,
        "object": name,
        "triangles": mesh.triangle_count(obj),
        "center": {k: round(c, 3) for k, c in zip("xyz", units.game_from_blender(centre + n * (depth + OFFSET)))},
        "missedRays": len(points) - len(hits),
    }
    return obj, record


def place(col=None, index_path: Path | None = None, png_dir: Path | None = None,
          map_dir: str = "laundry") -> tuple[list, list[dict]]:
    """Every decal of the index in the current scene. Returns (objects, records)."""
    col = col or mesh.collection("detail decals")
    index = load_index(index_path)
    ensure_pngs(index, png_dir, map_dir)
    objs, records = [], []
    for entry in index["decals"]:
        for k, placement in enumerate(entry["placements"]):
            obj, rec = build_one(entry, placement, k, col, png_dir)
            objs.append(obj)
            records.append(rec)
    print(f"decals: {len(objs)} placed from {len(index['decals'])} textures")
    return objs, records
