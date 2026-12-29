"""The Home Theater coffee table and what is on and round it (issue #232, P119; DESIGN §7.2, R4, R5).

A 1.2 x 0.6 x 0.4 m table (48 x 24 x 16 m game) on the ``wood-table`` brushes of
``src/maps/home-theater.ts``, 4 m in front of the couch's lip. Every walkable surface sits on
its brush (docs/ART.md section 11):

- ``tableTop``: the top on its slab, its 16 m plateau to the brush's edges, edges rounded 3 mm.
  ``tableBase``: four tapered legs inside the leg cylinders and an apron 2.5 m deep under the
  top (11.5 m up, over a pawn's head).
- ``coaster``: a cork coaster on the top near the right end, 2.5 mm thick (0.1 m game, inside
  the tolerance), where the knocked-over glass stood.
- ``bowl``: the porcelain popcorn bowl turned on its axis, 0.3 m across: the foot on the top,
  the wall inside the ring brushes, the flat rim at 20 m the brushes' top (R4 stands on it).
- ``popcorn``: the heap in the bowl, a bed and some sixty popped pieces whose crowns are the
  fill's 18 m top: the pit the rim leaves, 2 m deep. ``innerKernel``: the big piece inside, its
  crown at 19 m, the way out. ``kernelStair``: the three popcorn columns outside the bowl, crowns
  at 17, 18 and 19 m (1 m steps to the rim), stacked from popped pieces.
- ``chipBag``: the chip bag lying on the carpet off the table's left end, puffed, its top the
  8 m step down (R5), crimped seals at both ends.
- ``cup``: the tumbler on its side right of the table, its mouth toward the spill;
  ``spill``: the soda as one irregular film inside the slippery rectangle.

The issue asks for "a coaster and a glass" on the table: the MapDef's glass is the cup on its
side by the spill, and a glass standing on the table with no brush would be a solid a pawn walks
through, so the coaster is on the table and the glass is the knocked-over cup. The remote is in
the couch's trench and in the couch's brush group: ``couch.py`` models it. Modelled in game
numbers through ``_place.Frame``; the prop origin is the table's footprint centre on the carpet.
"""

import math
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from lib import materials, mesh, prop, soft  # noqa: E402
from props._place import Frame  # noqa: E402
from props.kitchen._counters import EDGE, prism, rounded_outline  # noqa: E402

# Game numbers from src/maps/home-theater.ts (TABLE, BOWL, FILL, KERNEL, KERNELS, CHIP_BAG, CUP, SPILL).
TABLE = {"x0": -30.0, "x1": 18.0, "z0": -28.0, "z1": -4.0, "top": 16.0, "thick": 2.0, "leg_r": 1.5}
LEGS = ((-27.0, -25.0), (15.0, -25.0), (-27.0, -7.0), (15.0, -7.0))
BOWL = {"x": -16.0, "z": -16.0, "r": 6.0, "wall": 1.6, "rim": 20.0, "bottom": 0.4}
FILL_TOP = 18.0
KERNEL = {"size": 2.0, "z": -8.6}
KERNELS = ((-21.0, 17.0), (-19.0, 18.0), (-17.0, 19.0))
INNER_KERNEL = (-19.0, -16.0, 19.0)
CHIP_BAG = {"x0": -42.0, "x1": -32.0, "z0": -26.0, "z1": -12.0, "top": 8.0}
CUP = {"x": 64.0, "z": -12.0, "size": 3.2, "length": 4.0}
SPILL = {"x0": 38.0, "x1": 62.0, "z0": -30.0, "z1": -6.0, "top": 0.1}
COASTER = {"x": 8.0, "z": -10.5, "r": 1.8}


def lathe(F, name, x, z, profile, col, seg=48, caps=(True, True)):
    """A turned part about the vertical game axis through ``(x, z)``: ``profile`` is ``(radius, y)``."""
    loops = [[F.p(x + max(r, 1e-4) * math.cos(2 * math.pi * i / seg), y,
                  z + max(r, 1e-4) * math.sin(2 * math.pi * i / seg)) for i in range(seg)] for r, y in profile]
    return mesh.loft(name, loops, col, cap_start=caps[0], cap_end=caps[1])


# ---------------------------------------------------------------------------
# Table and coaster
# ---------------------------------------------------------------------------


def table(F, col):
    t = TABLE
    under = t["top"] - t["thick"]
    top = prism(F, "tableTop", rounded_outline(t["x0"], t["z0"], t["x1"], t["z1"], 0.8, 4), under, t["top"], col,
                bevel=EDGE)
    materials.assign(top, "wood-table")
    mesh.shade_smooth(top, 40)

    pieces = []
    for i, (x, z) in enumerate(LEGS):
        # A tapered mid-century leg: 1.3 m under the top to 0.75 m at the foot, a brass-free ferrule line.
        prof = [(0.75, 0.0), (0.8, 0.3), (0.78, 0.6), (1.0, 6.0), (1.3, under - 0.4), (1.3, under)]
        leg = lathe(F, f"leg{i}", x, z, prof, col, seg=16)
        pieces.append(leg)
    # The apron, set 1.4 m in from the top's edge, 2.5 m deep.
    ax0, ax1, az0, az1 = t["x0"] + 2.0, t["x1"] - 2.0, t["z0"] + 2.0, t["z1"] - 2.0
    th = 0.6
    ay = under - 2.5
    pieces += [
        F.box("apronN", (ax0 + 1.2, ay, az0), (ax1 - 1.2, under, az0 + th), col),
        F.box("apronS", (ax0 + 1.2, ay, az1 - th), (ax1 - 1.2, under, az1), col),
        F.box("apronW", (ax0, ay, az0 + 1.2), (ax0 + th, under, az1 - 1.2), col),
        F.box("apronE", (ax1 - th, ay, az0 + 1.2), (ax1, under, az1 - 1.2), col),
    ]
    base = mesh.join(pieces, "tableBase")
    materials.assign(base, "wood-table")
    mesh.shade_smooth(base, 40)

    c = COASTER
    coaster = F.cyl("coaster", (c["x"], t["top"], c["z"]), c["r"], 0.1, col, segments=32)
    mesh.bevel(coaster, 0.0008, 1)
    materials.assign(coaster, "wood-coaster")
    return [top, base, coaster]


# ---------------------------------------------------------------------------
# The bowl, the popcorn and the kernels
# ---------------------------------------------------------------------------


def bowl(F, col):
    b = BOWL
    y0 = TABLE["top"]
    ri = b["r"] - b["wall"]
    # Outside up from the foot ring (a gentle taper inside the ring brushes), the flat rim at 20 m,
    # the inside down to the floor (hidden under the popcorn below 18 m).
    prof = [
        (5.0, y0), (5.15, y0 + 0.05), (5.2, y0 + 0.4), (5.35, y0 + 0.5), (5.6, 17.5), (5.85, 19.0), (5.96, 19.85),
        (5.9, b["rim"]), (ri + 0.1, b["rim"]), (ri, 19.85),
        (ri - 0.05, 18.6), (ri - 0.2, 17.2), (ri - 0.6, y0 + b["bottom"] + 0.05), (0.0, y0 + b["bottom"]),
    ]
    obj = lathe(F, "bowl", b["x"], b["z"], prof, col, seg=64, caps=(True, False))
    mesh.shade_smooth(obj, 35)
    materials.assign(obj, "porcelain-bowl")
    return obj


def piece(name, size, center, col, seed, yaw=0.0):
    """One popped kernel: a lumpy blob whose bounds are ``size`` (Blender real meters) at ``center``."""
    return soft.blob(name, size, center, col, yaw=yaw, lumpiness=0.32, seed=seed, subdivisions=2)


def popcorn(F, col):
    b = BOWL
    rng = random.Random(119)
    ri = b["r"] - b["wall"] - 0.1
    bed = lathe(F, "bed", b["x"], b["z"], [(ri, TABLE["top"] + b["bottom"]), (ri, FILL_TOP - 0.45),
                                           (ri - 0.4, FILL_TOP - 0.3), (0.0, FILL_TOP - 0.3)], col, seg=40)
    pieces = [bed]
    # Pieces on a jittered hex grid inside the inner wall, crowns within 0.12 m of the fill's top,
    # clear of the inner kernel.
    step = 1.35
    k = 0
    for j in range(-4, 5):
        for i in range(-4, 5):
            gx = b["x"] + (i + 0.5 * (j % 2)) * step + rng.uniform(-0.25, 0.25)
            gz = b["z"] + j * step * 0.87 + rng.uniform(-0.25, 0.25)
            w = rng.uniform(1.1, 1.6)
            if math.hypot(gx - b["x"], gz - b["z"]) > ri - w / 2 - 0.05:
                continue
            if abs(gx - INNER_KERNEL[0]) < 1.6 and abs(gz - INNER_KERNEL[1]) < 1.6:
                continue
            h = rng.uniform(0.8, 1.1)
            top = FILL_TOP - rng.uniform(0.0, 0.12)
            pieces.append(piece(f"p{k}", (F.len(w), F.len(w * rng.uniform(0.8, 1.0)), F.len(h)),
                                F.p(gx, top - h / 2, gz), col, seed=k, yaw=rng.uniform(0, math.pi)))
            k += 1
    obj = mesh.join(pieces, "popcorn")
    materials.assign(obj, "food-popcorn")
    mesh.shade_smooth(obj, 70)

    # The big piece inside: two pieces, its crown at 19 m inside the 2 m brush.
    x, z, top = INNER_KERNEL
    s = KERNEL["size"]
    inner = mesh.join([
        piece("ik0", (F.len(s), F.len(s * 0.92), F.len(1.3)), F.p(x, top - 0.1 - 0.65, z), col, seed=501),
        piece("ik1", (F.len(s * 0.8), F.len(s * 0.75), F.len(0.9)), F.p(x + 0.1, top - 0.45, z - 0.1), col, seed=502,
              yaw=0.7),
    ], "innerKernel")
    materials.assign(inner, "food-popcorn")

    # The stair: a column of popped pieces on each kernel brush, its crown the brush's top.
    cols = []
    for c, (x, top) in enumerate(KERNELS):
        h = top - TABLE["top"]
        n = max(1, math.ceil(h / 1.3))
        ph = h / n
        for m in range(n):
            w = s * (1.0 - 0.08 * (m % 2))
            yc = TABLE["top"] + ph * m + ph / 2
            cols.append(piece(f"k{c}{m}", (F.len(w), F.len(w * 0.95), F.len(ph + (0.2 if m < n - 1 else 0.0))),
                              F.p(x, yc + (0.1 if m < n - 1 else 0.0), KERNEL["z"]), col, seed=600 + 10 * c + m,
                              yaw=0.4 * m + c))
    stair = mesh.join(cols, "kernelStair")
    materials.assign(stair, "food-popcorn")
    return [obj, inner, stair]


# ---------------------------------------------------------------------------
# Floor: the chip bag, the cup and its spill
# ---------------------------------------------------------------------------


def chip_bag(F, col):
    """A puffed pillow bag lying on its face: superellipse sections along z, crimped seals at the ends."""
    c = CHIP_BAG
    cx = (c["x0"] + c["x1"]) / 2
    a, bh = (c["x1"] - c["x0"]) / 2, c["top"] / 2
    seg = 32
    n_exp = 6.0
    loops = []
    zs = []
    nz = 24
    for k in range(nz + 1):
        zs.append(c["z0"] + (c["z1"] - c["z0"]) * k / nz)
    for k, z in enumerate(zs):
        d = min(z - c["z0"], c["z1"] - z)  # distance to the nearest end
        seal = d < 0.6
        puff = 0.06 if seal else soft.smooth01((d - 0.6) / 1.0)
        hy = max(0.15, bh * puff)
        wx = a * (1.0 - 0.03 * (1 - puff))
        loop = []
        for i in range(seg):
            t = 2 * math.pi * i / seg
            ct, st = math.cos(t), math.sin(t)
            ex = math.copysign(abs(ct) ** (2 / n_exp), ct)
            ey = math.copysign(abs(st) ** (2 / n_exp), st)
            # The crimp: teeth across the seal.
            dz = (0.12 if i % 2 else -0.12) if seal else 0.0
            loop.append(F.p(cx + wx * ex, bh + hy * ey, z + dz))
        loops.append(loop)
    obj = mesh.loft("chipBag", loops, col, cap_start=True, cap_end=True)
    mesh.shade_smooth(obj, 50)
    materials.assign(obj, "plastic-chipbag")
    return obj


def cup(F, col):
    """A tumbler on its side along game x, its mouth (x 62) toward the spill, axis at its radius."""
    c = CUP
    r = c["size"] / 2
    x0, x1 = c["x"] - c["length"] / 2, c["x"] + c["length"] / 2  # mouth, base
    seg = 32
    # (x, radius) along the axis: outer from the base to the mouth lip, inner back to the thick base.
    prof = [(x1, 0.0), (x1, r - 0.25), (x1 - 0.05, r - 0.12), (x1 - 0.3, r - 0.1), (x0 + 0.05, r), (x0, r - 0.06),
            (x0, r - 0.16), (x0 + 0.05, r - 0.2), (x1 - 0.6, r - 0.27), (x1 - 0.55, 0.0)]
    loops = []
    for x, rr in prof:
        loops.append([F.p(x, r + max(rr, 1e-4) * math.cos(2 * math.pi * i / seg),
                          c["z"] + max(rr, 1e-4) * math.sin(2 * math.pi * i / seg)) for i in range(seg)])
    obj = mesh.loft("cup", loops, col)
    mesh.shade_smooth(obj, 40)
    materials.assign(obj, "glass-cup")
    return obj


def spill(F, col):
    s = SPILL
    cx, cz = (s["x0"] + s["x1"]) / 2, (s["z0"] + s["z1"]) / 2
    ax, az = (s["x1"] - s["x0"]) / 2 - 0.4, (s["z1"] - s["z0"]) / 2 - 0.4
    rng = random.Random(119)
    harm = [(k, rng.uniform(0.04, 0.11) / k ** 0.5, rng.uniform(0, 2 * math.pi)) for k in range(2, 7)]
    n = 72
    raw = []
    for i in range(n):
        t = 2 * math.pi * i / n
        rr = 0.86 + sum(amp * math.cos(k * t + ph) for k, amp, ph in harm)
        raw.append((math.cos(t) * rr, math.sin(t) * rr))
    sx = max(abs(p[0]) for p in raw)
    sz = max(abs(p[1]) for p in raw)
    outline = [(cx + ax * p[0] / sx * 0.98, cz + az * p[1] / sz * 0.98) for p in raw]
    pools = [prism(F, "puddle", outline, 0.01, 0.07, col)]
    for i, (dx, dz, r) in enumerate(((-11.0, 10.5, 0.8), (10.4, -10.6, 0.6), (-10.8, -9.9, 0.5))):
        pts = [(cx + dx + r * math.cos(2 * math.pi * k / 12), cz + dz + r * math.sin(2 * math.pi * k / 12))
               for k in range(12)]
        pools.append(prism(F, f"drop{i}", pts, 0.01, 0.07, col))
    obj = mesh.join(pools, "spill")
    mesh.bevel(obj, 0.0006, 1, angle_deg=60)
    materials.assign(obj, "food-soda")
    mesh.shade_smooth(obj, 60)
    return obj


def build(col, group, origin):
    F = Frame(origin)
    parts = table(F, col)
    parts.append(bowl(F, col))
    parts += popcorn(F, col)
    parts.append(chip_bag(F, col))
    parts.append(cup(F, col))
    parts.append(spill(F, col))
    return parts


if __name__ == "__main__":
    prop.run("coffee_table", ("wood-table", "porcelain-bowl", "food-popcorn", "plastic-chipbag", "glass-cup",
                              "food-soda"), build, view=(-0.35, 0.6, -0.7))
