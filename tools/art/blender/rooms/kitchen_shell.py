"""The Kitchen shell (issue #226, docs/ART.md "The room pattern").

The room the brushes promise, 4.0 x 3.5 x 2.6 m real (160 x 140 x 104 game), modelled as the
slabs the ``shell`` brushes are, so the sidecar bounds match them: tile tops at z 0, wall faces
at x +-2.0 and y +-1.75, ceiling at 2.6, walls and ceiling 25 mm (1 m game) thick. On and in them:

- the floor: a grout bed (``tile-grout``) the size of its brush, and one chamfered 0.5 m tile per
  ``tile-floor`` brush on it (56 of them, the 20 m game grid), their tops at z 0 and the grout
  lines 7.5 mm (0.3 m game) deep between them, exactly the trap the sim defines;
- painted drywall on four walls (one id, ``wall-paint``) with tape seams, nail pops and a mop
  scuff groove above the baseboard (``wood-trim``), stopped at the door casing; the tile
  backsplash and the cabinets on the back and west walls are P110's ``cabinets`` prop, so the
  shell leaves the ``tile-backsplash`` and ``wood-cabinet`` brushes alone;
- the ceiling (``ceiling-drywall``) with a flush-mount fixture whose frosted dome
  (``emissive-dome``, the glass over the light, section 4) hangs on the ``MapDef`` ceiling point
  light (game (0, 100, 10)): a steel canopy and the two A15 bulbs inside the dome, their globes
  centred on the light; a smoke detector by the door;
- the window over the sink on the back wall where the ``glass-window`` brush is (0.8 x 1.1 m,
  sill at 1.15): vinyl frame and single-hung sashes with a meeting rail, 3 mm glass in the
  wall's middle, no blinds (the daylight across the sink and counter is the design's key light),
  and the stone sill on the ``stone-sill`` brush (a 50 mm granite slab 0.1 m into the room);
- the door on the front wall where the ``wood-door`` brush is: a 35 mm two-panel slab in a
  pocket behind its casing, a lever handle and three hinges on the right-wall side;
- the switch inside the door and three duplex outlets on the free wall stretches (front wall
  by the table, east wall under the window-less stretch, west wall past the counter's end); the
  backsplash outlets are the ``cabinets`` prop's.

Real meters, Z-up, origin at the room's floor centre, the back wall toward +Y (game -Z).
Export: ``public/maps/kitchen/room/shell.glb`` + ``shell.bounds.json``;
``tests/art/kitchen-room.test.ts`` checks the sidecar against the brushes.

    npm run art:room -- kitchen           # tools/art/blender/run.sh rooms/kitchen_shell.py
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
SHELL_MATERIALS = ("tile-floor", "tile-grout", "ceiling-drywall", "wall-paint", "glass-window", "wood-door",
                   "stone-sill")
#: UV0 tiling: one 0.5 m tile per cell, so the tile set's grout falls on the chamfers.
TILES = {"tile-floor": 0.5, "tile-grout": 0.5}

TILE = {"chamfer": 0.0012}
SCUFF = {"z": 0.10, "height": 0.012, "depth": 0.0008}
WINDOW = {"frame": 0.045, "sash": 0.03, "rail": 0.03, "glass": 0.003}
#: Flush-mount dome: canopy on the ceiling, an elliptical frosted dome ``depth`` deep, two A15
#: bulbs inside with their globes centred on the MapDef light (10 cm under the ceiling).
FIXTURE = {"canopy_r": 0.19, "canopy_h": 0.014, "dome_r": 0.17, "depth": 0.16, "trim_h": 0.010}
BULB = {"radius": 0.023, "dx": 0.045}  # A15 globes either side of the light's centre
DOOR = {"thick": 0.035, "gap": 0.012, "casing_w": 0.065, "casing_t": 0.016, "panel_inset": 0.11, "panel_depth": 0.006}
DETECTOR = {"x": 0.9, "y": -1.1, "r": 0.06, "h": 0.028}
OUTLETS = {"front": {"side": "front", "along": -1.2, "z": 0.3}, "east": {"side": "right", "along": -0.6, "z": 0.3},
           "west": {"side": "left", "along": -1.0, "z": 0.3}}
SWITCH = {"x": 0.3, "z": 1.2}


# ---------------------------------------------------------------------------
# The room, read from the brushes
# ---------------------------------------------------------------------------


class Kitchen(Room):
    def __init__(self, group, mapdef):
        by = {}
        for b in group:
            by.setdefault(b.material, []).append(b)
        super().__init__(by["tile-grout"] + by["tile-floor"], by["wall-paint"], by["ceiling-drywall"])
        o = (0.0, 0.0, 0.0)
        self.grout = brushes.local_bounds(by["tile-grout"], o)
        self.tiles = [brushes.local_bounds(b, o) for b in by["tile-floor"]]
        self.window = brushes.local_bounds(by["glass-window"], o)
        self.door = brushes.local_bounds(by["wood-door"], o)
        self.sill = brushes.local_bounds(by["stone-sill"], o)
        # The walls and ceiling are 1 m game thick; the floor bed (``Room.t``) is 1.3 m.
        back = self.wall("back")
        self.wall_t = back["hi"][1] - back["face"]


# ---------------------------------------------------------------------------
# Floor: grout bed and tiles
# ---------------------------------------------------------------------------


def floor(R, col):
    """The grout bed, the size of the ``tile-grout`` brush (its top is the grout line's floor)."""
    lo, hi = R.grout
    bed = span("floor", lo, hi, col)
    materials.assign(bed, "tile-grout")
    return bed


def tiles(R, col):
    """One chamfered tile per ``tile-floor`` brush, so the grout lines are where the sim's are."""
    parts = []
    for lo, hi in R.tiles:
        parts.append(span("tile", lo, hi, col, radius=TILE["chamfer"]))
    out = mesh.join(parts, "tiles")
    materials.assign(out, "tile-floor")
    mesh.shade_smooth(out, 20)
    return out


# ---------------------------------------------------------------------------
# Walls
# ---------------------------------------------------------------------------


def walls(R, col):
    """Four slabs with seams, pops, a scuff groove and the pockets the window, door and boxes cut."""
    HX, HY, H, T = R.hx, R.hy, R.h, R.wall_t
    parts = []
    z_lo = R.wall("back")["lo"][2]

    # --- back wall (+Y): the window opening over the sink ------------------------------------
    back = wall_slab(R, "back", col)
    w_lo, w_hi = R.window
    mesh.boolean(back, span("win_cut", (w_lo[0], HY - 0.01, w_lo[2]), (w_hi[0], HY + T + 0.01, w_hi[2]), col))
    seams = tape_seams("seams", col, (-HX, HY, 0), (1, 0, 0), (z_lo, H), (0, -1, 0), 2 * HX, extra_vertical=(1.5,))
    pops = nail_pops("pops", col, (-HX, HY, 0), (1, 0, 0), (0, -1, 0),
                     [(DRYWALL["stud"] * 3, 2.3), (DRYWALL["stud"] * 7, 1.95), (DRYWALL["stud"] * 9, 2.45)])
    back = mesh.join([back, seams, pops], "wallBack")
    materials.assign(back, "wall-paint")
    parts.append(back)

    # --- front wall (-Y): the door pocket, the switch box and an outlet ----------------------
    front = wall_slab(R, "front", col)
    d_lo, d_hi = R.door
    d = DOOR
    pocket_back = -HY - (d["thick"] - (d_hi[1] - (-HY))) - 0.001  # the slab's back face, in the wall
    mesh.boolean(front, span("door_cut", (d_lo[0] - 0.002, pocket_back, -0.01), (d_hi[0] + 0.002, -HY + 0.001, d_hi[2] + 0.002), col))
    plate_pocket(front, (SWITCH["x"], -HY, SWITCH["z"]), (0, 1, 0), col)
    plate_pocket(front, (OUTLETS["front"]["along"], -HY, OUTLETS["front"]["z"]), (0, 1, 0), col)
    seams = tape_seams("seams", col, (-HX, -HY, 0), (1, 0, 0), (z_lo, H), (0, 1, 0), 2 * HX)
    pops = nail_pops("pops", col, (-HX, -HY, 0), (1, 0, 0), (0, 1, 0), [(DRYWALL["stud"] * 2, 1.5), (DRYWALL["stud"] * 4, 0.6)])
    scuff(front, (-HX - 0.001, -HY - 0.001, SCUFF["z"]), (0.2, -HY + SCUFF["depth"], SCUFF["z"] + SCUFF["height"]), col)
    front = mesh.join([front, seams, pops], "wallFront")
    materials.assign(front, "wall-paint")
    parts.append(front)

    # --- left wall (-X): the west counter run covers y > -0.25; an outlet past its end -------
    left = wall_slab(R, "left", col)
    plate_pocket(left, (-HX, OUTLETS["west"]["along"], OUTLETS["west"]["z"]), (1, 0, 0), col)
    seams = tape_seams("seams", col, (-HX, -HY, 0), (0, 1, 0), (z_lo, H), (1, 0, 0), 2 * HY)
    pops = nail_pops("pops", col, (-HX, -HY, 0), (0, 1, 0), (1, 0, 0), [(DRYWALL["stud"] * 1, 1.9), (DRYWALL["stud"] * 2, 0.8)])
    left = mesh.join([left, seams, pops], "wallLeft")
    materials.assign(left, "wall-paint")
    parts.append(left)

    # --- right wall (+X): the fridge stands in the back corner; an outlet by the table --------
    right = wall_slab(R, "right", col)
    plate_pocket(right, (HX, OUTLETS["east"]["along"], OUTLETS["east"]["z"]), (-1, 0, 0), col)
    seams = tape_seams("seams", col, (HX, -HY, 0), (0, 1, 0), (z_lo, H), (-1, 0, 0), 2 * HY)
    pops = nail_pops("pops", col, (HX, -HY, 0), (0, 1, 0), (-1, 0, 0), [(DRYWALL["stud"] * 2, 1.35), (DRYWALL["stud"] * 5, 2.1)])
    right = mesh.join([right, seams, pops], "wallRight")
    materials.assign(right, "wall-paint")
    parts.append(right)
    for p in parts:
        mesh.shade_smooth(p, 40)
    return parts


# ---------------------------------------------------------------------------
# Ceiling: slab, the flush-mount dome, the smoke detector
# ---------------------------------------------------------------------------


def ceiling(R, col):
    ox, oy, H = R.outer[0], R.outer[1], R.h
    slab = span("ceiling", (-ox, -oy, H), (ox, oy, R.outer[2]), col)
    band = span("tape", (-R.hx, -DRYWALL["tape_w"] / 2, H - DRYWALL["tape_h"]), (R.hx, DRYWALL["tape_w"] / 2, H), col)
    band2 = span("tape", (DRYWALL["sheet"] - DRYWALL["tape_w"] / 2, -R.hy, H - DRYWALL["tape_h"]), (DRYWALL["sheet"] + DRYWALL["tape_w"] / 2, R.hy, H), col)
    band3 = span("tape", (-DRYWALL["sheet"] - DRYWALL["tape_w"] / 2, -R.hy, H - DRYWALL["tape_h"]), (-DRYWALL["sheet"] + DRYWALL["tape_w"] / 2, R.hy, H), col)
    out = mesh.join([slab, band, band2, band3], "ceiling")
    materials.assign(out, "ceiling-drywall")
    return out


def ceiling_light(mapdef):
    """Blender position of the MapDef ceiling point light (the one at or above game y 90)."""
    for ld in mapdef.get("lights", []):
        if ld["kind"] == "point" and float(ld["position"]["y"]) >= 90:
            p = ld["position"]
            return Vector((p["x"] / 40.0, -p["z"] / 40.0, p["y"] / 40.0))
    raise SystemExit("kitchen_shell: no ceiling point light (y >= 90) in MapDef.lights")


def fixture(R, light, col):
    """Flush-mount dome on the ceiling, centred on the MapDef light: a steel canopy with a trim
    ring, an elliptical frosted dome (``emissive-dome``) and two A15 bulbs inside."""
    H = R.h
    f = FIXTURE
    cx, cy = light.x, light.y
    canopy = mesh.cylinder("canopy", f["canopy_r"], f["canopy_h"], (cx, cy, H - f["canopy_h"] / 2), col, segments=64, radius_top=f["canopy_r"] - 0.012)
    mesh.bevel(canopy, 0.003, 2)
    trim = mesh.cylinder("trim", f["dome_r"] + 0.008, f["trim_h"], (cx, cy, H - f["canopy_h"] - f["trim_h"] / 2), col, segments=64)
    mesh.boolean(trim, mesh.cylinder("trim_in", f["dome_r"] - 0.002, 0.05, (cx, cy, H - f["canopy_h"] - f["trim_h"] / 2), col, segments=64))
    # The lamp sockets inside the dome, one per bulb.
    sockets = []
    for sx in (-BULB["dx"], BULB["dx"]):
        sockets.append(mesh.cylinder("socket", 0.015, 0.03, (cx + sx, cy, H - f["canopy_h"] - 0.015), col, segments=20))
    metal = mesh.join([canopy, trim, *sockets], "fixture")
    materials.assign(metal, "metal-fixture")
    mesh.shade_smooth(metal, 40)

    # The dome: an elliptical cap from the trim ring down ``depth``, closed at the bottom.
    z_top = H - f["canopy_h"] - f["trim_h"] + 0.002
    rings = []
    steps = 10
    for k in range(steps):
        a = math.radians(90.0 * k / steps)
        r = f["dome_r"] * math.cos(a)
        z = z_top - f["depth"] * math.sin(a)
        rings.append([Vector((cx + r * math.cos(t), cy + r * math.sin(t), z)) for t in (2 * math.pi * i / 64 for i in range(64))])
    dome = mesh.loft("dome", rings, col, cap_end=True)
    materials.assign(dome, "emissive-dome")
    mesh.shade_smooth(dome, 60)
    # Frosted glass is seen from both sides: the camera looks up at its outside, the bulbs light its inside.
    dome.data.materials[0].use_backface_culling = False

    # The bulbs: two A15 globes centred on the light, necks up into the sockets.
    pieces = []
    br = BULB["radius"]
    for sx in (-BULB["dx"], BULB["dx"]):
        globe = sphere("globe", br, (cx + sx, cy, light.z), col, segments=24, rings=12)
        ring_r = math.sqrt(max(br * br - 0.014 * 0.014, 1e-6))
        loops = []
        for z, rr in ((light.z + 0.014, ring_r), (light.z + 0.03, 0.012), (H - f["canopy_h"] - 0.03, 0.011)):
            loops.append([Vector((cx + sx + rr * math.cos(t), cy + rr * math.sin(t), z)) for t in (2 * math.pi * i / 24 for i in range(24))])
        pieces += [globe, mesh.loft("neck", loops, col, cap_end=True)]
    bulbs = mesh.join(pieces, "bulbs")
    materials.assign(bulbs, "glass-bulb")
    mesh.shade_smooth(bulbs, 60)
    return [metal, dome, bulbs]


def detector(R, col):
    d = DETECTOR
    body = mesh.cylinder("detector", d["r"], d["h"], (d["x"], d["y"], R.h - d["h"] / 2), col, segments=40, radius_top=d["r"] - 0.01)
    mesh.bevel(body, 0.004, 2)
    materials.assign(body, "plastic-detector")
    mesh.shade_smooth(body, 40)
    return body


# ---------------------------------------------------------------------------
# Window and sill
# ---------------------------------------------------------------------------


def window(R, col):
    """Vinyl frame lining the opening, single-hung sashes with a meeting rail, 3 mm glass in the
    wall's middle. No stool: the stone sill (``sill``) is the brush under the opening."""
    HY, T = R.hy, R.wall_t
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
    return [frame, glass]


def sill(R, col):
    """The granite sill on its brush: a slab with an eased front edge, flush with the frame."""
    lo, hi = R.sill
    slab = span("sill", lo, (hi[0], R.hy, hi[2]), col, radius=0.003)
    materials.assign(slab, "stone-sill")
    mesh.shade_smooth(slab, 40)
    return slab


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
    normals = {"front": (0, 1, 0), "left": (1, 0, 0), "right": (-1, 0, 0)}
    outlets = []
    for name, o in OUTLETS.items():
        side = o["side"]
        if side == "front":
            c = (o["along"], -HY, o["z"])
        elif side == "left":
            c = (-HX, o["along"], o["z"])
        else:
            c = (HX, o["along"], o["z"])
        outlets.append(plate(f"outlet_{name}", c, normals[side], col, "duplex"))
    out = mesh.join(outlets, "outlets")
    switch = plate("switch", (SWITCH["x"], -HY, SWITCH["z"]), (0, 1, 0), col, "switch")
    return [out, switch]


# ---------------------------------------------------------------------------


def build(col, group, origin):
    mapdef = brushes.load_mapdef(prop._args().mapdef, "kitchen")
    R = Kitchen(group, mapdef)
    d_lo, d_hi = R.door
    parts = [floor(R, col), tiles(R, col), *walls(R, col)]
    parts.append(baseboard(R, col, gaps=[("front", d_lo[0] - DOOR["casing_w"], d_hi[0] + DOOR["casing_w"])]))
    parts += [ceiling(R, col), *fixture(R, ceiling_light(mapdef), col), detector(R, col)]
    parts += window(R, col) + [sill(R, col)] + door(R, col) + electrical(R, col)
    return parts


if __name__ == "__main__":
    prop.run("shell", SHELL_MATERIALS, build, tiles=TILES, origin=(0.0, 0.0, 0.0), out=f"{prop.map_dir()}/room")
