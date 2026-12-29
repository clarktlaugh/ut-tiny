"""The wooden spoon, the cookbook and the broom: three Kitchen brushes in no other batch's scope
(issue #292, P163; DESIGN §7.8, routes R8, R10, R11).

- ``spoon``: a wooden spoon leaning on the toaster's front, its top face the ``wood-spoon``
  brush's 42° ramp from the counter (36 m) to the toaster top (44 m). The bowl lies at the
  counter end, a shallow dish (0.35 m at its deepest, under the plane); the neck narrows to a
  2.7 m flat handle that runs up to the toaster's front face with rounded corners. The
  underside is cut flat where it meets the counter and the toaster, so nothing pokes out of the
  brush.
- ``cookbook``, ``cookbookPages``, ``cookbookRibbon``: a hardback overhanging the counter
  stub's front edge on the ``paper-cookbook`` brush. The case (two boards and a rounded spine
  facing the room) fills the brush, its top board the flat 38 m step of route R10; the page
  block sits inside the boards; a ribbon marker comes out of the head and hangs in front of
  the stove.
- ``broom``, ``broomHead``, ``broomBristles``, ``broomCap``: an angle broom leaning on the
  west counter's front edge. The handle is the ``wood-broom`` brush's 3 m wide 42° ramp (R11):
  a 2.8 m pole with a flattened top on the ramp plane, a plastic cap cut against the counter
  front. Near the floor the plastic head block carries on the plane, and the bristles fan out
  of its underside to the tiles, their leading edge on the plane down to the ramp's foot; the
  whole head stays inside the wedge the brush fills.

Every walkable top sits on its brush within 0.2 m game (docs/ART.md section 11); every vertex is
on or under the ramp planes (``tests/art/kitchen-props-4.test.ts``). Modelled in game numbers
through ``_place.Frame`` and the ramp frame below, from the brushes themselves. The prop origin
is the spoon's footprint centre on the counter.

``LEANERS_ONLY=broom`` (or ``spoon``, ``cookbook``) builds one group alone, for a
``--still fit --no-export`` of it.
"""

import math
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from lib import materials, mesh, prop, soft  # noqa: E402
from props._place import Frame  # noqa: E402

EDGE = 0.004  # walkable edges, real meters (docs/ART.md section 11, rule 1)


def one(group, material):
    found = [b for b in group if b.material == material]
    if len(found) != 1:
        raise SystemExit(f"leaners: expected one {material} brush, found {len(found)}")
    return found[0]


class Ramp:
    """A ramp brush's own frame in game meters: ``s`` up the slope from the foot edge, ``w``
    across (0 on the centre line), ``h`` along the plane's normal (0 on the walkable plane,
    negative into the brush)."""

    def __init__(self, b):
        self.b = b
        width, rise, run = b.size
        self.width, self.rise, self.run = width, rise, run
        self.angle = math.atan2(rise, run)
        self.length = math.hypot(rise, run)
        sy, cy = math.sin(b.yaw), math.cos(b.yaw)
        self.d = (sy, cy)  # plan direction the ramp climbs (local +Z)
        self.a = (cy, -sy)  # plan direction across (local +X)
        self.base = b.position[1] - rise / 2
        self.foot = (b.position[0] - self.d[0] * run / 2, b.position[2] - self.d[1] * run / 2)
        self.top_y = self.base + rise

    def g(self, s, w, h=0.0):
        """Game point (x, y, z) of ramp coordinates."""
        ca, sa = math.cos(self.angle), math.sin(self.angle)
        horiz = s * ca - h * sa
        y = self.base + s * sa + h * ca
        x = self.foot[0] + self.d[0] * horiz + self.a[0] * w
        z = self.foot[1] + self.d[1] * horiz + self.a[1] * w
        return x, y, z

    def clamp(self, p):
        """Keep a point inside the brush's wedge: above its base, behind its top face, and not
        past the face the ramp leans on (the toaster front, the counter front)."""
        x, y, z = p
        y = max(y, self.base)
        y = min(y, self.top_y)
        # Distance up the plan direction from the foot edge, capped at the run.
        along = (x - self.foot[0]) * self.d[0] + (z - self.foot[1]) * self.d[1]
        if along > self.run:
            x -= self.d[0] * (along - self.run)
            z -= self.d[1] * (along - self.run)
        return x, y, z

    def plane_y(self, x, z):
        along = (x - self.foot[0]) * self.d[0] + (z - self.foot[1]) * self.d[1]
        return self.base + self.rise * min(max(along / self.run, 0.0), 1.0)


def section_loft(name, F, R, stations, top_h, bottom_h, col, cols=15):
    """A solid lofted along the slope: at each station ``(s, half_width)`` the cross-section's
    top runs across at ``top_h(s, u)`` and its underside back at ``bottom_h(s, u)`` (``u`` from
    -1 to 1 across). Points are clamped into the wedge."""
    loops = []
    for s, hw in stations:
        us = [-1 + 2 * i / (cols - 1) for i in range(cols)]
        top = [F.p(*R.clamp(R.g(s, u * hw, top_h(s, u)))) for u in us]
        bottom = [F.p(*R.clamp(R.g(s, u * hw, bottom_h(s, u)))) for u in reversed(us)]
        loops.append(top + bottom)
    return mesh.loft(name, loops, col, cap_start=True, cap_end=True)


# ---------------------------------------------------------------------------
# The spoon
# ---------------------------------------------------------------------------


def spoon(F, col, group):
    R = Ramp(one(group, "wood-spoon"))
    L = R.length
    half = R.width / 2
    # The walkable face keeps within 0.2 m of the brush's edges, so the shape reads from the
    # bowl's dish and lip, a slight pinch at the neck and the flared, rounded handle end.
    bowl_len, neck_half, end_half, corner = 5.2, half - 0.2, half - 0.05, 0.9
    bowl_c = bowl_len * 0.45
    neck_s = bowl_len + 0.9

    def half_width(s):
        if s <= bowl_c:  # the bowl's lower part: an ellipse round its tip
            t = (bowl_c - s) / bowl_c
            return max(half * math.sqrt(max(1 - t * t, 0.0)), 0.06)
        if s <= neck_s:  # the upper part of the bowl easing into the neck
            return half + (neck_half - half) * soft.smooth01((s - bowl_c) / (neck_s - bowl_c))
        flare = neck_half + (end_half - neck_half) * soft.smooth01((s - neck_s) / (L - corner - neck_s))
        if s >= L - corner:  # rounded corners at the handle's end
            dz = s - (L - corner)
            return flare - corner + math.sqrt(max(corner * corner - dz * dz, 0.0))
        return flare

    def dish(s, u):
        # The bowl's hollow: an ellipse 2.3 m along and 1.25 m across, 0.55 m deep, steep at the lip.
        w = u * half_width(s)
        r2 = ((s - bowl_c - 0.2) / 2.3) ** 2 + (w / 1.25) ** 2
        return 0.55 * (1 - r2) ** 0.7 if r2 < 1 else 0.0

    def thick(s):
        if s < bowl_len:
            return 0.32
        if s < neck_s + 1.0:  # the neck is the thickest part, as on a real spoon
            return 0.32 + 0.53 * soft.smooth01((s - bowl_len) / (neck_s + 1.0 - bowl_len))
        return 0.85 - 0.25 * soft.smooth01((s - neck_s - 1.0) / (L - neck_s - 1.0))

    stations = []
    n = 80
    for k in range(n + 1):
        s = L * k / n
        stations.append((s, half_width(s)))
    stations[0] = (0.02, stations[0][1])

    def top_h(s, u):
        return -dish(s, u)

    def bottom_h(s, u):
        # A rounded underside: full thickness on the centre line, a 0.1 m rim at the edges.
        return -dish(s, u) - 0.1 - (thick(s) - 0.1) * (1 - u * u) ** 0.4

    body = section_loft("spoon", F, R, stations, top_h, bottom_h, col, cols=17)
    materials.assign(body, "wood-spoon")
    mesh.shade_smooth(body, 50)
    return [body]


# ---------------------------------------------------------------------------
# The cookbook
# ---------------------------------------------------------------------------


def cookbook(F, col, group):
    b = one(group, "paper-cookbook")
    lo, hi = b.bounds()
    x0, x1 = lo[0], hi[0]
    y0, y1 = lo[1], hi[1]
    z_back, z_front = lo[2], hi[2]
    board = 0.3
    spine_r = (y1 - y0) / 2
    yc = (y0 + y1) / 2

    # The case: a C-shaped section in (z, y), the spine round at the front, swept along x.
    outer = [(z_back, y1)]
    inner = []
    zs = z_front - spine_r  # where the spine's curve starts
    seg = 10
    for k in range(seg + 1):  # outer surface: top board, round the spine, bottom board
        a = math.pi / 2 - math.pi * k / seg
        outer.append((zs + spine_r * math.cos(a), yc + spine_r * math.sin(a)))
    outer.append((z_back, y0))
    r_in = spine_r - board
    for k in range(seg + 1):  # inner surface back the other way
        a = -math.pi / 2 + math.pi * k / seg
        inner.append((zs + r_in * math.cos(a), yc + r_in * math.sin(a)))
    profile = outer + [(z_back, y0 + board)] + inner + [(z_back, y1 - board)]
    loops = [[F.p(x, y, z) for z, y in profile] for x in (x0, x1)]
    case = mesh.loft("cookbook", loops, col, cap_start=True, cap_end=True)
    mesh.bevel(case, EDGE, 1, angle_deg=60)
    materials.assign(case, "paper-cookbook")
    # A title panel on the top board and a band on the spine, flush (no relief on the step).
    materials.assign_where(case, "paper-cookbooklabel",
                           lambda c, n: n.z > 0.9 and abs(c.x - F.p(x0 + 4.0, 0, 0).x) < F.len(2.6)
                           and abs(c.y - F.p(0, 0, (z_back + zs) / 2).y) < F.len(2.0))

    # The page block inside the boards, its fore-edge 0.25 m behind them.
    pages = F.box("cookbookPages", (x0 + 0.25, y0 + board, z_back + 0.25), (x1 - 0.25, y1 - board, zs + 0.4), col,
                  radius=0.002, segments=1)
    materials.assign(pages, "paper-pages")

    # The ribbon: out of the head between the pages, over the edge and down in front of the stove.
    path = [(x0 + 0.6, yc + 0.1, -41.6), (x0 + 0.25, yc + 0.1, -41.6), (x0 - 0.05, yc - 0.1, -41.55),
            (x0 - 0.15, yc - 0.6, -41.5), (x0 - 0.16, y0 - 1.0, -41.4), (x0 - 0.12, y0 - 3.0, -41.3),
            (x0 - 0.1, y0 - 4.6, -41.1), (x0 + 0.05, y0 - 5.4, -40.9)]
    width, t = 0.55, 0.05
    loops = []
    for i, (x, y, z) in enumerate(path):
        a = path[max(i - 1, 0)]
        c = path[min(i + 1, len(path) - 1)]
        tx, ty = c[0] - a[0], c[1] - a[1]
        ln = math.hypot(tx, ty) or 1.0
        nx, ny = -ty / ln * t, tx / ln * t
        loops.append([F.p(x, y, z - width / 2), F.p(x, y, z + width / 2), F.p(x + nx, y + ny, z + width / 2),
                      F.p(x + nx, y + ny, z - width / 2)])
    ribbon = mesh.loft("cookbookRibbon", loops, col, cap_start=True, cap_end=True)
    materials.assign(ribbon, "fabric-ribbon")
    mesh.shade_smooth(ribbon, 50)
    return [case, pages, ribbon]


# ---------------------------------------------------------------------------
# The broom
# ---------------------------------------------------------------------------


def broom(F, col, group):
    R = Ramp(one(group, "wood-broom"))
    L = R.length
    head0, head1, block_h = 9.0, 16.0, 3.2
    handle_half = 1.4
    cap_len = 2.2

    def pole_loop(s):
        """A superellipse (p = 4) section 2.8 m across and 1.7 m deep, its flattened top on the plane."""
        pts = []
        m = 32
        for i in range(m):
            th = 2 * math.pi * i / m
            c, sn = math.cos(th), math.sin(th)
            w = handle_half * math.copysign(abs(c) ** 0.5, c)
            h = -0.85 + 0.85 * math.copysign(abs(sn) ** 0.5, sn)
            pts.append(F.p(*R.clamp(R.g(s, w, h))))
        return pts

    stations = [head1 - 1.5 + (L - cap_len - head1 + 1.5) * k / 24 for k in range(25)]
    handle = mesh.loft("broom", [pole_loop(s) for s in stations], col, cap_start=True, cap_end=True)
    materials.assign(handle, "wood-broom")
    mesh.shade_smooth(handle, 50)

    cap_st = [L - cap_len, L - cap_len + 0.4, L - 0.6, L]
    cap = mesh.loft("broomCap", [pole_loop(s) for s in cap_st], col, cap_start=True, cap_end=True)
    # A hang hole through the cap, across the pole.
    hole = mesh.cylinder("hole", F.len(0.45), F.len(4.0), tuple(F.p(*R.g(L - 1.2, 0.0, -0.85))), col, segments=12,
                         axis="Y" if abs(R.a[1]) > 0.5 else "X")
    mesh.boolean(cap, hole)
    materials.assign(cap, "plastic-broomcap")

    # The head block: a slab on the plane from s = 9 to 16, 3.2 m deep, the full brush width.
    half = R.width / 2
    loops = []
    for s in (head0, head0 + 0.4, head1 - 0.4, head1):
        inset = 0.15 if s in (head0, head1) else 0.0
        hh = block_h - (0.25 if s in (head0, head1) else 0.0)
        quad = [(-half + inset, -inset), (half - inset, -inset), (half - inset, -hh), (-half + inset, -hh)]
        loops.append([F.p(*R.clamp(R.g(s, w, h))) for w, h in quad])
    block = mesh.loft("broomHead", loops, col, cap_start=True, cap_end=True)
    materials.assign(block, "plastic-broomhead")
    mesh.shade_smooth(block, 40)

    # The bristles: sixteen tufts across, each a fan in side view from the block's underside to
    # the tiles, their leading edge on the plane down to the foot. Tips splay to 3.3 m and
    # stop a little short of the floor on every other tuft.
    tufts = []
    n_t = 16
    floor_back = 17.0  # how far back (plan, from the foot) the tips reach on the floor
    for i in range(n_t):
        u0 = -1 + 2 * (i + 0.12) / n_t
        u1 = -1 + 2 * (i + 0.88) / n_t
        lift = 0.0 if i % 2 == 0 else 0.3
        ripple = 1.2 * math.sin(i * 2.1) + 0.5 * math.sin(i * 5.3)

        def side(u):
            w_top = u * (half - 0.1)
            w_tip = u * (half + 0.15)
            # Side-view polygon (s, h) in ramp terms, then tips projected on to the floor.
            prof = [
                ("p", 0.0, w_tip, 0.0),  # the foot, on the plane
                ("p", head0 + 0.1, w_top, -0.05),  # the leading edge up the plane to the block
                ("p", head0 + 0.3, w_top, -block_h + 0.2),
                ("p", head1 - 0.3, w_top, -block_h + 0.2),  # along the block's underside
                ("f", floor_back + ripple, w_tip, lift),  # back tip on the floor
                ("f", 3.0 + ripple * 0.5, w_tip, lift * 0.5),
            ]
            pts = []
            for kind, a, w, h in prof:
                if kind == "p":
                    pts.append(R.g(a, w, h))
                else:  # a floor point a plan distance ``a`` back from the foot
                    x = R.foot[0] + R.d[0] * a + R.a[0] * w
                    z = R.foot[1] + R.d[1] * a + R.a[1] * w
                    pts.append((x, R.base + h, z))
            return [F.p(*R.clamp(p)) for p in pts]

        loops = [side(u0), side(u1)]
        tufts.append(mesh.loft("tuft", loops, col, cap_start=True, cap_end=True))
    bristles = mesh.join(tufts, "broomBristles")
    materials.assign(bristles, "plastic-bristles")
    # The binding: a stitched band round the bristles just under the block.
    loops = []
    for s in (head0 + 0.4, head1 - 0.4):
        quad = [(-half - 0.05, -block_h + 0.1), (half + 0.05, -block_h + 0.1), (half + 0.05, -block_h - 0.8),
                (-half - 0.05, -block_h - 0.8)]
        loops.append([F.p(*R.clamp(R.g(s, w, h))) for w, h in quad])
    band = mesh.loft("binding", loops, col, cap_start=True, cap_end=True)
    materials.assign(band, "fabric-binding")
    bristles = mesh.join([bristles, band], "broomBristles")
    return [handle, cap, block, bristles]


GROUPS = {"spoon": spoon, "cookbook": cookbook, "broom": broom}
MATERIALS = ("wood-spoon", "paper-cookbook", "wood-broom")


def build(col, group, origin):
    F = Frame(origin)
    only = os.environ.get("LEANERS_ONLY")
    parts = []
    for name, fn in GROUPS.items():
        if only and name != only:
            continue
        parts += fn(F, col, group)
    return parts


if __name__ == "__main__":
    # The broom reads best side on (its fan), the spoon and the book from the room's front.
    VIEWS = {"broom": (0.25, 0.3, 1.0)}
    prop.run("leaners", MATERIALS, build, view=VIEWS.get(os.environ.get("LEANERS_ONLY", ""), (0.75, 0.45, 0.5)))
