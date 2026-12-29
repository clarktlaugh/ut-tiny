"""The desk along the right wall and what stands on it (issue #216, DESIGN §7.5, routes R6-R10).

- ``deskTop``, ``deskPanels``, ``deskBack``: a flat-pack laminate desk, 1.2 x 0.6 x 0.75 m
  (48 x 24 x 30 m game). The top is the walkable 30 m plateau; two side panels carry it,
  so the space under it is the 28 m cave the brushes leave open. A thin modesty panel at
  the wall (0.2 m game) is the only render-only addition.
- ``laptopBase``, ``laptopKeys``, ``laptopLid``, ``laptopScreen``: the laptop at the back
  of the desk. The ``emissive-screen`` brush is a 42° ramp rising toward the wall, so the
  lid is leaned far back with its hinge at the ramp's low edge and the screen face up:
  the screen is the walkable slope (its own node in an ``emissive-*`` slot, for the
  renderer's glow) and its top edge, 37 m up, is where the translocator throw (R10) and
  the jump to the bookshelf (R7) start. The keyboard deck is the 0.4 m base brush.
- ``pencilCup``, ``pencils``: the cup is open at the top, its rim at the brush top (35 m,
  a nav drop starts there); the pencils inside stick out above it, render-only.
- ``lampBase``, ``lampArm``, ``lampLinks``, ``lampHead``: a chunky kids' balanced-arm lamp.
  The base disc (1 m) is the hop up; the upper arm's top face is the brush's 29° plane
  from the base to the back wall, 2 m wide, so the walk up to 46.9 m (R8) is on metal;
  under it the lower arm, the links and the springs fill the wedge the brush makes solid.
  The shade hangs under the arm's end by the wall, inside the arm's width (the
  bookshelf's side panel is right beside it).
- ``movingBox``: the box of outgrown toys in the corner behind the desk, flaps closed and
  taped flush with the desk top (30 m).

Every walkable top sits on its brush within 0.2 m game (docs/ART.md section 11). Modelled
in game numbers through ``_place.Frame``; the prop origin is the desk's footprint center
on the floor.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Matrix, Vector  # noqa: E402

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402

EDGE = 0.004  # walkable edges, real meters (docs/ART.md section 11, rule 1)
DESK = {"x0": 46.0, "x1": 70.0, "z0": -47.0, "z1": 1.0, "top": 30.0, "thick": 2.0, "panel": 2.0}
LAPTOP = {"x0": 48.0, "x1": 62.0, "z0": -46.0, "z1": -36.0, "base": 0.4, "angle": math.radians(42), "len": 10.0}
CUP = {"x": 50.0, "z": -22.0, "r": 2.5, "h": 5.0, "wall": 0.3}
LAMP = {"x": 65.0, "z": -30.0, "r": 3.0, "h": 1.0, "w": 2.0, "z_start": -31.0, "z_end": -60.0, "y_end": 46.9}
BOX = {"x0": 64.0, "x1": 70.0, "z0": -60.0, "z1": -47.0, "top": 30.0}

BASE_TOP = DESK["top"] + LAPTOP["base"]
RUN = LAPTOP["len"] * math.cos(LAPTOP["angle"])
RISE = LAPTOP["len"] * math.sin(LAPTOP["angle"])
HINGE_X = LAPTOP["x1"] - RUN  # the ramp's low edge
ARM_Y0 = DESK["top"] + LAMP["h"]


def screen_y(x: float) -> float:
    """The ramp plane over the laptop at world x (the map's ``laptopY``)."""
    s = min(max(x - HINGE_X, 0.0), RUN)
    return BASE_TOP + RISE * s / RUN


def arm_y(z: float) -> float:
    """The lamp arm's plane at world z (the map's ``lampArmY``)."""
    run = LAMP["z_start"] - LAMP["z_end"]
    s = min(max(LAMP["z_start"] - z, 0.0), run)
    return ARM_Y0 + (LAMP["y_end"] - ARM_Y0) * s / run


def desk(F, col):
    d = DESK
    top = F.box("deskTop", (d["x0"], d["top"] - d["thick"], d["z0"]), (d["x1"], d["top"], d["z1"]), col, radius=EDGE)
    materials.assign(top, "laminate-desk")
    materials.assign_where(top, "laminate-edge", lambda c, n: abs(n.z) < 0.5)
    panels = []
    for z0, z1 in ((d["z0"], d["z0"] + d["panel"]), (d["z1"] - d["panel"], d["z1"])):
        p = F.box("panel", (d["x0"], 0.3, z0), (d["x1"], d["top"] - d["thick"], z1), col, radius=0.003)
        materials.assign(p, "laminate-desk")
        materials.assign_where(p, "laminate-edge", lambda c, n: abs(n.x) > 0.5 or n.z < -0.5)
        panels.append(p)
        for x in (d["x0"] + 1.2, d["x1"] - 1.2):
            g = F.box("glide", (x - 0.8, 0.0, z0 + 0.2), (x + 0.8, 0.3, z1 - 0.2), col, radius=0.001, segments=2)
            materials.assign(g, "plastic-glide")
            panels.append(g)
        # Cam-lock caps and shelf-pin holes on the cave side: flat discs a hair proud.
        inner_z = z1 if z0 == d["z0"] else z0
        sign = 1 if z0 == d["z0"] else -1
        for x, y in ((d["x0"] + 2, 26.5), (d["x1"] - 2, 26.5), (d["x0"] + 2, 2.0), (d["x1"] - 2, 2.0)):
            cap = mesh.cylinder("cam", F.len(0.45), F.len(0.06), tuple(F.p(x, y, inner_z + sign * 0.03)), col,
                                segments=12, axis="Y")
            materials.assign(cap, "plastic-cap")
            panels.append(cap)
    panels = mesh.join(panels, "deskPanels")
    back = F.box("deskBack", (d["x1"] - 0.2, 10.0, d["z0"] + d["panel"]), (d["x1"], d["top"] - d["thick"], d["z1"] - d["panel"]),
                 col)
    materials.assign(back, "laminate-desk")
    return [top, panels, back]


def slope_slab(name, F, col, p0, p1, z0, z1, thick):
    """A slab whose top face runs from game (x, y) ``p0`` to ``p1``, across z0..z1, ``thick``
    under it (square to the slope); the ends are cut vertical so the slab keeps to the
    ramp's footprint."""
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    drop = thick * math.hypot(dx, dy) / dx  # vertical depth of a slab ``thick`` square to the slope
    loops = []
    for x, y in (p0, p1):
        loops.append([F.p(x, y, z0), F.p(x, y, z1), F.p(x, y - drop, z1), F.p(x, y - drop, z0)])
    return mesh.loft(name, loops, col, cap_start=True, cap_end=True)


def laptop(F, col):
    lp = LAPTOP
    base = F.box("laptopBase", (lp["x0"], DESK["top"], lp["z0"]), (lp["x1"], BASE_TOP, lp["z1"]), col, radius=0.002)
    materials.assign(base, "plastic-laptop")
    pad = F.box("touchpad", (lp["x0"] + 0.7, BASE_TOP - 0.01, -43.2), (lp["x0"] + 2.7, BASE_TOP + 0.01, -38.8), col)
    materials.assign(pad, "glass-touchpad")
    base = mesh.join([base, pad], "laptopBase")

    keys = []
    rows, cols = 6, 14
    kx0, kx1 = lp["x0"] + 3.2, HINGE_X - 0.5
    kz0, kz1 = lp["z0"] + 0.6, lp["z1"] - 0.6
    px, pz = (kx1 - kx0) / rows, (kz1 - kz0) / cols
    for i in range(rows):
        for j in range(cols):
            if i == 0 and 4 <= j < 10:
                continue  # the space bar takes these
            x, z = kx0 + i * px, kz0 + j * pz
            keys.append(F.box("key", (x + 0.06, BASE_TOP, z + 0.06), (x + px - 0.06, BASE_TOP + 0.05, z + pz - 0.06), col))
    keys.append(F.box("space", (kx0 + 0.06, BASE_TOP, kz0 + 4 * pz + 0.06), (kx0 + px - 0.06, BASE_TOP + 0.05, kz0 + 10 * pz - 0.06),
                      col))
    keys = mesh.join(keys, "laptopKeys")
    materials.assign(keys, "plastic-key")

    t = 0.3
    lid = slope_slab("laptopLid", F, col, (HINGE_X, BASE_TOP), (lp["x1"], BASE_TOP + RISE), lp["z0"], lp["z1"], t)
    materials.assign(lid, "plastic-laptop")
    hinge = mesh.cylinder("hinge", F.len(0.22), F.len(lp["z1"] - lp["z0"] - 2.0),
                          tuple(F.p(HINGE_X, BASE_TOP - 0.04, (lp["z0"] + lp["z1"]) / 2)), col, segments=16, axis="Y")
    materials.assign(hinge, "plastic-hinge")
    lid = mesh.join([lid, hinge], "laptopLid")

    # The screen: a panel inset from the lid edges by the bezel, a hair above the lid face.
    a = lp["angle"]
    ux, uy = math.cos(a), math.sin(a)
    nx, ny = -uy, ux
    lift, bezel = 0.02, 0.45
    pts = []
    for s, z in ((bezel, lp["z0"] + bezel), (bezel, lp["z1"] - bezel), (lp["len"] - bezel, lp["z1"] - bezel),
                 (lp["len"] - bezel, lp["z0"] + bezel)):
        x = HINGE_X + ux * s + nx * lift
        y = BASE_TOP + uy * s + ny * lift
        pts.append(tuple(F.p(x, y, z)))
    screen = mesh.polygon("laptopScreen", pts, col)
    if screen.data.polygons[0].normal.z < 0:
        screen.data.flip_normals()
    materials.assign(screen, "emissive-screen")
    return [base, keys, lid, screen]


def cup(F, col):
    c = CUP
    body = F.cyl("pencilCup", (c["x"], DESK["top"], c["z"]), c["r"], c["h"], col, segments=40)
    hole = F.cyl("hole", (c["x"], DESK["top"] + 0.4, c["z"]), c["r"] - c["wall"], c["h"], col, segments=40)
    mesh.boolean(body, hole)
    mesh.bevel(body, 0.0015, 2, angle_deg=40)
    materials.assign(body, "plastic-cup")
    pencils = []
    # (lean toward, lean degrees, length, spin): erasers up, leaning on the rim.
    for ang, lean, length in ((0.3, 13, 8.2), (1.6, 10, 7.8), (2.9, 15, 8.4), (4.1, 9, 7.6), (5.3, 12, 8.0)):
        foot = Vector((c["x"] + 1.1 * math.cos(ang + 3.1), DESK["top"] + 0.45, c["z"] + 1.1 * math.sin(ang + 3.1)))
        d = Vector((math.sin(math.radians(lean)) * math.cos(ang), math.cos(math.radians(lean)),
                    math.sin(math.radians(lean)) * math.sin(ang)))
        bodylen = length - 0.9
        p0 = F.p(*foot)
        p1 = F.p(*(foot + d * bodylen))
        axis = (p1 - p0).normalized()
        rot = axis.to_track_quat("Z", "Y").to_matrix().to_4x4()
        r = F.len(0.28)
        shaft = mesh.cylinder("shaft", r, F.len(bodylen - 0.6), (0, 0, 0), col, segments=6)
        mesh.transform(shaft, rot)
        mesh.transform(shaft, Matrix.Translation((p0 + p1) / 2 - axis * F.len(0.3)))
        materials.assign(shaft, "wood-pencil")
        ferrule = mesh.cylinder("ferrule", r * 1.05, F.len(0.3), (0, 0, 0), col, segments=12)
        mesh.transform(ferrule, rot)
        mesh.transform(ferrule, Matrix.Translation(p1 - axis * F.len(0.45)))
        materials.assign(ferrule, "metal-ferrule")
        eraser = mesh.cylinder("eraser", r, F.len(0.3), (0, 0, 0), col, segments=12)
        mesh.transform(eraser, rot)
        mesh.transform(eraser, Matrix.Translation(p1 - axis * F.len(0.15)))
        materials.assign(eraser, "rubber-eraser")
        pencils += [shaft, ferrule, eraser]
    pencils = mesh.join(pencils, "pencils")
    mesh.shade_smooth(pencils, 40)
    return [body, pencils]


def lamp(F, col):
    lm = LAMP
    base = F.cyl("lampBase", (lm["x"], DESK["top"], lm["z"]), lm["r"], lm["h"], col, segments=48)
    mesh.bevel(base, 0.003, 3, angle_deg=40)
    materials.assign(base, "metal-lampbase")
    switch = F.box("switch", (lm["x"] - lm["r"] - 0.15, DESK["top"] + 0.3, lm["z"] - 0.5),
                   (lm["x"] - lm["r"] + 0.3, DESK["top"] + 0.75, lm["z"] + 0.5), col, radius=0.001, segments=2)
    materials.assign(switch, "plastic-switch")
    # The cord runs from the back of the base to a grommet in the desk top by the wall.
    cord = F.tube("cord", [(lm["x"] + 2.6, DESK["top"] + 0.12, lm["z"] - 1.2), (lm["x"] + 3.4, DESK["top"] + 0.12, lm["z"] - 2.2),
                           (68.6, DESK["top"] + 0.12, lm["z"] - 3.6)], 0.12, col, sides=8)
    materials.assign(cord, "rubber-cord")
    grommet = F.cyl("grommet", (68.6, DESK["top"], lm["z"] - 3.6), 0.6, 0.04, col, segments=20)
    materials.assign(grommet, "plastic-grommet")
    base = mesh.join([base, switch, cord, grommet], "lampBase")

    x0, x1 = lm["x"] - lm["w"] / 2, lm["x"] + lm["w"] / 2
    zs, ze = lm["z_start"], lm["z_end"]
    t = 0.9  # vertical depth of the upper arm
    loops = [[F.p(x0, arm_y(z), z), F.p(x1, arm_y(z), z), F.p(x1, arm_y(z) - t, z), F.p(x0, arm_y(z) - t, z)]
             for z in (zs, ze)]
    arm = mesh.loft("lampArm", loops, col, cap_start=True, cap_end=True)
    mesh.bevel(arm, 0.002, 2, angle_deg=40)
    materials.assign(arm, "metal-lamp")

    links = []
    rod_a = (-33.0, ARM_Y0 + 0.15)
    rod_b = (-57.5, arm_y(-57.5) - 1.9)
    rod_y = lambda z: rod_a[1] + (rod_b[1] - rod_a[1]) * (z - rod_a[0]) / (rod_b[0] - rod_a[0])  # noqa: E731
    for x in (x0 + 0.25, x1 - 0.25):
        links.append(F.tube("rod", [(x, rod_a[1], rod_a[0]), (x, rod_b[1], rod_b[0])], 0.18, col, sides=8, smooth=False))
        for z in (-40.0, -47.0, -54.0):  # links from the lower arm up to the upper one
            links.append(F.box("link", (x - 0.12, rod_y(z), z - 0.25), (x + 0.12, arm_y(z) - t + 0.05, z + 0.25), col))
        # A spring from the base pivot up to the upper arm, the balanced-arm lamp's tell.
        coil = []
        za, zb = -34.0, -43.0
        turns, steps = 14, 14 * 8
        for k in range(steps + 1):
            f = k / steps
            z = za + (zb - za) * f
            yc = rod_y(z) + 0.35 + (arm_y(z) - t - rod_y(z) - 0.7) * f
            ang = 2 * math.pi * turns * f
            coil.append((x + 0.22 * math.cos(ang), yc + 0.22 * math.sin(ang), z))
        links.append(F.tube("spring", coil, 0.04, col, sides=4, resolution=1, smooth=False))
    pivot = F.box("pivot", (x0 + 0.1, DESK["top"] + 1.0, -33.4), (x1 - 0.1, DESK["top"] + 1.6, -32.4), col, radius=0.001,
                  segments=2)
    links.append(pivot)
    links = mesh.join(links, "lampLinks")
    materials.assign(links, "metal-spring")

    # Head: a knuckle at the arm's end, a short neck and the shade hanging under it.
    zk = -59.2
    knuckle = mesh.cylinder("knuckle", F.len(0.45), F.len(lm["w"] - 0.2), tuple(F.p(lm["x"], arm_y(zk) - 0.6, zk)), col,
                            segments=16, axis="X")
    neck = F.tube("neck", [(lm["x"], arm_y(zk) - 0.9, zk), (lm["x"], 44.6, -58.4), (lm["x"], 44.1, -57.6)], 0.2, col, sides=8)
    shade = F.cyl("shade", (lm["x"], 41.0, -57.6), 1.0, 3.2, col, segments=32, radius_top=0.5)
    inner = F.cyl("shade_in", (lm["x"], 40.8, -57.6), 0.9, 3.1, col, segments=32, radius_top=0.4)
    mesh.boolean(shade, inner)
    head = mesh.join([knuckle, neck, shade], "lampHead")
    materials.assign(head, "metal-lamp")
    bulb = F.cyl("bulb", (lm["x"], 41.6, -57.6), 0.45, 1.2, col, segments=16, radius_top=0.3)
    materials.assign(bulb, "glass-bulb")
    head = mesh.join([head, bulb], "lampHead")
    mesh.shade_smooth(head, 40)
    return [base, arm, links, head]


def moving_box(F, col):
    b = BOX
    body = F.box("movingBox", (b["x0"] + 0.05, 0.0, b["z0"] + 0.1), (b["x1"] - 0.1, b["top"] - 0.15, b["z1"]), col,
                 radius=0.004, segments=2)
    # Hand holes on the side the room sees (game -X face).
    for zc in (-53.5,):
        cut = mesh.box("hole", (F.len(1.0), F.len(3.2), F.len(1.4)), tuple(F.p(b["x0"] + 0.2, 24.5, zc)), col,
                       radius=0.006, segments=4)
        mesh.boolean(body, cut)
    materials.assign(body, "cardboard-box")
    zm = (b["z0"] + b["z1"]) / 2
    flaps = [F.box("flap", (b["x0"] + 0.05, b["top"] - 0.15, b["z0"] + 0.1), (b["x1"] - 0.1, b["top"], zm - 0.04), col),
             F.box("flap", (b["x0"] + 0.05, b["top"] - 0.15, zm + 0.04), (b["x1"] - 0.1, b["top"], b["z1"]), col)]
    flaps = mesh.join(flaps, "flaps")
    materials.assign(flaps, "cardboard-box")
    tape = F.box("tape", (b["x0"] - 0.0, b["top"] - 0.02, zm - 0.9), (b["x1"] - 0.1, b["top"] + 0.02, zm + 0.9), col)
    down = F.box("tape_side", (b["x0"] + 0.0, 24.0, zm - 0.9), (b["x0"] + 0.09, b["top"], zm + 0.9), col)
    tape = mesh.join([tape, down], "tape")
    materials.assign(tape, "paper-tape")
    return mesh.join([body, flaps, tape], "movingBox")


def build(col, group, origin):
    F = Frame(origin)
    return desk(F, col) + laptop(F, col) + cup(F, col) + lamp(F, col) + [moving_box(F, col)]


if __name__ == "__main__":
    prop.run("desk", ("laminate-desk", "plastic-laptop", "emissive-screen", "plastic-cup", "metal-lampbase", "metal-lamp",
                      "cardboard-box"), build, anchor=("laminate-desk",), view=(-0.75, 0.6, 0.3))
