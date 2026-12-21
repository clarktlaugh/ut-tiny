"""Clotheslines and the laundry on them (issue #141, routes R5 and R10).

Two vinyl-coated lines 3 cm thick (1.2 m game) strung taut wall to wall at 1.5 m:
the main line across the room and the cross line front to back at x -40, tied
together where they cross. Their crest is the 60.6 m beam top the brushes walk on.
On the main line hang two shirts, two socks and a bath towel, pinned with wooden
clothespins whose jaws straddle the line; each is a sculpted sheet with gravity
folds (a baked shape, no runtime cloth) that covers its sight-blocking brush slab.
A folded towel is thrown over the line above the washer: its nearly flat top is
the 16 x 6 m landing at 61.2 m from the washer's cap trampoline.

The prop origin is the room center on the floor (the brushes float 60 m up).
Modelled in game numbers through ``_place.Frame``.
"""

import math
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import bmesh  # noqa: E402
from mathutils import Vector  # noqa: E402

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402

LINE = {"y": 60, "r": 0.6}
LINE_TOP = LINE["y"] + LINE["r"]
ROOM = {"hx": 60, "hz": 50}
CROSS_X = -40
TOWEL = {"minX": 12, "maxX": 28, "hz": 3, "top": 61.2}

# Hanging laundry: brush slab x range and y range (the slabs are 1 m thick at z 0).
SHIRT_A = (-42, -18, 32, 60)
SOCK_A = (-13, -7, 44, 60)
SHIRT_B = (0, 24, 32, 60)
SOCK_B = (31, 37, 44, 60)
TOWEL_H = (42, 58, 28, 60)

T_SHIRT = [(0.0, 0.0), (0.36, 0.0), (0.42, 0.045), (0.5, 0.06), (0.58, 0.045), (0.64, 0.0), (1.0, 0.0),
           (1.0, 0.24), (0.97, 0.33), (0.8, 0.36), (0.79, 1.0), (0.21, 1.0), (0.2, 0.36), (0.03, 0.33),
           (0.0, 0.24)]
SOCK = [(0.04, 0.0), (0.78, 0.0), (0.8, 0.58), (0.92, 0.7), (1.0, 0.82), (0.97, 0.95), (0.84, 1.0),
        (0.6, 0.98), (0.3, 0.86), (0.1, 0.72), (0.05, 0.6)]
RECT = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]


def inside(poly, u, v):
    """Even-odd point-in-polygon test."""
    hit = False
    n = len(poly)
    for i in range(n):
        (u1, v1), (u2, v2) = poly[i], poly[(i + 1) % n]
        if (v1 > v) != (v2 > v) and u < (u2 - u1) * (v - v1) / (v2 - v1) + u1:
            hit = not hit
    return hit


def nearest_on(poly, u, v, w, h):
    """Nearest point to (u, v) on the outline, measured in game meters (``w`` x ``h``)."""
    best, out = float("inf"), (u, v)
    n = len(poly)
    for k in range(n):
        (u1, v1), (u2, v2) = poly[k], poly[(k + 1) % n]
        ax, ay, bx, by = u1 * w, v1 * h, u2 * w, v2 * h
        px, py = u * w, v * h
        dx, dy = bx - ax, by - ay
        t = 0.0 if dx == dy == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
        qx, qy = ax + t * dx, ay + t * dy
        d = (qx - px) ** 2 + (qy - py) ** 2
        if d < best:
            best, out = d, (qx / w, qy / h)
    return out


def lines(F, col):
    """Main line, cross line, the knot where they cross, and the eye hooks in the walls."""
    y = LINE["y"]
    main = mesh.cylinder("line", F.len(LINE["r"]), F.len(2 * ROOM["hx"]), tuple(F.p(0, y, 0)), col, segments=16, axis="X")
    materials.assign(main, "rubber-clothesline")
    cross = mesh.cylinder("crossLine", F.len(LINE["r"]), F.len(2 * ROOM["hz"]), tuple(F.p(CROSS_X, y, 0)), col,
                          segments=16, axis="Y")
    materials.assign(cross, "rubber-clothesline")
    for o in (main, cross):
        mesh.shade_smooth(o, 50)

    # Lashing at the crossing: a few turns of line, crest 0.12 m over the beam.
    turns = []
    for i in range(4):
        a = -0.75 + 0.5 * i
        pts = [(CROSS_X + a + 0.08 * math.sin(t), y + 0.62 * math.sin(t), 0.62 * math.cos(t))
               for t in [2 * math.pi * k / 16 for k in range(17)]]
        turns.append(F.tube("turn", pts, 0.12, col, sides=6, resolution=2, smooth=False))
    for i in range(4):
        a = -0.75 + 0.5 * i
        pts = [(CROSS_X + 0.62 * math.cos(t), y + 0.62 * math.sin(t), a + 0.08 * math.sin(t))
               for t in [2 * math.pi * k / 16 for k in range(17)]]
        turns.append(F.tube("turn", pts, 0.12, col, sides=6, resolution=2, smooth=False))
    knot = mesh.join(turns, "knot")
    materials.assign(knot, "rubber-clothesline")

    hooks = []
    for (x, z, axis) in ((-ROOM["hx"], 0, "X"), (ROOM["hx"], 0, "X"), (CROSS_X, -ROOM["hz"], "Z"), (CROSS_X, ROOM["hz"], "Z")):
        sx = 1 if x < 0 and axis == "X" else -1
        sz = 1 if z < 0 else -1
        # Rosette on the wall and an eye the line is tied through.
        if axis == "X":
            plate = mesh.cylinder("rosette", F.len(1.3), F.len(0.3), tuple(F.p(x + sx * 0.15, y, z)), col, segments=20, axis="X")
            eye = [(x + sx * 1.4, y + 1.0 * math.sin(t), z + 1.0 * math.cos(t)) for t in [2 * math.pi * k / 16 for k in range(17)]]
            shank = [(x, y, z), (x + sx * 0.6, y, z)]
        else:
            plate = mesh.cylinder("rosette", F.len(1.3), F.len(0.3), tuple(F.p(x, y, z + sz * 0.15)), col, segments=20, axis="Y")
            eye = [(x + 1.0 * math.cos(t), y + 1.0 * math.sin(t), z + sz * 1.4) for t in [2 * math.pi * k / 16 for k in range(17)]]
            shank = [(x, y, z), (x, y, z + sz * 0.6)]
        hooks += [plate, F.tube("eye", eye, 0.22, col, sides=8, resolution=2, smooth=False),
                  F.tube("shank", shank, 0.25, col, sides=8, smooth=False)]
    hooks = mesh.join(hooks, "hooks")
    materials.assign(hooks, "metal-hook")
    mesh.shade_smooth(hooks, 40)
    return [main, cross, knot, hooks]


def cloth(F, col, name, material, outline, rect, folds, seed, thick=0.12, res=0.5, pins=()):
    """A hanging garment: the outline gridded at ``res``, sagging between ``pins``, folded in z.

    ``rect`` is the brush slab (minX, maxX, minY, maxY); the outline's (u, v) span it with v down
    from the line. ``folds`` is the fold amplitude at the hem in game meters.
    """
    x0, x1, y0, y1 = rect
    top = LINE["y"] - 0.2  # the top edge tucked into the pins just under the line's center
    w, h = x1 - x0, top - y0
    nu, nv = max(2, round(w / res)), max(2, round(h / res))
    rng = random.Random(seed)
    waves = [(rng.uniform(1.8, 4.5), rng.uniform(0, 2 * math.pi), rng.uniform(0.4, 1.0), rng.uniform(-0.6, 0.6))
             for _ in range(4)]
    norm = sum(a for _, _, a, _ in waves)
    pins = sorted(pins)

    def sag(x):
        """Droop of the top edge between pins (0 at a pin)."""
        if not pins or x <= pins[0] or x >= pins[-1]:
            return 0.0 if not pins else 0.25 * min(abs(x - pins[0]), abs(x - pins[-1])) / max(w, 1)
        for a, b in zip(pins, pins[1:]):
            if a <= x <= b:
                return 0.9 * math.sin(math.pi * (x - a) / (b - a)) * min(1.0, (b - a) / 10)
        return 0.0

    def point(i, j):
        return point_uv(i / nu, j / nv)

    def point_uv(u, v):
        x = x0 + u * w
        y = top - v * h
        fall = v ** 0.8
        z = folds * fall * sum(a * math.sin(2 * math.pi * x / lam + ph + k * v * 3) for lam, ph, a, k in waves) / norm
        z += 0.35 * folds * math.sin(math.pi * u) * fall  # a little billow
        y -= sag(x) * max(0.0, 1 - v * h / 6)
        return F.p(x, y, z)

    bm = bmesh.new()
    verts = {}

    def vert(i, j):
        key = (i, j)
        if key not in verts:
            verts[key] = bm.verts.new(point(i, j))
        return verts[key]

    for j in range(nv):
        for i in range(nu):
            if inside(outline, (i + 0.5) / nu, (j + 0.5) / nv):
                bm.faces.new((vert(i, j), vert(i + 1, j), vert(i + 1, j + 1), vert(i, j + 1)))
    # Pull the staircase edge of the cell mask onto the outline itself.
    for (i, j), bv in verts.items():
        if any(e.is_boundary for e in bv.link_edges):
            u, v = nearest_on(outline, i / nu, j / nv, w, h)
            bv.co = point_uv(u, v)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = mesh.from_bmesh(name, bm, col)
    mesh.solidify(obj, F.len(thick), offset=0.0)
    materials.assign(obj, material)
    mesh.shade_smooth(obj, 60)
    return obj


def clothespin(F, x, col):
    """One pin standing under the line, jaws either side of it, spring coil below."""
    parts = []
    for side in (-1, 1):
        zc = side * (LINE["r"] + 0.32)
        parts.append(F.box("prong", (x - 0.24, LINE_TOP + 0.12 - 2.9, zc - 0.17), (x + 0.24, LINE_TOP + 0.12, zc + 0.17), col,
                           radius=0.0015, segments=2))
    wood = mesh.join(parts, "pin")
    materials.assign(wood, "wood-clothespin")
    coil = mesh.cylinder("coil", F.len(0.3), F.len(0.62), tuple(F.p(x, LINE["y"] - 1.1, 0)), col, segments=12, axis="X")
    materials.assign(coil, "metal-spring")
    return mesh.join([wood, coil], "pin")


def pins(F, col, xs):
    out = mesh.join([clothespin(F, x, col) for x in xs], "pins")
    mesh.shade_smooth(out, 40)
    return out


def draped_towel(F, col):
    """A folded towel thrown over the line: flat-topped inverted U, 0.6 m thick, 10 m drop."""
    t = TOWEL
    thick = 0.6
    hz = t["hz"]
    rng = random.Random(7)
    stations = 33

    def section(x, wob):
        """Closed cross-section (z, y): outer back face, rolled edge, arch, front face, hem, inner face."""
        r = hz - 2.4  # radius of the rolled edges
        cy = t["top"] - 0.12 - r
        arch = lambda z: t["top"] - 0.12 * (z / 2.4) ** 2  # noqa: E731
        bottom = 50.0 + wob
        side = hz - 0.08 * abs(wob)
        outer = [(-hz + 0.15, bottom), (-side, 55.0)]
        outer += [(-2.4 + r * math.cos(a), cy + r * math.sin(a)) for a in (math.pi, 0.75 * math.pi)]
        outer += [(z, arch(z)) for z in [-2.4 + 4.8 * k / 8 for k in range(9)]]
        outer += [(2.4 + r * math.cos(a), cy + r * math.sin(a)) for a in (0.25 * math.pi, 0.0)]
        outer += [(side, 55.0), (hz - 0.15, bottom)]
        inner = [(hz - thick, bottom + 0.3), (side - thick, 55.0)]
        inner += [(z, arch(z) - thick) for z in [2.4 - 4.8 * k / 8 for k in range(9)]]
        inner += [(-side + thick, 55.0), (-hz + thick, bottom + 0.3)]
        return [F.p(x, y, z) for z, y in outer + inner]

    loops = []
    for i in range(stations):
        x = t["minX"] + (t["maxX"] - t["minX"]) * i / (stations - 1)
        edge = min(i, stations - 1 - i)
        wob = (0.6 * math.sin(x * 1.3) + rng.uniform(-0.25, 0.25)) * (1.0 if edge > 1 else 0.4)
        loops.append(section(x, wob))
    obj = mesh.loft("drapedTowel", loops, col, cap_start=True, cap_end=True)
    materials.assign(obj, "fabric-towel")
    mesh.shade_smooth(obj, 50)
    return obj


def build(col, group, origin):
    F = Frame(origin)
    parts = lines(F, col)
    parts += [
        cloth(F, col, "shirtA", "fabric-shirt", T_SHIRT, SHIRT_A, 1.0, 1, pins=(-41.2, -30, -18.8)),
        cloth(F, col, "sockA", "fabric-sock", SOCK, SOCK_A, 0.5, 2, thick=0.3, pins=(-12.4, -8.2)),
        cloth(F, col, "shirtB", "fabric-shirt-blue", T_SHIRT, SHIRT_B, 1.0, 3, pins=(0.8, 11.2, 23.2)),
        cloth(F, col, "sockB", "fabric-sock", SOCK, SOCK_B, 0.5, 4, thick=0.3, pins=(31.6, 35.8)),
        cloth(F, col, "towelHanging", "fabric-towel", RECT, TOWEL_H, 1.1, 5, thick=0.35, pins=(42.8, 50, 57.2)),
        draped_towel(F, col),
        pins(F, col, (-41.2, -30, -18.8, -12.4, -8.2, 0.8, 11.2, 31.6, 35.8, 42.8, 50, 57.2)),
    ]
    return parts


if __name__ == "__main__":
    prop.run("clothesline", ("rubber-clothesline", "fabric-shirt", "fabric-sock", "fabric-towel"), build,
             origin=(0.0, 0.0, 0.0))
