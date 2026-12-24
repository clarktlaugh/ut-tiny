"""Folding table and the laundry basket on it (issue #140, P67).

Two GLBs from one script: ``table`` (the ``wood-table`` top on four ``metal-leg``
folding legs with their braces) and ``basket`` (the ``fabric-basket`` cage).

Table: 1.5 x 0.6 m, 0.75 m tall (game 60 x 24 x 30 m); the top is the brush slab
and the walkable plane, legs stand where the leg cylinders are. Braces and the
cross bars stay 0.6 m up or higher, clear of pawns walking under the table.

Basket: 0.5 x 0.4 x 0.3 m on the table top with 69 mm walls (the brushes' 2.75 m,
wide enough that bots plan across the rim). The weave is real: two skins of flat
weavers over upright stakes, a lower band to 0.1 m and an upper band from 0.175 m,
and between them (the brushes' 3 m weave gap that rockets fly through) only the
stakes, so the gap is open. The doorway on the room side is cut through all of
it and bound with posts. Collision stays on the brushes. Both skins, the rim and
the floor are their own parts so the test can hold the rim top, the floor, the
gap and the doorway to the brushes.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Vector  # noqa: E402

from lib import brushes, materials, mesh, prop  # noqa: E402

EDGE = 0.003  # walkable edges (table top, basket rim)
LEG_R = 0.016  # 32 mm steel tube, centred on the 50 mm leg brush
BRACE_RUN = 0.22  # fold braces reach this far in from the legs to the centre rail
CLEAR_Z = 0.6  # render-only bars stay above this (24 m game), over pawns walking under the table

# Basket weave (real meters).
WEAVER = {"height": 0.0105, "gap": 0.0015, "thick": 0.003, "amp": 0.0022}
PITCH = {"outer": 0.03, "inner": 0.04}  # stake spacing per skin
STAKE_R = 0.0028
RIM_H = 0.014  # rolled rim band under the rim top


# ---------------------------------------------------------------------------
# Table
# ---------------------------------------------------------------------------


def table_top(col, lo, hi):
    w, d, h = (hi[i] - lo[i] for i in range(3))
    c = [(lo[i] + hi[i]) / 2 for i in range(3)]
    top = mesh.box("top", (w, d, h), c, col, radius=EDGE, segments=2)
    materials.assign(top, "wood-table")
    # The edge band (the moulded rim of a folding table) reads as its own material.
    materials.assign_where(top, "plastic-edge", lambda p, n: abs(n.z) < 0.5)
    mesh.shade_smooth(top)
    return top


def legs(col, leg_brushes, origin, top_z):
    """Four tube legs on rubber feet, a cross bar per end, fold braces and hinge plates."""
    feet = brushes.local_bounds(leg_brushes, origin)
    centers = []
    for b in leg_brushes:
        lo, hi = brushes.local_bounds(b, origin)
        centers.append(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[2]))
    tubes = []
    for i, (x, y, z_top) in enumerate(centers):
        tubes.append(mesh.cylinder(f"leg{i}", LEG_R, z_top - 0.012, (x, y, 0.012 + (z_top - 0.012) / 2), col, segments=16))
    ends = {}
    for x, y, _ in centers:
        ends.setdefault(round(x, 4), []).append(y)
    rail_z = top_z - 0.02  # the centre rail's underside
    for x, ys in ends.items():
        y0, y1 = min(ys), max(ys)
        tubes.append(mesh.cylinder(f"bar{x}", LEG_R * 0.7, y1 - y0, (x, (y0 + y1) / 2, CLEAR_Z + 0.03), col, segments=12, axis="Y"))
        # Fold braces: from each leg at the cross bar to the centre rail, angled inward.
        sx = 1 if x > 0 else -1
        for y in ys:
            a = Vector((x, y, CLEAR_Z + 0.03))
            b = Vector((x - sx * BRACE_RUN, math.copysign(0.012, y), rail_z))
            tubes.append(mesh.tube(f"brace{x}{y}", [a, (a + b) / 2, b], 0.006, col, sides=8, resolution=1, smooth=False))
    frame = mesh.join(tubes, "legs")
    materials.assign(frame, "metal-leg")
    mesh.shade_smooth(frame, 40)
    caps = [mesh.cylinder(f"foot{i}", LEG_R + 0.002, 0.014, (x, y, 0.007), col, segments=16)
            for i, (x, y, _) in enumerate(centers)]
    caps = mesh.join(caps, "legFeet")
    materials.assign(caps, "rubber-foot")
    # Under-top steel: two long rails and a hinge plate over each leg pair.
    xs = sorted(ends)
    ys_all = sorted({round(y, 4) for _, y, _ in centers})
    rails = [mesh.box(f"rail{j}", (xs[-1] - xs[0] + 0.1, 0.03, 0.02), ((xs[0] + xs[-1]) / 2, y * 1.15, top_z - 0.01), col, radius=0.002)
             for j, y in enumerate((ys_all[0], ys_all[-1]))]
    rails += [mesh.box(f"hinge{x}", (0.06, ys_all[-1] - ys_all[0] + 0.06, 0.012), (x, 0, top_z - 0.006), col, radius=0.002)
              for x in xs]
    span = 2 * (xs[-1] - BRACE_RUN) + 0.04  # the braces of both ends land on it
    rails += [mesh.box("centreRail", (span, 0.04, 0.02), (0, 0, top_z - 0.01), col, radius=0.002)]
    rails = mesh.join(rails, "rails")
    materials.assign(rails, "metal-rail")
    mesh.shade_smooth(rails)
    assert feet[0][2] == 0.0
    return [frame, caps, rails]


def build_table(col, group, origin):
    top_b = [b for b in group if b.material == "wood-table"]
    leg_b = [b for b in group if b.material == "metal-leg"]
    lo, hi = brushes.local_bounds(top_b, origin)
    return [table_top(col, lo, hi), *legs(col, leg_b, origin, lo[2])]


# ---------------------------------------------------------------------------
# Basket
# ---------------------------------------------------------------------------


def perimeter(hx, hy, cx, cy, door, r=0.012, seg=4, step=0.01):
    """Counter-clockwise path around a rounded rectangle at ``(cx, cy)`` that leaves the
    doorway's left edge on the +Y wall (``door`` = (x0, x1) in prop x), goes round and
    comes back along +Y to its right edge. Resampled every ``step`` (``None``: corners
    only) so the weave can wave along it. Returns (points, outward normals, arc length)."""
    top = cy + hy
    outline = [Vector((cx + p.x, cy + p.y, 0)) for p in mesh.rounded_rect(hx, hy, r, seg)]
    # rounded_rect runs counter-clockwise from the +x+y corner and along the +Y wall toward -x.
    j0 = next(i for i, p in enumerate(outline) if abs(p.y - top) < 1e-6 and p.x < door[0])
    corners = [Vector((door[0], top, 0))] + outline[j0:] + outline[:j0] + [Vector((door[1], top, 0))]
    pts = []
    for a, b in zip(corners, corners[1:]):
        n = 1 if step is None else max(1, int(math.ceil((b - a).length / step)))
        pts += [a.lerp(b, i / n) for i in range(n)]
    pts.append(corners[-1])
    normals, s, acc = [], [], 0.0
    for i, p in enumerate(pts):
        t = pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]
        t.normalize()
        normals.append(Vector((t.y, -t.x, 0)))  # outward on a CCW path
        if i:
            acc += (p - pts[i - 1]).length
        s.append(acc)
    return pts, normals, s


def weavers(col, name, path, rows, offset, pitch, z0):
    """Flat weavers rising from ``z0``: each row waves in and out of the stakes, alternate rows
    out of phase. ``offset`` moves the skin's centre line along the outward normal."""
    pts, normals, s = path
    a, t, h = WEAVER["amp"], WEAVER["thick"], WEAVER["height"]
    strands = []
    for r in range(rows):
        z = z0 + r * (h + WEAVER["gap"]) + WEAVER["gap"] / 2
        phase = math.pi * (r % 2)
        line = []
        for p, n, d in zip(pts, normals, s):
            w = offset + a * math.cos(math.pi * d / pitch + phase)
            line.append((p.x + n.x * w, p.y + n.y * w, z))
        prof = [(-t / 2, 0.0), (t / 2, 0.0), (t / 2, h), (-t / 2, h)]
        strands.append(mesh.sweep(f"{name}{r}", line, prof, col))
    obj = mesh.join(strands, name)
    materials.assign(obj, "fabric-basket")
    mesh.shade_smooth(obj, 50)
    return obj


def stakes(col, path, offset, pitch, z0, z1, name):
    pts, normals, s = path
    out = []
    k = 0
    target = 0.0
    for p, n, d in zip(pts, normals, s):
        if d + 1e-9 >= target and s[-1] - d > pitch * 0.4:
            c = p + n * offset
            out.append(mesh.cylinder(f"{name}{k}", STAKE_R, z1 - z0, (c.x, c.y, (z0 + z1) / 2), col, segments=6))
            k += 1
            target += pitch
    return out


def build_basket(col, group, origin):
    lo, hi = brushes.local_bounds(group, origin)
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    hx, hy = (hi[0] - lo[0]) / 2, (hi[1] - lo[1]) / 2
    z0, z_top = lo[2], hi[2]
    # Wall thickness, slat bands and the doorway, read from the brushes.
    wall = min(b.size[0] if b.size[0] < b.size[2] else b.size[2] for b in group) / 40.0
    zs = sorted({round(brushes.local_bounds(b, origin)[0][2], 6) for b in group} | {round(brushes.local_bounds(b, origin)[1][2], 6) for b in group})
    band_lo_top, band_hi_bottom = zs[1], zs[2]  # 0.85 and 0.925 on the laundry table
    front = [brushes.local_bounds(b, origin) for b in group
             if abs(brushes.local_bounds(b, origin)[1][1] - hi[1]) < 1e-6 and (b.size[0] > b.size[2])]
    xs = sorted({round(f[0][0], 6) for f in front} | {round(f[1][0], 6) for f in front})
    # The front-wall pieces leave one interval uncovered: the doorway.
    door = next((a, b) for a, b in zip(xs, xs[1:])
                if not any(f[0][0] <= a + 1e-6 and f[1][0] >= b - 1e-6 for f in front))

    parts = []
    outer_path = perimeter(hx, hy, cx, cy, door)
    inner_path = perimeter(hx - wall, hy - wall, cx, cy, door, r=0.006)
    skin = WEAVER["amp"] + WEAVER["thick"] / 2  # half the skin's depth
    lower_rows = int((band_lo_top - z0) / (WEAVER["height"] + WEAVER["gap"]))
    upper_rows = int((z_top - RIM_H - band_hi_bottom) / (WEAVER["height"] + WEAVER["gap"]))
    upper_z0 = z_top - RIM_H - upper_rows * (WEAVER["height"] + WEAVER["gap"])
    weave_lo = [weavers(col, "weaveOuterLow", outer_path, lower_rows, -skin, PITCH["outer"], z0),
                weavers(col, "weaveInnerLow", inner_path, lower_rows, skin, PITCH["inner"], z0)]
    weave_hi = [weavers(col, "weaveOuterHigh", outer_path, upper_rows, -skin, PITCH["outer"], upper_z0),
                weavers(col, "weaveInnerHigh", inner_path, upper_rows, skin, PITCH["inner"], upper_z0)]
    weave_low = mesh.join(weave_lo, "weaveLow")
    weave_high = mesh.join(weave_hi, "weaveHigh")
    parts += [weave_low, weave_high]

    # Stakes, both skins, floor to rim: the only thing in the weave gap.
    st = stakes(col, outer_path, -skin, PITCH["outer"], z0, z_top - RIM_H / 2, "so")
    st += stakes(col, inner_path, skin, PITCH["inner"], z0, z_top - RIM_H / 2, "si")
    st = mesh.join(st, "stakes")
    materials.assign(st, "fabric-basket")
    mesh.shade_smooth(st, 70)
    parts.append(st)

    # Band borders: flat braids closing the hollow between the skins over and under the gap.
    mid_path = perimeter(hx - wall / 2, hy - wall / 2, cx, cy, door, r=0.0, step=None)
    mid = [(p.x, p.y, 0.0) for p in mid_path[0]]
    half = wall / 2

    def band(name, zb, zt):
        prof = [(-half, zb), (half, zb), (half, zt), (-half, zt)]
        return mesh.sweep(name, mid, prof, col)

    borders = mesh.join([band("borderLow", band_lo_top - 0.006, band_lo_top),
                         band("borderHigh", band_hi_bottom, band_hi_bottom + 0.006),
                         band("borderBase", z0, z0 + 0.006)], "borders")
    materials.assign(borders, "fabric-basket-border")
    mesh.shade_smooth(borders, 40)
    parts.append(borders)

    # Rolled rim: its top is the walkable strip, the full wall wide, at the brush top.
    e = EDGE
    rim_prof = [(-half, -RIM_H), (half, -RIM_H), (half, -e), (half - e * 0.3, -e * 0.3), (half - e, 0.0),
                (-half + e, 0.0), (-half + e * 0.3, -e * 0.3), (-half, -e)]
    rim = mesh.sweep("rim", [(p[0], p[1], z_top) for p in mid], rim_prof, col)
    materials.assign(rim, "fabric-basket-rim")
    mesh.shade_smooth(rim, 40)
    parts.append(rim)

    # Door posts bind the cut ends of the wall, full height.
    posts = []
    for name, x, sx in (("doorPostL", door[0], -1), ("doorPostR", door[1], 1)):
        w = 0.008
        post = mesh.box(name, (w, wall, z_top - z0 - 0.001), (x + sx * w / 2, hi[1] - wall / 2, (z0 + z_top) / 2 - 0.0005),
                        col, radius=0.002)
        materials.assign(post, "fabric-basket-rim")
        posts.append(post)
    parts += posts

    # Floor: a woven plate inside the walls, 4 mm on the table top.
    floor = mesh.plate("basketFloor", [Vector((cx + p.x, cy + p.y, 0)) for p in mesh.rounded_rect(hx - wall, hy - wall, 0.006, 3)],
                       z0 + 0.004, col)
    mesh.solidify(floor, 0.004, offset=-1.0)
    materials.assign(floor, "fabric-basket")
    parts.append(floor)
    return parts


if __name__ == "__main__":
    prop.run("table", ("wood-table", "metal-leg"), build_table, anchor=("wood-table", "metal-leg"))
    prop.run("basket", ("fabric-basket",), build_basket)
