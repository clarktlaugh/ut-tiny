"""Utility sink in the front-left corner (issue #141, route R7).

A porcelain tub on a closed steel stand, 0.6 x 0.5 m, rim 0.85 m up. The brushes
are solid from the floor to the basin, so the stand is boxed in by panels between
its legs rather than left open. The basin is the brush's: its floor is 2.5 cm under
the 5 cm rim and a square 10 cm drain drops 32 cm to the sump (the "sumped" kill
volume), so the drain is left open and dark. Faucet on the back rim inside its
cylinder brush with a flat cap at 46 m (a nav drop link starts there), spout and
cross handles around it, and the floor drain line with its trap inside the
``metal-pipe`` brush in front. Modelled in game numbers through ``_place.Frame``.
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402

SINK = {"minX": -60, "maxX": -36, "minZ": 30, "maxZ": 50, "rimY": 34, "basinY": 33, "cx": -48, "cz": 40}
RIM = 2
SUMP = {"half": 2, "bottomY": 20}
FAUCET = {"x": -48, "z": 49, "r": 1.5, "top": 46}
PIPE = {"x": -40, "minZ": 26, "maxZ": 30, "top": 3}
EDGE = 0.004  # walkable edges (docs/ART.md section 11, rule 1)


def stand(F, col):
    """Legs at the corners and panels between them, from the floor to the tub."""
    s = SINK
    leg = 1.6
    legs = []
    for x0 in (s["minX"], s["maxX"] - leg):
        for z0 in (s["minZ"], s["maxZ"] - leg):
            legs.append(F.box("leg", (x0, 0.4, z0), (x0 + leg, SUMP["bottomY"], z0 + leg), col, radius=0.003))
    legs = mesh.join(legs, "legs")
    materials.assign(legs, "metal-leg")
    feet = [F.cyl("foot", (x, 0, z), 0.6, 0.4, col, segments=12)
            for x in (s["minX"] + 0.8, s["maxX"] - 0.8) for z in (s["minZ"] + 0.8, s["maxZ"] - 0.8)]
    feet = mesh.join(feet, "feet")
    materials.assign(feet, "rubber-foot")

    inset = 0.15
    panels = [
        F.box("front", (s["minX"] + leg, 1.6, s["minZ"] + inset), (s["maxX"] - leg, 19.8, s["minZ"] + inset + 0.2), col),
        F.box("back", (s["minX"] + leg, 1.6, s["maxZ"] - inset - 0.2), (s["maxX"] - leg, 19.8, s["maxZ"] - inset), col),
        F.box("left", (s["minX"] + inset, 1.6, s["minZ"] + leg), (s["minX"] + inset + 0.2, 19.8, s["maxZ"] - leg), col),
        F.box("right", (s["maxX"] - inset - 0.2, 1.6, s["minZ"] + leg), (s["maxX"] - inset, 19.8, s["maxZ"] - leg), col),
    ]
    # Pressed recesses on the two faces the room sees.
    for p in panels[:1] + panels[3:]:
        mesh.inset(p, lambda c, n: abs(n.y) > 0.9 or abs(n.x) > 0.9, 0.04, -0.002)
    panels = mesh.join(panels, "stand")
    materials.assign(panels, "metal-stand")
    shelf_z = 7.0
    stretchers = [
        F.box("stretcher_f", (s["minX"] + leg, shelf_z - 0.4, s["minZ"] - 0.0), (s["maxX"] - leg, shelf_z + 0.4, s["minZ"] + 0.6), col, radius=0.002),
        F.box("stretcher_r", (s["maxX"] - 0.6, shelf_z - 0.4, s["minZ"] + leg), (s["maxX"], shelf_z + 0.4, s["maxZ"] - leg), col, radius=0.002),
    ]
    stretchers = mesh.join(stretchers, "stretchers")
    materials.assign(stretchers, "metal-leg")
    return [legs, feet, panels, stretchers]


def tub(F, col):
    """Tub body up to the basin floor (33 m) with the open sump shaft, and the rim on top."""
    s = SINK
    body = F.box("tub", (s["minX"], SUMP["bottomY"], s["minZ"]), (s["maxX"], s["basinY"], s["maxZ"]), col, radius=EDGE)
    h = SUMP["half"]
    shaft = F.box("shaft", (s["cx"] - h, SUMP["bottomY"] - 1, s["cz"] - h), (s["cx"] + h, s["basinY"] + 1, s["cz"] + h),
                  col, radius=0.004, segments=2)
    mesh.boolean(body, shaft)
    materials.assign(body, "porcelain-sink")
    mesh.shade_smooth(body)

    rim = F.box("rim", (s["minX"], s["basinY"], s["minZ"]), (s["maxX"], s["rimY"], s["maxZ"]), col, radius=EDGE)
    well = F.box("well", (s["minX"] + RIM, s["basinY"] - 1, s["minZ"] + RIM), (s["maxX"] - RIM, s["rimY"] + 1, s["maxZ"] - RIM),
                 col, radius=0.012, segments=4)
    mesh.boolean(rim, well)
    materials.assign(rim, "porcelain-rim")
    mesh.shade_smooth(rim)

    # The sump's dark floor and a short pipe stub, seen down the open drain.
    bottom = F.box("sumpFloor", (s["cx"] - h + 0.05, SUMP["bottomY"], s["cz"] - h + 0.05),
                   (s["cx"] + h - 0.05, SUMP["bottomY"] + 0.1, s["cz"] + h - 0.05), col)
    materials.assign(bottom, "metal-drain")
    return [body, rim, bottom]


def faucet(F, col):
    """Column faucet inside its cylinder brush, flat cap on top; spout and handles outside it."""
    f = FAUCET
    y0 = SINK["rimY"]
    base = F.cyl("escutcheon", (f["x"], y0, f["z"]), f["r"], 0.4, col, segments=40)
    column = F.cyl("column", (f["x"], y0 + 0.4, f["z"]), 1.05, 10.2, col, segments=32)
    collar = F.cyl("collar", (f["x"], y0 + 6.0, f["z"]), 1.25, 0.6, col, segments=32)
    cap = F.cyl("cap", (f["x"], f["top"] - 1.4, f["z"]), f["r"], 1.4, col, segments=40)
    mesh.bevel(cap, 0.003, 2)
    body = mesh.join([base, column, collar, cap], "faucet")
    materials.assign(body, "chrome-faucet")
    mesh.shade_smooth(body, 40)

    spout = F.tube("spout", [(f["x"], 43.2, f["z"]), (f["x"], 44.4, f["z"] - 2.5), (f["x"], 44.0, f["z"] - 5.5),
                             (f["x"], 42.0, f["z"] - 7.0), (f["x"], 40.6, f["z"] - 7.2)], 0.42, col, sides=12)
    tip = F.cyl("aerator", (f["x"], 39.9, f["z"] - 7.2), 0.5, 0.9, col, segments=16)
    spout = mesh.join([spout, tip], "spout")
    materials.assign(spout, "chrome-faucet")

    handles, caps = [], []
    hy = 39.0
    for side in (-1, 1):
        x0 = f["x"] + side * 1.0
        stem = F.tube("stem", [(x0, hy, f["z"]), (x0 + side * 1.6, hy, f["z"])], 0.35, col, sides=12, smooth=False)
        hub = F.cyl("hub", (x0 + side * 2.2, hy - 0.5, f["z"]), 0.6, 1.0, col, segments=16)
        hx = x0 + side * 2.2
        arms = [F.tube("lever", [(hx, hy + 0.4, f["z"]), (hx, hy + 0.7, f["z"] - 1.2), (hx, hy + 0.9, f["z"] - 2.6)],
                       0.25, col, sides=8)]
        handles += [stem, hub, *arms]
        c = F.cyl("cap_" + ("hot" if side < 0 else "cold"), (x0 + side * 2.2, hy + 0.5, f["z"]), 0.45, 0.12, col, segments=16)
        materials.assign(c, "plastic-cap-hot" if side < 0 else "plastic-cap-cold")
        caps.append(c)
    handles = mesh.join(handles, "handles")
    materials.assign(handles, "chrome-faucet")
    handles = mesh.join([handles, *caps], "handles")
    mesh.shade_smooth(handles, 40)
    return [body, spout, handles]


def drain_pipe(F, col):
    """Drain line out of the stand's front panel, through a trap dip and into a floor flange."""
    x = PIPE["x"]
    r = 0.6
    hi = PIPE["top"] - r - 0.08
    pts = [(x, hi, 30.4), (x, hi, 29.5), (x, 1.0, 29.0), (x, 0.75, 28.6), (x, 1.0, 28.2),
           (x, hi, 27.7), (x, hi, 27.1), (x, 1.2, 26.95), (x, 0.0, 26.95)]
    pipe = F.tube("pipe", pts, r, col, sides=12, resolution=6)
    nuts = [F.tube("nut", [(x, hi, 29.9), (x, hi, 29.55)], r + 0.15, col, sides=12, smooth=False),
            F.tube("nut", [(x, hi, 27.6), (x, hi, 27.25)], r + 0.15, col, sides=12, smooth=False)]
    flange = F.cyl("flange", (x, 0, 26.95), 0.9, 0.25, col, segments=20)
    pipe = mesh.join([pipe, *nuts, flange], "drainPipe")
    materials.assign(pipe, "metal-pipe")
    mesh.shade_smooth(pipe, 40)
    return [pipe]


def build(col, group, origin):
    F = Frame(origin)
    return stand(F, col) + tub(F, col) + faucet(F, col) + drain_pipe(F, col)


if __name__ == "__main__":
    prop.run("sink", ("porcelain-sink", "porcelain-rim", "chrome-faucet", "metal-pipe"), build)
