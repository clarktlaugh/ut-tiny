"""Bookshelf on the back wall, right of the window (#215, P102).

A 0.85 x 0.3 x 1.2 m white laminate bookcase (the ``laminate-shelf`` brushes, 34 x 12 x 48
m in game): two 5 cm side panels, shelves 2.5 cm thick whose tops are the floors at 12, 24
and 36 m, and the top at 48 m where the Redeemer and the trophy stand. A 4 mm back panel
sits just inside the wall line. Below the first shelf the case is open to the floor, as the
brushes leave it.

The ``paper-book`` row along the front of level 2 is individual books, spines out, every
one 10 m (25 cm) tall to within 0.15 m and 6 m deep, so their tops are the walkable book
tops at 34 m; the 3 m gap at x 44..47 is the missing-book window. Level 3 carries the flat
picture book, level 1 the big plastic toy block (studs 3.5 mm proud), and a picture book
lies on the floor in front. The trophy is a cup on a stem and a plinth
inside the ``metal-trophy`` cylinder, its rim at the brush top. Its slots are not the
brush's: the cup and handles are ``chrome-trophy`` (polished silver that mirrors the room,
P168; under ``metal`` the dark Metal027 scan at metalness 1 read black), the plinth black
plastic and the plate brass.
"""

import math
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Matrix  # noqa: E402

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame, top  # noqa: E402

EDGE = 0.003  # walkable edges: under the 5 mm tolerance
BACK_THICK = 0.15  # game meters (4 mm hardboard)
BOOK = {"min_w": 0.8, "max_w": 2.1, "drop": 0.15, "gap": 0.04}  # game meters
STUD = {"r": 0.008, "h": 0.0035}  # real meters


def carcass(F, col, group):
    shelf = [b for b in group if b.material == "laminate-shelf"]
    sides = sorted((b for b in shelf if b.size[1] > 40), key=lambda b: b.position[0])
    boards = sorted((b for b in shelf if b.size[1] <= 2), key=top)
    parts = []
    for name, b in zip(("sideL", "sideR"), sides):
        lo, hi = b.bounds()
        side = F.box(name, lo, hi, col, radius=EDGE, segments=2)
        materials.assign(side, "laminate-shelf")
        # Edge banding on the front edge: a slightly different laminate.
        materials.assign_where(side, "laminate-edge", lambda c, n: n.y < -0.9)
        parts.append(side)
    for i, b in enumerate(boards, start=1):
        lo, hi = b.bounds()
        board = F.box(f"shelf{i}", lo, hi, col, radius=EDGE, segments=2)
        materials.assign(board, "laminate-shelf")
        materials.assign_where(board, "laminate-edge", lambda c, n: n.y < -0.9)
        parts.append(board)
    x0, x1 = sides[0].bounds()[1][0], sides[1].bounds()[0][0]
    back = F.box("back", (x0, 0.0, -60.0), (x1, top(boards[-1]) - 1.0, -60.0 + BACK_THICK), col)
    materials.assign(back, "laminate-back")
    parts.append(back)
    return parts


def book(F, name, x0, x1, y0, y1, z0, z1, col, rng):
    """One hardback between game corners, spine toward the room (+Z game): covers, a page block, a spine."""
    w = x1 - x0
    cover = 0.08  # game meters (2 mm boards)
    inset = 0.12  # the page block sits back from the cover edges (3 mm)
    pieces = []
    for i, (a, b) in enumerate(((x0, x0 + cover), (x1 - cover, x1))):
        board = F.box(f"{name}_c{i}", (a, y0, z0), (b, y1, z1), col)
        materials.assign(board, "paper-book")
        pieces.append(board)
    pages = F.box(f"{name}_p", (x0 + cover, y0 + inset, z0 + inset * 0.5), (x1 - cover, y1 - inset, z1 - 0.2), col)
    materials.assign(pages, "paper-pages")
    pieces.append(pages)
    # The spine: a rounded strip 0.3 m deep across the front, over the page block.
    depth = 0.3
    c = F.p((x0 + x1) / 2, (y0 + y1) / 2, z1 - depth / 2)
    spine = mesh.cylinder(f"{name}_s", F.len(w) / 2, F.len(y1 - y0), tuple(c), col, segments=10)
    mesh.transform(spine, Matrix.Translation(c) @ Matrix.Diagonal((1, depth / w, 1, 1)) @ Matrix.Translation(-c))
    materials.assign(spine, "paper-book")
    pieces.append(spine)
    obj = mesh.join(pieces, name)
    mesh.shade_smooth(obj, 40)
    return obj


def book_row(F, col, rows, rng):
    """Books standing along the front of level 2, packed left to right in each ``paper-book`` row brush."""
    out = []
    n = 0
    for b in sorted(rows, key=lambda b: b.position[0]):
        lo, hi = b.bounds()
        x = lo[0]
        books = []
        while hi[0] - x > 0.3:
            w = min(rng.uniform(BOOK["min_w"], BOOK["max_w"]), hi[0] - x)
            if hi[0] - (x + w) < BOOK["min_w"] * 0.6:
                w = hi[0] - x
            h = hi[1] - rng.uniform(0.0, BOOK["drop"])
            books.append(book(F, f"book{n}", x + BOOK["gap"] / 2, x + w - BOOK["gap"] / 2, lo[1], h, lo[2], hi[2],
                              col, rng))
            x += w
            n += 1
        out += books
    row = mesh.join(out, "books")
    mesh.shade_smooth(row, 40)
    return row


def flat_book(F, name, b, col):
    """A picture book lying flat: covers top and bottom, page block between, spine on the left."""
    lo, hi = b.bounds()
    cover = 0.1
    inset = 0.2
    pieces = [F.box(f"{name}_b", (lo[0], lo[1], lo[2]), (hi[0], lo[1] + cover, hi[2]), col),
              F.box(f"{name}_t", (lo[0], hi[1] - cover, lo[2]), (hi[0], hi[1], hi[2]), col),
              F.box(f"{name}_sp", (lo[0], lo[1], lo[2]), (lo[0] + cover, hi[1], hi[2]), col)]
    for p in pieces:
        materials.assign(p, "paper-book")
    pages = F.box(f"{name}_p", (lo[0] + cover, lo[1] + cover, lo[2] + inset), (hi[0] - inset, hi[1] - cover, hi[2] - inset),
                  col)
    materials.assign(pages, "paper-pages")
    obj = mesh.join([*pieces, pages], name)
    mesh.shade_smooth(obj, 40)
    return obj


def toy_block(F, col, b):
    lo, hi = b.bounds()
    body = F.box("toyBlock_body", lo, hi, col)
    mesh.bevel(body, 0.002, 2)
    pieces = [body]
    nx, nz = 4, 3
    for i in range(nx):
        for k in range(nz):
            x = lo[0] + (hi[0] - lo[0]) * (i + 0.5) / nx
            z = lo[2] + (hi[2] - lo[2]) * (k + 0.5) / nz
            c = F.p(x, hi[1], z)
            pieces.append(mesh.cylinder(f"toyBlock_s{i}{k}", STUD["r"], STUD["h"], (c.x, c.y, c.z + STUD["h"] / 2), col,
                                        segments=16))
    obj = mesh.join(pieces, "toyBlock")
    materials.assign(obj, "plastic-block")
    mesh.shade_smooth(obj)
    return obj


def trophy(F, col, b):
    """Plinth, stem, cup and handles inside the brush cylinder; the cup's rim is the brush top."""
    lo, hi = b.bounds()
    cx, cz = b.position[0], b.position[2]
    r = b.size[0] / 2
    y0, y1 = lo[1], hi[1]
    h = y1 - y0
    plinth = F.box("trophy_plinth", (cx - r * 0.7, y0, cz - r * 0.7), (cx + r * 0.7, y0 + h * 0.18, cz + r * 0.7), col,
                   radius=0.002, segments=2)
    materials.assign(plinth, "plastic-trophybase")
    plate = F.box("trophy_plate", (cx - r * 0.45, y0 + h * 0.04, cz + r * 0.7 - 0.02),
                  (cx + r * 0.45, y0 + h * 0.14, cz + r * 0.7 + 0.04), col)
    materials.assign(plate, "metal-plate")
    # Lathe profile (radius, height) of the stem and cup, in game meters from the plinth top.
    prof = [(0.0, 0.18), (0.55, 0.18), (0.55, 0.21), (0.25, 0.24), (0.18, 0.40), (0.30, 0.46), (0.18, 0.50),
            (0.35, 0.56), (0.62, 0.66), (0.82, 0.80), (0.90, 0.92), (0.93, 1.0), (0.86, 1.0), (0.80, 0.93),
            (0.0, 0.88)]
    seg = 32
    loops = []
    for pr, ph in prof:
        rr = max(pr * r * 0.72, 1e-4)
        loops.append([F.p(cx + rr * math.cos(2 * math.pi * i / seg), y0 + ph * h, cz + rr * math.sin(2 * math.pi * i / seg))
                      for i in range(seg)])
    cup = mesh.loft("trophy_cup", loops, col)
    materials.assign(cup, "chrome-trophy")
    mesh.shade_smooth(cup, 40)
    handles = []
    for side in (-1, 1):
        pts = [F.p(cx + side * r * 0.55, y0 + h * 0.86, cz), F.p(cx + side * r * 0.93, y0 + h * 0.84, cz),
               F.p(cx + side * r * 0.95, y0 + h * 0.70, cz), F.p(cx + side * r * 0.50, y0 + h * 0.64, cz)]
        t = mesh.tube(f"trophy_h{side}", [tuple(p) for p in pts], F.len(0.12), col, sides=8)
        # The curve's own UV0 would leave the cup, plinth and plate at zero UVs after the
        # join (one texel of their sets); without it the trophy is box-projected whole (P168).
        for layer in list(t.data.uv_layers):
            t.data.uv_layers.remove(layer)
        materials.assign(t, "chrome-trophy")
        handles.append(t)
    obj = mesh.join([cup, *handles, plinth, plate], "trophy")
    mesh.shade_smooth(obj, 40)
    return obj


def build(col, group, origin):
    F = Frame(origin)
    rng = random.Random(215)
    parts = carcass(F, col, group)
    books = [b for b in group if b.material == "paper-book"]
    row = [b for b in books if b.size[1] > 5]
    flat = sorted((b for b in books if b.size[1] <= 5), key=top)
    floor_book, shelf_book = flat[0], flat[-1]
    parts.append(book_row(F, col, row, rng))
    parts.append(flat_book(F, "flatBook", shelf_book, col))
    parts.append(flat_book(F, "floorBook", floor_book, col))
    parts.append(toy_block(F, col, next(b for b in group if b.material == "plastic-block")))
    parts.append(trophy(F, col, next(b for b in group if b.material == "metal-trophy")))
    return parts


def _shelf_brush(b):
    # plastic-block is also the stair by the toy chest (x < 5); the shelf's toy block is at x 42..49.
    return b.material != "plastic-block" or b.position[0] > 20


if __name__ == "__main__":
    prop.run("bookshelf", ("laminate-shelf", "paper-book", "plastic-block", "metal-trophy"), build,
             anchor=("laminate-shelf",), where=_shelf_brush)
