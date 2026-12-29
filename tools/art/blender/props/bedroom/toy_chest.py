"""Toy chest against the back wall, its lid propped open and blocks spilled as a stair (#215, P102).

A 0.8 x 0.4 x 0.5 m pine chest (the ``wood-chest`` brushes, 32 x 16 x 20 m in game) with
2.5 m (6 cm) walls whose tops are the walkable rim at 20 m, a front lintel over the open
drop-front (open below 14 m), the bottom panel at 0.4 m and the ``wood-tray`` shelf across
the back half at 10 m. The chest stands flush with the room wall, as the brushes say, so it
gets a 4 mm back panel just inside the wall line rather than a full back wall.

The lid is render-only (docs/ART.md section 1): hinged at the back of the rim and leaning
against the wall, upright, so it covers the last 0.8 m (2 cm) of the side rims and nothing
else. A ball and a few loose blocks sit on the chest floor clear of the Rocket Launcher at
(-15, -50), and a plush rabbit sits at the right end of the tray, clear of the rocket ammo.

The twenty ``wood-block`` / ``plastic-block`` brushes are columns from the floor to 1, 2,
... 20 m: here each is a stack of 1 m (2.5 cm) bricks, nudged a little on the way up as a
kid stacks them, with the top brick exact so the stair treads are the brush tops. Plastic
columns end in a brick with studs 0.14 m (3.5 mm) proud, inside the 0.2 m tolerance.
"""

import math
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Matrix  # noqa: E402

from lib import materials, mesh, prop, soft  # noqa: E402
from props._place import Frame, top  # noqa: E402

EDGE = 0.003  # walkable rims and treads: under the 5 mm tolerance
LID_THICK = 0.8  # game meters (2 cm)
BACK_THICK = 0.15  # game meters (4 mm plywood), inside the brush's open back
BRICK = 1.0  # game meters per brick (2.5 cm)
JITTER = 0.12  # game meters a lower brick may stray from its column
STUD = {"r": 0.0055, "h": 0.0035}  # real meters


def _bounds(b):
    lo, hi = b.bounds()
    return lo, hi


def panel_box(F, name, lo, hi, col, material, face, frame=0.025, depth=0.004):
    """A board between game corners with a raised-panel look: the ``face`` side inset and sunk."""
    obj = F.box(name, lo, hi, col)
    axis, sign = face
    mesh.inset(obj, lambda c, n: (n[axis] * sign) > 0.9, frame, -depth)
    mesh.bevel(obj, EDGE, 2)
    materials.assign(obj, material)
    return obj


def walls(F, col, group):
    chest = [b for b in group if b.material == "wood-chest"]
    bottom = min(chest, key=top)
    sides = sorted((b for b in chest if top(b) > 19 and b.size[0] < 3), key=lambda b: b.position[0])
    lintel = next(b for b in chest if b.size[0] > 20 and top(b) > 19)
    parts = []
    lo, hi = _bounds(bottom)
    base = F.box("bottom", lo, hi, col, radius=EDGE, segments=2)
    materials.assign(base, "wood-chest")
    parts.append(base)
    # Side walls: the outer face carries the frame-and-panel; Blender -X is game -X.
    for name, b, face in (("wallL", sides[0], (0, -1)), ("wallR", sides[1], (0, 1))):
        lo, hi = _bounds(b)
        parts.append(panel_box(F, name, lo, hi, col, "wood-chest", face))
    lo, hi = _bounds(lintel)
    parts.append(panel_box(F, "front", lo, hi, col, "wood-chest", (1, -1), frame=0.015))
    # Back panel just inside the wall line, between the side walls, from the bottom panel to the rim.
    inner_lo, inner_hi = _bounds(sides[0])[1][0], _bounds(sides[1])[0][0]
    back = F.box("back", (inner_lo, top(bottom), -60.0), (inner_hi, top(lintel), -60.0 + BACK_THICK), col)
    materials.assign(back, "wood-chestback")
    parts.append(back)
    return parts, sides, lintel


def tray(F, col, group):
    b = next(b for b in group if b.material == "wood-tray")
    lo, hi = _bounds(b)
    board = F.box("tray", lo, hi, col, radius=EDGE, segments=2)
    materials.assign(board, "wood-tray")
    return board


def lid(F, col, sides):
    """The lid upright against the wall, hinged at the back of the rim: render-only."""
    x0 = _bounds(sides[0])[0][0]
    x1 = _bounds(sides[1])[1][0]
    rim = top(sides[0])
    depth = _bounds(sides[0])[1][2] - _bounds(sides[0])[0][2]  # the chest's depth: the lid's height
    z0 = -60.0
    slab = F.box("lid", (x0, rim + 0.05, z0), (x1, rim + depth, z0 + LID_THICK), col)
    mesh.inset(slab, lambda c, n: n.y < -0.9, 0.03, -0.003)  # the lid's inside faces the room
    mesh.bevel(slab, 0.004, 2)
    materials.assign(slab, "wood-chest")
    hinges = []
    for i, x in enumerate((x0 + 5, x1 - 5)):
        knuckle = mesh.cylinder(f"hinge{i}", F.len(0.3), F.len(3.0), tuple(F.p(x, rim + 0.1, z0 + LID_THICK + 0.15)),
                                col, segments=12, axis="X")
        materials.assign(knuckle, "metal-hinge")
        hinges.append(knuckle)
    lid_obj = mesh.join([slab, *hinges], "lid")
    mesh.shade_smooth(lid_obj)
    return lid_obj


def brick(F, name, lo, hi, col, material, yaw=0.0, studs=False):
    """One brick between game corners, turned ``yaw`` about its center; plastic ones may carry studs."""
    obj = F.box(name, lo, hi, col)
    mesh.bevel(obj, 0.0015, 1)
    pieces = [obj]
    if studs:
        w, d = (hi[0] - lo[0]) / 40, (hi[2] - lo[2]) / 40
        nx = max(1, round(w / 0.032))
        nz = max(1, round(d / 0.032))
        for i in range(nx):
            for k in range(nz):
                x = lo[0] + (hi[0] - lo[0]) * (i + 0.5) / nx
                z = lo[2] + (hi[2] - lo[2]) * (k + 0.5) / nz
                c = F.p(x, hi[1], z)
                s = mesh.cylinder(f"{name}_s{i}{k}", STUD["r"], STUD["h"], (c.x, c.y, c.z + STUD["h"] / 2), col,
                                  segments=12)
                pieces.append(s)
        obj = mesh.join(pieces, name)
    if yaw:
        c = F.p((lo[0] + hi[0]) / 2, 0, (lo[2] + hi[2]) / 2)
        mesh.transform(obj, Matrix.Translation((c.x, c.y, 0)) @ Matrix.Rotation(yaw, 4, "Z")
                       @ Matrix.Translation((-c.x, -c.y, 0)))
    materials.assign(obj, material)
    return obj


def blocks(F, col, group):
    """One part per stair column (``block0`` .. ``block19``, lowest first)."""
    cols = sorted((b for b in group if b.material in ("wood-block", "plastic-block")), key=top)
    rng = random.Random(102)
    parts = []
    for k, b in enumerate(cols):
        lo, hi = _bounds(b)
        n = max(1, round((hi[1] - lo[1]) / BRICK))
        layers = []
        for i in range(n):
            y0, y1 = lo[1] + i * (hi[1] - lo[1]) / n, lo[1] + (i + 1) * (hi[1] - lo[1]) / n
            last = i == n - 1
            dx = 0.0 if last else rng.uniform(-JITTER, JITTER)
            dz = 0.0 if last else rng.uniform(-JITTER, JITTER)
            yaw = 0.0 if last else math.radians(rng.uniform(-1.5, 1.5))
            gap = 0.03  # a hair between bricks so the stack reads
            layers.append(brick(F, f"block{k}_{i}", (lo[0] + dx, y0, lo[2] + dz),
                                (hi[0] + dx, y1 - (0 if last else gap), hi[2] + dz), col, b.material, yaw,
                                studs=last and b.material == "plastic-block"))
        obj = mesh.join(layers, f"block{k}")
        mesh.shade_smooth(obj)
        parts.append(obj)
    return parts


def toys(F, col):
    """Render-only toys inside, clear of the rocket pickup (-15, 0.4, -50) and its ammo (-20, 10, -55)."""
    floor_y, tray_y = 0.4, 10.0
    ball = soft.sphere("ball", F.len(2.2), tuple(F.p(-25.4, floor_y + 2.2, -56.6)), col)
    materials.assign(ball, "plastic-ball")
    materials.assign_where(ball, "plastic-ballstripe", lambda c, n: abs(c.z - F.p(0, floor_y + 2.2, 0).z) < 0.012)
    loose = [
        brick(F, "loose0", (-6.5, floor_y, -49.5), (-4.3, floor_y + 1, -45.5), col, "wood-block", math.radians(17)),
        brick(F, "loose1", (-4.8, floor_y, -55.2), (-2.6, floor_y + 1, -51.2), col, "plastic-block",
              math.radians(-32), studs=True),
        brick(F, "loose2", (-6.0, floor_y + 1, -49.0), (-3.8, floor_y + 2, -45.0), col, "plastic-block",
              math.radians(40), studs=True),
    ]
    loose_obj = mesh.join(loose, "looseBlocks")
    mesh.shade_smooth(loose_obj)
    # A plush rabbit sitting at the right end of the tray: body, head, two ears, a tail.
    body = soft.blob("plush_body", (F.len(4.2), F.len(3.6), F.len(4.4)), tuple(F.p(-6.0, tray_y + 2.2, -56.0)), col,
                     yaw=0.3, seed=7, lumpiness=0.08)
    head = soft.blob("plush_head", (F.len(3.2), F.len(3.0), F.len(3.0)), tuple(F.p(-6.0, tray_y + 5.4, -55.8)), col,
                     yaw=0.3, seed=8, lumpiness=0.05, flat_bottom=False)
    ears = [soft.blob(f"plush_ear{i}", (F.len(0.8), F.len(0.5), F.len(3.0)),
                      tuple(F.p(-6.0 + dx, tray_y + 8.0, -56.0)), col, yaw=0.3, seed=9 + i, lumpiness=0.04,
                      flat_bottom=False) for i, dx in enumerate((-0.8, 0.8))]
    plush = mesh.join([body, head, *ears], "plush")
    materials.assign(plush, "fabric-plush")
    mesh.shade_smooth(plush, 80)
    return [ball, loose_obj, plush]


def build(col, group, origin):
    F = Frame(origin)
    parts, sides, lintel = walls(F, col, group)
    parts.append(tray(F, col, group))
    parts.append(lid(F, col, sides))
    parts += blocks(F, col, group)
    parts += toys(F, col)
    return parts


def _chest_brush(b):
    # plastic-block is also the toy block on the bookshelf (x 42..49); the stair is by the chest.
    return b.material != "plastic-block" or b.position[0] < 20


if __name__ == "__main__":
    prop.run("toy_chest", ("wood-chest", "wood-tray", "wood-block", "plastic-block"), build,
             anchor=("wood-chest",), where=_chest_brush)
