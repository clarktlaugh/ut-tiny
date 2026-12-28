"""The range on the back wall, its pot and lid, the hood over it and the dish towel (issue #224,
DESIGN §7.8, routes R1, R6, R7, hazard H1).

- ``range``, ``ovenDoor``, ``ovenHandle``, ``knobs``, ``backguard``, ``cooktop``: a 30-inch
  electric coil range, 0.75 x 0.6 x 0.9 m (30 x 24 x 36 m game) under the ``enamel-stove``
  body brush, with the backguard on the 8 m panel brush along the wall. The cooktop's top is
  the walkable 36 m plateau of the brush. The front stands 1 m proud of a recessed carcass:
  the control strip with five knobs (clear of the towel), the oven door with its window and
  bar handle, the storage drawer and the toe kick. The backguard carries the clock, the
  ``emissive-clock`` slot.
- ``burnerBackLeft``, ``burnerBackRight``, ``burnerFrontLeft``, ``burnerFrontRight``,
  ``dripPans``: four coil elements in chrome drip pans recessed into the cooktop. The three
  burner brushes each get a coil whose top is the brush top (36.4 m); the fourth, under the
  pot, has no brush and the pot stands on it. The two back coils are the scheduled damage
  volumes (H1): each is its own node, and the sidecar's ``scheduled`` table names the volume
  index each one glows with, so the renderer can follow ``VolumeState.active``.
- ``pot``, ``potHandles``: the stock pot is a lathe on the pot brushes: outer wall at the
  ring's 8 m radius, inner wall at 7 m, its floor the walkable 38 m disc (R6, the Super
  Shield), the rolled rim at 48 m. Its open top is the steam gap the steam column rises out
  of (R7); the steam itself is FX. Loop handles on the north and south sides, clear of the
  lid.
- ``lid``, ``lidKnob``: the lid leans on the pot's west side, its face the brush's 42° ramp
  from the cooktop to the rim. A round lid that wide would hang past the 8 m ramp on both
  sides, so it is an oval (stadium) glass lid with a steel band, flat on the ramp plane; its
  knob is on the underside, facing the pot.
- ``hood``, ``hoodFilters``, ``hoodLights``: a box range hood on the hood brush, its flat
  top the 72 m plateau (R7's landing, R9's start), filters and two lamps recessed in the
  underside, four buttons on the front lip.
- ``towel``: the dish towel tucked over the oven door handle, its long end pulled out to
  the floor as the brush's 40° ramp (R1); the short end hangs down behind the handle.

Every walkable top sits on its brush within 0.2 m game (docs/ART.md section 11). Modelled in
game numbers through ``_place.Frame``; the prop origin is the range's footprint centre on the
tiles.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Matrix, Vector  # noqa: E402

from lib import materials, mesh, prop, soft  # noqa: E402
from props._place import Frame  # noqa: E402

EDGE = 0.004  # walkable edges, real meters (docs/ART.md section 11, rule 1)
# Game numbers from src/maps/kitchen.ts.
WALL_Z = -70.0
TOP = 36.0  # COUNTER.topY: the cooktop
STOVE = {"x0": 14.0, "x1": 44.0, "front": -46.0, "panel_z": -67.0, "panel_top": 44.0}
BURNER_H = 0.4
BURNERS = {  # node -> (x, z); the first three are the burner brushes, the last is under the pot
    "burnerBackLeft": (21.0, -64.0),
    "burnerBackRight": (36.0, -64.0),
    "burnerFrontLeft": (21.0, -52.0),
    "burnerFrontRight": (36.0, -52.0),
}
COIL_R = 3.3  # the backguard covers the brushes' back millimetres, so the coils stay in front of it
PAN_R = 3.6
POT = {"x": 36.0, "z": -52.0, "r": 8.0, "wall": 1.0, "floor": 38.0, "rim": 48.0, "base": TOP + BURNER_H}
LID = {"width": 8.0, "angle": math.radians(42), "top_x": 28.0, "z": -52.0}
LID_RISE = POT["rim"] - TOP
LID_RUN = LID_RISE / math.tan(LID["angle"])
LID_LEN = math.hypot(LID_RISE, LID_RUN)
HOOD = {"x0": 14.0, "x1": 44.0, "z0": -70.0, "z1": -56.0, "y0": 60.0, "y1": 72.0}
TOWEL = {"x0": 20.0, "x1": 36.0, "angle": math.radians(40)}
TOWEL_RUN = TOP / math.tan(TOWEL["angle"])
TOWEL_FOOT_Z = STOVE["front"] + TOWEL_RUN
FACE_Z = STOVE["front"] - 1.0  # the carcass front behind the door, drawer and control strip
HANDLE = {"y": 30.0, "z": STOVE["front"] + 1.9, "r": 0.45, "x0": 17.0, "x1": 41.0}


def towel_y(z: float) -> float:
    """The towel ramp's plane at world z (the map's ``towelY``)."""
    s = min(max(TOWEL_FOOT_Z - z, 0.0), TOWEL_RUN)
    return TOP * s / TOWEL_RUN


def to_game(F, c):
    """A Blender point (relative to the prop origin) back in game meters."""
    ox, oy, oz = F.o
    return Vector((ox + c.x * 40.0, oy + c.z * 40.0, oz - c.y * 40.0))


def lathe(name, F, col, cx, cz, profile, segments=48, cap_start=True, cap_end=True):
    """A solid of revolution about the vertical axis through game (cx, cz): ``profile`` is a
    list of game (radius, y) points; the first and last rings are capped."""
    loops = []
    for r, y in profile:
        loops.append([F.p(cx + r * math.cos(2 * math.pi * i / segments), y,
                          cz + r * math.sin(2 * math.pi * i / segments)) for i in range(segments)])
    return mesh.loft(name, loops, col, cap_start=cap_start, cap_end=cap_end)


def range_body(F, col):
    s = STOVE
    # Carcass: the sides and top run to the brush's front; the middle is recessed 1 m for the front panels.
    body = F.box("range", (s["x0"], 0.0, WALL_Z + 0.1), (s["x1"], TOP - 1.0, FACE_Z), col, radius=0.003)
    for x0, x1 in ((s["x0"], s["x0"] + 1.0), (s["x1"] - 1.0, s["x1"])):
        side = F.box("side", (x0, 1.6, FACE_Z - 0.1), (x1, TOP - 1.0, s["front"]), col, radius=0.002)
        body = mesh.join([body, side], "range")
    kick = F.box("kick", (s["x0"] + 1.0, 0.0, FACE_Z - 2.0), (s["x1"] - 1.0, 1.6, FACE_Z - 1.0), col)
    materials.assign(kick, "plastic-kick")
    feet = []
    for x in (s["x0"] + 1.6, s["x1"] - 1.6):
        for z in (WALL_Z + 2.0, FACE_Z - 2.6):
            feet.append(F.cyl("foot", (x, 0.0, z), 0.5, 0.4, col, segments=10))
    feet = mesh.join(feet, "feet")
    materials.assign(feet, "rubber-foot")
    # Control strip across the top of the front, the knobs left and right of the towel.
    strip = F.box("strip", (s["x0"] + 1.0, 31.6, FACE_Z), (s["x1"] - 1.0, TOP - 1.0, s["front"]), col, radius=0.002)
    drawer = F.box("drawer", (s["x0"] + 1.1, 1.8, FACE_Z), (s["x1"] - 1.1, 7.4, s["front"]), col, radius=0.003)
    mesh.inset(drawer, lambda c, n: n.y < -0.9, 0.006, -0.002)  # a pull groove reads from the floor
    materials.assign(body, "enamel-stove")
    materials.assign(strip, "enamel-stove")
    materials.assign(drawer, "enamel-stove")
    body = mesh.join([body, strip, drawer, kick, feet], "range")

    door = F.box("ovenDoor", (s["x0"] + 1.1, 7.8, FACE_Z), (s["x1"] - 1.1, 31.2, s["front"]), col, radius=0.004)
    materials.assign(door, "enamel-stove")
    glass = F.box("window", (19.0, 13.0, s["front"] - 0.2), (39.0, 25.0, s["front"] + 0.02), col, radius=0.003)
    materials.assign(glass, "glass-oven")
    door = mesh.join([door, glass], "ovenDoor")

    h = HANDLE
    bar = mesh.cylinder("bar", F.len(h["r"]), F.len(h["x1"] - h["x0"]), tuple(F.p((h["x0"] + h["x1"]) / 2, h["y"], h["z"])),
                        col, segments=16, axis="X")
    posts = [F.box("post", (x - 0.35, h["y"] - 0.3, s["front"]), (x + 0.35, h["y"] + 0.3, h["z"]), col, radius=0.002,
                   segments=2) for x in (h["x0"] + 1.0, h["x1"] - 1.0)]
    handle = mesh.join([bar] + posts, "ovenHandle")
    materials.assign(handle, "chrome-handle")
    mesh.shade_smooth(handle, 40)

    knobs = []
    for x in (15.9, 18.3, 38.0, 40.2, 42.4):
        k = mesh.cylinder("knob", F.len(0.85), F.len(0.9), tuple(F.p(x, 33.5, s["front"] + 0.45)), col, segments=20, axis="Y",
                          radius_top=F.len(0.75))
        grip = F.box("grip", (x - 0.15, 32.8, s["front"] + 0.6), (x + 0.15, 34.2, s["front"] + 1.05), col)
        knobs += [k, grip]
    knobs = mesh.join(knobs, "knobs")
    materials.assign(knobs, "plastic-knob")
    mesh.shade_smooth(knobs, 40)

    # Backguard on the panel brush, the clock in the middle of its face.
    back = F.box("backguard", (s["x0"], TOP - 0.1, WALL_Z), (s["x1"], s["panel_top"], s["panel_z"]), col, radius=0.005)
    materials.assign(back, "enamel-stove")
    clock = F.box("clock", (26.5, 39.2, s["panel_z"] - 0.05), (31.5, 41.6, s["panel_z"] + 0.04), col)
    materials.assign(clock, "emissive-clock")
    back = mesh.join([back, clock], "backguard")
    return [body, door, handle, knobs, back]


def cooktop(F, col):
    s = STOVE
    top = F.box("cooktop", (s["x0"], TOP - 1.0, s["panel_z"] - 0.2), (s["x1"], TOP, s["front"]), col, radius=EDGE)
    for x, z in BURNERS.values():
        hole = F.cyl("hole", (x, TOP - 2.0, z), PAN_R, 3.0, col, segments=40)
        mesh.boolean(top, hole)
    materials.assign(top, "enamel-cooktop")
    pans = []
    for x, z in BURNERS.values():
        pan = lathe("pan", F, col, x, z, [(PAN_R + 0.35, TOP + 0.02), (PAN_R, TOP - 0.1), (PAN_R - 0.6, TOP - 0.9),
                                         (1.0, TOP - 1.1)], segments=40, cap_start=False)
        pans.append(pan)
    pans = mesh.join(pans, "dripPans")
    materials.assign(pans, "chrome-drippan")
    mesh.shade_smooth(pans, 35)

    burners = []
    for name, (x, z) in BURNERS.items():
        # A flat spiral coil, 4 turns, its top at the brush top; a terminal leg into the back of the pan.
        r_wire = 0.22
        y = TOP + BURNER_H - r_wire
        pts = []
        turns, per = 4.0, 20
        n = int(turns * per)
        for k in range(n + 1):
            f = k / n
            a = 2 * math.pi * turns * f
            r = 0.9 + (COIL_R - r_wire - 0.9) * f
            pts.append((x + r * math.cos(a), y, z + r * math.sin(a)))
        coil = F.tube("coil", pts, r_wire, col, sides=6, resolution=1, smooth=False)
        a_end = 2 * math.pi * turns
        leg = F.tube("leg", [pts[-1], (x + (COIL_R - 0.2) * math.cos(a_end) + 0.3, TOP - 0.6, z - 0.4)], r_wire, col, sides=6,
                     resolution=1, smooth=False)
        spider = [F.box("spider", (x - 0.15, TOP - 0.95, z - COIL_R + 0.3), (x + 0.15, y - r_wire, z + COIL_R - 0.3), col),
                  F.box("spider", (x - COIL_R + 0.3, TOP - 0.95, z - 0.15), (x + COIL_R - 0.3, y - r_wire, z + 0.15), col)]
        b = mesh.join([coil, leg] + spider, name)
        materials.assign(b, "steel-burner")
        burners.append(b)
    return [top, pans] + burners


def pot(F, col):
    p = POT
    r, ri = p["r"], p["r"] - p["wall"] + 0.05
    profile = [
        (r - 0.5, p["base"]), (r - 0.1, p["base"] + 0.15), (r - 0.15, p["base"] + 1.0),  # rounded foot
        (r - 0.15, p["rim"] - 0.9), (r, p["rim"] - 0.45), (r - 0.2, p["rim"]),  # rolled rim
        (ri + 0.15, p["rim"]), (ri, p["rim"] - 0.4),
        (ri, p["floor"] + 0.6), (ri - 0.5, p["floor"]), (0.01, p["floor"]),  # inside wall down to the floor
    ]
    body = lathe("pot", F, col, p["x"], p["z"], profile[:-1], segments=64)
    materials.assign(body, "steel-pot")
    mesh.shade_smooth(body, 50)

    handles = []
    for sign in (-1, 1):  # north (toward the wall) and south
        z0 = p["z"] + sign * (r - 0.2)
        z1 = p["z"] + sign * (r + 1.6)
        y = p["rim"] - 3.0
        pts = [(p["x"] - 2.2, y + 0.6, z0), (p["x"] - 2.0, y, z1 - sign * 0.6), (p["x"], y - 0.2, z1),
               (p["x"] + 2.0, y, z1 - sign * 0.6), (p["x"] + 2.2, y + 0.6, z0)]
        handles.append(F.tube("handle", pts, 0.3, col, sides=8, resolution=4))
        for x in (p["x"] - 2.2, p["x"] + 2.2):
            handles.append(F.box("rivet", (x - 0.5, y + 0.1, z0 - sign * 0.15), (x + 0.5, y + 1.1, z0 + sign * 0.1), col,
                                 radius=0.002, segments=2))
    handles = mesh.join(handles, "potHandles")
    materials.assign(handles, "steel-pot")
    return [body, handles]


def lid(F, col):
    """The oval lid: its top face is the 42° ramp plane, the steel band round a glass middle."""
    a = LID["angle"]
    ux, uy = math.cos(a), math.sin(a)
    x_foot = LID["top_x"] - LID_RUN
    half = LID["width"] / 2
    t = 0.35  # thickness square to the slope
    drop = t / math.cos(a)

    def outline(inset):
        # Stadium in (s along the slope, w across), the half-discs at both ends.
        rr = half - inset
        pts = []
        for i in range(17):
            ang = math.pi / 2 + math.pi * i / 16  # the low end, w from +rr round to -rr
            pts.append((half + rr * math.cos(ang), rr * math.sin(ang)))
        for i in range(17):
            ang = -math.pi / 2 + math.pi * i / 16  # the high end
            pts.append((LID_LEN - half + rr * math.cos(ang), rr * math.sin(ang)))
        return pts

    def at(s_, w, below=0.0):
        x = x_foot + ux * s_
        y = TOP + uy * s_ - below
        return F.p(x, max(y, TOP), LID["z"] + w)

    ring = outline(0.0)
    top = [at(s_, w) for s_, w in ring]
    bottom = [at(s_, w, drop) for s_, w in ring]
    band = mesh.loft("lid", [bottom, top], col, cap_start=True, cap_end=True)
    materials.assign(band, "steel-lid")
    centre = at(LID_LEN / 2, 0.0)
    mesh.inset(band, lambda c, n: (c - centre).length < 0.02 and n.z > 0.5, F.len(0.7), 0.0)
    materials.assign_where(band, "glass-lid", lambda c, n: (c - centre).length < 0.02 and n.z > 0.5)

    # The knob under the lid's middle, square to the lid, facing the pot.
    nrm = Vector((-uy, 0.0, ux))  # Blender normal of the top face (slope climbs +X)
    c = at(LID_LEN / 2, 0.0) - nrm * F.len(t + 0.6)
    knob = mesh.cylinder("lidKnob", F.len(1.0), F.len(1.2), (0, 0, 0), col, segments=20, radius_top=F.len(0.7))
    mesh.transform(knob, Matrix.Rotation(-a, 4, "Y"))  # +Z along the lid normal: the narrow end at the lid
    mesh.transform(knob, Matrix.Translation(c))
    materials.assign(knob, "plastic-lidknob")
    mesh.shade_smooth(knob, 40)
    return [band, knob]


def hood(F, col):
    h = HOOD
    body = F.box("hood", (h["x0"], h["y0"], h["z0"]), (h["x1"], h["y1"], h["z1"]), col, radius=EDGE)
    recess = F.box("recess", (h["x0"] + 1.5, h["y0"] - 1.0, h["z0"] + 1.0), (h["x1"] - 1.5, h["y0"] + 1.0, h["z1"] - 1.5), col)
    mesh.boolean(body, recess)
    materials.assign(body, "steel-hood")
    seam = F.box("seam", (h["x0"] + 0.4, h["y0"] + 2.6, h["z1"] - 0.05), (h["x1"] - 0.4, h["y0"] + 2.75, h["z1"] + 0.03), col)
    materials.assign(seam, "steel-hood")
    buttons = []
    for i in range(4):
        x = h["x1"] - 3.0 - 2.2 * i
        buttons.append(F.box("button", (x - 0.8, h["y0"] + 0.8, h["z1"] - 0.02), (x + 0.8, h["y0"] + 2.0, h["z1"] + 0.12), col,
                             radius=0.001, segments=2))
    buttons = mesh.join(buttons, "buttons")
    materials.assign(buttons, "plastic-button")
    body = mesh.join([body, seam, buttons], "hood")

    filters = []
    xm = (h["x0"] + h["x1"]) / 2
    for x0, x1 in ((h["x0"] + 1.8, xm - 0.15), (xm + 0.15, h["x1"] - 1.8)):
        f = F.box("filter", (x0, h["y0"] + 0.35, h["z0"] + 1.3), (x1, h["y0"] + 0.55, h["z1"] - 4.0), col)
        filters.append(f)
        for k in range(1, 12):  # baffle slats
            z = h["z0"] + 1.3 + k * (h["z1"] - 4.0 - h["z0"] - 1.3) / 12
            filters.append(F.box("slat", (x0 + 0.2, h["y0"] + 0.15, z - 0.08), (x1 - 0.2, h["y0"] + 0.35, z + 0.08), col))
    filters = mesh.join(filters, "hoodFilters")
    materials.assign(filters, "metal-filter")
    lights = []
    for x in (h["x0"] + 7.0, h["x1"] - 7.0):
        lights.append(F.cyl("lamp", (x, h["y0"] + 0.25, h["z1"] - 2.6), 1.0, 0.3, col, segments=24))
    lights = mesh.join(lights, "hoodLights")
    materials.assign(lights, "emissive-hoodlight")
    return [body, filters, lights]


def towel(F, col):
    """A cloth sheet: the long end on the 40° ramp plane (wrinkles only below it), over the top
    edge and down the front behind the handle bar."""
    t = TOWEL
    # Cross-section path in game (z, y): the ramp, a rounded fold at the top, the hanging end.
    path = []
    n_ramp = 28
    z_top = STOVE["front"] + 0.45
    flap_z = STOVE["front"] + 0.02
    for k in range(n_ramp + 1):
        z = TOWEL_FOOT_Z - 0.45 + (z_top - TOWEL_FOOT_Z + 0.45) * k / n_ramp
        path.append((z, towel_y(z), True))
    for k in range(1, 6):  # quarter-round fold from the ramp's top edge down onto the front
        ang = math.radians(90.0 * k / 5)
        path.append((z_top - (z_top - flap_z) * math.sin(ang), towel_y(z_top) - 1.0 * (1 - math.cos(ang)), False))
    for k in range(1, 6):
        y = towel_y(z_top) - 1.0 - (towel_y(z_top) - 1.0 - 26.5) * k / 5
        path.append((flap_z, y, False))
    waves = soft.Waves(0.12, wavelengths=(3.0, 9.0), count=5, seed=224)
    thick = 0.3
    # Inward normals of the path in (z, y): below the ramp, toward the inside of the fold.
    normals = []
    for k in range(len(path)):
        z0, y0, _ = path[max(k - 1, 0)]
        z1, y1, _ = path[min(k + 1, len(path) - 1)]
        tz, ty = z1 - z0, y1 - y0
        ln = math.hypot(tz, ty)
        normals.append((-ty / ln, tz / ln))
    cols = 17
    loops = []
    for i in range(cols):
        x = t["x0"] + 0.1 + (t["x1"] - t["x0"] - 0.2) * i / (cols - 1)
        u = 2 * i / (cols - 1) - 1
        top, bottom = [], []
        for (z, y, on_ramp), (nz, ny) in zip(path, normals):
            sink = (0.12 + waves(x, z)) * min(1.0, (z - z_top) / 3.0) if on_ramp else 0.0  # 0..0.24 below the plane
            sag = 0.4 * (1 - u * u) if not on_ramp else 0.0  # the hanging end bellies out
            y -= sink
            z += sag
            top.append(F.p(x, y, z))
            bottom.append(F.p(x, y + ny * thick, z + nz * thick))
        loops.append(top + list(reversed(bottom)))
    cloth = mesh.loft("towel", loops, col, cap_start=True, cap_end=True)
    materials.assign(cloth, "fabric-towel")
    mesh.shade_smooth(cloth, 60)
    return [cloth]


def scheduled_burners(mapdef, F):
    """Node -> index of the scheduled damage volume over that burner (``VolumeState.active``)."""
    out = {}
    for i, vol in enumerate(mapdef.get("volumes", [])):
        if vol.get("kind") != "damage" or not vol.get("schedule"):
            continue
        lo, hi = vol["box"]["min"], vol["box"]["max"]
        cx, cz = (lo["x"] + hi["x"]) / 2, (lo["z"] + hi["z"]) / 2
        for name, (x, z) in BURNERS.items():
            if abs(cx - x) < 0.5 and abs(cz - z) < 0.5:
                out[name] = {"volume": i}
    return out


MATERIALS = ("enamel-stove", "steel-burner", "steel-pot", "steel-lid", "steel-hood", "fabric-towel")
ORIGIN = ((STOVE["x0"] + STOVE["x1"]) / 2, 0.0, (WALL_Z + STOVE["front"]) / 2)


def build(col, group, origin):
    F = Frame(origin)
    return range_body(F, col) + cooktop(F, col) + pot(F, col) + lid(F, col) + hood(F, col) + towel(F, col)


if __name__ == "__main__":
    from lib import brushes

    _mapdef = brushes.load_mapdef()
    prop.run("stove", MATERIALS, build, origin=ORIGIN, view=(0.35, 0.55, 0.75),
             sidecar={"scheduled": scheduled_burners(_mapdef, Frame(ORIGIN))})
