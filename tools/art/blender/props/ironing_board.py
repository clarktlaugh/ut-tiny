"""Ironing board leaning on the table, and the iron at its top (issue #140, P67).

The board is the ``fabric-ironing-board`` ramp: 0.3 m wide, 1.31 m long, leaning
at 35 degrees from the floor to the table's near edge (route R6). The cover's top
face is the ramp plane itself; the metal deck, the folded legs and their feet
are under it, inside the ramp's wedge, and everything is clipped at the floor
and at the table edge so nothing pokes out of the brush. The nose rests on the
floor; the square tail leans on the table.

The iron (``metal-iron``) stands on the table just behind the board's top: its
plate fills the 0.15 x 0.225 x 0.0375 m brush (the plate the sim burns you on,
top at game y 31.5), with the body, the handle and the cord above and behind it.
The cord drapes over the table edge beside the board and runs under the table to
the front wall.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

from lib import brushes, materials, mesh, prop  # noqa: E402

EDGE = 0.004  # walkable edges: cover rim, iron plate
NOSE = 0.26  # length of the pointed end on the floor
TAIL_R = 0.025  # corner radius of the square end on the table
COVER = 0.010  # padded cover (top face = ramp plane)
DECK = 0.003  # steel deck under the cover, inset from its edge
LEG_R = 0.008
FRONT_WALL_GAME_Z = 50.0  # the room's front wall (game z), where the iron is plugged in


class Board:
    """Ramp frame: ``u`` up the slope from the foot, ``v`` across (Blender x), ``w`` out of the surface."""

    def __init__(self, lo, hi):
        self.foot = Vector((0.0, hi[1], lo[2]))  # low edge: game -Z is Blender +Y
        self.top = Vector((0.0, lo[1], hi[2]))
        self.length = (self.top - self.foot).length
        self.u = (self.top - self.foot).normalized()
        self.w = Vector((0.0, self.u.z, -self.u.y))  # (u, v, w) right-handed, w up out of the ramp
        self.half = (hi[0] - lo[0]) / 2
        self.angle = math.degrees(math.asin(self.u.z))

    def at(self, u, v, w):
        return self.foot + self.u * u + Vector((v, 0.0, 0.0)) + self.w * w


def outline(board, inset=0.0, n_nose=14, n_tail=5):
    """Board outline in (u, v): a pointed nose at u = 0, a square tail with rounded corners at u = L.

    ``inset`` shrinks it (the deck under the cover) everywhere but the tail end, which stays
    on the table edge.
    """
    hw = board.half - inset
    L = board.length
    side = []  # +v side, tip to tail
    for i in range(n_nose + 1):
        u = NOSE * i / n_nose
        k = max(0.0, 1 - ((NOSE - u) / NOSE) ** 2.2) ** (1 / 2.2)
        side.append((inset + u * (1 - inset / NOSE), hw * k))
    r = TAIL_R
    for i in range(n_tail + 1):  # +v tail corner, from the long edge round to the end
        a = math.pi / 2 * i / n_tail
        side.append((L - r + r * math.sin(a), hw - r + r * math.cos(a)))
    return side + [(u, -v) for u, v in reversed(side[1:])]


def slab(name, board, pts, w_top, w_bot, col):
    """A flat piece between ``w_bot`` and ``w_top`` with the (u, v) outline ``pts``."""
    bm = bmesh.new()
    top = [bm.verts.new(board.at(u, v, w_top)) for u, v in pts]
    bot = [bm.verts.new(board.at(u, v, w_bot)) for u, v in pts]
    bm.faces.new(top)
    bm.faces.new(list(reversed(bot)))
    n = len(pts)
    for i in range(n):
        bm.faces.new((top[i], bot[i], bot[(i + 1) % n], top[(i + 1) % n]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh.from_bmesh(name, bm, col)


def clip(obj, col, table_y, keep_cutters=False):
    """Cut away whatever dips under the floor or into the table past the board's top end."""
    for name, size, at in (("clip_floor", (4, 4, 2), (0, 0, -1)), ("clip_table", (4, 4, 4), (0, table_y - 2, 0))):
        mesh.boolean(obj, mesh.box(name, size, at, col))


def board_parts(col, board, table_y):
    cover = slab("cover", board, outline(board), 0.0, -COVER, col)
    mesh.bevel(cover, EDGE, 2)
    clip(cover, col, table_y)
    materials.assign(cover, "fabric-ironing-board")
    mesh.shade_smooth(cover, 35)

    deck = slab("deck", board, outline(board, inset=0.006), -COVER, -COVER - DECK, col)
    # Pressed vent slots in the steel, seen from under the board.
    for i in range(9):
        for j, v in enumerate((-0.07, 0.0, 0.07)):
            slot = mesh.box(f"vent{i}{j}", (0.012, 0.05, 0.02), (0, 0, 0), col, radius=0.004)
            c = board.at(0.42 + i * 0.09, v, -COVER - DECK / 2)
            rot = board.u.to_track_quat("Y", "Z").to_matrix().to_4x4()
            slot.data.transform(rot)
            slot.data.transform(Matrix.Translation(c))
            mesh.boolean(deck, slot)
    clip(deck, col, table_y)
    materials.assign(deck, "metal-board")
    mesh.shade_smooth(deck)

    # Folded legs: two U frames flat under the deck, a pivot bar, feet on the free ends.
    w1, w2 = -COVER - DECK - 0.022, -COVER - DECK - 0.040
    frame_a = [board.at(0.32, -0.115, w1), board.at(1.16, -0.115, w1), board.at(1.16, 0.115, w1), board.at(0.32, 0.115, w1)]
    frame_b = [board.at(1.06, -0.095, w2), board.at(0.20, -0.095, w2), board.at(0.20, 0.095, w2), board.at(1.06, 0.095, w2)]
    tubes = [mesh.tube("legA", frame_a, LEG_R, col, sides=8, smooth=False),
             mesh.tube("legB", frame_b, LEG_R, col, sides=8, smooth=False),
             mesh.tube("pivot", [board.at(0.70, -0.125, (w1 + w2) / 2), board.at(0.70, 0.125, (w1 + w2) / 2)],
                       LEG_R * 0.7, col, sides=8, smooth=False)]
    # Riser posts from the deck to the frames, so the legs hang on something.
    for i, (u, w) in enumerate(((0.32, w1), (1.06, w2))):
        for v in (-0.105, 0.105):
            tubes.append(mesh.tube(f"riser{i}{v}", [board.at(u, v, -COVER - DECK), board.at(u, v, w)],
                                   LEG_R * 0.8, col, sides=8, smooth=False))
    legs = mesh.join(tubes, "legs")
    clip(legs, col, table_y)
    materials.assign(legs, "metal-leg-board")
    mesh.shade_smooth(legs, 40)
    feet = []
    for i, (u, w, hv) in enumerate(((1.16, w1, 0.115), (0.20, w2, 0.095))):
        for v in (-hv, hv):
            f = mesh.cylinder(f"foot{i}{v}", LEG_R + 0.003, 0.03, (0, 0, 0), col, segments=12, axis="X")
            f.data.transform(Matrix.Translation(board.at(u, v, w)))
            feet.append(f)
    feet = mesh.join(feet, "legFeet")
    clip(feet, col, table_y)
    materials.assign(feet, "rubber-foot")
    return [cover, deck, legs, feet]


def iron_outline(lo, hi, inset=0.0, n=16):
    """Iron footprint, heel at +Y (toward the board), pointed nose at -Y."""
    cx = (lo[0] + hi[0]) / 2
    hw = (hi[0] - lo[0]) / 2 - inset
    heel, nose = hi[1] - inset, lo[1] + inset
    pts = []
    for i in range(n + 1):  # +x side, heel to nose
        t = i / n
        k = max(0.0, 1 - t ** 2.4) ** 0.5
        pts.append(Vector((cx + max(hw * k, 0.004), heel + (nose - heel) * t, 0)))
    side = pts[:]
    pts = side + [Vector((2 * cx - p.x, p.y, 0)) for p in reversed(side)]
    # heel corners slightly rounded by the first samples; counter-clockwise seen from above
    return list(reversed(pts)) if _area(pts) < 0 else pts


def _area(pts):
    return sum(a.x * b.y - b.x * a.y for a, b in zip(pts, pts[1:] + pts[:1])) / 2


def iron_parts(col, lo, hi, table_y):
    z0, z1 = lo[2], hi[2]
    base = iron_outline(lo, hi)
    plate = mesh.loft("ironPlate", [[p + Vector((0, 0, z0)) for p in base], [p + Vector((0, 0, z1)) for p in base]],
                      col, cap_start=True, cap_end=True)
    mesh.bevel(plate, EDGE * 0.75, 2)
    materials.assign(plate, "metal-iron")
    mesh.shade_smooth(plate, 35)

    # Body: a shell over the plate, set in from its edge, sloping down to the nose.
    heel, nose = hi[1], lo[1]
    rings = []
    for k, (inset, dz) in enumerate(((0.008, 0.0), (0.012, 0.022), (0.02, 0.038))):
        ring = iron_outline(lo, hi, inset=inset)
        rings.append([Vector((p.x, p.y, z1 + dz * (0.55 + 0.45 * (p.y - nose) / (heel - nose)))) for p in ring])
    body = mesh.loft("ironBody", rings, col, cap_end=True)
    materials.assign(body, "plastic-iron")
    mesh.shade_smooth(body, 40)

    # Handle: an arch from the heel post to the front post, a dial under its front.
    cx = (lo[0] + hi[0]) / 2
    top_z = z1 + 0.095
    handle = mesh.tube("ironHandle", [(cx, heel - 0.03, z1 + 0.03), (cx, heel - 0.045, top_z - 0.01),
                                      (cx, heel - 0.09, top_z), (cx, nose + 0.1, top_z - 0.004),
                                      (cx, nose + 0.075, top_z - 0.035), (cx, nose + 0.07, z1 + 0.012)], 0.011, col, sides=12, resolution=10)
    materials.assign(handle, "plastic-iron-handle")
    dial = mesh.cylinder("dial", 0.016, 0.008, (cx, nose + 0.045, z1 + 0.024), col, segments=24)
    materials.assign(dial, "plastic-knob")
    handle = mesh.join([handle, dial], "ironHandle")
    mesh.shade_smooth(handle, 40)

    # Cord: out of the heel swivel, over the table edge beside the board, down and under the
    # table along the floor to a plug low on the front wall.
    wall_y = table_y - (FRONT_WALL_GAME_Z - 24.0) / 40.0  # table edge at game z 24
    r = 0.0035
    path = [(cx, heel + 0.004, z1 + 0.012), (cx + 0.03, heel - 0.004, z0 + r + 0.006), (cx + 0.12, table_y - 0.012, z0 + r),
            (cx + 0.19, table_y - 0.004, z0 + r), (cx + 0.225, table_y + 0.006, z0 - 0.03), (cx + 0.24, table_y + 0.01, z0 - 0.3), (cx + 0.26, table_y + 0.005, 0.12),
            (cx + 0.27, table_y - 0.03, r + 0.004), (cx + 0.29, table_y - 0.15, r), (cx + 0.32, wall_y + 0.12, r),
            (cx + 0.33, wall_y + 0.006, 0.03), (cx + 0.33, wall_y + 0.006, 0.26)]
    cord = mesh.tube("cord", path, r, col, sides=8, resolution=6)
    materials.assign(cord, "rubber-cord")
    plug = mesh.box("plug", (0.03, 0.02, 0.04), (cx + 0.33, wall_y + 0.01, 0.28), col, radius=0.002)
    materials.assign(plug, "plastic-plug")
    swivel = mesh.cylinder("swivel", 0.008, 0.02, (cx, heel + 0.002, z1 + 0.012), col, segments=12, axis="Y")
    materials.assign(swivel, "rubber-cord")
    cord = mesh.join([cord, plug, swivel], "ironCord")
    mesh.shade_smooth(cord, 40)
    return [plate, body, handle, cord]


def build(col, group, origin):
    ramp = [b for b in group if b.material == "fabric-ironing-board"]
    iron = [b for b in group if b.material == "metal-iron"]
    lo, hi = brushes.local_bounds(ramp, origin)
    board = Board(lo, hi)
    print(f"ironing board: {board.length:.4f} m at {board.angle:.2f} deg")
    table_y = lo[1]  # the ramp's high end is the table's near edge
    parts = board_parts(col, board, table_y) + iron_parts(col, *brushes.local_bounds(iron, origin), table_y)
    return parts


if __name__ == "__main__":
    prop.run("ironing_board", ("fabric-ironing-board", "metal-iron"), build, anchor=("fabric-ironing-board",))
