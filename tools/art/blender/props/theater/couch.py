"""The Home Theater couch: the amphitheater (issue #232, P119; DESIGN §7.2, routes R1–R3).

A three-seat leather couch, 2.2 x 0.95 x 0.85 m (88 x 38 x 34 m game), on the ``leather-couch``
brushes of ``src/maps/home-theater.ts``. Every walkable surface sits on its brush (docs/ART.md
section 11):

- ``frame``: the deck at 16 m (the 3 m lip at the front and the trench floors between the seat
  cushions), the back frame behind the back cushions and the bare backrest where the middle back
  cushion was, up to the 34 m back lane; a welt seam round the front rail, a dark plinth, feet.
- ``armLeft``, ``armRight``: the two armrests, their flat tops the 24 m ways down, with a
  recessed scroll panel on the front.
- ``seatLeft``, ``seatRight``: the seat cushions, tops at 22 m, piped round the top edge, 4.5 m
  apart from the slid cushion either side: the trench gaps of the amphitheater steps.
- ``backLeft``, ``backRight``: the back cushions, tops on the 34 m lane, piped.
- ``slidCushion``: the middle back cushion slid forward off the back, lying from the lip (16) up
  to the lane (34) as the 37° ramp of R3; its top face is the ramp brush's plane and it is solid
  under it, as the brush is (a void under it would show from the trenches).
- ``pillow``: the throw pillow on the left cushion, its plump top the 27 m step.
- ``remote``, ``button0``..``button2``: the remote lying in the right trench, its top at 16.8 m,
  the three pads (R2) as raised rubber buttons over the jump pads, each its own node so the
  renderer can light the one that fires.
- ``throwBlanket``: the throw hanging off the couch's front onto the lip, its top the 40° ramp
  brush plane (R1), its sides draped to the carpet.

The issue lists the remote under the coffee table; its brush lies in the couch's trench and is in
the couch's brush group, so it is modelled here. Modelled in game numbers through
``_place.Frame``; the prop origin is the couch's footprint centre on the carpet.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import bmesh  # noqa: E402

from lib import materials, mesh, prop, soft  # noqa: E402
from props._place import Frame  # noqa: E402
from props.kitchen._counters import EDGE, prism, rounded_outline  # noqa: E402

# Game numbers from src/maps/home-theater.ts (COUCH, ARM, LIP, CUSHION, BACK, PILLOW, REMOTE, ...).
COUCH = {"x0": -36.0, "x1": 36.0, "z0": 0.0, "z1": 38.0, "deck": 16.0}
ARM = {"w": 8.0, "top": 24.0}
CUSHION = {"z0": 3.0, "z1": 27.0, "top": 22.0}
SEATS = ((-34.5, -14.5), (-10.0, 10.0), (14.5, 34.5))
BACK_TOP = 34.0
PILLOW = {"x0": -30.0, "x1": -17.0, "z0": 10.0, "z1": 24.0, "top": 27.0}
TRENCH_R_X = (SEATS[1][1] + SEATS[2][0]) / 2
REMOTE = {"x0": TRENCH_R_X - 1.2, "x1": TRENCH_R_X + 1.2, "z0": 8.0, "z1": 18.0, "top": COUCH["deck"] + 0.8}
BUTTON_Z = (9.0, 13.0, 17.0)
BLANKET = {"x0": 20.0, "x1": 34.0, "angle": math.radians(40)}
BLANKET_RUN = COUCH["deck"] / math.tan(BLANKET["angle"])
BLANKET_FOOT_Z = COUCH["z0"] - BLANKET_RUN

#: The back frame behind the back cushions (game z); the cushions fill z 27..33.
BACK_FRAME_Z = 33.0
#: Feet height (1 cm real): the cabinet floats on them, the brushes are solid to the carpet.
FOOT = 0.4


def ramp_y(z: float) -> float:
    """The slid cushion's top at world z: 16 at the lip's back edge, 34 at the back."""
    s = min(max(z - CUSHION["z0"], 0.0), CUSHION["z1"] - CUSHION["z0"])
    return COUCH["deck"] + (BACK_TOP - COUCH["deck"]) * s / (CUSHION["z1"] - CUSHION["z0"])


def blanket_y(z: float) -> float:
    s = min(max(z - BLANKET_FOOT_Z, 0.0), BLANKET_RUN)
    return COUCH["deck"] * s / BLANKET_RUN


def piping(F, name, x0, z0, x1, z1, y, r, col, corner=1.2):
    """A piped welt round a cushion's top edge, its centre ``y`` and game radius ``r``."""
    pts = [F.p(x, y, z) for x, z in rounded_outline(x0, z0, x1, z1, corner, 4)]
    rr = F.len(r)
    prof = [(rr * math.cos(a), rr * math.sin(a)) for a in (i * math.pi / 3 for i in range(6))]
    return mesh.sweep(name, pts, prof, col, closed=True)


def cushion(F, name, x0, x1, z0, z1, y0, y1, col, material="leather-cushion", corner=1.2):
    """A box cushion with a flat top at ``y1`` to its edges and piping 0.3 m under it."""
    body = prism(F, name + "_body", rounded_outline(x0, z0, x1, z1, corner, 4), y0, y1, col, bevel=EDGE)
    mesh.shade_smooth(body, 40)
    pipe = piping(F, name + "_pipe", x0, z0, x1, z1, y1 - 0.32, 0.14, col, corner)
    obj = mesh.join([body, pipe], name)
    materials.assign(obj, material)
    return obj


# ---------------------------------------------------------------------------
# Frame and arms
# ---------------------------------------------------------------------------


def frame(F, col):
    c = COUCH
    pieces = []
    # The deck: lip, trench floors and the platform under the cushions, to the back frame.
    deck = F.box("deck", (c["x0"], FOOT + 0.6, c["z0"]), (c["x1"], c["deck"], BACK_FRAME_Z), col)
    # A welt seam round the front rail (inset before the bevel: a bevelled face's corner patches
    # would be inset with it and pushed out of the brush).
    mesh.inset(deck, lambda ctr, n: n.y > 0.9, F.len(0.5), -F.len(0.12))
    mesh.bevel(deck, EDGE, 2)
    pieces.append(deck)
    # The back frame from the plinth to the lane, the full width between the arms.
    pieces.append(F.box("backFrame", (c["x0"], FOOT + 0.6, BACK_FRAME_Z), (c["x1"], BACK_TOP, c["z1"]), col,
                        radius=EDGE, segments=2))
    # The bare backrest where the middle back cushion was: the lane's top over the slid cushion's end.
    lo, hi = SEATS[1]
    pieces.append(F.box("backrest", (lo, c["deck"] - 0.1, CUSHION["z1"]), (hi, BACK_TOP, BACK_FRAME_Z + 0.1), col,
                        radius=EDGE, segments=2))
    body = mesh.join(pieces, "frame")
    materials.assign(body, "leather-couch")
    mesh.shade_smooth(body, 40)

    # A dark plinth set 0.3 m in under the leather, and six feet.
    x0, x1 = c["x0"] - ARM["w"] + 0.3, c["x1"] + ARM["w"] - 0.3
    plinth = F.box("plinth", (x0, FOOT, c["z0"] + 0.3), (x1, FOOT + 0.6, c["z1"] - 0.3), col)
    feet = [plinth]
    for i, (x, z) in enumerate(((x0 + 1.5, 1.8), (x1 - 1.5, 1.8), (x0 + 1.5, 36.2), (x1 - 1.5, 36.2),
                                (0.0, 1.8), (0.0, 36.2))):
        feet.append(F.cyl(f"foot{i}", (x, 0.0, z), 0.9, FOOT, col, segments=12, radius_top=1.0))
    base = mesh.join(feet, "plinth")
    materials.assign(base, "wood-couchleg")
    return [body, base]


def arm(F, name, side, col):
    c = COUCH
    x0, x1 = (c["x0"] - ARM["w"], c["x0"]) if side < 0 else (c["x1"], c["x1"] + ARM["w"])
    a = F.box(name, (x0, FOOT + 0.6, c["z0"]), (x1, ARM["top"], c["z1"]), col)
    # The scroll panel: a recessed panel on the arm's front face.
    mesh.inset(a, lambda ctr, n: n.y > 0.9, F.len(0.9), -F.len(0.15))
    # A welt line on the outer face, under the top.
    out = -1 if side < 0 else 1
    mesh.inset(a, lambda ctr, n: n.x * out > 0.9, F.len(1.0), -F.len(0.08))
    mesh.bevel(a, EDGE, 2)
    materials.assign(a, "leather-couch")
    mesh.shade_smooth(a, 40)
    return a


# ---------------------------------------------------------------------------
# Cushions
# ---------------------------------------------------------------------------


def seats(F, col):
    out = []
    for name, (x0, x1) in (("seatLeft", SEATS[0]), ("seatRight", SEATS[2])):
        out.append(cushion(F, name, x0, x1, CUSHION["z0"], CUSHION["z1"], COUCH["deck"], CUSHION["top"], col))
    # Back cushions: from the arms to the trench centre on each side, the slid cushion's place bare.
    for name, (x0, x1) in (("backLeft", (COUCH["x0"], SEATS[1][0])), ("backRight", (SEATS[1][1], COUCH["x1"]))):
        out.append(cushion(F, name, x0 + 0.05, x1 - 0.05, CUSHION["z1"], BACK_FRAME_Z, COUCH["deck"], BACK_TOP, col,
                           corner=1.0))
    return out


def slid_cushion(F, col):
    """The middle back cushion as a solid wedge whose top is the ramp plane, piped along its sides."""
    x0, x1 = SEATS[1]
    z0, z1 = CUSHION["z0"], CUSHION["z1"]
    y0 = COUCH["deck"]
    # Profile in (z, y) at each end; a small flat at the foot so the bevel has a face to round.
    prof = [(z0, y0), (z1, y0), (z1, BACK_TOP), (z0 + 0.15, ramp_y(z0 + 0.15)), (z0 + 0.05, y0 + 0.05)]
    bm = bmesh.new()
    left = [bm.verts.new(F.p(x0, y, z)) for z, y in prof]
    right = [bm.verts.new(F.p(x1, y, z)) for z, y in prof]
    n = len(prof)
    bm.faces.new(left)
    bm.faces.new(right)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((left[i], left[j], right[j], right[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = mesh.from_bmesh("slid_body", bm, col)
    mesh.bevel(body, EDGE, 2)
    mesh.shade_smooth(body, 40)
    # Piping along both sides of the top face, its crown 0.18 m under the plane.
    pipes = []
    rr = F.len(0.14)
    prof2 = [(rr * math.cos(a), rr * math.sin(a)) for a in (i * math.pi / 3 for i in range(6))]
    for i, x in enumerate((x0 + 0.05, x1 - 0.05)):
        path = [F.p(x, ramp_y(z) - 0.32, z) for z in (z0 + 0.6, z1 - 0.1)]
        pipes.append(mesh.sweep(f"slid_pipe{i}", path, prof2, col, up=(1.0, 0.0, 0.0)))
    # A tuft seam across the top, sunk under the plane.
    obj = mesh.join([body, *pipes], "slidCushion")
    materials.assign(obj, "leather-cushion")
    return obj


def pillow(F, col):
    """A plump throw pillow: bulging sides, a flat crown on the 27 m step."""
    p = PILLOW
    cx, cz = (p["x0"] + p["x1"]) / 2, (p["z0"] + p["z1"]) / 2
    hx, hz = (p["x1"] - p["x0"]) / 2, (p["z1"] - p["z0"]) / 2
    y0, y1 = CUSHION["top"], p["top"]
    # (inset, height) bottom up: tucked under, the seam bulge at the full footprint, a rounded crown.
    rings = [(1.6, 0.0), (0.5, 0.35), (0.05, 1.4), (0.0, 2.4), (0.15, 3.6), (0.6, 4.4), (1.3, 4.85), (2.2, 5.0)]
    seg = 40
    loops = []
    for inset, h in rings:
        rx, rz = hx - inset, hz - inset
        loop = []
        for i in range(seg):
            t = 2 * math.pi * i / seg
            # A squircle: the corners of a throw pillow, pinched slightly at the middle of each side.
            c, s = math.cos(t), math.sin(t)
            k = 0.28
            ex = math.copysign(abs(c) ** k, c)
            ez = math.copysign(abs(s) ** k, s)
            pinch = 1.0 - 0.04 * (1 - abs(math.cos(2 * t)))
            loop.append(F.p(cx + rx * ex * pinch, y0 + h * (y1 - y0) / 5.0, cz + rz * ez * pinch))
        loops.append(loop)
    obj = mesh.loft("pillow", loops, col, cap_start=True, cap_end=True)
    mesh.shade_smooth(obj, 70)
    materials.assign(obj, "fabric-pillow")
    return obj


# ---------------------------------------------------------------------------
# The remote and the throw blanket
# ---------------------------------------------------------------------------


def remote(F, col):
    r = REMOTE
    body = F.box("remote", (r["x0"] + 0.02, COUCH["deck"], r["z0"] + 0.02), (r["x1"] - 0.02, r["top"], r["z1"] - 0.02),
                 col, radius=0.003, segments=3)
    materials.assign(body, "plastic-remote")
    # The IR window at the far end (toward the screen) and four rows of small keys between the pads.
    keys = []
    for k, z in enumerate((10.8, 11.2, 14.8, 15.2)):
        for j, dx in enumerate((-0.55, 0.0, 0.55)):
            keys.append(F.cyl(f"key{k}{j}", (TRENCH_R_X + dx, r["top"] - 0.02, z), 0.17, 0.1, col, segments=8))
    small = mesh.join(keys, "keys")
    materials.assign(small, "rubber-button")
    ir = F.box("ir", (r["x0"] + 0.3, COUCH["deck"] + 0.15, r["z0"] - 0.03),
               (r["x1"] - 0.3, r["top"] - 0.15, r["z0"] + 0.02), col)
    materials.assign(ir, "glass-irwindow")
    deco = mesh.join([body, small, ir], "remote")
    buttons = []
    for k, z in enumerate(BUTTON_Z):
        b = F.cyl(f"button{k}", (TRENCH_R_X, r["top"] - 0.04, z), 0.5, 0.16, col, segments=20, radius_top=0.42)
        mesh.bevel(b, F.len(0.05), 2)
        mesh.shade_smooth(b, 50)
        materials.assign(b, "rubber-pad")
        buttons.append(b)
    return [deco, *buttons]


def throw_blanket(F, col):
    """The throw: a sheet on the 40° ramp plane from the carpet to the lip, tucked over the lip,
    its sides hanging to the carpet so the solid wedge under it reads as cloth over a fold."""
    b = BLANKET
    nu, nv = 15, 22
    lip_z = COUCH["z0"] + 2.6
    wav = soft.Waves(0.12, (2.0, 6.0), 5, seed=119)

    def top_y(x, z):
        base = blanket_y(z) if z <= COUCH["z0"] else COUCH["deck"]
        lift = 0.06 if z > COUCH["z0"] else 0.0  # lying on the lip: its thickness over the deck
        return base + lift - abs(wav(x, z))

    # The top: rows across x, from the foot up the slope and over the lip.
    zs = [BLANKET_FOOT_Z + (COUCH["z0"] - BLANKET_FOOT_Z) * j / (nv - 4) for j in range(nv - 3)]
    zs += [COUCH["z0"] + (lip_z - COUCH["z0"]) * k / 3 for k in range(1, 4)]
    xs = [b["x0"] + 0.05 + (b["x1"] - b["x0"] - 0.1) * i / nu for i in range(nu + 1)]
    rows = [[F.p(x, max(top_y(x, z), 0.02), z) for x in xs] for z in zs]
    top = soft.sheet("blanket_top", rows, col, flip=True)
    mesh.solidify(top, F.len(0.08), offset=-1.0)

    # The sides: from the top edge down to the carpet, folds rippling inward.
    sides = []
    for s, x in enumerate((b["x0"] + 0.05, b["x1"] - 0.05)):
        inward = 1 if s == 0 else -1
        srows = []
        for z in zs[:-3]:
            yt = max(top_y(x, z), 0.02)
            col_pts = []
            for k in range(6):
                y = yt * (1 - k / 5)
                fold = 0.25 * abs(math.sin(z * 0.9 + k * 0.6)) * (k / 5)
                col_pts.append(F.p(x + inward * fold, y, z))
            srows.append(col_pts)
        sh = soft.sheet(f"blanket_side{s}", srows, col, flip=(s == 1))
        mesh.solidify(sh, F.len(0.08), offset=-1.0)
        sides.append(sh)

    # A hem along the foot and the fringe of tassels on the carpet.
    hem = F.tube("hem", [(xs[0], 0.12, BLANKET_FOOT_Z + 0.15), (xs[-1], 0.12, BLANKET_FOOT_Z + 0.15)], 0.12, col,
                 sides=6, resolution=2, smooth=False)
    fringe = []
    for i in range(14):
        x = b["x0"] + 0.5 + i * (b["x1"] - b["x0"] - 1.0) / 13
        fringe.append(F.tube(f"tassel{i}", [(x, 0.1, BLANKET_FOOT_Z + 0.2), (x + 0.1, 0.06, BLANKET_FOOT_Z + 0.05)],
                             0.07, col, sides=4, resolution=1, smooth=False))
    obj = mesh.join([top, *sides, hem, *fringe], "throwBlanket")
    materials.assign(obj, "fabric-throw")
    mesh.shade_smooth(obj, 60)
    return obj


def build(col, group, origin):
    F = Frame(origin)
    parts = frame(F, col)
    parts += [arm(F, "armLeft", -1, col), arm(F, "armRight", 1, col)]
    parts += seats(F, col)
    parts.append(slid_cushion(F, col))
    parts.append(pillow(F, col))
    parts += remote(F, col)
    parts.append(throw_blanket(F, col))
    return parts


if __name__ == "__main__":
    prop.run("couch", ("leather-couch", "leather-cushion", "fabric-pillow", "plastic-remote", "fabric-throw"), build,
             # The bench's fleece blanket is fabric-throw too; it stays a brush (not this batch).
             where=lambda b: b.material != "fabric-throw" or b.position[2] > -30, view=(-0.45, 0.6, -0.65))
