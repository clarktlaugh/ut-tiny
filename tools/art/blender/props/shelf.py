"""Wall shelf at 1.8 m with its brackets and what stands on it (issue #140, P67).

The ``wood-shelf`` plank (2.175 x 0.25 x 0.0375 m real, top at 1.8 m, game y 72)
on two L brackets (``metal-bracket``), the detergent bottle (``plastic-detergent``),
the box of dryer sheets (``cardboard-sheets``) and the bleach bottle
(``plastic-bleach``, the step of route R4). Every part is sized from its brush:
the plank top, the bottle tops (cap included) and the box top are the walkable
surfaces and sit on the brush tops within 5 mm real (0.2 game);
``tests/art/props-batch1.test.ts`` checks the sidecar.

The bottles have flat tops: the brushes are 6 x 4 m pillars a pawn stands on,
so the caps stand 4 mm proud of a flat shoulder instead of on a neck.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mathutils import Matrix, Vector  # noqa: E402

from lib import brushes, materials, mesh, prop  # noqa: E402

EDGE = 0.003  # walkable edges (plank, bottle shoulders, box lid): under the 5 mm tolerance
CAP_PROUD = 0.004  # caps stand this far above the flat shoulder; the cap top is the brush top
STRAP = {"width": 0.025, "thick": 0.004}  # bracket steel strap


def brush(group, material, index=0):
    return [b for b in group if b.material == material][index]


def plank(col, lo, hi):
    w, d, h = (hi[i] - lo[i] for i in range(3))
    c = [(lo[i] + hi[i]) / 2 for i in range(3)]
    board = mesh.box("shelf", (w, d, h), c, col, radius=EDGE, segments=2)
    materials.assign(board, "wood-shelf")
    return board


def bracket(col, name, lo, hi):
    """An L of steel strap: up the wall, out under the plank, a diagonal brace and four screws."""
    cx = (lo[0] + hi[0]) / 2
    w, t = hi[0] - lo[0], STRAP["thick"]
    wall_y, front_y, top_z, low_z = hi[1], lo[1], hi[2], lo[2]
    pieces = [
        mesh.box(name + "_up", (w, t, top_z - low_z), (cx, wall_y - t / 2, (top_z + low_z) / 2), col, radius=0.001),
        mesh.box(name + "_out", (w, wall_y - front_y, t), (cx, (wall_y + front_y) / 2, top_z - t / 2), col, radius=0.001),
    ]
    # Diagonal brace from low on the wall strap to near the front of the arm.
    a = Vector((cx, wall_y - t, low_z + 0.02))
    b = Vector((cx, front_y + 0.02, top_z - t))
    length = (b - a).length
    brace = mesh.box(name + "_brace", (w * 0.8, length, t), (0, 0, 0), col, radius=0.001)
    angle = math.atan2(b.z - a.z, b.y - a.y)
    brace.data.transform(Matrix.Translation((a + b) / 2) @ Matrix.Rotation(angle, 4, "X"))
    pieces.append(brace)
    obj = mesh.join(pieces, name)
    materials.assign(obj, "metal-bracket")
    screws = [mesh.cylinder(f"{name}_screw{i}", 0.0045, 0.002, (cx, wall_y - t - 0.001, z), col, segments=12, axis="Y")
              for i, z in enumerate((low_z + 0.012, top_z - 0.03))]
    screws += [mesh.cylinder(f"{name}_screwT{i}", 0.0045, 0.002, (cx, y, top_z - t - 0.001), col, segments=12)
               for i, y in enumerate((front_y + 0.03, wall_y - 0.05))]
    for s in screws:
        materials.assign(s, "metal-screw")
    obj = mesh.join([obj, *screws], name)
    mesh.shade_smooth(obj)
    return obj


def bottle_loops(lo, hi, radius, waist=1.0, inset=0.004):
    """Loft rings of a flat-topped bottle body, base and shoulder rolled in by ``inset``."""
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    hx, hy = (hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2
    z0, z1 = lo[2], hi[2] - CAP_PROUD
    h = z1 - z0

    def ring(z, grow=0.0, scale=1.0):
        pts = mesh.rounded_rect(hx * scale - grow, hy * scale - grow, max(0.002, radius - grow), 6)
        return [Vector((cx + p.x, cy + p.y, z)) for p in pts]

    stations = [(z0, inset, 1.0), (z0 + inset, 0.0, 1.0), (z0 + 0.15 * h, 0.0, 1.0),
                (z0 + 0.5 * h, 0.0, waist), (z0 + 0.8 * h, 0.0, 1.0), (z1 - inset, 0.0, 1.0),
                (z1 - inset * 0.3, inset * 0.45, 1.0), (z1, inset, 1.0)]
    return [ring(z, g, s) for z, g, s in stations]


def bottle(col, name, material, lo, hi, radius, waist, cap_r, cap_x, grip_side):
    body = mesh.loft(name, bottle_loops(lo, hi, radius, waist), col, cap_start=True, cap_end=True)
    cx = (lo[0] + hi[0]) / 2
    cy = (lo[1] + hi[1]) / 2
    z0, z1 = lo[2], hi[2] - CAP_PROUD
    h = z1 - z0
    # A moulded grip pocket on one side, well under the walkable shoulder.
    gx = hi[0] if grip_side > 0 else lo[0]
    grip = mesh.box(name + "_grip", (0.024, (hi[1] - lo[1]) * 0.55, h * 0.32), (gx, cy, z0 + 0.68 * h), col, radius=0.008)
    mesh.boolean(body, grip)
    materials.assign(body, material)
    materials.assign_where(body, "paper-label", lambda c, n: n.y < -0.9
                           and z0 + 0.15 * h - 1e-4 < c.z < z0 + 0.8 * h + 1e-4)
    mesh.shade_smooth(body, 35)
    cap = mesh.cylinder(name + "Cap", cap_r, 0.02, (cx + cap_x, cy, hi[2] - 0.01), col, segments=32)
    mesh.bevel(cap, 0.0015, 2)
    ribs = mesh.cylinder(name + "_ribs", cap_r + 0.0008, 0.012, (cx + cap_x, cy, hi[2] - 0.011), col, segments=48)
    cap = mesh.join([cap, ribs], name + "Cap")
    materials.assign(cap, "plastic-cap")
    mesh.shade_smooth(cap)
    return [body, cap]


def sheets_box(col, lo, hi):
    """The carton of dryer sheets: a lidded box with a tear-out slot and a sheet showing in it."""
    w, d, h = (hi[i] - lo[i] for i in range(3))
    c = [(lo[i] + hi[i]) / 2 for i in range(3)]
    box = mesh.box("sheets", (w, d, h), c, col, radius=0.002, segments=2)
    slot = mesh.box("slot", (w * 0.55, 0.03, 0.02), (c[0], c[1] - d * 0.12, hi[2]), col, radius=0.008, segments=4)
    mesh.boolean(box, slot)
    # Front panel inset as the printed label; the lid line as a shallow groove.
    groove = mesh.box("lid_line", (w + 0.01, d + 0.01, 0.0012), (c[0], c[1], hi[2] - 0.03), col)
    keep = mesh.box("lid_keep", (w - 0.0016, d - 0.0016, 0.01), (c[0], c[1], hi[2] - 0.03), col)
    mesh.boolean(groove, keep)
    mesh.boolean(box, groove)
    materials.assign(box, "cardboard-sheets")
    materials.assign_where(box, "paper-label", lambda p, n: n.y < -0.9 and abs(p.x - c[0]) < w * 0.4
                           and lo[2] + 0.02 < p.z < hi[2] - 0.04)
    mesh.shade_smooth(box)
    # A sheet folded up in the slot, below the lid so the top stays the brush plane.
    ys = [c[1] - d * 0.12 + k * 0.004 for k in range(-3, 4)]
    zs = [hi[2] - 0.016, hi[2] - 0.006, hi[2] - 0.0025, hi[2] - 0.0045, hi[2] - 0.002, hi[2] - 0.007, hi[2] - 0.017]
    path = [(c[0], y, z) for y, z in zip(ys, zs)]
    half = w * 0.25
    sheet = mesh.sweep("sheet", path, [(-half, -0.0004), (half, -0.0004), (half, 0.0004), (-half, 0.0004)], col)
    materials.assign(sheet, "fabric-sheet")
    mesh.shade_smooth(sheet, 50)
    return [box, sheet]


def build(col, group, origin):
    parts = [plank(col, *brushes.local_bounds(brush(group, "wood-shelf"), origin))]
    brackets = sorted((b for b in group if b.material == "metal-bracket"), key=lambda b: b.position[0])
    for name, b in zip(("bracketL", "bracketR"), brackets):
        parts.append(bracket(col, name, *brushes.local_bounds(b, origin)))
    det = brushes.local_bounds(brush(group, "plastic-detergent"), origin)
    parts += bottle(col, "detergent", "plastic-detergent", *det, radius=0.012, waist=1.0, cap_r=0.032, cap_x=0.02,
                    grip_side=-1)
    ble = brushes.local_bounds(brush(group, "plastic-bleach"), origin)
    parts += bottle(col, "bleach", "plastic-bleach", *ble, radius=0.022, waist=0.94, cap_r=0.022, cap_x=-0.03,
                    grip_side=1)
    parts += sheets_box(col, *brushes.local_bounds(brush(group, "cardboard-sheets"), origin))
    return parts


def _shelf_brush(b):
    # metal-bracket is shared with the right-wall catch ledges (P51); keep the two under the plank.
    return b.material != "metal-bracket" or (abs(b.position[0]) <= 21 and b.size[0] <= 1)


if __name__ == "__main__":
    prop.run("shelf", ("wood-shelf", "plastic-detergent", "cardboard-sheets", "plastic-bleach", "metal-bracket"),
             build, anchor=("wood-shelf",), where=_shelf_brush)
