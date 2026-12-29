"""The media console under the screen and what stands on it (issue #233, DESIGN §7.2, routes R6,
R9, hazards H1, H2).

- ``benchTop``, ``bench``, ``benchDoors``, ``drawers``, ``benchInside``: a 2.5 x 0.45 x 0.45 m
  console (100 x 18 x 18 m game) on the ``wood-console`` brush. Its top slab is the walkable
  18 m ledge (R6, R9) with 4 mm edges, flush with the subs at both ends. The front is flush with
  the brush: glass doors on the two end bays and two pairs of drawers (finger grooves, no pulls
  standing proud) in the middle, over a 2 cm toe kick. Behind the left door a game console and
  stacks of disc cases, behind the right one a power strip, the cable tangle from it and a
  streaming box: the brush is solid there, but nothing can reach the glass.
- ``receiver``, ``receiverDisplay``: an AV receiver on the ``metal-receiver`` brush, brushed
  aluminium faceplate, the volume and input knobs and a row of buttons; its top is the 26 m
  plateau with the vent grille over the back half (the H2 damage volume). The display window is
  the ``emissive-display`` brush, its own node so it can scroll.
- ``cableBox``: the gloss black cable box on the ``plastic-cablebox`` brush, an LED clock.
- ``centreSpeaker``: the centre channel on the ``fabric-speaker`` brush, cloth on the front.
- ``candle``, ``flame``: the tealight in its glass on the bench's left end (H1); the flame is
  its own node, inside the kill volume, so it can flicker.
- ``discs``: two bare discs lying on the bench top by the cable box, 1.2 mm thick (0.05 m game).

Modelled in game numbers through ``_place.Frame``; the prop origin is the console's footprint
centre on the carpet.
"""

import math
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402
from _screenwall import (  # noqa: E402
    BENCH, CABLE_BOX, CANDLE, CENTRE, DISPLAY, EDGE, RECEIVER, VENTS, WALL_Z, face_away_from, lathe,
)

TOP = BENCH["top"]
FRONT = BENCH["z1"]
BACK = WALL_Z + 0.1
SLAB = 1.2
KICK = {"h": 1.2, "depth": 0.8}
OPEN = {"y0": 2.0, "y1": TOP - SLAB - 0.6}  # door and drawer openings between the rails
INNER_BACK = -66.0  # the bays' back panel
SHELF_Y = 8.8
BAYS = ((-49.0, -25.5), (-24.5, -0.5), (0.5, 24.5), (25.5, 49.0))  # glass, drawers, drawers, glass


def bench(F, col):
    b = BENCH
    top = F.box("benchTop", (b["x0"], TOP - SLAB, BACK), (b["x1"], TOP, FRONT), col, radius=EDGE)
    materials.assign(top, "wood-console")

    parts = []
    # Ends, the toe kick, the bottom and top rails, the dividers, the back panel and the shelves.
    for x0, x1 in ((b["x0"], b["x0"] + 1.0), (b["x1"] - 1.0, b["x1"])):
        parts.append(F.box("end", (x0, 0.0, BACK), (x1, TOP - SLAB, FRONT), col, radius=0.003))
    parts.append(F.box("kick", (b["x0"] + 1.0, 0.0, BACK), (b["x1"] - 1.0, KICK["h"], FRONT - KICK["depth"]), col))
    parts.append(F.box("bottom", (b["x0"] + 1.0, KICK["h"], BACK), (b["x1"] - 1.0, OPEN["y0"], FRONT), col, radius=0.002))
    parts.append(F.box("rail", (b["x0"] + 1.0, OPEN["y1"], INNER_BACK), (b["x1"] - 1.0, TOP - SLAB, FRONT), col))
    for x in (-25.0, 0.0, 25.0):
        parts.append(F.box("divider", (x - 0.5, OPEN["y0"], INNER_BACK), (x + 0.5, OPEN["y1"], FRONT), col, radius=0.002))
    parts.append(F.box("back", (b["x0"] + 1.0, OPEN["y0"], BACK), (b["x1"] - 1.0, OPEN["y1"], INNER_BACK), col))
    for x0, x1 in (BAYS[0], BAYS[3]):
        parts.append(F.box("shelf", (x0, SHELF_Y, INNER_BACK), (x1, SHELF_Y + 0.6, FRONT - 1.0), col, radius=0.002))
    for o in parts:
        materials.assign(o, "wood-console")
    carcass = mesh.join(parts, "bench")

    doors = []
    for (x0, x1), knob_x in ((BAYS[0], BAYS[0][1] - 1.6), (BAYS[3], BAYS[3][0] + 1.6)):
        pane = F.box("pane", (x0 + 0.2, OPEN["y0"] + 0.2, FRONT - 0.25), (x1 - 0.2, OPEN["y1"] - 0.2, FRONT), col,
                     radius=0.001, segments=1)
        materials.assign(pane, "glass-door")
        knob = mesh.cylinder("knob", F.len(0.45), F.len(0.18), tuple(F.p(knob_x, 9.0, FRONT + 0.09)), col, segments=16,
                             axis="Y")
        materials.assign(knob, "metal-knob")
        hinge = [F.box("hinge", (x, y - 0.6, FRONT - 0.3), (x + 0.4 * (1 if x < knob_x else -1), y + 0.6, FRONT + 0.05), col)
                 for x in ((x0 + 0.2) if knob_x > x0 + 5 else (x1 - 0.2),) for y in (OPEN["y0"] + 2.0, OPEN["y1"] - 2.0)]
        for h in hinge:
            materials.assign(h, "metal-knob")
        doors += [pane, knob] + hinge
    door_obj = mesh.join(doors, "benchDoors")

    fronts = []
    for x0, x1 in (BAYS[1], BAYS[2]):
        mid = (OPEN["y0"] + OPEN["y1"]) / 2
        for y0, y1 in ((OPEN["y0"] + 0.2, mid - 0.2), (mid + 0.2, OPEN["y1"] - 0.2)):
            f = F.box("drawer", (x0 + 0.2, y0, FRONT - 0.6), (x1 - 0.2, y1, FRONT), col, radius=0.003)
            # A finger groove under the top edge instead of a pull.
            groove = F.box("groove", (x0 + 3.0, y1 - 1.1, FRONT - 0.12), (x1 - 3.0, y1 - 0.5, FRONT + 0.01), col)
            materials.assign(f, "wood-console")
            materials.assign(groove, "wood-drawergroove")
            fronts += [f, groove]
    drawer_obj = mesh.join(fronts, "drawers")
    return [top, carcass, door_obj, drawer_obj, inside(F, col)]


def case_stack(F, col, x0, z0, count, y0, rng):
    """Disc cases (19 x 13.5 x 1.4 cm) stacked flat, each a little askew."""
    out = []
    for k in range(count):
        dx, dz = rng.uniform(-0.25, 0.25), rng.uniform(-0.25, 0.25)
        y = y0 + 0.56 * k
        c = F.box("case", (x0 + dx, y, z0 + dz), (x0 + 5.4 + dx, y + 0.54, z0 + 7.6 + dz), col, radius=0.0015, segments=2)
        out.append(c)
    return out


def inside(F, col):
    rng = random.Random(233)
    parts = []
    # Left bay: a game console on the floor of the bay, disc cases on the shelf.
    console = F.box("console", (-46.0, OPEN["y0"], -63.5), (-32.0, OPEN["y0"] + 2.6, -55.0), col, radius=0.003)
    materials.assign(console, "plastic-console")
    led = F.box("led", (-45.0, OPEN["y0"] + 1.2, -55.05), (-39.0, OPEN["y0"] + 1.35, -54.95), col)
    materials.assign(led, "emissive-led")
    cases = case_stack(F, col, -47.5, -62.0, 5, SHELF_Y + 0.6, rng) + case_stack(F, col, -40.0, -61.0, 3, SHELF_Y + 0.6, rng)
    cases += case_stack(F, col, -32.5, -61.5, 2, OPEN["y0"], rng)
    for c in cases:
        materials.assign(c, "plastic-disccase")
    parts += [console, led] + cases

    # Right bay: the power strip, its plugs and the tangle, a streaming box and more cases on the shelf.
    strip = F.box("strip", (28.0, OPEN["y0"], -64.0), (44.0, OPEN["y0"] + 1.1, -61.2), col, radius=0.002)
    materials.assign(strip, "plastic-powerstrip")
    plugs = []
    plug_x = [30.0, 33.5, 37.0, 40.5]
    for x in plug_x:
        plugs.append(F.box("plug", (x - 0.8, OPEN["y0"] + 1.1, -63.4), (x + 0.8, OPEN["y0"] + 2.3, -61.8), col,
                           radius=0.002, segments=2))
    for p in plugs:
        materials.assign(p, "plastic-plug")
    box = F.box("streamer", (28.0, SHELF_Y + 0.6, -62.0), (36.0, SHELF_Y + 1.8, -56.0), col, radius=0.004)
    materials.assign(box, "plastic-streamer")
    more = case_stack(F, col, 38.5, -61.5, 4, SHELF_Y + 0.6, rng)
    for c in more:
        materials.assign(c, "plastic-disccase")
    cords = []
    for i, x in enumerate(plug_x):
        # Each cord out of its plug, loops on the bay floor and out through the back toward the receiver.
        pts = [(x, OPEN["y0"] + 2.3, -62.6), (x + rng.uniform(-1, 1), OPEN["y0"] + 3.2, -60.5)]
        for _ in range(3):
            pts.append((rng.uniform(27.0, 47.0), OPEN["y0"] + 0.25 + rng.uniform(0.0, 0.5), rng.uniform(-60.0, -53.5)))
        pts += [(31.0 + 4.0 * i, OPEN["y0"] + 4.0, -63.0), (31.0 + 4.0 * i, SHELF_Y - 1.0, INNER_BACK + 0.4),
                (31.0 + 4.0 * i, SHELF_Y - 1.0, INNER_BACK - 0.6)]
        cords.append(F.tube("cord", pts, 0.18, col, sides=6, resolution=6))
    cords = mesh.join(cords, "cords")
    materials.assign(cords, "rubber-cable")
    parts += [strip, box, cords] + plugs + more
    return mesh.join(parts, "benchInside")


def receiver(F, col):
    r = RECEIVER
    face_z = r["z1"] - 0.6
    chassis = F.box("chassis", (r["x0"] + 0.2, TOP + 0.4, BACK), (r["x1"] - 0.2, r["top"], face_z), col, radius=0.003)
    materials.assign(chassis, "metal-receiver")
    vent = F.box("vent", (VENTS["x0"], r["top"] - 0.1, VENTS["z0"] + 0.5), (VENTS["x1"], r["top"] + 0.02, VENTS["z1"]), col)
    materials.assign(vent, "metal-vent")
    slats = []
    for k in range(1, 12):  # dark slots across the vent panel
        z = VENTS["z0"] + 0.5 + k * (VENTS["z1"] - VENTS["z0"] - 0.5) / 12
        slats.append(F.box("slot", (VENTS["x0"] + 0.5, r["top"] - 0.05, z - 0.12), (VENTS["x1"] - 0.5, r["top"] + 0.03, z + 0.12),
                           col))
    slats = mesh.join(slats, "slots")
    materials.assign(slats, "plastic-vent")
    face = F.box("faceplate", (r["x0"], TOP + 0.4, face_z), (r["x1"], r["top"], r["z1"]), col, radius=EDGE)
    materials.assign(face, "metal-faceplate")
    knobs = []
    for x, rad in ((41.4, 1.4), (28.4, 0.9)):
        knobs.append(mesh.cylinder("knob", F.len(rad), F.len(0.18), tuple(F.p(x, 22.2, r["z1"] + 0.09)), col, segments=32,
                                   axis="Y", radius_top=F.len(rad * 0.94)))
    knobs = mesh.join(knobs, "knobs")
    materials.assign(knobs, "metal-knob")
    mesh.shade_smooth(knobs, 40)
    buttons = [F.box("button", (x - 0.45, 19.3, r["z1"] - 0.02), (x + 0.45, 19.8, r["z1"] + 0.08), col)
               for x in (31.0, 32.6, 34.2, 35.8, 37.4, 39.0)]
    buttons = mesh.join(buttons, "buttons")
    materials.assign(buttons, "plastic-button")
    feet = [F.cyl("foot", (x, TOP, z), 0.7, 0.4, col, segments=12) for x in (r["x0"] + 1.6, r["x1"] - 1.6)
            for z in (BACK + 1.6, face_z - 1.6)]
    feet = mesh.join(feet, "feet")
    materials.assign(feet, "metal-foot")
    body = mesh.join([chassis, vent, slats, face, knobs, buttons, feet], "receiver")

    d = DISPLAY
    display = F.box("receiverDisplay", (d["x0"], d["y0"], r["z1"] - 0.05), (d["x1"], d["y1"], r["z1"] + d["depth"]), col,
                    radius=0.001, segments=1)
    materials.assign(display, "emissive-display")
    return [body, display]


def cable_box(F, col):
    c = CABLE_BOX
    body = F.box("cableBox", (c["x0"], TOP + 0.3, BACK), (c["x1"], c["top"], c["z1"]), col, radius=EDGE)
    materials.assign(body, "plastic-cablebox")
    clock = F.box("clock", (-38.0, 21.6, c["z1"] - 0.05), (-32.0, 23.0, c["z1"] + 0.06), col)
    materials.assign(clock, "emissive-cablebox")
    ir = F.box("ir", (-30.0, 21.8, c["z1"] - 0.05), (-28.4, 22.8, c["z1"] + 0.04), col)
    materials.assign(ir, "plastic-irwindow")
    feet = [F.cyl("foot", (x, TOP, z), 0.6, 0.3, col, segments=12) for x in (c["x0"] + 1.5, c["x1"] - 1.5)
            for z in (BACK + 1.5, c["z1"] - 1.5)]
    feet = mesh.join(feet, "feet")
    materials.assign(feet, "rubber-foot")
    return [mesh.join([body, clock, ir, feet], "cableBox")]


def centre_speaker(F, col):
    c = CENTRE
    cab = F.box("cab", (c["x0"], TOP + 0.3, c["z0"]), (c["x1"], c["top"], c["z1"] - 0.3), col, radius=EDGE)
    materials.assign(cab, "wood-centre")
    cloth = F.box("cloth", (c["x0"] + 0.4, TOP + 0.7, c["z1"] - 0.3), (c["x1"] - 0.4, c["top"] - 0.4, c["z1"]), col,
                  radius=0.003)
    materials.assign(cloth, "fabric-speaker")
    badge = F.box("badge", (-1.0, TOP + 1.0, c["z1"] - 0.02), (1.0, TOP + 1.4, c["z1"] + 0.05), col)
    materials.assign(badge, "metal-badge")
    feet = [F.cyl("foot", (x, TOP, z), 0.6, 0.3, col, segments=12) for x in (c["x0"] + 1.5, c["x1"] - 1.5)
            for z in (c["z0"] + 1.5, c["z1"] - 1.8)]
    feet = mesh.join(feet, "feet")
    materials.assign(feet, "rubber-foot")
    return [mesh.join([cab, cloth, badge, feet], "centreSpeaker")]


def candle(F, col):
    c = CANDLE
    xz = (c["x"], c["z"])
    y0 = TOP
    glass = lathe("glass", F, col, "y", xz, [(0.0, y0), (c["r"] - 0.1, y0), (c["r"], y0 + 0.1), (c["r"], y0 + c["h"]),
                                             (c["r"] - 0.08, y0 + c["h"]), (c["r"] - 0.08, y0 + 0.12), (0.0, y0 + 0.12)],
                  segments=32)
    materials.assign(glass, "glass-candle")
    tin = lathe("tin", F, col, "y", xz, [(0.0, y0 + 0.12), (0.62, y0 + 0.12), (0.64, y0 + 0.6), (0.6, y0 + 0.6),
                                         (0.6, y0 + 0.52), (0.0, y0 + 0.52)], segments=28)
    materials.assign(tin, "metal-tealight")
    wax = F.cyl("wax", (c["x"], y0 + 0.5, c["z"]), 0.6, 0.04, col, segments=28)
    materials.assign(wax, "plastic-wax")
    wick = F.cyl("wick", (c["x"], y0 + 0.5, c["z"]), 0.035, 0.28, col, segments=6)
    materials.assign(wick, "fabric-wick")
    body = mesh.join([glass, tin, wax, wick], "candle")
    mesh.shade_smooth(body, 50)

    # The flame: a teardrop from the wick's tip, 1.6 m (4 cm) tall.
    base = y0 + 0.84  # just over the wick, inside the kill volume
    prof = [(0.0, base), (0.14, base + 0.12), (0.26, base + 0.4), (0.27, base + 0.6), (0.2, base + 0.95),
            (0.09, base + 1.35), (0.0, base + 1.65)]
    flame = lathe("flame", F, col, "y", xz, prof, segments=16)
    face_away_from(flame, F.p(c["x"], base + 0.6, c["z"]))
    materials.assign(flame, "emissive-flame")
    mesh.shade_smooth(flame, 80)
    return [body, flame]


def discs(F, col):
    out = []
    for (x, z, y) in ((-23.0, -55.4, TOP), (-20.2, -54.8, TOP + 0.05)):
        d = lathe("disc", F, col, "y", (x, z), [(0.3, y), (2.4, y), (2.4, y + 0.048), (0.3, y + 0.048), (0.3, y)],
                  segments=40)
        out.append(d)
    obj = mesh.join(out, "discs")
    materials.assign(obj, "plastic-disc")
    return [obj]


MATERIALS = ("wood-console", "metal-receiver", "emissive-display", "plastic-cablebox", "fabric-speaker", "glass-candle")


def build(col, group, origin):
    F = Frame(origin)
    return bench(F, col) + receiver(F, col) + cable_box(F, col) + centre_speaker(F, col) + candle(F, col) + discs(F, col)


if __name__ == "__main__":
    prop.run("console", MATERIALS, build, view=(0.35, 0.5, 0.8))
