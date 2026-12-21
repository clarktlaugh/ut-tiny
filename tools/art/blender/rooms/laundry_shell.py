"""The laundry room shell (issue #142, docs/ART.md "The room pattern").

The room the brushes promise, 3.0 x 2.5 x 2.4 m real (120 x 100 x 96 game), modelled as
the slabs the six ``shell`` brushes are, so the sidecar bounds match them: floor top at
z 0, wall faces at x +-1.5 and y +-1.25, ceiling at 2.4, everything 25 mm (1 m game)
thick. On and in those slabs:

- vinyl 12-inch tiles with grout seams (``floor-vinyl``, ``floor-grout``), the grid
  centred on the room so UV0 lands one tile per cell;
- painted drywall per wall (``wall-back`` ...) with tape seams, a few nail pops, a mop
  scuff groove just above the baseboard, and the pockets the fixtures sit in;
- the baseboard (``wood-trim``), broken at the door casing P68 made;
- the ceiling (``ceiling-drywall``) with a porcelain keyless lampholder, the bare A19 bulb
  whose globe centre is the ``MapDef`` bulb (game (0, 90, 0)) and a pull chain;
- the window slit above the shelf through the back wall: vinyl frame and hopper sash,
  glass, an interior stool; the sun of the ``MapDef`` comes through it;
- the dryer's 4-inch wall duct with its collar inside (behind P68's louvered plate) and a
  closed hood outside, so no daylight leaks through it;
- the washer's recessed hookup box (hot and cold bibbs under one shut-off lever) and the
  standpipe the drain hose ends in, the duplex outlet behind the washer, the dryer's 240 V
  receptacle, the light switch by the door;
- the door jamb: a pocket in the right wall lined with jamb boards and a stop, which P68's
  door slab and casing sit in.

Real meters, Z-up, origin at the room's floor centre, the back wall toward +Y (game -Z).
Export: ``public/maps/laundry/room/shell.glb`` + ``shell.bounds.json``;
``tests/art/room.test.ts`` checks the sidecar against the ``shell`` brushes.

    tools/art/blender/run.sh rooms/laundry_shell.py
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

from lib import brushes, materials, mesh, prop  # noqa: E402

SHELL_MATERIALS = ("floor-concrete", "ceiling-drywall", "wall-back", "wall-front", "wall-left", "wall-right")

TILE = {"pitch": 0.3048, "seam": 0.003, "thick": 0.003, "chamfer": 0.0007}
BASEBOARD = {"height": 0.09, "thick": 0.009}
DRYWALL = {"sheet": 1.2192, "stud": 0.4064, "tape_w": 0.25, "tape_h": 0.0005}
SCUFF = {"z": 0.11, "height": 0.012, "depth": 0.0008}
WINDOW = {"x0": -0.45, "x1": 0.75, "z0": 1.88, "z1": 2.23, "frame": 0.035, "sash": 0.025, "glass": 0.004}
BULB = {"z": 2.25, "radius": 0.030}  # A19 globe, centre at game (0, 90, 0)
VENT = {"radius": 0.05}
HOOKUP = {"cx": 0.5, "z0": 0.9, "z1": 1.1, "w": 0.3, "recess": 0.02, "bibb_x": (0.4, 0.6), "bibb_z": 1.0}
STANDPIPE = {"x": 0.71, "r": 0.025, "elbow_z": 0.9, "top_z": 1.05}
OUTLET_120 = {"x": 0.24, "z": 1.1}  # under the washer's plug (P66 cord)
OUTLET_240 = {"x": 1.27, "z": 1.1}  # left of the vent plate; the dryer plug (P66) lands on the plate
SWITCH = {"x": 1.38, "z": 1.2}  # on the front wall, inside the door
PLATE = {"w": 0.07, "h": 0.115, "t": 0.004}
JAMB = {"thick": 0.012, "depth": 0.02, "stop": 0.01}
CASING_W = 0.07  # P68's door casing width (2.8 m game), where the baseboard stops


# ---------------------------------------------------------------------------
# Small builders
# ---------------------------------------------------------------------------


def span(name, lo, hi, col, radius=0.0, segments=1):
    """A box between two Blender corners."""
    size = tuple(hi[i] - lo[i] for i in range(3))
    center = tuple((lo[i] + hi[i]) / 2 for i in range(3))
    return mesh.box(name, size, center, col, radius=radius, segments=segments)


def sphere(name, radius, center, col, segments=32, rings=16):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    return mesh.from_bmesh(name, bm, col)


def rotated(obj, axis, angle_deg, pivot):
    """Rotate a mesh in place about ``pivot``."""
    p = Vector(pivot)
    mesh.transform(obj, Matrix.Translation(p) @ Matrix.Rotation(math.radians(angle_deg), 4, axis) @ Matrix.Translation(-p))
    return obj


class Room:
    """The shell's dimensions, read from the six ``shell`` brushes (real meters, Blender axes)."""

    def __init__(self, group, mapdef):
        by = {b.material: b for b in group}
        o = (0.0, 0.0, 0.0)
        floor_lo, floor_hi = brushes.local_bounds(by["floor-concrete"], o)
        _, left_hi = brushes.local_bounds(by["wall-left"], o)
        back_lo, _ = brushes.local_bounds(by["wall-back"], o)
        ceil_lo, ceil_hi = brushes.local_bounds(by["ceiling-drywall"], o)
        self.hx = -left_hi[0]  # 1.5: the left wall's inner face
        self.hy = back_lo[1]  # 1.25: the back wall's inner face (+Y here, game -Z)
        self.h = ceil_lo[2]  # 2.4
        self.t = -floor_lo[2]  # 0.025: the slabs' thickness
        self.outer = (floor_hi[0], floor_hi[1], ceil_hi[2])  # 1.525, 1.275, 2.425
        self.door = brushes.local_bounds(brushes.by_material(mapdef, "wood-door"), o)
        self.vent = brushes.local_bounds(brushes.by_material(mapdef, "metal-vent"), o)


# ---------------------------------------------------------------------------
# Floor
# ---------------------------------------------------------------------------


def floor(R, col):
    """Grout bed the size of the floor brush, tiles clipped to the room, seam at the centre line."""
    bed = span("floor", (-R.outer[0], -R.outer[1], -R.t), (R.outer[0], R.outer[1], -0.001), col)
    materials.assign(bed, "floor-grout")
    p, s, t = TILE["pitch"], TILE["seam"], TILE["thick"]
    tiles = []
    kx0, kx1 = math.floor(-R.hx / p), math.ceil(R.hx / p)
    ky0, ky1 = math.floor(-R.hy / p), math.ceil(R.hy / p)
    for kx in range(kx0, kx1):
        x0, x1 = max(kx * p, -R.hx) + s / 2, min((kx + 1) * p, R.hx) - s / 2
        if x1 - x0 < 0.02:
            continue
        for ky in range(ky0, ky1):
            y0, y1 = max(ky * p, -R.hy) + s / 2, min((ky + 1) * p, R.hy) - s / 2
            if y1 - y0 < 0.02:
                continue
            tiles.append(span("tile", (x0, y0, -t), (x1, y1, 0.0), col, radius=TILE["chamfer"]))
    grid = mesh.join(tiles, "tiles")
    materials.assign(grid, "floor-vinyl")
    out = mesh.join([bed, grid], "floor")
    mesh.shade_smooth(out, 20)
    return out


# ---------------------------------------------------------------------------
# Walls
# ---------------------------------------------------------------------------


def wall_slab(R, name, lo, hi, col):
    obj = span(name, lo, hi, col)
    return obj


def tape_seams(name, col, start, u_axis, v_len_max, plane_z_range, normal, length, extra_vertical=()):
    """Raised joint-compound bands over the sheet joints of a wall: one horizontal at the
    4 ft line and a vertical one every 8 ft (plus ``extra_vertical`` metres from ``start``)."""
    pieces = []
    w, h = DRYWALL["tape_w"], DRYWALL["tape_h"]
    n = Vector(normal)  # into the room
    u = Vector(u_axis)
    z0, z1 = plane_z_range
    base = Vector(start)

    def band(a, b, zlo, zhi):
        """A thin box from ``a`` to ``b`` along ``u`` between ``zlo`` and ``zhi``, ``h`` proud."""
        lo = base + u * min(a, b)
        hi = base + u * max(a, b)
        corner_lo = Vector((min(lo.x, hi.x), min(lo.y, hi.y), zlo))
        corner_hi = Vector((max(lo.x, hi.x), max(lo.y, hi.y), zhi))
        # Thickness along the normal, growing into the room.
        for i in range(2):
            if abs(n[i]) > 0.5:
                if n[i] > 0:
                    corner_hi[i] = corner_lo[i] + h
                else:
                    corner_lo[i] = corner_hi[i] - h
        return span("tape", tuple(corner_lo), tuple(corner_hi), col)

    zs = DRYWALL["sheet"]
    pieces.append(band(0.0, length, zs - w / 2, zs + w / 2))
    vx = [x for x in (DRYWALL["sheet"] * 2, *extra_vertical) if 0.1 < x < length - 0.1]
    for x in vx:
        pieces.append(band(x - w / 2, x + w / 2, z0, z1))
    return mesh.join(pieces, name) if pieces else None


def nail_pops(name, col, start, u_axis, normal, spots):
    """Flat domes where a drywall screw pushed the compound out: ``spots`` = (u, z) pairs."""
    u, n = Vector(u_axis), Vector(normal)
    pops = []
    for du, z in spots:
        c = Vector(start) + u * du
        c.z = z
        axis = "X" if abs(n.x) > 0.5 else "Y"
        pop = mesh.cylinder("pop", 0.006, 0.0015, (0, 0, 0), col, segments=12, axis=axis, radius_top=0.0025)
        mesh.transform(pop, Matrix.Translation(c + n * 0.00075))
        pops.append(pop)
    out = mesh.join(pops, name)
    mesh.shade_smooth(out, 60)
    return out


def scuff(wall, lo, hi, col):
    """Shave a shallow horizontal groove out of a wall face (a mop line)."""
    cutter = span("scuff", lo, hi, col)
    mesh.boolean(wall, cutter)


def walls(R, col):
    """The four slabs with their seams, pops, scuff, and the window, door, vent and box pockets."""
    T, HX, HY, H = R.t, R.hx, R.hy, R.h
    ox, oy = R.outer[0], R.outer[1]
    parts = []

    # --- back wall (+Y): window, vent duct, hookup box, duplex and 240 V boxes -----------------
    back = span("wallBack", (-ox, HY, 0.0), (ox, HY + T, H), col)
    w = WINDOW
    mesh.boolean(back, span("win_cut", (w["x0"], HY - 0.01, w["z0"]), (w["x1"], HY + T + 0.01, w["z1"]), col))
    vx, vz = (R.vent[0][0] + R.vent[1][0]) / 2, (R.vent[0][2] + R.vent[1][2]) / 2
    mesh.boolean(back, mesh.cylinder("vent_cut", VENT["radius"], T + 0.02, (vx, HY + T / 2, vz), col, segments=32, axis="Y"))
    hb = HOOKUP
    mesh.boolean(back, span("box_cut", (hb["cx"] - hb["w"] / 2, HY - 0.001, hb["z0"]), (hb["cx"] + hb["w"] / 2, HY + hb["recess"], hb["z1"]), col))
    for o in (OUTLET_120, OUTLET_240):
        mesh.boolean(back, span("gang_cut", (o["x"] - 0.03, HY - 0.001, o["z"] - 0.045), (o["x"] + 0.03, HY + 0.015, o["z"] + 0.045), col))
    scuff(back, (-HX, HY - 0.001, SCUFF["z"]), (-0.2, HY + SCUFF["depth"], SCUFF["z"] + SCUFF["height"]), col)
    seams = tape_seams("seams", col, (-HX, HY, 0), (1, 0, 0), None, (0, H), (0, -1, 0), 2 * HX)
    pops = nail_pops("pops", col, (-HX, HY, 0), (1, 0, 0), (0, -1, 0),
                     [(DRYWALL["stud"] * 2, 0.95), (DRYWALL["stud"] * 5, 1.45), (DRYWALL["stud"] * 7, 0.6)])
    back = mesh.join([back, seams, pops], "wallBack")
    materials.assign(back, "wall-back")
    parts.append(back)

    # --- front wall (-Y): the light switch box ------------------------------------------------
    front = span("wallFront", (-ox, -HY - T, 0.0), (ox, -HY, H), col)
    s = SWITCH
    mesh.boolean(front, span("switch_cut", (s["x"] - 0.03, -HY - 0.015, s["z"] - 0.045), (s["x"] + 0.03, -HY + 0.001, s["z"] + 0.045), col))
    seams = tape_seams("seams", col, (-HX, -HY, 0), (1, 0, 0), None, (0, H), (0, 1, 0), 2 * HX)
    pops = nail_pops("pops", col, (-HX, -HY, 0), (1, 0, 0), (0, 1, 0),
                     [(DRYWALL["stud"] * 3, 1.55), (DRYWALL["stud"] * 6, 0.45)])
    front = mesh.join([front, seams, pops], "wallFront")
    materials.assign(front, "wall-front")
    parts.append(front)

    # --- left wall (-X): the long scuff above the baseboard -----------------------------------
    left = span("wallLeft", (-HX - T, -HY, 0.0), (-HX, HY, H), col)
    scuff(left, (-HX - SCUFF["depth"], -0.9, SCUFF["z"]), (-HX + 0.001, HY + 0.001, SCUFF["z"] + SCUFF["height"]), col)
    seams = tape_seams("seams", col, (-HX, -HY, 0), (0, 1, 0), None, (0, H), (1, 0, 0), 2 * HY)
    pops = nail_pops("pops", col, (-HX, -HY, 0), (0, 1, 0), (1, 0, 0), [(DRYWALL["stud"] * 2, 1.9), (DRYWALL["stud"] * 4, 0.8)])
    left = mesh.join([left, seams, pops], "wallLeft")
    materials.assign(left, "wall-left")
    parts.append(left)

    # --- right wall (+X): the door pocket -----------------------------------------------------
    right = span("wallRight", (HX, -HY, 0.0), (HX + T, HY, H), col)
    d_lo, d_hi = R.door
    j = JAMB
    mesh.boolean(right, span("door_cut", (HX - 0.001, d_lo[1] - j["thick"], -0.01), (HX + j["depth"], d_hi[1] + j["thick"], d_hi[2] + j["thick"]), col))
    seams = tape_seams("seams", col, (HX, -HY, 0), (0, 1, 0), None, (0, H), (-1, 0, 0), 2 * HY)
    pops = nail_pops("pops", col, (HX, -HY, 0), (0, 1, 0), (-1, 0, 0), [(DRYWALL["stud"] * 1, 1.3)])
    right = mesh.join([right, seams, pops], "wallRight")
    materials.assign(right, "wall-right")
    parts.append(right)
    for p in parts:
        mesh.shade_smooth(p, 40)
    return parts


def baseboard(R, col):
    """Painted 90 mm board around the room, stopped at the door casing."""
    HX, HY, h, t = R.hx, R.hy, BASEBOARD["height"], BASEBOARD["thick"]
    d_lo, d_hi = R.door
    pieces = [
        span("bb_back", (-HX, HY - t, 0), (HX, HY, h), col, radius=0.002),
        span("bb_front", (-HX, -HY, 0), (HX, -HY + t, h), col, radius=0.002),
        span("bb_left", (-HX, -HY, 0), (-HX + t, HY, h), col, radius=0.002),
        span("bb_right_a", (HX - t, -HY, 0), (HX, d_lo[1] - CASING_W, h), col, radius=0.002),
        span("bb_right_b", (HX - t, d_hi[1] + CASING_W, 0), (HX, HY, h), col, radius=0.002),
    ]
    out = mesh.join(pieces, "baseboard")
    materials.assign(out, "wood-trim")
    mesh.shade_smooth(out, 40)
    return out


# ---------------------------------------------------------------------------
# Ceiling and the bulb
# ---------------------------------------------------------------------------


def ceiling(R, col):
    ox, oy, H, T = R.outer[0], R.outer[1], R.h, R.t
    slab = span("ceiling", (-ox, -oy, H), (ox, oy, H + T), col)
    # One sheet joint across the short axis, hanging a hair below the ceiling.
    band = span("tape", (-R.hx, -DRYWALL["tape_w"] / 2, H - DRYWALL["tape_h"]), (R.hx, DRYWALL["tape_w"] / 2, H), col)
    out = mesh.join([slab, band], "ceiling")
    materials.assign(out, "ceiling-drywall")
    return out


def fixture(R, col):
    """Porcelain keyless lampholder on the ceiling, brass screw shell, the bulb, the pull chain."""
    H = R.h
    base = mesh.cylinder("base", 0.05, 0.03, (0, 0, H - 0.015), col, segments=40, radius_top=0.046)
    shoulder = mesh.cylinder("shoulder", 0.03, 0.035, (0, 0, H - 0.03 - 0.0175), col, segments=32, radius_top=0.024)
    porcelain = mesh.join([base, shoulder], "fixture")
    mesh.bevel(porcelain, 0.003, 2)
    materials.assign(porcelain, "porcelain-fixture")
    shell = mesh.cylinder("shell", 0.0135, 0.026, (0, 0, H - 0.065 - 0.013), col, segments=24)
    materials.assign(shell, "metal-fixture")
    holder = mesh.join([porcelain, shell], "fixture")
    mesh.shade_smooth(holder, 40)

    # Bulb: the globe centred on the MapDef light, a neck lofted up into the screw shell.
    bz, br = BULB["z"], BULB["radius"]
    globe = sphere("globe", br, (0, 0, bz), col)
    ring_z = bz + 0.02
    ring_r = math.sqrt(br * br - 0.02 * 0.02)
    rings = []
    for k, (z, r) in enumerate(((ring_z, ring_r), (bz + 0.045, 0.017), (H - 0.091, 0.0135))):
        rings.append([Vector((r * math.cos(a), r * math.sin(a), z)) for a in (2 * math.pi * i / 32 for i in range(32))])
    neck = mesh.loft("neck", rings, col, cap_end=True)
    bulb = mesh.join([globe, neck], "bulb")
    materials.assign(bulb, "glass-bulb")
    mesh.shade_smooth(bulb, 60)

    # Beaded pull chain off the holder's side, with its little pull.
    pts = [(0.04, 0.0, H - 0.03), (0.045, 0.0, H - 0.08), (0.05, 0.0, H - 0.35)]
    chain = mesh.tube("pullChain", pts, 0.0012, col, sides=6, resolution=4)
    pull = mesh.cylinder("pull", 0.004, 0.025, (0.05, 0.0, H - 0.3625), col, segments=12)
    chain = mesh.join([chain, pull], "pullChain")
    materials.assign(chain, "metal-fixture")
    mesh.shade_smooth(chain, 60)
    return [holder, bulb, chain]


# ---------------------------------------------------------------------------
# Window, vent, door jamb
# ---------------------------------------------------------------------------


def window(R, col):
    """Vinyl frame lining the slit, a hopper sash, 4 mm glass in the wall's middle, an inside stool."""
    HY, T = R.hy, R.t
    w = WINDOW
    f, s = w["frame"], w["sash"]
    y_in, y_out = HY - 0.01, HY + T
    outer = span("frame_outer", (w["x0"], y_in, w["z0"]), (w["x1"], y_out, w["z1"]), col)
    mesh.boolean(outer, span("frame_cut", (w["x0"] + f, y_in - 0.01, w["z0"] + f), (w["x1"] - f, y_out + 0.01, w["z1"] - f), col))
    sash = span("sash", (w["x0"] + f, HY + 0.002, w["z0"] + f), (w["x1"] - f, HY + 0.02, w["z1"] - f), col)
    mesh.boolean(sash, span("sash_cut", (w["x0"] + f + s, HY - 0.01, w["z0"] + f + s), (w["x1"] - f - s, HY + 0.03, w["z1"] - f - s), col))
    latch = span("latch", (-0.02, HY + 0.002 - 0.012, w["z0"] + f + 0.003), (0.02, HY + 0.002, w["z0"] + f + 0.02), col, radius=0.002)
    frame = mesh.join([outer, sash, latch], "windowFrame")
    mesh.bevel(frame, 0.0015, 1)
    materials.assign(frame, "plastic-window")
    mesh.shade_smooth(frame, 40)

    glass = span("windowGlass", (w["x0"] + f + s - 0.005, HY + 0.012, w["z0"] + f + s - 0.005),
                 (w["x1"] - f - s + 0.005, HY + 0.012 + w["glass"], w["z1"] - f - s + 0.005), col)
    materials.assign(glass, "glass-window")

    stool = span("stool", (w["x0"] - 0.03, HY - 0.05, w["z0"] - 0.018), (w["x1"] + 0.03, HY, w["z0"]), col, radius=0.003)
    apron = span("apron", (w["x0"] - 0.02, HY - 0.012, w["z0"] - 0.06), (w["x1"] + 0.02, HY, w["z0"] - 0.018), col, radius=0.002)
    trim = mesh.join([stool, apron], "windowTrim")
    materials.assign(trim, "wood-trim")
    mesh.shade_smooth(trim, 40)
    return [frame, glass, trim]


def vent(R, col):
    """Galvanised 4-inch duct through the back wall: collar inside, closed hood outside."""
    HY, T = R.hy, R.t
    vx, vz = (R.vent[0][0] + R.vent[1][0]) / 2, (R.vent[0][2] + R.vent[1][2]) / 2
    r = VENT["radius"]
    duct = mesh.cylinder("duct", r, T + 0.08, (vx, HY + (T + 0.08) / 2 - 0.004, vz), col, segments=32, axis="Y")
    bore = mesh.cylinder("bore", r - 0.0006, T + 0.1, (vx, HY + (T + 0.08) / 2 - 0.004, vz), col, segments=32, axis="Y")
    mesh.boolean(duct, bore)
    collar = mesh.cylinder("collar", r + 0.012, 0.004, (vx, HY - 0.002, vz), col, segments=32, axis="Y")
    collar_cut = mesh.cylinder("collar_cut", r - 0.0006, 0.02, (vx, HY - 0.002, vz), col, segments=32, axis="Y")
    mesh.boolean(collar, collar_cut)
    ductwork = mesh.join([duct, collar], "ventDuct")
    materials.assign(ductwork, "steel-duct")
    mesh.shade_smooth(ductwork, 40)
    # The hood: a box over the duct's end with a sloped top and a shut flap at its mouth.
    y0 = HY + T + 0.03
    hood = span("hood", (vx - 0.075, y0, vz - 0.09), (vx + 0.075, y0 + 0.07, vz + 0.07), col, radius=0.002)
    materials.assign(hood, "steel-duct")
    mesh.shade_smooth(hood, 40)
    hood.name = "ventHood"
    return [ductwork, hood]


def door_jamb(R, col):
    """Jamb legs and head lining the pocket, a stop strip the door closes against."""
    HX = R.hx
    d_lo, d_hi = R.door
    j = JAMB
    y0, y1, ztop = d_lo[1], d_hi[1], d_hi[2]
    pieces = [
        span("leg_a", (HX, y0 - j["thick"], 0), (HX + j["depth"], y0, ztop + j["thick"]), col),
        span("leg_b", (HX, y1, 0), (HX + j["depth"], y1 + j["thick"], ztop + j["thick"]), col),
        span("head", (HX, y0, ztop), (HX + j["depth"], y1, ztop + j["thick"]), col),
        span("stop_a", (HX + 0.001, y0, 0), (HX + j["stop"], y0 + j["stop"], ztop), col),
        span("stop_b", (HX + 0.001, y1 - j["stop"], 0), (HX + j["stop"], y1, ztop), col),
        span("stop_h", (HX + 0.001, y0, ztop - j["stop"]), (HX + j["stop"], y1, ztop), col),
    ]
    out = mesh.join(pieces, "doorJamb")
    mesh.bevel(out, 0.001, 1)
    materials.assign(out, "wood-trim")
    mesh.shade_smooth(out, 40)
    return out


# ---------------------------------------------------------------------------
# Electrical and plumbing
# ---------------------------------------------------------------------------


def plate(name, center, normal_y, col, kind):
    """A wall plate on the back (+Y) or front (-Y) wall face: ``kind`` duplex, dryer or switch."""
    x, y, z = center
    s = 1 if normal_y > 0 else -1  # which way the plate stands proud of the wall
    w, h, t = PLATE["w"], PLATE["h"], PLATE["t"]
    ylo, yhi = (y - t, y) if s > 0 else (y, y + t)
    face = span("plate", (x - w / 2, ylo, z - h / 2), (x + w / 2, yhi, z + h / 2), col, radius=0.0015)
    mesh.bevel(face, 0.002, 1)
    yf = ylo if s > 0 else yhi
    pieces = [face]
    if kind == "duplex":
        for dz in (-0.019, 0.019):
            rec = mesh.cylinder("rec", 0.017, 0.004, (x, yf - s * 0.0015, z + dz), col, segments=24, axis="Y")
            mesh.transform(rec, Matrix.Translation((x, 0, z + dz)) @ Matrix.Diagonal((1, 1, 1.15, 1)) @ Matrix.Translation((-x, 0, -z - dz)))
            for dx, hz in ((-0.006, 0.004), (0.006, 0.004)):
                slot = span("slot", (x + dx - 0.0012, yf - s * 0.006, z + dz + 0.002), (x + dx + 0.0012, yf + s * 0.002, z + dz + 0.002 + hz), col)
                mesh.boolean(rec, slot)
            pieces.append(rec)
        screw = mesh.cylinder("screw", 0.003, 0.002, (x, yf - s * 0.0005, z), col, segments=12, axis="Y")
        pieces.append(screw)
    elif kind == "dryer":
        rec = mesh.cylinder("rec", 0.024, 0.005, (x, yf - s * 0.002, z), col, segments=32, axis="Y")
        for ang in (90, 210, 330):
            a = math.radians(ang)
            px, pz = x + 0.011 * math.cos(a), z + 0.011 * math.sin(a)
            slot = span("slot", (px - 0.0015, yf - s * 0.008, pz - 0.004), (px + 0.0015, yf + s * 0.002, pz + 0.004), col)
            mesh.boolean(rec, slot)
        pieces.append(rec)
    elif kind == "switch":
        toggle = span("toggle", (x - 0.005, yf - s * 0.012, z - 0.012), (x + 0.005, yf, z + 0.012), col, radius=0.002)
        rotated(toggle, "X", 12 if s > 0 else -12, (x, yf, z))
        pieces += [toggle, mesh.cylinder("screw", 0.003, 0.002, (x, yf - s * 0.0005, z + 0.045), col, segments=12, axis="Y"),
                   mesh.cylinder("screw", 0.003, 0.002, (x, yf - s * 0.0005, z - 0.045), col, segments=12, axis="Y")]
    out = mesh.join(pieces, name)
    materials.assign(out, "plastic-outlet")
    mesh.shade_smooth(out, 40)
    return out


def electrical(R, col):
    HY = R.hy
    duplex = plate("outlet120", (OUTLET_120["x"], HY, OUTLET_120["z"]), -1, col, "duplex")
    dryer = plate("outlet240", (OUTLET_240["x"], HY, OUTLET_240["z"]), -1, col, "dryer")
    outlets = mesh.join([duplex, dryer], "outlets")
    switch = plate("switch", (SWITCH["x"], -HY, SWITCH["z"]), 1, col, "switch")
    return [outlets, switch]


def plumbing(R, col):
    """The recessed washer box with two bibbs and one shut-off lever, and the standpipe."""
    HY = R.hy
    hb = HOOKUP
    x0, x1 = hb["cx"] - hb["w"] / 2, hb["cx"] + hb["w"] / 2
    box = span("box", (x0, HY - 0.004, hb["z0"]), (x1, HY + hb["recess"], hb["z1"]), col)
    mesh.boolean(box, span("box_in", (x0 + 0.004, HY - 0.01, hb["z0"] + 0.004), (x1 - 0.004, HY + hb["recess"] - 0.003, hb["z1"] - 0.004), col))
    flange = span("flange", (x0 - 0.012, HY - 0.004, hb["z0"] - 0.012), (x1 + 0.012, HY, hb["z1"] + 0.012), col, radius=0.002)
    mesh.boolean(flange, span("flange_in", (x0, HY - 0.01, hb["z0"]), (x1, HY + 0.01, hb["z1"]), col))
    hookup_box = mesh.join([box, flange], "hookupBox")
    materials.assign(hookup_box, "plastic-hookup")
    mesh.shade_smooth(hookup_box, 40)

    valves = []
    yb = HY + hb["recess"] - 0.003
    for bx in hb["bibb_x"]:
        body = mesh.cylinder("body", 0.014, 0.03, (bx, yb - 0.015, hb["bibb_z"]), col, segments=20, axis="Y")
        spout = mesh.cylinder("spout", 0.0105, 0.03, (bx, yb - 0.045, hb["bibb_z"] - 0.004), col, segments=20, axis="Y")
        rotated(spout, "X", -20, (bx, yb - 0.03, hb["bibb_z"]))
        thread = mesh.cylinder("thread", 0.0115, 0.012, (bx, yb - 0.056, hb["bibb_z"] - 0.012), col, segments=20, axis="Y")
        rotated(thread, "X", -20, (bx, yb - 0.03, hb["bibb_z"]))
        valves += [body, spout, thread]
    # One lever shuts both: a bar across the box on a stem between the bibbs.
    stem = mesh.cylinder("stem", 0.006, 0.02, (hb["cx"], yb - 0.02, hb["bibb_z"] + 0.03), col, segments=12, axis="Y")
    lever = span("lever", (hb["cx"] - 0.055, yb - 0.034, hb["bibb_z"] + 0.024), (hb["cx"] + 0.055, yb - 0.022, hb["bibb_z"] + 0.036), col, radius=0.003)
    metal = mesh.join(valves + [stem], "hookupValves")
    materials.assign(metal, "metal-valve")
    materials.assign(lever, "plastic-handle")
    metal = mesh.join([metal, lever], "hookupValves")
    mesh.shade_smooth(metal, 40)

    sp = STANDPIPE
    elbow_pts = [(sp["x"], HY + 0.01, sp["elbow_z"]), (sp["x"], HY - 0.03, sp["elbow_z"]),
                 (sp["x"], HY - 0.05, sp["elbow_z"] + 0.03), (sp["x"], HY - 0.05, sp["top_z"])]
    pipe = mesh.tube("pipe", elbow_pts, sp["r"], col, sides=20, resolution=6)
    mouth = mesh.cylinder("mouth", sp["r"] + 0.004, 0.02, (sp["x"], HY - 0.05, sp["top_z"] - 0.01), col, segments=24)
    mouth_cut = mesh.cylinder("mouth_cut", sp["r"] - 0.002, 0.05, (sp["x"], HY - 0.05, sp["top_z"]), col, segments=24)
    mesh.boolean(mouth, mouth_cut)
    pipe_cut = mesh.cylinder("pipe_cut", sp["r"] - 0.002, 0.03, (sp["x"], HY - 0.05, sp["top_z"]), col, segments=24)
    mesh.boolean(pipe, pipe_cut)
    standpipe = mesh.join([pipe, mouth], "standpipe")
    materials.assign(standpipe, "plastic-standpipe")
    mesh.shade_smooth(standpipe, 40)
    return [hookup_box, metal, standpipe]


# ---------------------------------------------------------------------------


def build(col, group, origin):
    mapdef = brushes.load_mapdef(prop._args().mapdef)
    R = Room(group, mapdef)
    parts = [floor(R, col), *walls(R, col), baseboard(R, col), ceiling(R, col)]
    parts += fixture(R, col) + window(R, col) + vent(R, col) + [door_jamb(R, col)]
    parts += electrical(R, col) + plumbing(R, col)
    return parts


TILES = {"floor-vinyl": TILE["pitch"], "floor-grout": TILE["pitch"]}

if __name__ == "__main__":
    prop.run("shell", SHELL_MATERIALS, build, tiles=TILES, origin=(0.0, 0.0, 0.0), out="public/maps/laundry/room")
