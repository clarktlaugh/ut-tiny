"""Front-loading dryer beside the washer (issue #139).

Same 0.6 x 0.6 x 0.85 m cabinet, flat top (the controls sit on the front face,
so the top stays the walkable platform the brushes promise), a drum room
0.3 wide x 0.6 tall x 0.5 deep whose floor is 0.15 m up, open at the front,
and a bottom-hinged door lying open as the 38.7 degree ramp route R8 walks up.
The drum is a rounded-rectangle tunnel rather than a cylinder because the sim
walls and the walkable floor are flat; its ribs and baffles stay off the floor.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

from lib import materials, mesh, prop  # noqa: E402
from props.laundry import _appliance as app  # noqa: E402

ROOM = {"hx": 0.15, "floor": 0.15, "ceil": 0.75, "back": 0.20}  # DRYER_ROOM at 1/40
DOOR = {"rise": 0.15, "run": 0.1875, "thick": 0.025}  # the enamel-door ramp brush
FRONT = -app.D / 2
BACK = app.D / 2
LINER = 0.004
CORNERS = (0.04, 0.04, 0.005, 0.005)  # ceiling corners round, floor corners nearly square
CENTER_X = 1.20  # dryer centre in room meters (game x 48), for wall fixtures given in room meters
OUTLET_240 = {"x": 1.27, "z": 1.1}  # mirrors rooms/laundry_shell.py
#: The drum lamp in the ceiling of the opening, under laundry_scene.DRUM_LAMP (game (48, 29, -22)):
#: centre (x, y) and the lens' bottom; the housing is a flat bezel on the drum ceiling.
LAMP = {"x": 0.0, "y": -0.25, "lens_r": 0.018, "lens_bottom": 0.716, "bezel": (0.064, 0.036, 0.006)}


def profile(grow=0.0, floor_grow=False):
    """Drum cross-section in the XZ plane, grown outward by ``grow`` (floor kept unless asked)."""
    pts = mesh.rounded_rect(ROOM["hx"], (ROOM["ceil"] - ROOM["floor"]) / 2, CORNERS, 6)
    zc = (ROOM["ceil"] + ROOM["floor"]) / 2
    out = []
    n = len(pts)
    for i, p in enumerate(pts):
        prev, nxt = pts[i - 1], pts[(i + 1) % n]
        normal = Vector((nxt.y - prev.y, -(nxt.x - prev.x), 0)).normalized()
        on_floor = abs(p.y + (ROOM["ceil"] - ROOM["floor"]) / 2) < 1e-6
        g = grow if (floor_grow or not on_floor) else 0.0
        out.append(Vector((p.x + normal.x * g, 0, zc + p.y + normal.y * g)))
    return out


def door(col):
    """The open door as a slab whose top face is exactly the ramp brush plane."""
    hinge = Vector((0, FRONT, ROOM["floor"]))
    down = Vector((0, -DOOR["run"], -DOOR["rise"])).normalized()  # hinge to toe
    under = Vector((0, DOOR["rise"], -DOOR["run"])).normalized()  # below the slab, into the cabinet
    length = math.hypot(DOOR["run"], DOOR["rise"])
    bm = bmesh.new()
    corners = []
    for w in (0.0, DOOR["thick"]):
        for u in (0.0, length):
            for x in (-ROOM["hx"], ROOM["hx"]):
                corners.append(bm.verts.new(hinge + down * u + under * w + Vector((x, 0, 0))))
    c = corners
    for quad in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 2, 6, 4), (1, 5, 7, 3), (0, 4, 5, 1), (2, 3, 7, 6)):
        bm.faces.new([c[i] for i in quad])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    slab = mesh.from_bmesh("door", bm, col)
    mesh.bevel(slab, 0.003, 2)
    center = hinge + down * (length * 0.52) + under * (DOOR["thick"] / 2)
    # Porthole: a hole through the slab with a flush glass disc and a bezel ring underneath.
    hole = mesh.cylinder("hole", 0.085, 0.1, center, col, segments=48)
    rot = under.to_track_quat("Z", "Y").to_matrix().to_4x4()  # cylinder axis Z onto the slab normal
    hole.data.transform(Matrix.Translation(center) @ rot @ Matrix.Translation(-center))
    mesh.boolean(slab, hole)
    gc = hinge + down * (length * 0.52) + under * 0.002
    glass = mesh.cylinder("doorGlass", 0.085, 0.004, gc, col, segments=48)
    glass.data.transform(Matrix.Translation(gc) @ rot @ Matrix.Translation(-gc))
    materials.assign(glass, "glass-window")
    mesh.shade_smooth(glass)
    bc = hinge + down * (length * 0.52) + under * (DOOR["thick"] + 0.003)
    bezel = mesh.cylinder("doorBezel", 0.1, 0.006, bc, col, segments=48)
    bezel.data.transform(Matrix.Translation(bc) @ rot @ Matrix.Translation(-bc))
    ring = mesh.cylinder("ring_cut", 0.086, 0.02, bc, col, segments=48)
    ring.data.transform(Matrix.Translation(bc) @ rot @ Matrix.Translation(-bc))
    mesh.boolean(bezel, ring)
    materials.assign(bezel, "plastic-bezel")
    mesh.shade_smooth(bezel)
    # Clip whatever dips under the floor or back into the cabinet.
    for name, size, at in (("clip_floor", (2, 2, 2), (0, 0, -1)), ("clip_body", (2, 2, 4), (0, FRONT + 1, 0))):
        cut = mesh.box(name, size, at, col)
        mesh.boolean(slab, cut)
        cut2 = mesh.box(name, size, at, col)
        mesh.boolean(bezel, cut2)
    materials.assign(slab, "enamel-door")
    mesh.shade_smooth(slab)
    knuckles = [mesh.cylinder(f"knuckle{i}", 0.005, 0.07, (x, FRONT + 0.005, ROOM["floor"] - 0.005), col, segments=16, axis="X")
                for i, x in enumerate((-0.1, 0.1))]
    hinge_obj = mesh.join(knuckles, "doorHinge")
    materials.assign(hinge_obj, "metal-hinge")
    mesh.shade_smooth(hinge_obj)
    return [slab, glass, bezel, hinge_obj]


def drum_lamp(col):
    """The drum light every front-loader has: a lens dome in a flat bezel on the drum ceiling, just
    inside the opening, in front of the top baffle and off the walkable floor."""
    bw, bd, bt = LAMP["bezel"]
    ceil = ROOM["ceil"]
    housing = mesh.box("drumLampHousing", (bw, bd, bt), (LAMP["x"], LAMP["y"], ceil - bt / 2), col, radius=0.003)
    seat = mesh.cylinder("lamp_seat", LAMP["lens_r"] + 0.0005, bt * 2, (LAMP["x"], LAMP["y"], ceil - bt), col, segments=32)
    mesh.boolean(housing, seat)
    screws = [mesh.cylinder(f"lamp_screw{i}", 0.003, 0.0015, (LAMP["x"] + sx * (bw / 2 - 0.007), LAMP["y"], ceil - bt - 0.0007),
                            col, segments=12) for i, sx in enumerate((-1, 1))]
    materials.assign(housing, "plastic-housing")
    for s in screws:
        materials.assign(s, "metal-screw")
    housing = mesh.join([housing, *screws], "drumLampHousing")
    mesh.shade_smooth(housing)
    # Lens: a frosted dome from inside the bezel seat down to ``lens_bottom``.
    r, top, bottom = LAMP["lens_r"], ceil - 0.001, LAMP["lens_bottom"]
    h = top - bottom
    rings = []
    for f, k in ((0.0, 1.0), (0.35, 1.0), (0.6, 0.92), (0.8, 0.74), (0.93, 0.45), (1.0, 0.12)):
        rings.append([Vector((LAMP["x"] + r * k * p.x, LAMP["y"] + r * k * p.y, top - f * h))
                      for p in mesh.rounded_rect(1.0, 1.0, 1.0, 6)])
    lens = mesh.loft("drumLamp", rings, col, cap_start=True, cap_end=True)
    materials.assign(lens, "glass-lens")
    mesh.shade_smooth(lens, 60)
    return [housing, lens]


def build(col, group, origin):
    parts = [app.feet(col), app.cabinet(col, "enamel-dryer")]
    body = parts[1]

    # Drum tunnel through the body (a touch larger than the liner's outside).
    outer = profile(LINER + 0.002, floor_grow=True)
    cutter = mesh.loft("tunnel_cut", [[p + Vector((0, y, 0)) for p in outer] for y in (FRONT - 0.01, ROOM["back"] + LINER)],
                       col, cap_start=True, cap_end=True)
    mesh.boolean(body, cutter)

    # Flat deck with the lint-trap recess and its flush handle.
    top = app.deck(col, "enamel-dryer")
    slot = mesh.box("slot", (0.17, 0.03, 0.01), (-0.15, FRONT + 0.06, app.H + 0.001), col, radius=0.004)
    mesh.boolean(top, slot)
    parts.append(top)
    lint = mesh.box("lintTrap", (0.16, 0.022, 0.003), (-0.15, FRONT + 0.06, app.H - 0.0025), col, radius=0.001)
    materials.assign(lint, "plastic-lint")
    parts.append(lint)

    # Drum liner: open profile (no floor) lofted front to back with embossed ribs; flat floor plate; back wall.
    stations = [(FRONT, 0.0), (ROOM["back"], 0.0)]
    g = FRONT + 0.05
    while g < ROOM["back"] - 0.02:  # a 2 mm embossed rib every 5 cm, none on the floor
        stations += [(g - 0.004, 0.0), (g - 0.003, 0.002), (g + 0.003, 0.002), (g + 0.004, 0.0)]
        g += 0.05
    stations.sort()
    loops = []
    for yy, grow in stations:
        pts = profile(grow)
        # Open the loop at the floor: rotate so the floor segment's two ends are first and last.
        # Open the loop at the floor: start at the floor's right end, finish at its left end.
        start = max(i for i, p in enumerate(pts) if abs(p.z - ROOM["floor"]) < 1e-6)
        pts = pts[start:] + pts[:start]
        loops.append([p + Vector((0, yy, 0)) for p in pts])
    liner = mesh.loft("drum", loops, col, closed=False)
    mesh.solidify(liner, LINER, offset=1.0)
    materials.assign(liner, "steel-drum")
    mesh.shade_smooth(liner, 40)
    parts.append(liner)
    floor = mesh.box("drumFloor", (2 * ROOM["hx"], ROOM["back"] - FRONT, LINER),
                     (0, (ROOM["back"] + FRONT) / 2, ROOM["floor"] - LINER / 2), col)
    materials.assign(floor, "steel-drum")
    parts.append(floor)
    back_pts = [Vector((p.x, ROOM["back"], p.z)) for p in reversed(profile(0.0))]
    back = mesh.polygon("drumBack", back_pts, col)
    hub = mesh.cylinder("hub", 0.05, 0.01, (0, ROOM["back"] - 0.005, (ROOM["floor"] + ROOM["ceil"]) / 2), col, segments=32, axis="Y")
    back = mesh.join([back, hub], "drumBack")
    materials.assign(back, "steel-drum")
    parts.append(back)
    baffles = [mesh.box("baffle_top", (0.05, 0.36, 0.025), (0, -0.05, ROOM["ceil"] - 0.0125), col, radius=0.004)]
    for sx in (-1, 1):
        baffles.append(mesh.box(f"baffle{sx}", (0.025, 0.36, 0.05), (sx * (ROOM["hx"] - 0.0125), -0.05, 0.45), col, radius=0.004))
    baffles = mesh.join(baffles, "baffles")
    materials.assign(baffles, "plastic-baffle")
    parts.append(baffles)

    # Door trim ring on the front face, 4 mm proud.
    bezel = mesh.box("bezel", (0.36, 0.004, 0.66), (0, FRONT - 0.002, (ROOM["floor"] + ROOM["ceil"]) / 2), col, radius=0.002)
    inner = profile(0.004, floor_grow=True)
    ring_cut = mesh.loft("bezel_cut", [[p + Vector((0, y, 0)) for p in inner] for y in (FRONT - 0.02, FRONT + 0.02)],
                         col, cap_start=True, cap_end=True)
    mesh.boolean(bezel, ring_cut)
    materials.assign(bezel, "enamel-dryer")
    parts.append(bezel)

    parts += door(col)

    # Controls on the front face above the opening: a dial, four buttons, a display.
    zk = 0.785
    knobs = [mesh.cylinder("dial", 0.02, 0.006, (0.2, FRONT - 0.001, zk), col, segments=32, axis="Y")]
    knobs += [mesh.cylinder(f"button{i}", 0.006, 0.004, (x, FRONT, zk), col, segments=16, axis="Y")
              for i, x in enumerate((-0.2, -0.16, -0.12, -0.08))]
    panel = mesh.join(knobs, "panel")
    materials.assign(panel, "plastic-knob")
    mesh.shade_smooth(panel)
    parts.append(panel)
    display = mesh.box("display", (0.08, 0.004, 0.026), (0.05, FRONT + 0.001, zk), col)
    materials.assign(display, "glass-display")
    parts.append(display)

    # Exhaust collar and cord on the back.
    exhaust = mesh.cylinder("exhaust", 0.05, 0.03, (0, BACK + 0.015, 0.10), col, segments=32, axis="Y")
    materials.assign(exhaust, "metal-exhaust")
    mesh.shade_smooth(exhaust)
    parts.append(exhaust)
    # The cord runs to the shell's 240 V receptacle (laundry_shell.OUTLET_240, x 1.27 real,
    # 0.07 right of the dryer centre at 1.20), left of the vent plate, with a 30 A plug.
    parts.append(app.cord_240(col, 0.07, OUTLET_240["x"] - CENTER_X, outlet_z=OUTLET_240["z"]))
    parts += drum_lamp(col)
    return parts


if __name__ == "__main__":
    prop.run("dryer", ("enamel-dryer", "enamel-door"), build, anchor=("enamel-dryer",))
