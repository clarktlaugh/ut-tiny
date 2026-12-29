"""The grey box as data: brush boxes from a ``MapDef`` JSON (``npm run art:mapdef``).

A prop is placed where its brush group stands and checked against it, so the
model lands on the collision the sim already proves. Everything here is in
game meters (Y-up) except ``greybox``, which builds Blender meshes in real
meters for stills and visual checks.
"""

from __future__ import annotations

import json
import math
import os
from dataclasses import dataclass
from pathlib import Path

from . import maps, units

ROOT = Path(__file__).resolve().parents[4]
#: The laundry room's JSON, kept for scripts that name it; ``load_mapdef`` picks the map (P96).
DEFAULT_MAPDEF = ROOT / ".cache" / "laundry-room.mapdef.json"


def _v(d) -> tuple[float, float, float]:
    return (float(d["x"]), float(d["y"]), float(d["z"]))


@dataclass(frozen=True)
class Brush:
    """One ``MapDef`` brush with its index in ``brushes`` (the sim's order)."""

    index: int
    shape: str
    material: str
    position: tuple[float, float, float]
    size: tuple[float, float, float]
    yaw: float = 0.0

    def bounds(self):
        """Axis-aligned game-space bounds (``(min, max)`` tuples), yaw included."""
        px, py, pz = self.position
        sx, sy, sz = self.size
        hx, hz = sx / 2, sz / 2
        if self.shape == "cylinder":
            hz = hx
        c, s = abs(math.cos(self.yaw)), abs(math.sin(self.yaw))
        ex = hx * c + hz * s
        ez = hx * s + hz * c
        return (px - ex, py - sy / 2, pz - ez), (px + ex, py + sy / 2, pz + ez)


def load_mapdef(path: os.PathLike | str | None = None, map_key: str | None = None) -> dict:
    """Read the MapDef JSON written by ``npm run art:mapdef`` (``run.sh`` keeps it fresh).

    ``path`` wins; otherwise the map is ``map_key`` (a key or art directory), ``--map``, the
    running script's folder (``props/<dir>/``, ``rooms/<dir>_*.py``) or the first registered
    map, as ``maps.current`` decides, and its ``.cache/<key>.mapdef.json`` is read.
    """
    p = Path(path) if path else maps.mapdef_path(maps.current(map_key))
    if not p.exists():
        raise FileNotFoundError(f"{p} missing; run `npm run art:mapdef` (or tools/art/blender/run.sh)")
    return json.loads(p.read_text())


def all_brushes(mapdef: dict) -> list[Brush]:
    """Every brush, indexed as the sim sees them."""
    return [
        Brush(i, b["shape"], b["material"], _v(b["position"]), _v(b["size"]), float(b.get("yaw") or 0.0))
        for i, b in enumerate(mapdef["brushes"])
    ]


def by_material(mapdef: dict, *materials: str) -> list[Brush]:
    """Brushes whose material id is one of ``materials``."""
    return [b for b in all_brushes(mapdef) if b.material in materials]


def group_bounds(group: list[Brush]):
    """Union of the brushes' bounds: ``(min, max)`` in game meters."""
    if not group:
        raise ValueError("empty brush group")
    lo = [float("inf")] * 3
    hi = [float("-inf")] * 3
    for b in group:
        bmin, bmax = b.bounds()
        for i in range(3):
            lo[i] = min(lo[i], bmin[i])
            hi[i] = max(hi[i], bmax[i])
    return tuple(lo), tuple(hi)


def placement(group: list[Brush]) -> tuple[float, float, float]:
    """Game-space prop origin for a group: footprint center, on its lowest surface."""
    lo, hi = group_bounds(group)
    return ((lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2)


def camera(mapdef: dict, name: str) -> dict:
    """A named ``MapDef.cameras`` entry (``{"name", "pose": {"position", "yaw", "pitch"}}``)."""
    for cam in mapdef.get("cameras", []):
        if cam["name"] == name:
            return cam
    raise KeyError(f"no camera {name!r}; have {[c['name'] for c in mapdef.get('cameras', [])]}")


def greybox(group: list[Brush], collection, origin=(0.0, 0.0, 0.0), name_prefix: str = "brush"):
    """Blender meshes (real meters, Z-up) for the brushes, relative to game-space ``origin``.

    Boxes, cylinders and ramps follow the conventions in ``src/maps/laundry-room.ts``;
    ramps climb toward local +Z before ``yaw``. Returns the objects.
    """
    import bmesh  # noqa: WPS433 (Blender-only import kept local so the data half imports anywhere)
    import bpy
    from mathutils import Matrix, Vector

    from . import mesh as meshlib

    out = []
    for b in group:
        px, py, pz = (b.position[i] - origin[i] for i in range(3))
        sx, sy, sz = b.size
        s = 1.0 / units.SCALE
        bm = bmesh.new()
        if b.shape == "box":
            bmesh.ops.create_cube(bm, size=1.0)
            bmesh.ops.scale(bm, vec=(sx * s, sz * s, sy * s), verts=bm.verts)
        elif b.shape == "cylinder":
            bmesh.ops.create_cone(
                bm, cap_ends=True, segments=32, radius1=sx * s / 2, radius2=sx * s / 2, depth=sy * s
            )
        elif b.shape == "ramp":
            # Game: climbs toward local +Z, so in Blender toward -Y. Low edge at -Z game (+Y Blender).
            w, r, run = sx * s / 2, sy * s / 2, sz * s / 2
            verts = [bm.verts.new(v) for v in (
                (-w, run, -r), (w, run, -r), (w, -run, -r), (-w, -run, -r),  # bottom
                (w, -run, r), (-w, -run, r),  # top of the high (−Y) edge
            )]
            bm.faces.new((verts[0], verts[1], verts[2], verts[3]))  # bottom
            bm.faces.new((verts[0], verts[1], verts[4], verts[5]))  # slope, low (+Y) to high (−Y)
            bm.faces.new((verts[3], verts[2], verts[4], verts[5]))  # high end wall
            bm.faces.new((verts[1], verts[2], verts[4]))
            bm.faces.new((verts[0], verts[5], verts[3]))
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        else:
            raise ValueError(f"unknown brush shape {b.shape!r}")
        # Game yaw rotates +X toward -Z about +Y; in Blender (Z-up) that is a rotation about +Z by yaw.
        bmesh.ops.transform(bm, matrix=Matrix.Rotation(b.yaw, 4, "Z"), verts=bm.verts)
        bmesh.ops.translate(bm, vec=Vector((px * s, -pz * s, py * s)), verts=bm.verts)
        obj = meshlib.from_bmesh(f"{name_prefix}{b.index}", bm, collection)
        obj["brush_index"] = b.index
        out.append(obj)
    return out


def local_bounds(brush_or_group, origin):
    """Bounds in Blender real meters (Z-up) relative to the game-space prop ``origin``.

    Takes one ``Brush`` or a list (their union). Returns ``(lo, hi)`` as ``(x, y, z)`` tuples,
    so a prop script can size a part straight from its brush: game ``+Z`` (toward the front
    wall) is Blender ``-Y``.
    """
    group = brush_or_group if isinstance(brush_or_group, (list, tuple)) else [brush_or_group]
    lo, hi = group_bounds(list(group))
    s = units.SCALE
    a = ((lo[0] - origin[0]) / s, -(hi[2] - origin[2]) / s, (lo[1] - origin[1]) / s)
    b = ((hi[0] - origin[0]) / s, -(lo[2] - origin[2]) / s, (hi[1] - origin[1]) / s)
    return a, b
