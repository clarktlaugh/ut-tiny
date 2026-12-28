"""The kitchen table, its three chairs and a place mat (issue #225, P112; DESIGN §7.8, route R12).

- ``tableTop``: the 1.2 x 0.8 m top (48 x 32 m game) on the ``wood-table`` slab, its walkable
  top the 30 m plateau (the Rocket Launcher) to the brush's edges, edges rounded 3 mm.
  ``tableBase``: four turned legs inside the leg cylinders, square blocks at the top joined by
  an apron 3 m deep under the top (well above a pawn's head).
- ``placeMat``: a woven mat on the top in front of the booster, 2 mm thick (0.08 m game, inside
  the 0.2 m tolerance), so the plateau stays walkable over it.
- ``chairEast``, ``chairEastRung``, ``cushion``: the east chair, facing the table: turned legs in
  the leg cylinders, the seat board on the seat brush, the back posts and a broad top rail whose
  flat top is the back-rail brush's 30 m (R12's step), a mid rail and spindles; the front
  stretcher is a flat footrest board on the rung brush, its top the 10 m step. The tied cushion
  is the 20 m step (cushion brush), its ties round the back posts.
- ``chairNorth``, ``booster``: the chair pushed in on the north side, its back rail on the brush
  at the table's edge, its seat under the top; the kid's booster seat on it with a seat well,
  inside the booster brush (its top 1.5 m under the table, so nobody stands there).
- ``fallenChair``, ``fallenChairUnder``: the tall ladder-back knocked over against the table's
  west edge, the 42° ramp of R12. It lies upside down with its back's rear face up: the top
  rail on the tiles at the ramp's foot, the two back posts running up the ramp plane and on as
  the rear legs, whose feet rest on the table's edge at 30 m. Everything on the ramp plane
  (posts, the top rail, four ladder slats, the rear seat rail, three rear stretchers) is ``fallenChair``, flat-topped on the plane.
  The rush seat and the front legs hang under the ramp in ``fallenChairUnder``: the seat is
  0.31 m deep, so its front edge clears the tiles inside the wedge, and the front legs run up
  under the table top (between y 13 and 21 m, over a pawn's head).

The issue asks for four chairs; the MapDef has three (east, north, fallen), and a fourth chair
with no brush would be a solid a pawn walks through, so there are three. Modelled in game
numbers through ``_place.Frame``; the prop origin is the table's footprint centre on the tiles.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Matrix, Vector  # noqa: E402

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402
from props.kitchen._counters import EDGE, prism, rounded_outline  # noqa: E402

# Game numbers from src/maps/kitchen.ts (TABLE, CHAIR, CHAIR_E, CHAIR_N, RUNG, FALLEN).
TABLE = {"x0": 0.0, "x1": 48.0, "z0": 8.0, "z1": 40.0, "top": 30.0, "thick": 2.0, "leg_r": 1.5}
SEAT_Y, SEAT_T, RAIL_TOP, CHAIR_LEG_R = 18.0, 2.0, 30.0, 1.0
CHAIR_E = {"x0": 46.0, "x1": 62.0, "z0": 16.0, "z1": 32.0}
CUSHION_TOP = SEAT_Y + 2.0
RUNG = {"x0": 44.0, "x1": 48.0, "top": 10.0, "thick": 1.0}
CHAIR_N = {"x0": 12.0, "x1": 28.0, "z0": 6.0, "z1": 22.0, "rail": 2.0}
BOOSTER_TOP = TABLE["top"] - TABLE["thick"] - 1.5
FALLEN_ANGLE = math.radians(42)
FALLEN_Z = (16.0, 32.0)
FALLEN_RUN = TABLE["top"] / math.tan(FALLEN_ANGLE)
FALLEN_FOOT_X = TABLE["x0"] - FALLEN_RUN
FALLEN_LEN = math.hypot(FALLEN_RUN, TABLE["top"])


def legs_at(x0, x1, z0, z1, inset):
    return [(x0 + inset, z0 + inset), (x1 - inset, z0 + inset), (x0 + inset, z1 - inset), (x1 - inset, z1 - inset)]


def lathe(F, name, x, z, y0, profile, col, seg=16):
    """A turned part on game ``(x, z)``: ``profile`` is ``(radius, height above y0)``, bottom up."""
    loops = [[F.p(x + max(r, 1e-4) * math.cos(2 * math.pi * i / seg), y0 + h,
                  z + max(r, 1e-4) * math.sin(2 * math.pi * i / seg)) for i in range(seg)] for r, h in profile]
    obj = mesh.loft(name, loops, col, cap_start=True, cap_end=True)
    mesh.shade_smooth(obj, 50)
    return obj


def turned_leg(F, name, x, z, height, r, col):
    """A turned leg inside a cylinder of game radius ``r``: a taper with two beads, foot at the tiles."""
    h = height
    prof = [(0.62 * r, 0.0), (0.7 * r, 0.25), (0.66 * r, 0.6), (0.72 * r, 0.12 * h), (0.86 * r, 0.14 * h),
            (0.74 * r, 0.16 * h), (0.82 * r, 0.6 * h), (0.95 * r, 0.63 * h), (0.84 * r, 0.66 * h), (0.9 * r, h)]
    return lathe(F, name, x, z, 0.0, prof, col, seg=14)


# ---------------------------------------------------------------------------
# Table and place mat
# ---------------------------------------------------------------------------


def table(F, col):
    t = TABLE
    top = prism(F, "tableTop", rounded_outline(t["x0"], t["z0"], t["x1"], t["z1"], 0.6, 4),
                t["top"] - t["thick"], t["top"], col, bevel=EDGE)
    materials.assign(top, "wood-table")
    mesh.shade_smooth(top, 40)

    pieces = []
    under = t["top"] - t["thick"]
    block = 0.95  # half side of the square block: its corners stay inside the 1.5 m leg circle
    for i, (x, z) in enumerate(legs_at(t["x0"], t["x1"], t["z0"], t["z1"], 3.0)):
        pieces.append(turned_leg(F, f"leg{i}", x, z, under - 5.5, t["leg_r"], col))
        pieces.append(F.box(f"block{i}", (x - block, under - 5.5, z - block), (x + block, under, z + block), col,
                            radius=0.002, segments=1))
    # The apron between the blocks, flush with their outer faces, 3 m deep under the top.
    ax0, ax1 = t["x0"] + 3.0 - block, t["x1"] - 3.0 + block
    az0, az1 = t["z0"] + 3.0 - block, t["z1"] - 3.0 + block
    th = 0.7
    pieces += [
        F.box("apronN", (ax0 + 1.9, under - 3.0, az0), (ax1 - 1.9, under, az0 + th), col),
        F.box("apronS", (ax0 + 1.9, under - 3.0, az1 - th), (ax1 - 1.9, under, az1), col),
        F.box("apronW", (ax0, under - 3.0, az0 + 1.9), (ax0 + th, under, az1 - 1.9), col),
        F.box("apronE", (ax1 - th, under - 3.0, az0 + 1.9), (ax1, under, az1 - 1.9), col),
    ]
    base = mesh.join(pieces, "tableBase")
    materials.assign(base, "wood-table")
    mesh.shade_smooth(base, 40)

    # Place mat in front of the booster: 45 x 30 cm, 2 mm thick.
    mx0, mx1, mz0, mz1 = 11.0, 29.0, 10.5, 22.5
    mat = prism(F, "placeMat", rounded_outline(mx0, mz0, mx1, mz1, 0.5, 3), t["top"], t["top"] + 0.08, col)
    materials.assign(mat, "fabric-placemat")
    mesh.shade_smooth(mat, 40)
    return [top, base, mat]


# ---------------------------------------------------------------------------
# Upright chairs
# ---------------------------------------------------------------------------


def chair_east(F, col):
    c = CHAIR_E
    pieces = []
    seat_lo = SEAT_Y - SEAT_T
    # Front legs (x 47) to the seat; rear legs (x 61) run on up as the back posts.
    for i, (x, z) in enumerate(legs_at(c["x0"], c["x1"], c["z0"], c["z1"], 1.0)):
        pieces.append(turned_leg(F, f"leg{i}", x, z, seat_lo, CHAIR_LEG_R, col))
        if x > 50:
            pieces.append(F.cyl(f"post{i}", (x, SEAT_Y, z), 0.8, RAIL_TOP - 4.0 - SEAT_Y, col, segments=14))
    seat = F.box("seat", (c["x0"] + 0.05, seat_lo, c["z0"] + 0.05), (c["x1"] - 0.05, SEAT_Y, c["z1"] - 0.05), col,
                 radius=0.003, segments=2)
    pieces.append(seat)
    # Broad top rail (its flat top the back-rail brush's 30 m), a mid rail and three spindles.
    pieces.append(F.box("topRail", (c["x1"] - 1.9, RAIL_TOP - 4.0, c["z0"] + 0.05),
                        (c["x1"] - 0.1, RAIL_TOP, c["z1"] - 0.05), col, radius=EDGE, segments=2))
    pieces.append(F.box("midRail", (c["x1"] - 1.6, 21.0, c["z0"] + 1.6), (c["x1"] - 0.4, 22.4, c["z1"] - 1.6), col,
                        radius=0.002, segments=1))
    for i, z in enumerate((20.0, 24.0, 28.0)):
        pieces.append(F.cyl(f"spindle{i}", (c["x1"] - 1.0, 22.4, z), 0.4, RAIL_TOP - 4.0 - 22.4, col, segments=10))
    # Side stretchers between the legs, over a pawn's head.
    for i, z in enumerate((c["z0"] + 1.0, c["z1"] - 1.0)):
        a, b = F.p(c["x0"] + 1.0, 6.0, z), F.p(c["x1"] - 1.0, 6.0, z)
        pieces.append(mesh.cylinder(f"side{i}", F.len(0.45), (b - a).length, tuple((a + b) / 2), col, segments=10,
                                    axis="X"))
    a, b = F.p(c["x1"] - 1.0, 6.0, c["z0"] + 1.0), F.p(c["x1"] - 1.0, 6.0, c["z1"] - 1.0)
    pieces.append(mesh.cylinder("backStretch", F.len(0.45), (b - a).length, tuple((a + b) / 2), col, segments=10,
                                axis="Y"))
    frame = mesh.join(pieces, "chairEast")
    materials.assign(frame, "wood-chair")
    mesh.shade_smooth(frame, 40)

    # The front stretcher: a flat footrest board on the rung brush, through the front legs.
    rung = F.box("chairEastRung", (RUNG["x0"] + 0.05, RUNG["top"] - RUNG["thick"], c["z0"] + 0.05),
                 (RUNG["x1"] - 0.05, RUNG["top"], c["z1"] - 0.05), col, radius=EDGE, segments=2)
    materials.assign(rung, "wood-chair")

    # The tied cushion: a squab with a flat top at 20 m, piping round the top edge, ties round the posts.
    cush = prism(F, "squab", rounded_outline(c["x0"] + 0.05, c["z0"] + 0.05, c["x1"] - 2.0, c["z1"] - 0.05, 1.2, 4),
                 SEAT_Y, CUSHION_TOP, col, bevel=EDGE)
    mesh.shade_smooth(cush, 40)
    # Piping centred on the squab's side, 0.3 m under the top: half of it stands 0.12 m proud.
    pipe_pts = [F.p(x, CUSHION_TOP - 0.3, z) for x, z in
                rounded_outline(c["x0"] + 0.05, c["z0"] + 0.05, c["x1"] - 2.0, c["z1"] - 0.05, 1.2, 4)]
    r = F.len(0.12)
    piping = mesh.sweep("piping", pipe_pts, [(r * math.cos(a), r * math.sin(a)) for a in
                                             (i * math.pi / 3 for i in range(6))], col, closed=True)
    ties = []
    for i, z in enumerate((c["z0"] + 1.0, c["z1"] - 1.0)):
        x = c["x1"] - 1.0
        side = -1 if i == 0 else 1
        pts = [(x - 1.6, 19.2, z), (x - 1.0, 19.6, z + side * 1.0), (x, 19.8, z + side * 1.1),
               (x + 1.0, 19.7, z), (x, 19.6, z - side * 1.0), (x - 0.9, 19.4, z - side * 0.6),
               (x - 2.2, 18.4, z + side * 0.4), (x - 2.6, 16.5, z + side * 0.6)]
        ties.append(F.tube(f"tie{i}", pts, 0.15, col, sides=6, resolution=4))
    cushion = mesh.join([cush, piping, *ties], "cushion")
    materials.assign(cushion, "fabric-cushion")
    return [frame, rung, cushion]


def chair_north(F, col):
    c = CHAIR_N
    pieces = []
    seat_lo = SEAT_Y - SEAT_T
    for i, (x, z) in enumerate(legs_at(c["x0"], c["x1"], c["z0"], c["z1"], 1.0)):
        pieces.append(turned_leg(F, f"leg{i}", x, z, seat_lo, CHAIR_LEG_R, col))
        if z < 10:
            pieces.append(F.cyl(f"post{i}", (x, SEAT_Y, z), 0.8, RAIL_TOP - 4.0 - SEAT_Y, col, segments=14))
    pieces.append(F.box("seat", (c["x0"] + 0.05, seat_lo, c["z0"] + 0.05), (c["x1"] - 0.05, SEAT_Y, c["z1"] - 0.05),
                        col, radius=0.003, segments=2))
    z_rail = c["z0"] + c["rail"]
    pieces.append(F.box("topRail", (c["x0"] + 0.05, RAIL_TOP - 4.0, c["z0"] + 0.1), (c["x1"] - 0.05, RAIL_TOP, z_rail - 0.1),
                        col, radius=EDGE, segments=2))
    pieces.append(F.box("midRail", (c["x0"] + 1.6, 21.0, c["z0"] + 0.4), (c["x1"] - 1.6, 22.4, z_rail - 0.4), col,
                        radius=0.002, segments=1))
    for i, x in enumerate((16.0, 20.0, 24.0)):
        pieces.append(F.cyl(f"spindle{i}", (x, 22.4, c["z0"] + 1.0), 0.4, RAIL_TOP - 4.0 - 22.4, col, segments=10))
    for i, x in enumerate((c["x0"] + 1.0, c["x1"] - 1.0)):
        a, b = F.p(x, 6.0, c["z0"] + 1.0), F.p(x, 6.0, c["z1"] - 1.0)
        pieces.append(mesh.cylinder(f"side{i}", F.len(0.45), (b - a).length, tuple((a + b) / 2), col, segments=10,
                                    axis="Y"))
    a, b = F.p(c["x0"] + 1.0, 4.0, c["z1"] - 1.0), F.p(c["x1"] - 1.0, 4.0, c["z1"] - 1.0)
    pieces.append(mesh.cylinder("frontStretch", F.len(0.45), (b - a).length, tuple((a + b) / 2), col, segments=10,
                                axis="X"))
    frame = mesh.join(pieces, "chairNorth")
    materials.assign(frame, "wood-chair")
    mesh.shade_smooth(frame, 40)

    # The booster: a moulded shell with a seat well open to the table side, inside its brush.
    bx0, bx1, bz0, bz1 = c["x0"] + 0.3, c["x1"] - 0.3, z_rail + 0.15, c["z1"] - 0.3
    shell = prism(F, "boosterShell", rounded_outline(bx0, bz0, bx1, bz1, 1.4, 5), SEAT_Y, BOOSTER_TOP, col)
    mesh.bevel(shell, 0.006, 2, angle_deg=40)
    well = F.box("well", (bx0 + 1.8, SEAT_Y + 3.2, bz0 + 1.8), (bx1 - 1.8, BOOSTER_TOP + 1.0, bz1 + 1.0), col,
                 radius=0.01, segments=3)
    mesh.boolean(shell, well)
    materials.assign(shell, "plastic-booster")
    strap = F.box("strap", (19.0, SEAT_Y + 3.15, bz0 + 2.0), (21.0, SEAT_Y + 3.3, bz1 - 0.8), col)
    buckle = F.box("buckle", (19.2, SEAT_Y + 3.2, bz1 - 3.2), (20.8, SEAT_Y + 3.6, bz1 - 2.0), col, radius=0.002,
                   segments=1)
    materials.assign(strap, "fabric-strap")
    materials.assign(buckle, "plastic-buckle")
    booster = mesh.join([shell, strap, buckle], "booster")
    mesh.shade_smooth(booster, 40)
    return [frame, booster]


# ---------------------------------------------------------------------------
# The knocked-over ladder-back
# ---------------------------------------------------------------------------


class Ramp:
    """The fallen chair's frame: ``s`` up the 42° plane from its foot, ``n`` out of the plane
    (0 on it, negative into the wedge), ``z`` game z. Game points come from ``g``."""

    def __init__(self, F):
        self.F = F
        self.c, self.sn = math.cos(FALLEN_ANGLE), math.sin(FALLEN_ANGLE)
        # Blender axes of s and n (game x is Blender x, game y is Blender z).
        self.bs = Vector((self.c, 0.0, self.sn))
        self.bn = Vector((-self.sn, 0.0, self.c))
        self.rot = Matrix((self.bs, (0.0, 1.0, 0.0), self.bn)).transposed().to_4x4()

    def g(self, s, n, z):
        return (FALLEN_FOOT_X + s * self.c - n * self.sn, s * self.sn + n * self.c, z)

    def box(self, name, s0, s1, n0, n1, z0, z1, col, radius=0.0, segments=2):
        """A box ``s0..s1`` x ``n0..n1`` x ``z0..z1`` in the ramp frame (game lengths)."""
        F = self.F
        obj = mesh.box(name, (F.len(s1 - s0), F.len(z1 - z0), F.len(n1 - n0)), (0, 0, 0), col, radius=radius,
                       segments=segments)
        c = F.p(*self.g((s0 + s1) / 2, (n0 + n1) / 2, (z0 + z1) / 2))
        mesh.transform(obj, Matrix.Translation(c) @ self.rot)
        return obj

    def rod(self, name, s0, s1, n, z, r, col, segments=10):
        """A round rod along ``s`` at ``(n, z)``, game radius ``r``."""
        F = self.F
        obj = mesh.cylinder(name, F.len(r), F.len(s1 - s0), (0, 0, 0), col, segments=segments, axis="X")
        c = F.p(*self.g((s0 + s1) / 2, n, z))
        mesh.transform(obj, Matrix.Translation(c) @ self.rot)
        return obj

    def rod_n(self, name, n0, n1, s, z, r, col, segments=10):
        """A round rod along ``n`` (into the wedge) at ``(s, z)``."""
        F = self.F
        obj = mesh.cylinder(name, F.len(r), F.len(abs(n1 - n0)), (0, 0, 0), col, segments=segments, axis="Z")
        c = F.p(*self.g(s, (n0 + n1) / 2, z))
        mesh.transform(obj, Matrix.Translation(c) @ self.rot)
        return obj


#: Ladder-back proportions along the plane (game meters from the ramp's foot): the top of the
#: back on the tiles, the seat 26.8 m up (a 0.67 m back), the rear legs on to the table edge.
SEAT_S = 26.8
SEAT_DEPTH = 12.4  # into the wedge: the wedge is 13.3 m deep (perpendicular) under the seat
POST_W = 1.5
POST_T = 1.3


def fallen_chair(F, col):
    R = Ramp(F)
    z0, z1 = FALLEN_Z
    zp = (z0 + 0.1 + POST_W / 2, z1 - 0.1 - POST_W / 2)
    on = []
    # The two posts: back uprights and rear legs in one piece, flat on the plane, the foot of
    # each rear leg cut level with the table top where it rests on the edge.
    for i, z in enumerate(zp):
        on.append(R.box(f"post{i}", 0.0, FALLEN_LEN, -POST_T, 0.0, z - POST_W / 2, z + POST_W / 2, col,
                        radius=0.003, segments=2))
    # The top rail (on the tiles) and four ladder slats between the posts.
    on.append(R.box("crest", 0.15, 3.2, -1.0, 0.0, zp[0], zp[1], col, radius=0.003, segments=2))
    for i in range(4):
        s = 7.0 + i * 5.0
        on.append(R.box(f"slat{i}", s, s + 2.6, -0.6, 0.0, zp[0], zp[1], col, radius=0.003, segments=2))
    # The rear seat rail at the seat, then three stretchers between the rear legs: no gap along
    # the plane is wider than 4 m game (10 cm).
    on.append(R.box("seatRail", SEAT_S - 1.6, SEAT_S + 0.4, -1.2, 0.0, zp[0], zp[1], col, radius=0.003, segments=2))
    for i, s in enumerate((30.5, 35.5, 40.5)):
        on.append(R.box(f"stretch{i}", s, s + 1.6, -0.9, 0.0, zp[0], zp[1], col, radius=0.003, segments=2))
    ramp_obj = mesh.join(on, "fallenChair")
    # Trim the rear legs' feet to the table top and the top rail to the tiles: nothing pokes
    # above the plateau or below the floor.
    ztop, zfloor = F.p(0, TABLE["top"], 0).z, F.p(0, 0.0, 0).z
    for v in ramp_obj.data.vertices:
        v.co.z = min(max(v.co.z, zfloor), ztop)
    ramp_obj.data.update()
    materials.assign(ramp_obj, "wood-chair")
    mesh.shade_smooth(ramp_obj, 40)

    under = []
    # The rush seat: a frame of four rails and a woven pad, perpendicular to the plane.
    seat_t = 1.6
    s0, s1 = SEAT_S - seat_t, SEAT_S
    under.append(R.box("seatBack", s0, s1, -SEAT_DEPTH, -POST_T + 0.05, zp[0], zp[1], col, radius=0.002, segments=1))
    rush = R.box("rush", s0 - 0.25, s1 - 0.4, -SEAT_DEPTH + 0.9, -POST_T - 0.2, zp[0] + 0.7, zp[1] - 0.7, col,
                 radius=0.004, segments=2)
    # Front legs: from the seat's front edge on up under the table, parallel to the posts.
    for i, z in enumerate(zp):
        under.append(R.rod(f"front{i}", SEAT_S - seat_t, FALLEN_LEN - 1.2, -SEAT_DEPTH + 0.75, z, 0.72, col))
        # Side stretchers between each front and rear leg.
        under.append(R.rod_n(f"sideA{i}", -POST_T, -SEAT_DEPTH + 0.75, 33.0, z, 0.4, col))
        under.append(R.rod_n(f"sideB{i}", -POST_T, -SEAT_DEPTH + 0.75, 38.5, z, 0.4, col))
    a, b = F.p(*R.g(35.8, -SEAT_DEPTH + 0.75, zp[0])), F.p(*R.g(36.5, -SEAT_DEPTH + 0.75, zp[1]))
    under.append(mesh.cylinder("frontStretch", F.len(0.45), (b - a).length, tuple((a + b) / 2), col, segments=10,
                               axis="Y"))
    frame = mesh.join(under, "fallenFrame")
    materials.assign(frame, "wood-chair")
    materials.assign(rush, "fabric-rush")
    under_obj = mesh.join([frame, rush], "fallenChairUnder")
    mesh.shade_smooth(under_obj, 40)
    return [ramp_obj, under_obj]


def build(col, group, origin):
    F = Frame(origin)
    parts = table(F, col)
    parts += chair_east(F, col)
    parts += chair_north(F, col)
    parts += fallen_chair(F, col)
    return parts


if __name__ == "__main__":
    prop.run("table", ("wood-table", "wood-chair", "fabric-cushion", "plastic-booster"), build,
             anchor=("wood-table",), view=(-0.6, 0.55, 0.6))
