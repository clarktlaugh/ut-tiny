"""Small fixtures on the laundry floor, walls and machine tops (issue #141).

- The floor drain under the room's center (``steel-drain``): a raised 15 cm grate,
  7.5 mm proud of the floor (0.3 m game), slotted over a dark well.
- The closed door and its frame on the right wall (``wood-door``): a six-panel door
  in the brush's slab, casing trim around it, lever handle and hinges.
- The three clothespin jump pads on the floor (route R1, R7): a wooden clothespin
  sprung open on a little base board, its raised prong the 1 m pad top, pointing
  where the pad throws you.
- The two detergent-cap trampolines on the machine tops (routes R4, R5): a measuring
  cap with a rubber skin stretched over its rim at the pad top; the shelf pad in the
  dryer's back-right corner is the narrow oval bleach cap.

Pads are sensors in the sim (``MapDef.jumpPads``), so each model fills its pad box:
the footprint and the top match it. The prop origin is the drain's footprint center
on the floor, the room's origin. Modelled in game numbers through ``_place.Frame``.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Matrix, Vector  # noqa: E402

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402

DRAIN = {"r": 3.0, "h": 0.3}
DOOR = {"x0": 59.5, "x1": 60, "y1": 84, "z0": 10, "z1": 46}
#: Clothespin pads: feet position and the direction (+-1 along z) they throw you.
PINS = {"padWasher": ((11, 0, -8), -1), "padDryer": ((38, 0, -8), -1), "padSink": ((-42, 0, 24), 1)}
#: Cap trampolines: feet position and (x, z) footprint.
CAPS = {"capClothesline": ((20, 34, -22), (3.0, 3.0)), "capShelf": ((59.2, 34, -42.5), (1.6, 3.0))}
PAD_H = 1.0


def drain(F, col):
    """Round grate: a rim ring, slats clipped to the opening, a dark well under them."""
    r, h = DRAIN["r"], DRAIN["h"]
    rim = F.cyl("drain", (0, 0, 0), r, h, col, segments=48)
    hole = F.cyl("hole", (0, -0.1, 0), r - 0.5, h + 0.2, col, segments=48)
    mesh.boolean(rim, hole)
    mesh.bevel(rim, 0.002, 2, angle_deg=40)
    slats = []
    z = -r
    while z < r:
        slats.append(F.box("slat", (-r, 0.08, z), (r, h, z + 0.24), col))
        z += 0.5
    bars = mesh.join(slats, "bars")
    disc = F.cyl("clip", (0, 0, 0), r - 0.45, h + 0.1, col, segments=48)
    mesh.boolean(bars, disc, operation="INTERSECT")
    grate = mesh.join([rim, bars], "drain")
    materials.assign(grate, "steel-drain")
    mesh.shade_smooth(grate, 40)
    well = F.cyl("drainWell", (0, 0, 0), r - 0.45, 0.04, col, segments=32)
    materials.assign(well, "metal-drain")
    return [grate, well]


def door(F, col):
    """Six-panel door in the brush slab, casing around it, lever and hinges on the room side."""
    d = DOOR
    slab = F.box("door", (d["x0"], 0.15, d["z0"] + 0.15), (d["x1"], d["y1"] - 0.15, d["z1"] - 0.15), col, radius=0.002)
    cols = [(d["z0"] + 4.5, (d["z0"] + d["z1"]) / 2 - 1.5), ((d["z0"] + d["z1"]) / 2 + 1.5, d["z1"] - 4.5)]
    rows = [(8.5, 33.0), (39.0, 58.0), (62.0, 79.5)]
    for z0, z1 in cols:
        for y0, y1 in rows:
            cut = F.box("panel", (d["x0"] - 0.5, y0, z0), (d["x0"] + 0.12, y1, z1), col, radius=0.003, segments=2)
            mesh.boolean(slab, cut)
    materials.assign(slab, "wood-door")
    mesh.shade_smooth(slab, 30)

    casing = []
    w, t = 2.8, 0.7
    casing.append(F.box("left", (d["x1"] - t, 0, d["z0"] - w), (d["x1"], d["y1"] + w, d["z0"]), col, radius=0.002))
    casing.append(F.box("right", (d["x1"] - t, 0, d["z1"]), (d["x1"], d["y1"] + w, d["z1"] + w), col, radius=0.002))
    casing.append(F.box("head", (d["x1"] - t, d["y1"], d["z0"] - w), (d["x1"], d["y1"] + w, d["z1"] + w), col, radius=0.002))
    casing = mesh.join(casing, "doorCasing")
    materials.assign(casing, "wood-trim")

    hy, hz = 38.0, d["z1"] - 3.5
    rose = mesh.cylinder("rose", F.len(1.1), F.len(0.3), tuple(F.p(d["x0"] - 0.15, hy, hz)), col, segments=24, axis="X")
    neck = mesh.cylinder("neck", F.len(0.35), F.len(1.6), tuple(F.p(d["x0"] - 1.0, hy, hz)), col, segments=12, axis="X")
    lever = F.tube("lever", [(d["x0"] - 1.7, hy, hz), (d["x0"] - 1.9, hy - 0.1, hz - 1.5), (d["x0"] - 2.0, hy - 0.3, hz - 4.2)],
                   0.32, col, sides=10)
    latch = F.box("strike", (d["x1"] - 0.75, hy - 1.4, d["z1"] - 0.05), (d["x1"] - 0.65, hy + 1.4, d["z1"] + 0.6), col)
    knob = mesh.join([rose, neck, lever, latch], "doorHandle")
    materials.assign(knob, "chrome-knob")
    mesh.shade_smooth(knob, 40)

    knuckles = [F.cyl("knuckle", (d["x0"] - 0.2, y, d["z0"] + 0.15), 0.3, 3.5, col, segments=12) for y in (8, 42, 76)]
    leaves = [F.box("leaf", (d["x0"] - 0.05, y + 0.1, d["z0"] - 1.3), (d["x0"], y + 3.4, d["z0"] + 1.3), col) for y in (8, 42, 76)]
    hinges = mesh.join(knuckles + leaves, "doorHinges")
    materials.assign(hinges, "metal-hinge")
    return [slab, casing, knob, hinges]


def slab(name, a, b, width, thick, col):
    """A straight bar between Blender points ``a`` and ``b`` (its top face along a-b)."""
    axis = (b - a).normalized()
    side = Vector((1, 0, 0))
    up = axis.cross(side).normalized()
    if up.z < 0:
        up = -up
    loops = []
    for p in (a, b):
        loops.append([p + side * width / 2, p - side * width / 2, p - side * width / 2 - up * thick, p + side * width / 2 - up * thick])
    obj = mesh.loft(name, loops, col, cap_start=True, cap_end=True)
    mesh.bevel(obj, 0.0008, 1)
    return obj


def clothespin_pad(F, col, name, feet, sign):
    """Base board, the lower prong on it, the upper prong sprung open to the pad top, the spring."""
    x, y, z = feet
    base = F.box("base", (x - 1.5, y, z - 1.5), (x + 1.5, y + 0.25, z + 1.5), col, radius=0.003)
    for ox in (-1.05, 1.05):  # four screw heads
        for oz in (-1.05, 1.05):
            base = mesh.join([base, F.cyl("screw", (x + ox, y + 0.25, z + oz), 0.15, 0.04, col, segments=8)], "base")
    materials.assign(base, "wood-pad")
    hinge, tip = z - sign * 1.2, z + sign * 1.45
    lower = slab("lower", F.p(x, y + 0.55, hinge - sign * 0.2), F.p(x, y + 0.55, tip), F.len(0.9), F.len(0.3), col)
    upper = slab("upper", F.p(x, y + 0.62, hinge - sign * 0.2), F.p(x, y + PAD_H, tip), F.len(0.9), F.len(0.3), col)
    grip = F.box("grip", (x - 0.45, y + 0.25, hinge - 0.35), (x + 0.45, y + 0.55, hinge + 0.35), col)
    wood = mesh.join([lower, upper, grip], "pin")
    materials.assign(wood, "wood-clothespin")
    coil_pts = []
    for k in range(5 * 12 + 1):
        a = 2 * math.pi * k / 12
        coil_pts.append((x - 0.5 + 1.0 * k / 60, y + 0.62 + 0.2 * math.sin(a), hinge + sign * 0.55 + 0.2 * math.cos(a)))
    coil = F.tube("coil", coil_pts, 0.05, col, sides=6, resolution=2, smooth=False)
    materials.assign(coil, "metal-spring")
    obj = mesh.join([base, wood, coil], name)
    mesh.shade_smooth(obj, 40)
    return obj


def cap_trampoline(F, col, name, feet, footprint):
    """Measuring cap, rim at the pad top, a rubber skin across it, sized to the pad footprint."""
    x, y, z = feet
    rx, rz = footprint[0] / 2, footprint[1] / 2
    r = rz
    cup = mesh.cylinder("cup", F.len(r - 0.15), F.len(PAD_H - 0.12), tuple(F.p(x, y + (PAD_H - 0.12) / 2, z)), col,
                        segments=40, radius_top=F.len(r))
    inner = mesh.cylinder("cup_in", F.len(r - 0.35), F.len(PAD_H), tuple(F.p(x, y + 0.2 + PAD_H / 2, z)), col,
                          segments=40, radius_top=F.len(r - 0.2))
    mesh.boolean(cup, inner)
    lip = mesh.cylinder("lip", F.len(r), F.len(0.12), tuple(F.p(x, y + PAD_H - 0.06, z)), col, segments=40)
    lip_in = mesh.cylinder("lip_in", F.len(r - 0.22), F.len(0.4), tuple(F.p(x, y + PAD_H - 0.06, z)), col, segments=40)
    mesh.boolean(lip, lip_in)
    ribs = []
    for k in range(3):  # the measuring lines, raised a hair on the outside
        yy = y + 0.3 + 0.18 * k
        rr = (r - 0.15) + 0.15 * (yy - y) / (PAD_H - 0.12) + 0.03
        ring = mesh.cylinder("line", F.len(rr), F.len(0.04), tuple(F.p(x, yy, z)), col, segments=40)
        ring_in = mesh.cylinder("line_in", F.len(rr - 0.06), F.len(0.1), tuple(F.p(x, yy, z)), col, segments=40)
        mesh.boolean(ring, ring_in)
        ribs.append(ring)
    shell = mesh.join([cup, lip, *ribs], "cup")
    materials.assign(shell, "plastic-cap")
    skin = mesh.cylinder("skin", F.len(r - 0.2), F.len(0.06), tuple(F.p(x, y + PAD_H - 0.05, z)), col, segments=40)
    materials.assign(skin, "rubber-trampoline")
    obj = mesh.join([shell, skin], name)
    if rx < rz:  # the oval cap: squeeze across x about its own axis
        c = F.p(x, y, z)
        mesh.transform(obj, Matrix.Translation(c) @ Matrix.Diagonal((rx / rz, 1, 1, 1)) @ Matrix.Translation(-c))
    mesh.shade_smooth(obj, 40)
    return obj


def build(col, group, origin):
    F = Frame(origin)
    parts = drain(F, col) + door(F, col)
    parts += [clothespin_pad(F, col, n, feet, sign) for n, (feet, sign) in PINS.items()]
    parts += [cap_trampoline(F, col, n, feet, fp) for n, (feet, fp) in CAPS.items()]
    return parts


if __name__ == "__main__":
    prop.run("floor_fixtures", ("steel-drain", "wood-door"), build, anchor=("steel-drain",))
