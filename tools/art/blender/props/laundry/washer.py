"""Top-loading washer, the pattern prop (issue #139, docs/ART.md "The prop pattern").

0.6 x 0.6 x 0.85 m real; the lid stands open along the back edge over a 0.1 m
console, and the tub below the square 0.3 m opening is the water kill volume
of docs/DESIGN.md section 7.1. Every walkable surface of the ``enamel-washer``
and ``enamel-lid`` brushes (rims at 0.85, tub floor 0.5, lid top 1.35,
console 0.85..0.95, the 0.6 wide cabinet that leaves the 4 m gap) is matched
within 5 mm real (0.2 m game); ``tests/art/props.test.ts`` checks the sidecar.
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Matrix, Vector  # noqa: E402

from lib import materials, mesh, prop  # noqa: E402
from props.laundry import _appliance as app  # noqa: E402

OPENING = 0.30  # square tub opening (12 m game), corners rounded 15 mm
TUB_FLOOR = 0.50  # drum floor (20 m game)
WATER = 0.75  # water surface (30 m game)
CONSOLE = {"depth": 0.0375, "height": 0.10}  # the back strip the lid brush starts from
LID = {"height": 0.40, "thick": 0.0375}  # on the console: top at 0.85 + 0.5 = 1.35
BACK = app.D / 2
DECK_OVERLAP = 0.02  # the tub wall ends this far up inside the deck


def build(col, group, origin):
    parts = [app.feet(col), app.cabinet(col, "enamel-washer")]
    body = parts[1]

    # Tub well cut through the body; the deck gets the exact 0.3 m opening.
    half = OPENING / 2
    cutter = mesh.box("well_cut", (OPENING + 0.01, OPENING + 0.01, 0.5), (0, 0, TUB_FLOOR - 0.01 + 0.25), col, radius=0.02)
    mesh.boolean(body, cutter)
    top = app.deck(col, "enamel-washer")
    hole = mesh.box("hole", (OPENING, OPENING, 0.1), (0, 0, app.H), col, radius=0.015, segments=4)
    mesh.boolean(top, hole)
    mesh.bevel(top, 0.003, 2)  # softens the opening's edge after the cut
    parts.append(top)

    # Tub: an open rounded-square cup, 4 mm steel, floor top exactly at TUB_FLOOR.
    rim = mesh.rounded_rect(half, half, 0.015, 4)
    tub = mesh.loft("tub", [[p + Vector((0, 0, z)) for p in rim]
                            for z in (TUB_FLOOR, TUB_FLOOR + 0.1, app.H - DECK_OVERLAP)], col, cap_start=True)
    mesh.solidify(tub, 0.004, offset=1.0)
    materials.assign(tub, "steel-tub")
    mesh.shade_smooth(tub)
    parts.append(tub)

    # Agitator: a tapered post with four vanes on a skirt, all under the water line.
    post = mesh.cylinder("post", 0.035, 0.22, (0, 0, TUB_FLOOR + 0.11), col, segments=24, radius_top=0.025)
    cap = mesh.cylinder("cap", 0.03, 0.012, (0, 0, TUB_FLOOR + 0.226), col, segments=24, radius_top=0.02)
    skirt = mesh.cylinder("skirt", 0.10, 0.04, (0, 0, TUB_FLOOR + 0.02), col, segments=32, radius_top=0.05)
    vanes = []
    for i in range(4):
        v = mesh.box(f"vane{i}", (0.004, 0.055, 0.16), (0, 0.055, TUB_FLOOR + 0.12), col, radius=0.001)
        v.data.transform(Matrix.Rotation(i * 1.5708, 4, "Z"))
        vanes.append(v)
    agitator = mesh.join([post, cap, skirt, *vanes], "agitator")
    materials.assign(agitator, "plastic-agitator")
    mesh.shade_smooth(agitator)
    parts.append(agitator)

    # Standing water: one flat face at the kill volume's top.
    water = mesh.plate("water", mesh.rounded_rect(half - 0.001, half - 0.001, 0.015, 4), WATER, col)
    materials.assign(water, "water-tub")
    parts.append(water)

    # Console along the back strip, knobs recessed so they sit a hair inside its face.
    cy = BACK - CONSOLE["depth"] / 2
    console = mesh.box("console", (app.W, CONSOLE["depth"], CONSOLE["height"]), (0, cy, app.H + CONSOLE["height"] / 2),
                       col, radius=app.EDGE)
    face = BACK - CONSOLE["depth"]
    groove = mesh.box("groove", (0.52, 0.012, 0.05), (0, face, app.H + CONSOLE["height"] / 2), col, radius=0.003)
    mesh.boolean(console, groove)
    materials.assign(console, "enamel-washer")
    parts.append(console)
    zk = app.H + CONSOLE["height"] / 2
    knobs = [mesh.cylinder("dial", 0.02, 0.008, (0.18, face + 0.003, zk), col, segments=32, axis="Y")]
    knobs += [mesh.cylinder(f"knob{i}", 0.008, 0.008, (x, face + 0.003, zk), col, segments=20, axis="Y")
              for i, x in enumerate((-0.20, -0.14, -0.08))]
    knobs = mesh.join(knobs, "knobs")
    materials.assign(knobs, "plastic-knob")
    mesh.shade_smooth(knobs)
    parts.append(knobs)
    display = mesh.box("display", (0.09, 0.004, 0.028), (0.05, face + 0.004, zk), col)
    materials.assign(display, "glass-display")
    parts.append(display)

    # Lid standing on the console, its underside (toward the room) a shallow inset panel.
    lid_z = app.H + CONSOLE["height"]
    lid = mesh.box("lid", (app.W, LID["thick"], LID["height"]), (0, BACK - LID["thick"] / 2, lid_z + LID["height"] / 2),
                   col, radius=0.006)
    mesh.inset(lid, lambda c, n: n.y < -0.9 and abs(c.x) < 0.01 and abs(c.z - lid_z - LID["height"] / 2) < 0.01, 0.02, -0.003)
    materials.assign(lid, "enamel-lid")
    mesh.shade_smooth(lid)
    parts.append(lid)
    hinge = mesh.join([mesh.cylinder(f"knuckle{i}", 0.006, 0.08, (x, BACK - 0.006, lid_z), col, segments=16, axis="X")
                       for i, x in enumerate((-0.2, 0.2))], "hinge")
    materials.assign(hinge, "metal-hinge")
    mesh.shade_smooth(hinge)
    parts.append(hinge)

    # Rear hoses to the wall (hot, cold, drain), inlet valves and the cord.
    wall = BACK + app.WALL_GAP
    hoses = []
    for sx in (-1, 1):
        x = sx * 0.06
        hoses.append(mesh.tube(f"inlet{sx}", [(x, BACK, 0.70), (x, BACK + 0.05, 0.74), (x + sx * 0.02, BACK + 0.09, 0.88),
                                              (x + sx * 0.04, wall - 0.005, 1.0)], 0.008, col))
        materials.assign(hoses[-1], "rubber-hose")
    drain = mesh.tube("drain", [(0.19, BACK, 0.60), (0.20, BACK + 0.06, 0.72), (0.21, BACK + 0.12, 0.95),
                                (0.21, wall - 0.005, 1.05)], 0.012, col)
    materials.assign(drain, "rubber-drain")
    parts.append(mesh.join([*hoses, drain], "hoses"))
    inlets = mesh.join([mesh.box(f"valve{sx}", (0.03, 0.014, 0.03), (sx * 0.06, BACK + 0.006, 0.70), col, radius=0.002)
                        for sx in (-1, 1)], "inlets")
    materials.assign(inlets, "metal-inlet")
    parts.append(inlets)
    parts.append(app.cord(col, -0.22))
    return parts


if __name__ == "__main__":
    prop.run("washer", ("enamel-washer", "enamel-lid"), build)
