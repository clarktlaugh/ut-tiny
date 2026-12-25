"""The Kid's Bedroom shell (issue #217, docs/ART.md "The room pattern").

The room the brushes promise, 3.5 x 3.0 x 2.4 m real (140 x 120 x 96 game), modelled as the
slabs the ``shell`` brushes are, so the sidecar bounds match them: floor top at z 0, wall faces
at x +-1.75 and y +-1.5, ceiling at 2.4, everything 25 mm (1 m game) thick. On and in them:

- wall-to-wall carpet (``carpet-floor``) with the floor register's opening cut out of it, the
  galvanised duct boot below (``metal-duct``, its floor the MapDef's kill-volume floor) and the
  three-bar register grille flush with the carpet (``metal-register``: the slots between the
  bars are the trap the sim defines);
- painted drywall on four walls (one id, ``wall-paint``) with tape seams, a few nail pops and a
  toy-car scuff groove above the baseboard; the baseboard (``wood-trim``) stopped at the door;
- the ceiling (``ceiling-drywall``) with a semi-flush fixture: a metal canopy and stem, a
  paper drum shade (``paper-shade``) closed by a paper diffuser, the A19 bulb whose globe centre
  is the ``MapDef`` point light (game (0, 90, 0)), and a smoke detector by the door;
- the window on the back wall where the ``glass-window`` brush is (1.0 x 1.0 m, sill at 0.9):
  vinyl frame and single-hung sashes with a meeting rail, 3 mm glass in the wall's middle, an
  interior stool and apron, and inside-mount 2-inch faux-wood venetian blinds on a headrail,
  tilted 18 degrees so the MapDef sun (37.7 degrees up) comes through in bars of about one
  slat in two; a tilt wand and ladder cords;
- the night-light's duplex socket on the left wall at the ``emissive-nightlight`` brush (the
  night-light body is P103's prop), two more outlets (bed head, behind the desk) and the
  light switch inside the door;
- the door on the front wall where the ``wood-door`` brush is: a 35 mm two-panel slab in a
  pocket behind its casing, a lever handle and three hinges on the right-wall side.

Real meters, Z-up, origin at the room's floor centre, the back wall toward +Y (game -Z).
Export: ``public/maps/bedroom/room/shell.glb`` + ``shell.bounds.json``;
``tests/art/bedroom-room.test.ts`` checks the sidecar against the brushes.

    npm run art:room -- bedroom           # tools/art/blender/run.sh rooms/bedroom_shell.py
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mathutils import Vector  # noqa: E402

from lib import brushes, materials, mesh, prop  # noqa: E402
from lib.shell import (  # noqa: E402
    DRYWALL, Room, baseboard, nail_pops, plate, plate_pocket, rotated, scuff, span, sphere, tape_seams,
    wall_slab,
)

#: The brushes the shell stands for: the slabs plus the openings and fixtures cut into them.
SHELL_MATERIALS = ("carpet-floor", "metal-duct", "ceiling-drywall", "wall-paint", "glass-window", "wood-door",
                   "metal-register")
SLAB_MATERIALS = ("carpet-floor", "metal-duct", "ceiling-drywall", "wall-paint")

SCUFF = {"z": 0.10, "height": 0.010, "depth": 0.0008}
WINDOW = {"frame": 0.045, "sash": 0.03, "rail": 0.03, "glass": 0.003}
#: 2-inch faux-wood venetian blinds: slat width, pitch, thickness, tilt (outer edge up).
BLINDS = {"slat": 0.050, "pitch": 0.043, "thick": 0.0012, "tilt_deg": 18.0, "headrail": 0.025, "setback": 0.040,
          "ladder_x": (0.22, 0.78)}
FIXTURE = {"canopy_r": 0.11, "canopy_h": 0.018, "stem_r": 0.011, "drum_r": 0.175, "drum_z0": 2.14, "drum_z1": 2.355}
BULB = {"z": 2.25, "radius": 0.030}  # A19 globe, centre at game (0, 90, 0)
DOOR = {"thick": 0.035, "gap": 0.012, "casing_w": 0.065, "casing_t": 0.016, "panel_inset": 0.11, "panel_depth": 0.006}
DETECTOR = {"x": 1.05, "y": -1.0, "r": 0.06, "h": 0.028}
OUTLETS = {"bed": {"side": "left", "along": 1.15, "z": 0.3}, "desk": {"side": "right", "along": 0.55, "z": 0.3}}
SWITCH = {"x": 0.44, "z": 1.2}


# ---------------------------------------------------------------------------
# The room, read from the brushes
# ---------------------------------------------------------------------------


class Bedroom(Room):
    def __init__(self, group, mapdef):
        by = {}
        for b in group:
            by.setdefault(b.material, []).append(b)
        super().__init__(by["carpet-floor"], by["wall-paint"], by["ceiling-drywall"])
        o = (0.0, 0.0, 0.0)
        self.duct = brushes.local_bounds(by["metal-duct"], o)
        self.register = [brushes.local_bounds(b, o) for b in by["metal-register"]]
        self.window = brushes.local_bounds(by["glass-window"], o)
        self.door = brushes.local_bounds(by["wood-door"], o)
        self.socket = brushes.local_bounds(brushes.by_material(mapdef, "emissive-nightlight"), o)
        # The register opening is the floor piece the four carpet brushes leave out.
        lo, hi = self.duct
        self.hole = ((lo[0], lo[1]), (hi[0], hi[1]))


# ---------------------------------------------------------------------------
# Floor: carpet, duct boot, register
# ---------------------------------------------------------------------------


def floor(R, col):
    """One carpet slab the size of the floor brushes with the register opening cut out."""
    slab = span("floor", (-R.outer[0], -R.outer[1], -R.t), (R.outer[0], R.outer[1], 0.0), col)
    (x0, y0), (x1, y1) = R.hole
    mesh.boolean(slab, span("hole", (x0, y0, -R.t - 0.01), (x1, y1, 0.01), col))
    materials.assign(slab, "carpet-floor")
    return slab


def duct(R, col):
    """The galvanised boot under the register: the brush's floor and four walls up to the carpet."""
    lo, hi = R.duct
    (x0, y0), (x1, y1) = R.hole
    t = 0.0008
    boot = span("duct", (x0, y0, lo[2]), (x1, y1, 0.0), col)
    mesh.boolean(boot, span("duct_in", (x0 + t, y0 + t, hi[2]), (x1 - t, y1 - t, 0.01), col))
    materials.assign(boot, "metal-duct")
    return boot


def register(R, col):
    """Three bars flush with the carpet on the brushes, in a thin frame lip on the carpet."""
    (x0, y0), (x1, y1) = R.hole
    lip = 0.012
    frame = span("lip", (x0 - lip, y0 - lip, -0.0015), (x1 + lip, y1 + lip, 0.0015), col, radius=0.0008)
    mesh.boolean(frame, span("lip_in", (x0 + 0.004, y0 + 0.004, -0.01), (x1 - 0.004, y1 - 0.004, 0.01), col))
    bars = []
    for lo, hi in R.register:
        bars.append(span("bar", (lo[0] + 0.004, lo[1], lo[2]), (hi[0] - 0.004, hi[1], hi[2]), col, radius=0.0015))
    # The bars' ends rest on a ledge inside the lip, so they read as one grille.
    ledge = span("ledge", (x0 - 0.002, y0 - 0.002, -0.022), (x1 + 0.002, y1 + 0.002, -0.016), col)
    mesh.boolean(ledge, span("ledge_in", (x0 + 0.004, y0 + 0.004, -0.03), (x1 - 0.004, y1 - 0.004, 0.0), col))
    out = mesh.join([frame, ledge, *bars], "register")
    materials.assign(out, "metal-register")
    mesh.shade_smooth(out, 40)
    return out


# ---------------------------------------------------------------------------
# Walls
# ---------------------------------------------------------------------------


def walls(R, col):
    """Four slabs with seams, pops, a scuff groove and the pockets the window, door and boxes cut."""
    HX, HY, H, T = R.hx, R.hy, R.h, R.t
    parts = []

    # --- back wall (+Y): the window opening --------------------------------------------------
    back = wall_slab(R, "back", col)
    w_lo, w_hi = R.window
    mesh.boolean(back, span("win_cut", (w_lo[0], HY - 0.01, w_lo[2]), (w_hi[0], HY + T + 0.01, w_hi[2]), col))
    seams = tape_seams("seams", col, (-HX, HY, 0), (1, 0, 0), (0, H), (0, -1, 0), 2 * HX, extra_vertical=(1.2,))
    pops = nail_pops("pops", col, (-HX, HY, 0), (1, 0, 0), (0, -1, 0),
                     [(DRYWALL["stud"] * 2, 1.05), (DRYWALL["stud"] * 7, 1.6), (DRYWALL["stud"] * 8, 0.7)])
    back = mesh.join([back, seams, pops], "wallBack")
    materials.assign(back, "wall-paint")
    parts.append(back)

    # --- front wall (-Y): the door pocket and the switch box ---------------------------------
    front = wall_slab(R, "front", col)
    d_lo, d_hi = R.door
    d = DOOR
    pocket_back = -HY - (d["thick"] - (d_hi[1] - (-HY))) - 0.001  # the slab's back face, in the wall
    mesh.boolean(front, span("door_cut", (d_lo[0] - 0.002, pocket_back, -0.01), (d_hi[0] + 0.002, -HY + 0.001, d_hi[2] + 0.002), col))
    plate_pocket(front, (SWITCH["x"], -HY, SWITCH["z"]), (0, 1, 0), col)
    seams = tape_seams("seams", col, (-HX, -HY, 0), (1, 0, 0), (0, H), (0, 1, 0), 2 * HX)
    pops = nail_pops("pops", col, (-HX, -HY, 0), (1, 0, 0), (0, 1, 0), [(DRYWALL["stud"] * 3, 1.5), (DRYWALL["stud"] * 5, 0.5)])
    scuff(front, (-HX - 0.001, -HY - 0.001, SCUFF["z"]), (-0.6, -HY + SCUFF["depth"], SCUFF["z"] + SCUFF["height"]), col)
    front = mesh.join([front, seams, pops], "wallFront")
    materials.assign(front, "wall-paint")
    parts.append(front)

    # --- left wall (-X): the night-light socket and the bed-head outlet; toy-car scuff -------
    left = wall_slab(R, "left", col)
    s_lo, s_hi = R.socket
    plate_pocket(left, (-HX, (s_lo[1] + s_hi[1]) / 2, (s_lo[2] + s_hi[2]) / 2), (1, 0, 0), col)
    plate_pocket(left, (-HX, OUTLETS["bed"]["along"], OUTLETS["bed"]["z"]), (1, 0, 0), col)
    scuff(left, (-HX - SCUFF["depth"], -HY - 0.001, SCUFF["z"]), (-HX + 0.001, -0.3, SCUFF["z"] + SCUFF["height"]), col)
    seams = tape_seams("seams", col, (-HX, -HY, 0), (0, 1, 0), (0, H), (1, 0, 0), 2 * HY)
    pops = nail_pops("pops", col, (-HX, -HY, 0), (0, 1, 0), (1, 0, 0), [(DRYWALL["stud"] * 2, 1.9), (DRYWALL["stud"] * 5, 0.85)])
    left = mesh.join([left, seams, pops], "wallLeft")
    materials.assign(left, "wall-paint")
    parts.append(left)

    # --- right wall (+X): the desk outlet -----------------------------------------------------
    right = wall_slab(R, "right", col)
    plate_pocket(right, (HX, OUTLETS["desk"]["along"], OUTLETS["desk"]["z"]), (-1, 0, 0), col)
    seams = tape_seams("seams", col, (HX, -HY, 0), (0, 1, 0), (0, H), (-1, 0, 0), 2 * HY)
    pops = nail_pops("pops", col, (HX, -HY, 0), (0, 1, 0), (-1, 0, 0), [(DRYWALL["stud"] * 1, 1.35), (DRYWALL["stud"] * 6, 2.0)])
    right = mesh.join([right, seams, pops], "wallRight")
    materials.assign(right, "wall-paint")
    parts.append(right)
    for p in parts:
        mesh.shade_smooth(p, 40)
    return parts


# ---------------------------------------------------------------------------
# Ceiling: slab, the paper-shade fixture, the smoke detector
# ---------------------------------------------------------------------------


def ceiling(R, col):
    ox, oy, H, T = R.outer[0], R.outer[1], R.h, R.t
    slab = span("ceiling", (-ox, -oy, H), (ox, oy, H + T), col)
    band = span("tape", (-R.hx, -DRYWALL["tape_w"] / 2, H - DRYWALL["tape_h"]), (R.hx, DRYWALL["tape_w"] / 2, H), col)
    band2 = span("tape", (DRYWALL["sheet"] - DRYWALL["tape_w"] / 2, -R.hy, H - DRYWALL["tape_h"]), (DRYWALL["sheet"] + DRYWALL["tape_w"] / 2, R.hy, H), col)
    out = mesh.join([slab, band, band2], "ceiling")
    materials.assign(out, "ceiling-drywall")
    return out


def fixture(R, col):
    """Semi-flush drum: canopy and stem on the ceiling, a medium socket, the paper drum with its
    diffuser, the A19 bulb centred on the MapDef light."""
    H = R.h
    f = FIXTURE
    canopy = mesh.cylinder("canopy", f["canopy_r"], f["canopy_h"], (0, 0, H - f["canopy_h"] / 2), col, segments=48, radius_top=f["canopy_r"] - 0.02)
    mesh.bevel(canopy, 0.003, 2)
    stem = mesh.cylinder("stem", f["stem_r"], H - f["canopy_h"] - f["drum_z1"] + 0.03, (0, 0, (H - f["canopy_h"] + f["drum_z1"] - 0.03) / 2), col, segments=24)
    socket = mesh.cylinder("socket", 0.02, 0.03, (0, 0, f["drum_z1"] - 0.03 + 0.015), col, segments=24)
    shell_m = mesh.cylinder("shell", 0.0135, 0.02, (0, 0, f["drum_z1"] - 0.03 - 0.01), col, segments=24)
    metal = mesh.join([canopy, stem, socket, shell_m], "fixture")
    materials.assign(metal, "metal-fixture")
    mesh.shade_smooth(metal, 40)

    # The drum: a paper cylinder closed by a paper diffuser at the bottom; a wire ring at the top.
    r, z0, z1 = f["drum_r"], f["drum_z0"], f["drum_z1"]
    drum = mesh.cylinder("drum", r, z1 - z0, (0, 0, (z0 + z1) / 2), col, segments=64, caps=False)
    diffuser = mesh.cylinder("diffuser", r - 0.004, 0.002, (0, 0, z0 + 0.001), col, segments=64)
    shade = mesh.join([drum, diffuser], "shade")
    materials.assign(shade, "paper-shade")
    mesh.shade_smooth(shade, 40)
    # Paper is two-sided: the drum's inside is lit by the bulb and seen through the diffuser.
    shade.data.materials[0].use_backface_culling = False
    ring = mesh.cylinder("ring", r + 0.001, 0.006, (0, 0, z1 - 0.003), col, segments=64)
    mesh.boolean(ring, mesh.cylinder("ring_in", r - 0.003, 0.02, (0, 0, z1 - 0.003), col, segments=64))
    spokes = []
    for k in range(3):
        a = math.radians(120 * k)
        spoke = span("spoke", (0.0, -0.002, z1 - 0.004), (r, 0.002, z1 - 0.001), col)
        rotated(spoke, "Z", math.degrees(a), (0, 0, 0))
        spokes.append(spoke)
    wire = mesh.join([ring, *spokes], "shadeWire")
    materials.assign(wire, "metal-fixture")
    mesh.shade_smooth(wire, 40)

    # The bulb: globe centred on the light, a neck up into the screw shell.
    bz, br = BULB["z"], BULB["radius"]
    globe = sphere("globe", br, (0, 0, bz), col)
    ring_r = math.sqrt(br * br - 0.02 * 0.02)
    rings = []
    for z, rr in ((bz + 0.02, ring_r), (bz + 0.045, 0.017), (z1 - 0.03 - 0.02, 0.0135)):
        rings.append([Vector((rr * math.cos(a), rr * math.sin(a), z)) for a in (2 * math.pi * i / 32 for i in range(32))])
    neck = mesh.loft("neck", rings, col, cap_end=True)
    bulb = mesh.join([globe, neck], "bulb")
    materials.assign(bulb, "glass-bulb")
    mesh.shade_smooth(bulb, 60)
    return [metal, shade, wire, bulb]


def detector(R, col):
    d = DETECTOR
    body = mesh.cylinder("detector", d["r"], d["h"], (d["x"], d["y"], R.h - d["h"] / 2), col, segments=40, radius_top=d["r"] - 0.01)
    mesh.bevel(body, 0.004, 2)
    materials.assign(body, "plastic-detector")
    mesh.shade_smooth(body, 40)
    return body


# ---------------------------------------------------------------------------
# Window and blinds
# ---------------------------------------------------------------------------


def window(R, col):
    """Vinyl frame lining the opening, single-hung sashes with a meeting rail, 3 mm glass in the
    wall's middle, an inside stool and apron."""
    HY, T = R.hy, R.t
    (x0, _, z0), (x1, _, z1) = R.window
    w = WINDOW
    f, s = w["frame"], w["sash"]
    y_in, y_out = HY - 0.012, HY + T
    outer = span("frame_outer", (x0, y_in, z0), (x1, y_out, z1), col)
    mesh.boolean(outer, span("frame_cut", (x0 + f, y_in - 0.01, z0 + f), (x1 - f, y_out + 0.01, z1 - f), col))
    zm = (z0 + z1) / 2
    # Lower sash sits toward the room, upper sash toward the outside, as a single-hung does.
    lower = span("sash_lo", (x0 + f, HY - 0.004, z0 + f), (x1 - f, HY + 0.012, zm + w["rail"] / 2), col)
    mesh.boolean(lower, span("sash_lo_cut", (x0 + f + s, HY - 0.02, z0 + f + s), (x1 - f - s, HY + 0.03, zm - w["rail"] / 2), col))
    upper = span("sash_hi", (x0 + f, HY + 0.010, zm - w["rail"] / 2), (x1 - f, HY + T, z1 - f), col)
    mesh.boolean(upper, span("sash_hi_cut", (x0 + f + s, HY - 0.02, zm + w["rail"] / 2), (x1 - f - s, HY + 0.05, z1 - f - s), col))
    latch = span("latch", ((x0 + x1) / 2 - 0.02, HY - 0.016, zm + w["rail"] / 2), ((x0 + x1) / 2 + 0.02, HY - 0.004, zm + w["rail"] / 2 + 0.016), col, radius=0.002)
    frame = mesh.join([outer, lower, upper, latch], "windowFrame")
    mesh.bevel(frame, 0.0015, 1)
    materials.assign(frame, "plastic-window")
    mesh.shade_smooth(frame, 40)

    g = w["glass"]
    glass_lo = span("glass_lo", (x0 + f + s - 0.004, HY + 0.004, z0 + f + s - 0.004), (x1 - f - s + 0.004, HY + 0.004 + g, zm - w["rail"] / 2 + 0.004), col)
    glass_hi = span("glass_hi", (x0 + f + s - 0.004, HY + 0.018, zm + w["rail"] / 2 - 0.004), (x1 - f - s + 0.004, HY + 0.018 + g, z1 - f - s + 0.004), col)
    glass = mesh.join([glass_lo, glass_hi], "windowGlass")
    materials.assign(glass, "glass-window")

    stool = span("stool", (x0 - 0.04, HY - 0.055, z0 - 0.02), (x1 + 0.04, HY, z0), col, radius=0.003)
    apron = span("apron", (x0 - 0.03, HY - 0.014, z0 - 0.08), (x1 + 0.03, HY, z0 - 0.02), col, radius=0.002)
    trim = mesh.join([stool, apron], "windowTrim")
    materials.assign(trim, "wood-trim")
    mesh.shade_smooth(trim, 40)
    return [frame, glass, trim]


def blinds(R, col):
    """Inside-mount 2-inch faux-wood venetians: headrail at the top of the opening, slats at a
    43 mm pitch tilted ``tilt_deg`` with the outer edge up, a bottom rail, two ladder cords and
    the tilt wand on the left. Hangs ``setback`` m inside the wall face."""
    HY = R.hy
    (x0, _, z0), (x1, _, z1) = R.window
    b, f = BLINDS, WINDOW["frame"]
    yc = HY - b["setback"]
    ix0, ix1 = x0 + f + 0.006, x1 - f - 0.006
    width = ix1 - ix0
    head_z1 = z1 - f - 0.004
    head = span("headrail", (ix0, yc - 0.02, head_z1 - b["headrail"]), (ix1, yc + 0.02, head_z1), col, radius=0.002)
    pieces = [head]
    z = head_z1 - b["headrail"] - b["pitch"] / 2
    slats = []
    while z > z0 + f + 0.045:
        slat = span("slat", (ix0 + 0.004, yc - b["slat"] / 2, z - b["thick"] / 2), (ix1 - 0.004, yc + b["slat"] / 2, z + b["thick"] / 2), col)
        rotated(slat, "X", b["tilt_deg"], ((ix0 + ix1) / 2, yc, z))  # +X rotation lifts the +Y (outer) edge
        slats.append(slat)
        z -= b["pitch"]
    bottom_z = z + b["pitch"] / 2 - 0.004
    rail = span("bottomrail", (ix0 + 0.002, yc - 0.012, bottom_z - 0.012), (ix1 - 0.002, yc + 0.012, bottom_z), col, radius=0.002)
    pieces += slats + [rail]
    # Ladder cords: a front and a back string at two stations, thin tubes the slats hang between.
    for frac in b["ladder_x"]:
        x = ix0 + frac * width
        for dy in (-b["slat"] / 2 + 0.006, b["slat"] / 2 - 0.006):
            pieces.append(mesh.tube("cord", [(x, yc + dy, head_z1 - b["headrail"]), (x, yc + dy, bottom_z - 0.006)], 0.0008, col, sides=6, resolution=2))
    # The tilt wand, hanging from the headrail's left end.
    wand = mesh.cylinder("wand", 0.004, 0.55, (ix0 + 0.03, yc - 0.03, head_z1 - b["headrail"] - 0.275), col, segments=10)
    pieces.append(wand)
    out = mesh.join(pieces, "blinds")
    materials.assign(out, "plastic-blind")
    mesh.shade_smooth(out, 40)
    return out


# ---------------------------------------------------------------------------
# Door
# ---------------------------------------------------------------------------


def door(R, col):
    """A 35 mm two-panel slab in its pocket (room face on the brush), casing, lever and hinges."""
    HY = R.hy
    (x0, y0, z0), (x1, y1, z1) = R.door
    d = DOOR
    face_y = y1  # the brush's room-side face (12.5 mm proud of the wall plane)
    back_y = face_y - d["thick"]
    slab = span("door", (x0, back_y, d["gap"]), (x1, face_y, z1), col, radius=0.0015)
    # Two recessed panels on the room side, a kid's-room hollow-core slab.
    pw = (x1 - x0) - 2 * d["panel_inset"]
    for pz0, pz1 in ((0.28, 0.28 + 0.62), (z1 - 0.16 - 0.72, z1 - 0.16)):
        mesh.boolean(slab, span("panel", (x0 + d["panel_inset"], face_y - d["panel_depth"], pz0), (x0 + d["panel_inset"] + pw, face_y + 0.01, pz1), col))
    materials.assign(slab, "wood-door")
    mesh.shade_smooth(slab, 40)

    cw, ct = d["casing_w"], d["casing_t"]
    casing = mesh.join([
        span("cas_a", (x0 - cw, -HY, 0), (x0, -HY + ct, z1 + cw), col, radius=0.002),
        span("cas_b", (x1, -HY, 0), (x1 + cw, -HY + ct, z1 + cw), col, radius=0.002),
        span("cas_h", (x0, -HY, z1), (x1, -HY + ct, z1 + cw), col, radius=0.002),
    ], "doorCasing")
    materials.assign(casing, "wood-trim")
    mesh.shade_smooth(casing, 40)

    # Lever handle on the left stile (hinges toward the right wall), rose and latch plate.
    hx, hz = x0 + 0.06, 1.0
    rose = mesh.cylinder("rose", 0.03, 0.008, (hx, face_y + 0.004, hz), col, segments=32, axis="Y")
    lever_stem = mesh.cylinder("stem", 0.009, 0.05, (hx, face_y + 0.008 + 0.025, hz), col, segments=16, axis="Y")
    lever = span("lever", (hx - 0.012, face_y + 0.045, hz - 0.009), (hx + 0.11, face_y + 0.063, hz + 0.009), col, radius=0.006)
    hinges = []
    for z in (0.28, z1 / 2, z1 - 0.28):
        hinges.append(span("hinge", (x1 - 0.004, face_y - d["thick"] + 0.002, z - 0.05), (x1 + 0.003, face_y - d["thick"] + 0.01, z + 0.05), col, radius=0.001))
    hardware = mesh.join([rose, lever_stem, lever, *hinges], "doorHardware")
    materials.assign(hardware, "metal-hardware")
    mesh.shade_smooth(hardware, 40)
    return [slab, casing, hardware]


# ---------------------------------------------------------------------------
# Electrical
# ---------------------------------------------------------------------------


def electrical(R, col):
    HX, HY = R.hx, R.hy
    s_lo, s_hi = R.socket
    socket = plate("socket", (-HX, (s_lo[1] + s_hi[1]) / 2, (s_lo[2] + s_hi[2]) / 2), (1, 0, 0), col, "duplex")
    bed = plate("outletBed", (-HX, OUTLETS["bed"]["along"], OUTLETS["bed"]["z"]), (1, 0, 0), col, "duplex")
    desk = plate("outletDesk", (HX, OUTLETS["desk"]["along"], OUTLETS["desk"]["z"]), (-1, 0, 0), col, "duplex")
    outlets = mesh.join([bed, desk], "outlets")
    switch = plate("switch", (SWITCH["x"], -HY, SWITCH["z"]), (0, 1, 0), col, "switch")
    return [socket, outlets, switch]


# ---------------------------------------------------------------------------


def build(col, group, origin):
    mapdef = brushes.load_mapdef(prop._args().mapdef)
    R = Bedroom(group, mapdef)
    d_lo, d_hi = R.door
    parts = [floor(R, col), duct(R, col), register(R, col), *walls(R, col)]
    parts.append(baseboard(R, col, gaps=[("front", d_lo[0] - DOOR["casing_w"], d_hi[0] + DOOR["casing_w"])]))
    parts += [ceiling(R, col), *fixture(R, col), detector(R, col)]
    parts += window(R, col) + [blinds(R, col)] + door(R, col) + electrical(R, col)
    return parts


if __name__ == "__main__":
    prop.run("shell", SHELL_MATERIALS, build, origin=(0.0, 0.0, 0.0), out=f"{prop.map_dir()}/room")
