"""Twin bed along the left wall, its duvet rumpled and one corner dragged to the floor (#215, P102).

The ``fabric-mattress`` slab is the plateau: walkable at 22 m (0.55 m real) over 39 x 76 m,
with the 8 m (20 cm) crawl space under it. Here that is a pine frame whose rails run from
8 to 13 m, a mattress on top up to 22 m (a fitted sheet on its top face), a black dust cover
across the underside at 8 m (the dark ceiling of the crawl space) and four turned legs in the
``wood-bedleg`` cylinders. The ``wood-headboard`` is a panelled board against the back wall.

The duvet is one heightfield 0.12 m (3 mm) over the sheet from the foot to just short of the
pillow, rising over the two ``fabric-duvet`` fold brushes to their tops (23 and 24 m) in a
2.6 m cosine roll centred on each edge (P164: the 0.8 m smoothstep read as a hard step with
a bevelled lip); wrinkles stay within 0.04 m, so every walkable top more than 1.5 m inside or
outside a fold edge is inside the 0.2 m tolerance. Its UV0 runs along the surface
(``soft.surface_uv``) at a 2.5 m print tile, so the folds' flanks and the hanging edges carry
the print at the top's density instead of a box projection stretched up a steep side. On
the room side and at the foot it wraps over the edge and hangs to about 14 m; between x -62
and -46 it carries on down the 35 degree ``fabric-duvet`` ramp to the floor instead, its two
flanks falling straight to the carpet so the wedge reads as cloth over a heap, not a tent you
could crawl into. The pillow is a flat-topped cushion on the
``fabric-pillow`` box (top 26 m), and the three ``fabric-dustbunny`` lumps under the bed are
fluffy blobs inside their yawed boxes, tufted (``fuzz``) so the silhouette is a ball of fluff
rather than a smooth bread roll, and UV'd by latitude and longitude (``uv_tile``) so the loops
wrap the ball without the box projection's patches.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import bmesh  # noqa: E402

from lib import materials, mesh, prop, soft, uv  # noqa: E402
from props._place import Frame, top  # noqa: E402

EDGE = 0.003  # walkable edges: under the 5 mm tolerance
RAIL = {"thick": 0.6, "top": 13.0}  # game meters: frame rails 1.5 cm thick, 8..13 m
DUVET = {"lift": 0.12, "wrinkle": 0.04, "roll": 1.3, "wobble": 0.15, "hang": 8.0, "out": 0.15, "pitch": 1.0}
#: Real meters per repeat of the duvet's print (P164): 2.5x the 1 m box-projected tile, a kid's
#: bold check instead of a picnic plaid. ``fabric-duvet``'s detail tiling shrinks to match.
PRINT_TILE = 2.5
RAMP_ANGLE = math.radians(35)


def stations(a, b, pitch, extra=()):
    """Sorted stations from ``a`` to ``b`` every ``pitch`` plus ``extra`` (inside), none closer than 0.12."""
    n = max(1, round((b - a) / pitch))
    pts = sorted({a + (b - a) * i / n for i in range(n + 1)} | {e for e in extra if a < e < b})
    out = [pts[0]]
    for p in pts[1:]:
        if p - out[-1] >= 0.12 or p == pts[-1]:
            if p == pts[-1] and p - out[-1] < 0.12:
                out[-1] = p
            else:
                out.append(p)
    return out


def edge_band(*edges):
    """Extra stations rolling over each edge: the folds' rolls get a 0.4 m grid (P164's budget:
    0.3 m put the high preset's bed stop 6.5 % over P107's triangles, the bed drawn three times
    with the sun's shadow and GTAO)."""
    n = round(DUVET["roll"] / 0.4) + 1
    return [e + 0.4 * k for e in edges for k in range(-n, n + 1)]


class Duvet:
    """Height of the duvet top at (x, z): the sheet plus the two fold lumps plus wrinkles."""

    def __init__(self, plateau, folds):
        self.base = plateau + DUVET["lift"]
        self.folds = folds  # [(min x, max x, min z, max z, rise)], rises stack
        self.wrinkle = soft.Waves(DUVET["wrinkle"], (2.5, 7.0), 6, seed=102)
        self.wobble = soft.Waves(DUVET["wobble"], (6.0, 14.0), 3, seed=7)

    def lump(self, f, x, z):
        x0, x1, z0, z1, rise = f
        w = DUVET["roll"]
        wob = self.wobble(x, z)
        c = soft.cosine01
        sx = c((x - x0 + w + wob) / (2 * w)) * c((x1 - x + w - wob) / (2 * w))
        sz = c((z - z0 + w - wob) / (2 * w)) * c((z1 - z + w + wob) / (2 * w))
        return rise * sx * sz

    def __call__(self, x, z):
        return self.base + sum(self.lump(f, x, z) for f in self.folds) + self.wrinkle(x, z)


def frame(F, col, slab, head_z):
    lo, hi = slab.bounds()
    y0, y1, t = lo[1], RAIL["top"], RAIL["thick"]
    rails = [
        F.box("rail_room", (hi[0] - t, y0, head_z), (hi[0], y1, hi[2]), col, radius=0.002, segments=2),
        F.box("rail_wall", (lo[0], y0, head_z), (lo[0] + t, y1, hi[2]), col, radius=0.002, segments=2),
        F.box("rail_foot", (lo[0], y0, hi[2] - t), (hi[0], y1, hi[2]), col, radius=0.002, segments=2),
    ]
    obj = mesh.join(rails, "frame")
    materials.assign(obj, "wood-bedframe")
    mesh.shade_smooth(obj)
    cover = F.box("underside", (lo[0] + t, y0, head_z), (hi[0] - t, y0 + 0.3, hi[2] - t), col)
    materials.assign(cover, "fabric-dustcover")
    return [obj, cover]


def mattress(F, col, slab, head_z):
    lo, hi = slab.bounds()
    m = F.box("mattress", (lo[0] + 0.3, RAIL["top"], head_z), (hi[0] - 0.1, hi[1], hi[2] - 0.1), col)
    mesh.bevel(m, 0.004, 3)
    materials.assign(m, "fabric-mattress")
    materials.assign_where(m, "fabric-sheet", lambda c, n: n.z > 0.9)
    return m


def legs(F, col, group):
    out = []
    for i, b in enumerate(sorted((b for b in group if b.material == "wood-bedleg"), key=lambda b: b.position)):
        r = b.size[0] / 2
        lo, hi = b.bounds()
        cx, cz = b.position[0], b.position[2]
        prof = [(0.75, 0.0), (0.8, 0.06), (0.62, 0.3), (0.7, 0.55), (0.95, 0.7), (1.0, 0.9), (1.0, 1.0)]
        seg = 16
        loops = [[F.p(cx + rr * r * math.cos(2 * math.pi * k / seg), lo[1] + hh * (hi[1] - lo[1]),
                      cz + rr * r * math.sin(2 * math.pi * k / seg)) for k in range(seg)] for rr, hh in prof]
        out.append(mesh.loft(f"leg{i}", loops, col, cap_start=True, cap_end=True))
    obj = mesh.join(out, "legs")
    materials.assign(obj, "wood-bedleg")
    mesh.shade_smooth(obj, 40)
    return obj


def headboard(F, col, b):
    lo, hi = b.bounds()
    board = F.box("headboard", lo, hi, col)
    mesh.inset(board, lambda c, n: n.y < -0.9, 0.06, -0.006)  # the panel faces the room (+Z game)
    mesh.bevel(board, EDGE, 2)
    materials.assign(board, "wood-headboard")
    return board


def duvet(F, col, slab, folds, pillow, ramp):
    """The duvet: one sheet over the plateau that wraps down the room side and the foot."""
    lo, hi = slab.bounds()
    top_y = hi[1]
    height = Duvet(top_y, folds)
    rx0, rx1 = ramp
    x_edges = [e for f in folds for e in f[:2]]
    z_edges = [e for f in folds for e in f[2:4]]
    head = pillow.bounds()[1][2] + 0.6  # just in front of the pillow
    xs = stations(lo[0] + 0.25, hi[0], DUVET["pitch"], edge_band(*x_edges) + [rx0, rx1, rx0 - 0.3, rx1 + 0.3])
    zs = stations(head, hi[2], DUVET["pitch"], edge_band(*z_edges))
    wrap = [0.12, 0.3, 0.5, 0.7, 0.85, 1.0]  # hang stations past the room side and the foot
    cols = [("x", x) for x in xs] + [("w", t) for t in wrap]
    rows = [("z", z) for z in zs] + [("w", t) for t in wrap]
    folds_side = soft.Waves(0.05, (3.0, 6.0), 4, seed=11)

    def point(c, r):
        ck, cv = c
        rk, rv = r
        tx = cv if ck == "w" else 0.0
        tz = rv if rk == "w" else 0.0
        x = cv if ck == "x" else hi[0] + 0.03 + DUVET["out"] * tx * 0.8 + folds_side(rv if rk == "z" else hi[2], 0) * tx
        in_band = ck == "x" and rx0 - 1e-6 <= cv <= rx1 + 1e-6
        if rk == "z":
            z = rv
        elif in_band:
            z = hi[2] + 0.4 * tz  # carries on down the ramp plane; the ramp sheet takes over
        else:
            z = hi[2] + 0.03 + DUVET["out"] * tz * 0.8 + folds_side(x, 1.7) * tz
        xs_c, zs_c = min(x, hi[0]), min(z, hi[2])
        y = height(xs_c, zs_c)
        if ck == "x" and cv <= xs[0] + 1e-6:
            y = top_y - 0.1  # tucked between the mattress and the wall
        if rk == "z" and rv <= zs[0] + 1e-6:
            y = top_y + 0.02  # the turned-back edge in front of the pillow
        if in_band and rk == "w":
            y -= (z - hi[2]) * math.tan(RAMP_ANGLE)
            tz = 0.0
        drop = DUVET["hang"] * max(tx, tz) ** 1.25
        return F.p(x, y - drop, z)

    grid = [[point(c, r) for c in cols] for r in rows]
    obj = soft.sheet("duvet", grid, col, flip=True, uvs=soft.surface_uv(grid, PRINT_TILE))
    _face_up(obj)
    materials.assign(obj, "fabric-duvet")
    mesh.shade_smooth(obj, 75)
    return obj


def _face_up(obj):
    """Point every face away from the bed's inside: up on top, outward on the hanging edges."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    up = sum((f.normal.z * f.calc_area() for f in bm.faces), 0.0)
    if up < 0:
        for f in bm.faces:
            f.normal_flip()
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def duvet_ramp(F, col, b, slab):
    """The corner dragged down the ramp brush: a sheet on its 35 degree plane, flanks to the floor."""
    lo, hi = b.bounds()
    x0, x1 = lo[0], hi[0]
    z_top, z_foot = lo[2], hi[2]
    rise = hi[1]
    lift = DUVET["lift"]
    wr = soft.Waves(DUVET["wrinkle"], (2.0, 5.0), 5, seed=21)
    folds = soft.Waves(0.08, (2.5, 5.0), 4, seed=22)

    def plane(z):
        return max(0.0, rise - (z - z_top) * math.tan(RAMP_ANGLE))

    xs = stations(x0, x1, 0.8)
    zs = stations(z_top, z_foot, 1.0) + [z_foot + 0.5, z_foot + 1.1]
    flank = [0.15, 0.4, 0.7, 1.0]

    def point(i_kind, xv, z):
        xw = xv if i_kind == "x" else (x0 if xv[0] < 0 else x1)
        y_top = plane(z) + lift + (wr(xw, z) if z <= z_foot else 0.0)
        if z > z_foot:
            y_top = 0.08 + 0.04 * (z_foot + 1.1 - z)  # the hem pooled on the carpet
        if i_kind == "x":
            return F.p(xv, y_top, z)
        side, r = xv
        edge = x0 if side < 0 else x1
        x = edge + side * (0.05 + 0.1 * r + abs(folds(z, side)) * r)
        y = y_top * (1 - r) + 0.05 * r
        return F.p(x, y, z)

    cols = [("f", (-1, r)) for r in reversed(flank)] + [("x", x) for x in xs] + [("f", (1, r)) for r in flank]
    grid = [[point(k, v, z) for k, v in cols] for z in zs]
    sheet = soft.sheet("duvetRamp", grid, col, uvs=soft.surface_uv(grid, PRINT_TILE))
    _face_up(sheet)
    # Closes the wedge toward the crawl space under the foot of the bed.
    back = F.box("duvetRamp_back", (x0, 0.0, z_top + 0.02), (x1, slab.bounds()[0][1], z_top + 0.08), col)
    uv.box_project(back, default_tile=PRINT_TILE)  # the sheet has UV0, so the join keeps both
    obj = mesh.join([sheet, back], "duvetRamp")
    materials.assign(obj, "fabric-duvet")
    mesh.shade_smooth(obj, 75)
    return obj


def pillow(F, col, b):
    """A flat-topped cushion filling the pillow brush: rings of rounded rectangles, puffed sides."""
    lo, hi = b.bounds()
    cx, cz = b.position[0], b.position[2]
    hx, hz = (hi[0] - lo[0]) / 2, (hi[2] - lo[2]) / 2
    y0, y1 = lo[1], hi[1]
    h = y1 - y0
    # (inset, height fraction): bottom tucked in, sides bulging, a broad flat top.
    rings = [(1.0, 0.0), (0.4, 0.06), (0.1, 0.2), (0.0, 0.45), (0.1, 0.7), (0.4, 0.86), (1.0, 0.96), (2.2, 1.0)]
    loops = []
    for ins, f in rings:
        pts = mesh.rounded_rect(hx - ins, hz - ins, max(0.5, 2.5 - ins * 0.6), 6)
        loops.append([F.p(cx + p.x, y0 + f * h, cz - p.y) for p in pts])
    obj = mesh.loft("pillow", loops, col, cap_start=True, cap_end=True)
    materials.assign(obj, "fabric-pillow")
    mesh.shade_smooth(obj, 60)
    return obj


def dust_bunnies(F, col, group):
    out = []
    for i, b in enumerate(b for b in group if b.material == "fabric-dustbunny"):
        sx, sy, sz = b.size
        c = F.p(b.position[0], b.position[1], b.position[2])
        out.append(soft.blob(f"bunny{i}", (F.len(sx), F.len(sz), F.len(sy)), tuple(c), col, yaw=b.yaw,
                             lumpiness=0.35, seed=30 + i, subdivisions=3, fuzz=0.2, uv_tile=0.25))
    obj = mesh.join(out, "dustBunnies")
    materials.assign(obj, "fabric-dustbunny")
    mesh.shade_smooth(obj, 80)
    return obj


def build(col, group, origin):
    F = Frame(origin)
    slab = next(b for b in group if b.material == "fabric-mattress")
    board = next(b for b in group if b.material == "wood-headboard")
    head_z = board.bounds()[1][2]
    duvets = [b for b in group if b.material == "fabric-duvet"]
    ramp = next(b for b in duvets if b.shape == "ramp")
    lumps = sorted((b for b in duvets if b.shape == "box"), key=top)
    plateau = top(slab)
    folds = []
    below = plateau
    for b in lumps:
        lo, hi = b.bounds()
        folds.append((lo[0], hi[0], lo[2], hi[2], hi[1] - below))
        below = hi[1]
    pil = next(b for b in group if b.material == "fabric-pillow")
    rlo, rhi = ramp.bounds()
    parts = frame(F, col, slab, head_z)
    parts.append(mattress(F, col, slab, head_z))
    parts.append(legs(F, col, group))
    parts.append(headboard(F, col, board))
    parts.append(duvet(F, col, slab, folds, pil, (rlo[0], rhi[0])))
    parts.append(duvet_ramp(F, col, ramp, slab))
    parts.append(pillow(F, col, pil))
    parts.append(dust_bunnies(F, col, group))
    return parts


if __name__ == "__main__":
    prop.run("bed", ("fabric-mattress", "wood-bedleg", "wood-headboard", "fabric-duvet", "fabric-pillow",
                     "fabric-dustbunny"), build, anchor=("fabric-mattress", "wood-headboard", "wood-bedleg"))
