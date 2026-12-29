"""The Home Theater shell (issue #234, docs/ART.md "The room pattern").

The room the brushes promise, 4.5 x 3.5 x 2.5 m real (180 x 140 x 100 game), modelled as the
slabs the ``shell`` brushes are, so the sidecar bounds match them: carpet top at z 0, wall faces
at x +-2.25 and y +-1.75, ceiling at 2.5, every slab 25 mm (1 m game) thick. On and in them:

- wall-to-wall carpet (``carpet-floor``), one slab the size of its brush: the design's "dim
  room" has nothing cut into its floor;
- painted drywall on four walls (one id, ``wall-paint``) with tape seams feathered into the
  face, nail pops and a vacuum-cleaner scuff groove above the baseboard (``wood-trim``) behind
  the couch, the baseboard stopped at the door casing;
- the ceiling (``ceiling-drywall``) with its sheet joints feathered in and a smoke detector by
  the door. **No ceiling fixture**: ``MapDef.lights`` has no ceiling light, the screen and the
  sconces light the room (DESIGN section 7.2);
- the two wall sconces on the ``metal-sconce`` brushes (a 10 x 10 cm box, 5 cm deep, 1.65 m
  up each side wall): a brushed cube body filling its brush, a candelabra socket on its face
  and an exposed 4 cm frosted globe (``glass-bulb``) whose centre is the ``MapDef`` sconce
  light, 2.5 cm in front of the body. The light sits in front of its brush, not inside it, so
  the sconce is a bare-globe cube, not a shaded uplight: the globe is what the room sees;
- **no window**: the design (section 7.2) lists none, the ``MapDef`` has no ``glass-window``
  brush and no ``directional`` light, and a home theater is the one room of the house that is
  blacked out on purpose. The test asserts the absence, so a later window is a deliberate
  layout change;
- the door on the right wall where the ``wood-door`` brush is (0.8 x 2.1 m behind the couch):
  a 35 mm two-panel slab in a blind pocket, its room face on the brush, casing, lever and
  hinges on the front-wall side, the switch inside it;
- two duplex outlets: low on the screen wall past the right subwoofer (the gear's circuit) and
  low on the front wall behind the couch.

Real meters, Z-up, origin at the room's floor centre, the screen wall toward +Y (game -Z).
Export: ``public/maps/theater/room/shell.glb`` + ``shell.bounds.json``;
``tests/art/theater-room.test.ts`` checks the sidecar against the brushes.

    npm run art:room -- theater           # tools/art/blender/run.sh rooms/theater_shell.py
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mathutils import Vector  # noqa: E402

from lib import brushes, materials, mesh, prop, units  # noqa: E402
from lib.shell import (  # noqa: E402
    DRYWALL, Room, baseboard, feather_bands, nail_pops, plate, plate_pocket, scuff, span, sphere,
    tape_seams, wall_slab,
)

#: The brushes the shell stands for: the slabs plus the door and the sconces on them.
SHELL_MATERIALS = ("carpet-floor", "ceiling-drywall", "wall-paint", "wood-door", "metal-sconce")
SLAB_MATERIALS = ("carpet-floor", "ceiling-drywall", "wall-paint")

SCUFF = {"z": 0.10, "height": 0.012, "depth": 0.0008}
DOOR = {"thick": 0.035, "gap": 0.012, "casing_w": 0.065, "casing_t": 0.016, "panel_inset": 0.11, "panel_depth": 0.006}
DETECTOR = {"x": 1.5, "y": -1.0, "r": 0.06, "h": 0.028}
#: The sconce: a cube body on its brush, a socket stub and the globe centred on the MapDef light.
SCONCE = {"bevel": 0.003, "socket_r": 0.011, "globe_r": 0.02}
OUTLETS = {"gear": {"side": "back", "along": 1.95, "z": 0.3}, "couch": {"side": "front", "along": 0.6, "z": 0.3}}
SWITCH = {"along": -0.55, "z": 1.2}  # on the right wall, inside the door (y toward the room's middle)


# ---------------------------------------------------------------------------
# The room, read from the brushes
# ---------------------------------------------------------------------------


class Theater(Room):
    def __init__(self, group, mapdef):
        by = {}
        for b in group:
            by.setdefault(b.material, []).append(b)
        super().__init__(by["carpet-floor"], by["wall-paint"], by["ceiling-drywall"])
        o = (0.0, 0.0, 0.0)
        self.door = brushes.local_bounds(by["wood-door"], o)
        # The sconces, left (-x) then right, each with the MapDef point light nearest its centre.
        self.sconces = []
        points = [ld for ld in mapdef.get("lights", []) if ld["kind"] == "point"]
        for b in sorted(by["metal-sconce"], key=lambda b: b.position[0]):
            lo, hi = brushes.local_bounds(b, o)
            centre = Vector(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2))
            light = min(points, key=lambda ld: (units.blender_from_game(ld["position"]) - centre).length)
            self.sconces.append({"lo": lo, "hi": hi, "light": units.blender_from_game(light["position"])})
        back = self.wall("back")
        self.wall_t = back["hi"][1] - back["face"]


# ---------------------------------------------------------------------------
# Floor
# ---------------------------------------------------------------------------


def floor(R, col):
    """One carpet slab the size of the floor brush."""
    slab = span("floor", R.floor_lo, R.floor_hi, col)
    materials.assign(slab, "carpet-floor")
    return slab


# ---------------------------------------------------------------------------
# Walls
# ---------------------------------------------------------------------------


def walls(R, col):
    """Four slabs with seams, pops, the scuff groove and the pockets the door and boxes cut."""
    HX, HY, H = R.hx, R.hy, R.h
    parts = []

    # --- back wall (+Y), the screen wall: the gear outlet past the right sub ----------------
    back = wall_slab(R, "back", col)
    plate_pocket(back, (OUTLETS["gear"]["along"], HY, OUTLETS["gear"]["z"]), (0, -1, 0), col)
    tape_seams(back, (-HX, HY, 0), (1, 0, 0), (0, H), (0, -1, 0), 2 * HX, extra_vertical=(1.2,))
    pops = nail_pops("pops", col, (-HX, HY, 0), (1, 0, 0), (0, -1, 0),
                     [(DRYWALL["stud"] * 2, 2.1), (DRYWALL["stud"] * 6, 1.95), (DRYWALL["stud"] * 9, 2.3)])
    back = mesh.join([back, pops], "wallBack")
    materials.assign(back, "wall-paint")
    parts.append(back)

    # --- front wall (-Y), behind the couch: an outlet and the vacuum's scuff ------------------
    front = wall_slab(R, "front", col)
    plate_pocket(front, (OUTLETS["couch"]["along"], -HY, OUTLETS["couch"]["z"]), (0, 1, 0), col)
    scuff(front, (-1.6, -HY - 0.001, SCUFF["z"]), (1.4, -HY + SCUFF["depth"], SCUFF["z"] + SCUFF["height"]), col)
    tape_seams(front, (-HX, -HY, 0), (1, 0, 0), (0, H), (0, 1, 0), 2 * HX, extra_vertical=(1.2,))
    pops = nail_pops("pops", col, (-HX, -HY, 0), (1, 0, 0), (0, 1, 0),
                     [(DRYWALL["stud"] * 3, 1.5), (DRYWALL["stud"] * 7, 0.6), (DRYWALL["stud"] * 10, 1.8)])
    front = mesh.join([front, pops], "wallFront")
    materials.assign(front, "wall-paint")
    parts.append(front)

    # --- left wall (-X): the left sconce stands on its face ----------------------------------
    left = wall_slab(R, "left", col)
    tape_seams(left, (-HX, -HY, 0), (0, 1, 0), (0, H), (1, 0, 0), 2 * HY)
    pops = nail_pops("pops", col, (-HX, -HY, 0), (0, 1, 0), (1, 0, 0), [(DRYWALL["stud"] * 2, 1.0), (DRYWALL["stud"] * 7, 2.05)])
    left = mesh.join([left, pops], "wallLeft")
    materials.assign(left, "wall-paint")
    parts.append(left)

    # --- right wall (+X): the door pocket and the switch box ---------------------------------
    right = wall_slab(R, "right", col)
    (x0, y0, z0), (x1, y1, z1) = R.door
    d = DOOR
    pocket_back = HX + (d["thick"] - (HX - x0)) + 0.001  # the slab's back face, in the wall
    mesh.boolean(right, span("door_cut", (HX - 0.001, y0 - 0.002, -0.01), (pocket_back, y1 + 0.002, z1 + 0.002), col))
    plate_pocket(right, (HX, SWITCH["along"], SWITCH["z"]), (-1, 0, 0), col)
    tape_seams(right, (HX, -HY, 0), (0, 1, 0), (0, H), (-1, 0, 0), 2 * HY)
    pops = nail_pops("pops", col, (HX, -HY, 0), (0, 1, 0), (-1, 0, 0), [(DRYWALL["stud"] * 6, 1.35), (DRYWALL["stud"] * 8, 2.1)])
    right = mesh.join([right, pops], "wallRight")
    materials.assign(right, "wall-paint")
    parts.append(right)
    for p in parts:
        mesh.shade_smooth(p, 40)
    return parts


# ---------------------------------------------------------------------------
# Ceiling and the smoke detector
# ---------------------------------------------------------------------------


def ceiling(R, col):
    ox, oy, H, T = R.outer[0], R.outer[1], R.h, R.t
    out = span("ceiling", (-ox, -oy, H), (ox, oy, R.outer[2]), col)
    # The sheet joints: one along x at y 0, one across at each sheet width, feathered into the face.
    feather_bands(out, (0.0, 0.0, H), (1, 0, 0), (0, 1, 0), (0, 0, -1),
                  [("v", 0.0, -R.hx, R.hx), ("u", DRYWALL["sheet"], -R.hy, R.hy), ("u", -DRYWALL["sheet"], -R.hy, R.hy)])
    materials.assign(out, "ceiling-drywall")
    mesh.shade_smooth(out, 40)
    return out


def detector(R, col):
    d = DETECTOR
    body = mesh.cylinder("detector", d["r"], d["h"], (d["x"], d["y"], R.h - d["h"] / 2), col, segments=40, radius_top=d["r"] - 0.01)
    mesh.bevel(body, 0.004, 2)
    materials.assign(body, "plastic-detector")
    mesh.shade_smooth(body, 40)
    return body


# ---------------------------------------------------------------------------
# Sconces
# ---------------------------------------------------------------------------


def sconces(R, col):
    """Each sconce: a brushed cube on its brush, a socket stub on its room face and the frosted
    globe centred on the MapDef light. Parts ``sconceLeft``/``sconceRight`` (the bodies the test
    holds to the brushes), ``sconceSockets`` and ``sconceBulbs``."""
    bodies, sockets, globes = [], [], []
    s = SCONCE
    for name, sc in zip(("sconceLeft", "sconceRight"), R.sconces):
        lo, hi, light = sc["lo"], sc["hi"], sc["light"]
        body = span(name, lo, hi, col, radius=s["bevel"], segments=2)
        # A shallow recessed panel on the room face, the way a cast cube sconce is finished.
        inward = 1.0 if (lo[0] + hi[0]) / 2 < 0 else -1.0  # +x into the room from the left wall
        face_x = hi[0] if inward > 0 else lo[0]
        mesh.inset(body, lambda c, n, fx=face_x, iw=inward: abs(c.x - fx) < 1e-4 and n.x * iw > 0.9, 0.008, -0.002)
        materials.assign(body, "metal-sconce")
        mesh.shade_smooth(body, 40)
        bodies.append(body)
        # The socket from the recessed face to the globe; the globe's back clears the face by 5 mm.
        stub_len = abs(light.x - face_x) - s["globe_r"] + 0.012
        stub = mesh.cylinder("socket", s["socket_r"], stub_len, (face_x + inward * (stub_len / 2 - 0.002), light.y, light.z),
                             col, segments=24, axis="X")
        sockets.append(stub)
        globes.append(sphere("globe", s["globe_r"], tuple(light), col, segments=32, rings=16))
    socket_part = mesh.join(sockets, "sconceSockets")
    materials.assign(socket_part, "metal-fixture")
    mesh.shade_smooth(socket_part, 40)
    bulbs = mesh.join(globes, "sconceBulbs")
    materials.assign(bulbs, "glass-bulb")
    mesh.shade_smooth(bulbs, 60)
    return [*bodies, socket_part, bulbs]


# ---------------------------------------------------------------------------
# Door (right wall, +X)
# ---------------------------------------------------------------------------


def door(R, col):
    """A 35 mm two-panel slab in its pocket (room face on the brush), casing, lever and hinges.
    Hinged on the front-wall side; the lever on the stile toward the room's middle."""
    HX = R.hx
    (x0, y0, z0), (x1, y1, z1) = R.door
    d = DOOR
    face_x = x0  # the brush's room-side face (12.5 mm proud of the wall plane)
    back_x = face_x + d["thick"]
    slab = span("door", (face_x, y0, d["gap"]), (back_x, y1, z1), col, radius=0.0015)
    pw = (y1 - y0) - 2 * d["panel_inset"]
    for pz0, pz1 in ((0.28, 0.28 + 0.62), (z1 - 0.16 - 0.72, z1 - 0.16)):
        mesh.boolean(slab, span("panel", (face_x - 0.01, y0 + d["panel_inset"], pz0), (face_x + d["panel_depth"], y0 + d["panel_inset"] + pw, pz1), col))
    materials.assign(slab, "wood-door")
    mesh.shade_smooth(slab, 40)

    cw, ct = d["casing_w"], d["casing_t"]
    casing = mesh.join([
        span("cas_a", (HX - ct, y0 - cw, 0), (HX, y0, z1 + cw), col, radius=0.002),
        span("cas_b", (HX - ct, y1, 0), (HX, y1 + cw, z1 + cw), col, radius=0.002),
        span("cas_h", (HX - ct, y0, z1), (HX, y1, z1 + cw), col, radius=0.002),
    ], "doorCasing")
    materials.assign(casing, "wood-trim")
    mesh.shade_smooth(casing, 40)

    # Lever handle on the latch stile (toward the room's middle, +y), rose and three hinges at y0.
    hy, hz = y1 - 0.06, 1.0
    rose = mesh.cylinder("rose", 0.03, 0.008, (face_x - 0.004, hy, hz), col, segments=32, axis="X")
    stem = mesh.cylinder("stem", 0.009, 0.05, (face_x - 0.008 - 0.025, hy, hz), col, segments=16, axis="X")
    lever = span("lever", (face_x - 0.063, hy - 0.11, hz - 0.009), (face_x - 0.045, hy + 0.012, hz + 0.009), col, radius=0.006)
    hinges = []
    for z in (0.28, z1 / 2, z1 - 0.28):
        hinges.append(span("hinge", (back_x - 0.01, y0 - 0.003, z - 0.05), (back_x - 0.002, y0 + 0.004, z + 0.05), col, radius=0.001))
    hardware = mesh.join([rose, stem, lever, *hinges], "doorHardware")
    materials.assign(hardware, "metal-hardware")
    mesh.shade_smooth(hardware, 40)
    return [slab, casing, hardware]


# ---------------------------------------------------------------------------
# Electrical
# ---------------------------------------------------------------------------


def electrical(R, col):
    HX, HY = R.hx, R.hy
    # One part per plate: a joined part's bounds would span the room and mean nothing to the test.
    gear = plate("outletGear", (OUTLETS["gear"]["along"], HY, OUTLETS["gear"]["z"]), (0, -1, 0), col, "duplex")
    couch = plate("outletCouch", (OUTLETS["couch"]["along"], -HY, OUTLETS["couch"]["z"]), (0, 1, 0), col, "duplex")
    switch = plate("switch", (HX, SWITCH["along"], SWITCH["z"]), (-1, 0, 0), col, "switch")
    return [gear, couch, switch]


# ---------------------------------------------------------------------------


def build(col, group, origin):
    mapdef = brushes.load_mapdef(prop._args().mapdef, "theater")
    R = Theater(group, mapdef)
    (_, y0, _), (_, y1, _) = R.door
    parts = [floor(R, col), *walls(R, col)]
    parts.append(baseboard(R, col, gaps=[("right", y0 - DOOR["casing_w"], y1 + DOOR["casing_w"])]))
    parts += [ceiling(R, col), detector(R, col), *sconces(R, col)]
    parts += door(R, col) + electrical(R, col)
    return parts


if __name__ == "__main__":
    prop.run("shell", SHELL_MATERIALS, build, origin=(0.0, 0.0, 0.0), out=f"{prop.map_dir()}/room")
