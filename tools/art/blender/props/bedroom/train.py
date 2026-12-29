"""The wooden toy train round the rug (issue #216, DESIGN §7.5, route R12).

Static: the track loop on its four ``wood-track`` brushes, 4 m wide and 0.4 m thick game
(10 x 1 cm real), in grooved straight pieces with the joints showing and a curved piece
in each corner square, so the loop reads as toy track while its top stays the brushes'
flat 0.4 m (the grooves are 0.15 m deep).

Moving: the train is three ``MapDef.movers`` brushes (6 x 1.4 x 3.6 m game, a 15 x 3.5 x
9 cm wooden toy car each) on one path; the sim moves them, so each car is its own node,
modelled at its mover's rest pose (``MoverDef.brush.position``, yaw 0, the long side along
x as the brush has it) for the renderer to offset by ``MoverState``. The sidecar's
``movers`` table maps node to mover index and rest position. The engine (``trainEngine``,
``wood-train``) is a flat-roofed shunter, its front toward +x, the way the path starts;
``trainCar1`` is a boxcar and ``trainCar2`` a flatcar loaded with blocks, both
``plastic-train``. Every roof is the brush top, 1.8 m, flat: riders stand on it (R12).
Wheels sit on the track top, inside the brush's footprint.

Modelled in game numbers through ``_place.Frame``; the prop origin is the track's
footprint center on the floor.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from lib import brushes, materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402

TRACK = {"x0": -16.0, "x1": 20.0, "z0": -32.0, "z1": 36.0, "w": 4.0, "h": 0.4}
GROOVE = {"off": 1.0, "w": 0.36, "depth": 0.15}
PIECE = 8.0  # straight piece length, game meters (20 cm real)
GAP = 0.05  # half the joint gap between pieces
NODES = ("trainEngine", "trainCar1", "trainCar2")
WHEEL_R = 0.3
#: Wheels ride in the grooves under the body (axles at the groove offset), the chassis sits on them.
CHASSIS_Y = TRACK["h"] + WHEEL_R + 0.05
CHASSIS_H = 0.18
ROOF = 0.1  # roof slab thickness; it overhangs the body by 0.08


def profile():
    """Track cross-section (s across, t up): flat top at 0.4 with two grooves."""
    hw, h = TRACK["w"] / 2, TRACK["h"]
    o, gw, gd = GROOVE["off"], GROOVE["w"] / 2, GROOVE["depth"]
    pts = [(-hw, 0.0), (hw, 0.0), (hw, h - 0.04), (hw - 0.04, h)]
    for c in (o, -o):
        pts += [(c + gw, h), (c + gw, h - gd), (c - gw, h - gd), (c - gw, h)]
    pts += [(-hw + 0.04, h), (-hw, h - 0.04)]
    return [(F_len(s), F_len(t)) for s, t in pts]


def F_len(g: float) -> float:  # noqa: N802 (game length to real meters, as Frame.len)
    return Frame.len(g)


def straights(F, col):
    """Straight pieces between the corner squares, each swept from the grooved profile."""
    t, hw = TRACK, TRACK["w"] / 2
    runs = [
        ((t["x0"] + hw, t["z0"]), (t["x1"] - hw, t["z0"])),
        ((t["x1"] - hw, t["z1"]), (t["x0"] + hw, t["z1"])),
        ((t["x0"], t["z1"] - hw), (t["x0"], t["z0"] + hw)),
        ((t["x1"], t["z0"] + hw), (t["x1"], t["z1"] - hw)),
    ]
    prof = profile()
    pieces = []
    for (ax, az), (bx, bz) in runs:
        length = math.hypot(bx - ax, bz - az)
        n = max(1, round(length / PIECE))
        for k in range(n):
            f0, f1 = k / n, (k + 1) / n
            p0 = (ax + (bx - ax) * f0, az + (bz - az) * f0)
            p1 = (ax + (bx - ax) * f1, az + (bz - az) * f1)
            ux, uz = (bx - ax) / length, (bz - az) / length
            a = F.p(p0[0] + ux * GAP, 0.0, p0[1] + uz * GAP)
            b = F.p(p1[0] - ux * GAP, 0.0, p1[1] - uz * GAP)
            pieces.append(mesh.sweep("piece", [a, b], prof, col))
    obj = mesh.join(pieces, "trackStraights")
    materials.assign(obj, "wood-track")
    return obj


def corners(F, col):
    """A square block in each corner with two curved grooves round its inner corner."""
    t, hw = TRACK, TRACK["w"] / 2
    blocks = []
    for cx, cz, ix, iz in ((t["x0"], t["z0"], 1, 1), (t["x1"], t["z0"], -1, 1), (t["x1"], t["z1"], -1, -1),
                           (t["x0"], t["z1"], 1, -1)):
        blk = F.box("corner", (cx - hw + GAP, 0.0, cz - hw + GAP), (cx + hw - GAP, t["h"], cz + hw - GAP), col,
                    radius=0.001, segments=1)
        inner = (cx + ix * hw, cz + iz * hw)  # the arc's center: the square's corner inside the loop
        for r in (hw - GROOVE["off"], hw + GROOVE["off"]):
            path = []
            for k in range(-1, 14):
                f = k / 12
                ang = (math.pi / 2) * f
                gx = inner[0] - ix * r * math.sin(ang)
                gz = inner[1] - iz * r * math.cos(ang)
                path.append(F.p(gx, 0.0, gz))
            gw = F_len(GROOVE["w"] / 2)
            cut = mesh.sweep("groove", path, [(-gw, F_len(t["h"] - GROOVE["depth"])), (gw, F_len(t["h"] - GROOVE["depth"])),
                                              (gw, F_len(t["h"] + 0.3)), (-gw, F_len(t["h"] + 0.3))], col)
            mesh.boolean(blk, cut)
        blocks.append(blk)
    obj = mesh.join(blocks, "trackCorners")
    materials.assign(obj, "wood-track")
    mesh.shade_smooth(obj, 40)
    return obj


def wheels(F, col, c, xs, hz, r=WHEEL_R):
    """Pairs of wheels on axles across the car at the given x offsets from center ``c``."""
    out = []
    for x in xs:
        for side in (-1, 1):
            w = mesh.cylinder("wheel", F_len(r), F_len(0.28), tuple(F.p(c[0] + x, TRACK["h"] + r, c[2] + side * hz)), col,
                              segments=20, axis="Y")
            materials.assign(w, "wood-wheel")
            out.append(w)
            hub = mesh.cylinder("hub", F_len(0.14), F_len(0.34), tuple(F.p(c[0] + x, TRACK["h"] + r, c[2] + side * hz)), col,
                                segments=8, axis="Y")
            materials.assign(hub, "metal-axle")
            out.append(hub)
    return mesh.join(out, "wheels")


def chassis(F, col, c, hx, hz):
    y0 = CHASSIS_Y
    base = F.box("chassis", (c[0] - hx + 0.15, y0, c[2] - hz + 0.25), (c[0] + hx - 0.15, y0 + CHASSIS_H, c[2] + hz - 0.25), col,
                 radius=0.0015, segments=2)
    couplers = []
    for sx in (-1, 1):
        x = c[0] + sx * (hx - 0.2)
        cyl = mesh.cylinder("coupler", F_len(0.18), F_len(0.36), tuple(F.p(x, y0 + 0.1, c[2])), col, segments=12, axis="X")
        couplers.append(cyl)
    mag = mesh.join(couplers, "couplers")
    materials.assign(mag, "metal-magnet")
    materials.assign(base, "wood-chassis")
    return mesh.join([base, mag], "chassis")


def engine(F, col, c, size):
    hx, top, hz = size[0] / 2, c[1] + size[1] / 2, size[2] / 2
    y1 = CHASSIS_Y + CHASSIS_H
    body = F.box("body", (c[0] - hx + 0.15, y1, c[2] - hz + 0.12), (c[0] + hx - 0.25, top - ROOF, c[2] + hz - 0.12), col,
                 radius=0.002, segments=2)
    roof = F.box("roof", (c[0] - hx + 0.07, top - ROOF, c[2] - hz + 0.04), (c[0] + hx - 0.17, top, c[2] + hz - 0.04), col,
                 radius=0.0012, segments=2)
    paint = mesh.join([body, roof], "trainEngine")
    materials.assign(paint, "wood-train")
    # Cab windows at the back, a stripe along the hood, a headlamp and grille at the front (+x).
    deco = []
    for side in (-1, 1):
        z = c[2] + side * (hz - 0.12)
        deco.append(F.box("window", (c[0] - hx + 0.7, y1 + 0.3, z - 0.02), (c[0] - hx + 2.1, top - 0.28, z + 0.02), col))
    win = mesh.join(deco, "windows")
    materials.assign(win, "glass-trainwindow")
    stripes = [F.box("stripe", (c[0] - hx + 0.17, y1 + 0.12, c[2] + side * (hz - 0.12) - 0.015),
                     (c[0] + hx - 0.27, y1 + 0.26, c[2] + side * (hz - 0.12) + 0.015), col) for side in (-1, 1)]
    stripe = mesh.join(stripes, "stripe")
    materials.assign(stripe, "wood-trainstripe")
    lamp = mesh.cylinder("headlamp", F_len(0.22), F_len(0.12), tuple(F.p(c[0] + hx - 0.22, y1 + 0.4, c[2])), col,
                         segments=16, axis="X")
    materials.assign(lamp, "plastic-headlamp")
    return mesh.join([paint, win, stripe, lamp, chassis(F, col, c, hx, hz),
                      wheels(F, col, c, (-1.9, 0.0, 1.9), GROOVE["off"])], "trainEngine")


def boxcar(F, col, c, size, name):
    hx, top, hz = size[0] / 2, c[1] + size[1] / 2, size[2] / 2
    y1 = CHASSIS_Y + CHASSIS_H
    body = F.box("body", (c[0] - hx + 0.25, y1, c[2] - hz + 0.12), (c[0] + hx - 0.25, top - ROOF, c[2] + hz - 0.12), col,
                 radius=0.002, segments=2)
    roof = F.box("roof", (c[0] - hx + 0.17, top - ROOF, c[2] - hz + 0.04), (c[0] + hx - 0.17, top, c[2] + hz - 0.04), col,
                 radius=0.0012, segments=2)
    shell = mesh.join([body, roof], name)
    materials.assign(shell, "plastic-train")
    doors = [F.box("door", (c[0] - 1.0, y1 + 0.06, c[2] + side * (hz - 0.12) - 0.03), (c[0] + 1.0, top - 0.16, c[2] + side * (hz - 0.12) + 0.03),
                   col) for side in (-1, 1)]
    door = mesh.join(doors, "doors")
    materials.assign(door, "plastic-traindoor")
    return mesh.join([shell, door, chassis(F, col, c, hx, hz), wheels(F, col, c, (-1.9, 1.9), GROOVE["off"])], name)


def flatcar(F, col, c, size, name):
    """A low deck with a load of toy blocks strapped on, their tops the flat roof."""
    hx, top, hz = size[0] / 2, c[1] + size[1] / 2, size[2] / 2
    y1 = CHASSIS_Y + CHASSIS_H
    deck = F.box("deck", (c[0] - hx + 0.05, y1, c[2] - hz + 0.05), (c[0] + hx - 0.05, y1 + 0.2, c[2] + hz - 0.05), col,
                 radius=0.0012, segments=2)
    materials.assign(deck, "plastic-train")
    blocks = []
    nx, nz = 3, 2
    bw, bd = (2 * hx - 0.3) / nx, (2 * hz - 0.3) / nz
    for i in range(nx):
        for j in range(nz):
            x0 = c[0] - hx + 0.15 + i * bw
            z0 = c[2] - hz + 0.15 + j * bd
            b = F.box("block", (x0 + 0.04, y1 + 0.2, z0 + 0.04), (x0 + bw - 0.04, top, z0 + bd - 0.04), col, radius=0.0015,
                      segments=2)
            materials.assign(b, "wood-block" if (i + j) % 2 else "plastic-block")
            blocks.append(b)
    strap = F.box("strap", (c[0] - 0.2, y1 + 0.2, c[2] - hz + 0.1), (c[0] + 0.2, top + 0.02, c[2] + hz - 0.1), col)
    materials.assign(strap, "fabric-strap")
    return mesh.join([deck, *blocks, strap, chassis(F, col, c, hx, hz), wheels(F, col, c, (-1.9, 1.9), GROOVE["off"])], name)


def build(col, group, origin):
    F = Frame(origin)
    movers = brushes.load_mapdef().get("movers", [])
    if len(movers) != 3:
        raise SystemExit(f"train: expected three movers, found {len(movers)}")
    parts = [straights(F, col), corners(F, col)]
    for k, (m, name) in enumerate(zip(movers, NODES)):
        b = m["brush"]
        c = (b["position"]["x"], b["position"]["y"], b["position"]["z"])
        size = (b["size"]["x"], b["size"]["y"], b["size"]["z"])
        builder = (engine if k == 0 else boxcar if k == 1 else flatcar)
        obj = builder(F, col, c, size) if k == 0 else builder(F, col, c, size, name)
        obj.name = name
        mesh.shade_smooth(obj, 35)
        parts.append(obj)
    return parts


def sidecar():
    movers = brushes.load_mapdef().get("movers", [])
    return {"movers": {name: {"index": k, "rest": movers[k]["brush"]["position"]} for k, name in enumerate(NODES)}}


if __name__ == "__main__":
    prop.run("train", ("wood-track",), build, view=(0.55, 0.75, 0.6), sidecar=sidecar())
