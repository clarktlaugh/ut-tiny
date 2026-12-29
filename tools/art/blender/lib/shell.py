"""Room-shell builders every ``rooms/<map>_shell.py`` shares (P104, docs/ART.md section 13).

The laundry shell (P69) wrote these inline; the Kid's Bedroom is the second room, so the
pieces a painted room always needs live here: boxes between corners, the drywall
imperfections a tiny player sees in relief (tape seams, nail pops, a scuff groove), the
baseboard with gaps for door casings, wall plates (duplex outlet, switch) on any wall, and
``Room``, which reads the slab dimensions off the ``shell`` brushes by position instead of by
material id, so a map whose four walls share one id (``wall-paint``) works like one whose
walls are named.

Real meters, Blender axes: Z up, +Y toward the back wall (game -Z), the floor top at z 0 and
the room centred on x and y. A wall's *inward normal* is the unit vector from the wall into
the room: ``(0, -1, 0)`` for the back wall, ``(1, 0, 0)`` for the left wall.
"""

from __future__ import annotations

import math

import bmesh
from mathutils import Matrix, Vector

from . import brushes, materials, mesh

#: US residential drywall: 4 ft sheets, 16 inch studs, 10 inch tape bands 0.5 mm proud.
DRYWALL = {"sheet": 1.2192, "stud": 0.4064, "tape_w": 0.25, "tape_h": 0.0005}
#: Standard wall plate (one gang) and the pocket a box cuts into the slab.
PLATE = {"w": 0.07, "h": 0.115, "t": 0.004, "pocket": 0.015}
#: Painted 3.5 inch baseboard, 9 mm proud of the collision wall (docs/ART.md section 13).
BASEBOARD = {"height": 0.09, "thick": 0.009}
#: How far a seam or pop sinks into the slab, so its back face never shares the wall's face.
EMBED = 0.0003


# ---------------------------------------------------------------------------
# Small builders
# ---------------------------------------------------------------------------


def span(name, lo, hi, col, radius: float = 0.0, segments: int = 1):
    """A box between two Blender corners (``lo`` and ``hi`` as ``(x, y, z)``)."""
    size = tuple(hi[i] - lo[i] for i in range(3))
    center = tuple((lo[i] + hi[i]) / 2 for i in range(3))
    return mesh.box(name, size, center, col, radius=radius, segments=segments)


def sphere(name, radius, center, col, segments: int = 32, rings: int = 16):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    return mesh.from_bmesh(name, bm, col)


def rotated(obj, axis: str, angle_deg: float, pivot):
    """Rotate a mesh in place about ``pivot``."""
    p = Vector(pivot)
    mesh.transform(obj, Matrix.Translation(p) @ Matrix.Rotation(math.radians(angle_deg), 4, axis) @ Matrix.Translation(-p))
    return obj


def wall_frame(inward_normal) -> Matrix:
    """The rotation taking the canonical wall (face on the plane y = 0, room toward -Y) to a
    wall whose inward normal is ``inward_normal`` (axis-aligned, horizontal)."""
    n = Vector(inward_normal)
    angle = math.atan2(n.x, -n.y)  # (0,-1,0) -> 0, (1,0,0) -> +90 degrees, (0,1,0) -> 180
    return Matrix.Rotation(angle, 4, "Z")


# ---------------------------------------------------------------------------
# The room read from the shell brushes
# ---------------------------------------------------------------------------


class Room:
    """Slab dimensions (real meters, Blender axes) from a map's floor, wall and ceiling brushes.

    ``floor``, ``walls`` and ``ceiling`` are brush groups (lists of ``brushes.Brush``); the
    walls are sorted by position, so one shared id serves. ``hx``, ``hy`` are the inner wall
    faces, ``h`` the ceiling height, ``t`` the slab thickness, ``outer`` the slabs' outer
    extent; ``wall(name)`` gives a wall's inner face, inward normal and its brush.
    """

    def __init__(self, floor, walls, ceiling):
        o = (0.0, 0.0, 0.0)
        floor_lo, floor_hi = brushes.local_bounds(list(floor), o)
        ceil_lo, ceil_hi = brushes.local_bounds(list(ceiling), o)
        self.t = -floor_lo[2]
        self.h = ceil_lo[2]
        self.outer = (floor_hi[0], floor_hi[1], ceil_hi[2])
        self.floor_lo, self.floor_hi = floor_lo, floor_hi
        self.walls = {}
        for b in walls:
            lo, hi = brushes.local_bounds(b, o)
            if hi[0] - lo[0] < hi[1] - lo[1]:  # a wall along y: left or right
                side = "left" if hi[0] < 0 else "right"
                face = hi[0] if side == "left" else lo[0]
                normal = (1.0, 0.0, 0.0) if side == "left" else (-1.0, 0.0, 0.0)
            else:
                side = "back" if lo[1] > 0 else "front"
                face = lo[1] if side == "back" else hi[1]
                normal = (0.0, -1.0, 0.0) if side == "back" else (0.0, 1.0, 0.0)
            self.walls[side] = {"face": face, "normal": normal, "brush": b, "lo": lo, "hi": hi}
        if set(self.walls) != {"back", "front", "left", "right"}:
            raise ValueError(f"expected four walls, found {sorted(self.walls)}")
        self.hx = self.walls["right"]["face"]
        self.hy = self.walls["back"]["face"]

    def wall(self, side: str) -> dict:
        return self.walls[side]


# ---------------------------------------------------------------------------
# Drywall imperfections
# ---------------------------------------------------------------------------


def feather_bands(obj, origin, u_axis, v_axis, inward_normal, bands, width: float | None = None,
                  height: float | None = None) -> None:
    """Raise joint-compound bands out of a slab's own face, in place: each band is a tent
    ``height`` proud on its centre line, feathered to nothing at ``width / 2`` either side.

    ``origin`` is a point on the face, ``u_axis`` and ``v_axis`` unit vectors in it and
    ``inward_normal`` the face's normal into the room. ``bands`` are ``(axis, centre, lo, hi)``:
    ``("u", c, lo, hi)`` is a band whose centre line is ``u = c`` for ``v`` in ``lo..hi`` (a
    vertical joint on a wall), ``("v", c, lo, hi)`` one along ``u`` at ``v = c``. Where bands
    cross, the higher lift wins, so a crossing is never twice as proud.

    The bands used to be separate boxes standing proud of the face (P104). Each was its own
    lightmap island beside the wall's, so the bake showed every band as a panel of its own
    brightness with a dark outline (P167). Feathered into the face, a band tilts the surface
    by a quarter of a degree, far under the unwrap's angle limit, so wall and bands stay one
    chart and the lightmap stays continuous, the way a taped and sanded joint reads in a room.
    """
    w = DRYWALL["tape_w"] if width is None else width
    h = DRYWALL["tape_h"] if height is None else height
    o, u, v, n = Vector(origin), Vector(u_axis), Vector(v_axis), Vector(inward_normal)
    half = w / 2
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    cuts = sorted({(axis, round(c + d, 6)) for axis, c, _lo, _hi in bands for d in (-half, 0.0, half)})
    for axis, c in cuts:
        no = u if axis == "u" else v
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-6, plane_co=o + no * c, plane_no=no)
    for vert in bm.verts:
        rel = vert.co - o
        if abs(rel.dot(n)) > 1e-5:  # not on the face (the slab's back, a pocket, a groove)
            continue
        a, b = rel.dot(u), rel.dot(v)
        lift = 0.0
        for axis, c, lo, hi in bands:
            across, along = (a, b) if axis == "u" else (b, a)
            if lo - 1e-6 <= along <= hi + 1e-6:
                lift = max(lift, h * max(0.0, 1.0 - abs(across - c) / half))
        vert.co += n * lift
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def tape_seams(wall, start, u_axis, z_range, inward_normal, length, extra_vertical=()):
    """Feather the tape bands over a wall's sheet joints into its face (``feather_bands``):
    one horizontal at the 4 ft line and a vertical one every 8 ft (plus ``extra_vertical``
    metres from ``start``), floor to ceiling.

    ``start`` is the wall's corner on its face, ``u_axis`` the unit vector along the wall.
    Call it after the booleans that cut the slab, so the cut faces are lifted too.
    """
    z0, z1 = z_range
    bands = [("v", DRYWALL["sheet"], 0.0, length)]
    bands += [("u", x, z0, z1) for x in (DRYWALL["sheet"] * 2, *extra_vertical) if 0.1 < x < length - 0.1]
    feather_bands(wall, start, u_axis, (0.0, 0.0, 1.0), inward_normal, bands)


def nail_pops(name, col, start, u_axis, inward_normal, spots):
    """Flat domes where a drywall screw pushed the compound out: ``spots`` = (u, z) pairs."""
    u, n = Vector(u_axis), Vector(inward_normal)
    pops = []
    for du, z in spots:
        c = Vector(start) + u * du
        c.z = z
        axis = "X" if abs(n.x) > 0.5 else "Y"
        pop = mesh.cylinder("pop", 0.006, 0.0015 + EMBED, (0, 0, 0), col, segments=12, axis=axis, radius_top=0.0025)
        mesh.transform(pop, Matrix.Translation(c + n * (0.00075 - EMBED / 2)))
        pops.append(pop)
    out = mesh.join(pops, name)
    mesh.shade_smooth(out, 60)
    return out


def scuff(wall, lo, hi, col):
    """Shave a shallow horizontal groove out of a wall face (a mop or a toy-car line)."""
    cutter = span("scuff", lo, hi, col)
    mesh.boolean(wall, cutter)


def wall_slab(R: Room, side: str, col):
    """The bare slab of one wall, its thickness ``R.t`` outside the inner face."""
    w = R.wall(side)
    return span(f"wall{side.capitalize()}", w["lo"], w["hi"], col)


def baseboard(R: Room, col, gaps=(), material: str = "wood-trim", name: str = "baseboard"):
    """Painted board around the room, stopped at every ``gap`` (``(side, lo, hi)`` along the
    wall's axis: x for the back and front walls, y for the left and right)."""
    HX, HY, h, t = R.hx, R.hy, BASEBOARD["height"], BASEBOARD["thick"]
    runs = {"back": [(-HX, HX)], "front": [(-HX, HX)], "left": [(-HY, HY)], "right": [(-HY, HY)]}
    for side, lo, hi in gaps:
        cut = []
        for a, b in runs[side]:
            if hi <= a or lo >= b:
                cut.append((a, b))
            else:
                if lo > a:
                    cut.append((a, lo))
                if hi < b:
                    cut.append((hi, b))
        runs[side] = cut
    pieces = []
    for side, segs in runs.items():
        for a, b in segs:
            if b - a < 0.01:
                continue
            if side == "back":
                pieces.append(span("bb", (a, HY - t, 0), (b, HY, h), col, radius=0.002))
            elif side == "front":
                pieces.append(span("bb", (a, -HY, 0), (b, -HY + t, h), col, radius=0.002))
            elif side == "left":
                pieces.append(span("bb", (-HX, a, 0), (-HX + t, b, h), col, radius=0.002))
            else:
                pieces.append(span("bb", (HX - t, a, 0), (HX, b, h), col, radius=0.002))
    out = mesh.join(pieces, name)
    materials.assign(out, material)
    mesh.shade_smooth(out, 40)
    return out


# ---------------------------------------------------------------------------
# Wall plates
# ---------------------------------------------------------------------------


def plate_pocket(wall, center, inward_normal, col):
    """Cut the gang box pocket of a plate into a wall slab (call before building the plate)."""
    n = Vector(inward_normal)
    c = Vector(center)
    hw, hh, d = 0.03, 0.045, PLATE["pocket"]
    lo = Vector((-hw, -0.001, -hh))  # the wall body is at y > 0 in the canonical frame
    hi = Vector((hw, d, hh))
    frame = Matrix.Translation(c) @ wall_frame(n)
    cutter = span("gang_cut", tuple(lo), tuple(hi), col)
    mesh.transform(cutter, frame)
    mesh.boolean(wall, cutter)


def plate(name, center, inward_normal, col, kind: str, material: str = "plastic-outlet"):
    """A one-gang wall plate at ``center`` (on the wall face) standing into the room along
    ``inward_normal``: ``kind`` is ``duplex`` (two receptacles) or ``switch`` (a toggle).

    Built in the canonical frame (wall face y = 0, room toward -Y) and rotated into place.
    """
    w, h, t = PLATE["w"], PLATE["h"], PLATE["t"]
    face = span("plate", (-w / 2, -t, -h / 2), (w / 2, 0.0, h / 2), col, radius=0.0015)
    mesh.bevel(face, 0.002, 1)
    yf = -t  # the plate's room-side face
    pieces = [face]
    if kind == "duplex":
        for dz in (-0.019, 0.019):
            rec = mesh.cylinder("rec", 0.017, 0.004, (0, yf + 0.0015, dz), col, segments=24, axis="Y")
            mesh.transform(rec, Matrix.Translation((0, 0, dz)) @ Matrix.Diagonal((1, 1, 1.15, 1)) @ Matrix.Translation((0, 0, -dz)))
            for dx in (-0.006, 0.006):
                slot = span("slot", (dx - 0.0012, yf - 0.002, dz + 0.002), (dx + 0.0012, yf + 0.006, dz + 0.006), col)
                mesh.boolean(rec, slot)
            pieces.append(rec)
        pieces.append(mesh.cylinder("screw", 0.003, 0.002, (0, yf + 0.0005, 0), col, segments=12, axis="Y"))
    elif kind == "switch":
        toggle = span("toggle", (-0.005, yf - 0.012, -0.012), (0.005, yf, 0.012), col, radius=0.002)
        rotated(toggle, "X", -12, (0, yf, 0))
        pieces += [toggle,
                   mesh.cylinder("screw", 0.003, 0.002, (0, yf + 0.0005, 0.045), col, segments=12, axis="Y"),
                   mesh.cylinder("screw", 0.003, 0.002, (0, yf + 0.0005, -0.045), col, segments=12, axis="Y")]
    else:
        raise ValueError(f"unknown plate kind {kind!r}")
    out = mesh.join(pieces, name)
    mesh.transform(out, Matrix.Translation(Vector(center)) @ wall_frame(inward_normal))
    materials.assign(out, material)
    mesh.shade_smooth(out, 40)
    return out
