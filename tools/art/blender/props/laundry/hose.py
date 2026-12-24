"""Dryer vent hose in the slot behind the machines (issue #141, route R3).

A ribbed foil duct, 15 cm across (6 m game), lies in the slot between the back wall
and the machines and climbs from the floor at x 10 to the wall vent at 40 m. Its
inside is the brush tunnel: the flat floor is the ramp plane, the sides are the
slot's walls (z -50 and -44) and the top arc has the slot's 3 m radius, reaching
the rib brushes' underside at their uphill ends. The five rib brushes are where
the duct keeps its insulated jacket (ribs 0..3, their crest at the rib top at the
uphill end) and the sheet-metal vent box (rib 4); between them the jacket and the
foil roof are torn away, so light falls in through the bare helix wire (DESIGN
section 7.1). Under the duct a boxed board ramp fills the brush wedge; at the top
end a periscope box is the landing and the louvered plate sits on the back wall.

Cross-sections are vertical (sheared along the slope), so every station's floor is
the brush plane exactly. Modelled in game numbers through ``_place.Frame``.
"""

import math
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Vector  # noqa: E402

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402

HOSE = {"startX": 10, "endX": 58, "rise": 40, "width": 6, "cz": -47}
RIBS = [16 + 10 * k for k in range(5)]  # rib centers; each rib spans cx +- 3
VENT = {"minX": 53, "maxX": 59, "minY": 40.5, "maxY": 48}
ROOM_HX = 60
HALF = HOSE["width"] / 2  # inner half width: the slot
ARC_C = 4.0  # top arc center above the floor; with radius HALF the roof is 7 m up
FOIL = 0.1  # foil thickness (2.5 mm)
CORR = {"pitch": 1.0, "depth": 0.14}  # corrugation every 2.5 cm, 3.5 mm deep
JACKET_TOP = 10.0  # rib top above the floor at the rib's uphill end
STEP = 0.25


def floor_y(x):
    """``hoseFloorY`` from the map."""
    run = HOSE["endX"] - HOSE["startX"]
    s = min(max(x - HOSE["startX"], 0), run)
    return HOSE["rise"] * s / run


def clearance(cx):
    """Underside of the rib brush centered at ``cx`` (the map's formula)."""
    return floor_y(cx + 3) + 7


def corrugation(x):
    """Inward depth of the foil at ``x``: zero in the valleys of the helix, full at the ridges."""
    return CORR["depth"] * 0.5 * (1 - math.cos(2 * math.pi * x / CORR["pitch"]))


def profile(grow=0.0, from_angle=-math.pi / 2 - 0.0001, to_angle=None, corner=0.4):
    """Inner duct cross-section without the floor, as (z offset, height) pairs.

    Starts at the back-wall end of the floor (z -HALF + corner, h 0), climbs the back
    side, crosses the top arc and comes down the machine side. ``grow`` pushes the
    walls out (positive) or in. ``from_angle``/``to_angle`` (radians around the arc
    center, 0 = machine side, pi = back side) trim it for torn or open sections.
    """
    pts = []
    h = HALF + grow
    # Back bottom corner (quarter circle) and the back side up to the arc.
    for i in range(4):
        a = math.pi + (math.pi / 2) * (1 - i / 3)  # from straight down (3pi/2) to the side (pi)
        cz, ch = -HALF + corner, corner
        pts.append((cz + (corner + grow) * math.cos(a), ch + (corner + grow) * math.sin(a), "corner"))
    for t in (0.35, 0.7):
        pts.append((-h, corner + (ARC_C - corner) * t, "side"))
    for i in range(17):
        a = math.pi - math.pi * i / 16
        pts.append((h * math.cos(a), ARC_C + h * math.sin(a), "arc"))
    for t in (0.7, 0.35):
        pts.append((h, corner + (ARC_C - corner) * t, "side"))
    for i in range(4):
        a = -(math.pi / 2) * (i / 3)  # side (0) down to straight down
        cz, ch = HALF - corner, corner
        pts.append((cz + (corner + grow) * math.cos(a), ch + (corner + grow) * math.sin(a), "corner"))
    return pts


def section_loops(F, x0, x1, keep, grow=0.0, corr=True):
    """Lofted loops of the profile points accepted by ``keep(index, point, x)`` between x0 and x1."""
    loops = []
    n = max(1, round((x1 - x0) / STEP))
    base = profile(grow)
    for i in range(n + 1):
        x = x0 + (x1 - x0) * i / n
        fy = floor_y(x)
        d = corrugation(x) if corr else 0.0
        loop = []
        for j, (z, h, kind) in enumerate(base):
            if not keep(j, (z, h, kind), x):
                continue
            zz, hh = z, h
            if kind != "corner":
                # Pull the wall in along its normal by the corrugation depth.
                if kind == "side":
                    zz = z - math.copysign(d, z)
                else:
                    a = math.atan2(h - ARC_C, z)
                    zz -= d * math.cos(a)
                    hh -= d * math.sin(a)
            loop.append(F.p(x, fy + hh, HOSE["cz"] + zz))
        loops.append(loop)
    return loops


def duct(F, col):
    """Foil floor, the full foil tube under the ribs, torn low sides in the gaps."""
    x0, x1 = HOSE["startX"], HOSE["endX"]
    # Floor: a flat strip on the ramp plane, the foil's thickness below it.
    corner = 0.4
    floor_loops = []
    for x in (x0, x1):
        fy = floor_y(x)
        floor_loops.append([F.p(x, fy, HOSE["cz"] - HALF + corner), F.p(x, fy, HOSE["cz"] + HALF - corner)])
    floor = mesh.loft("ductFloor", floor_loops, col, closed=False)
    mesh.solidify(floor, F.len(FOIL), offset=-1.0)
    materials.assign(floor, "metal-hose")

    full = lambda j, p, x: True  # noqa: E731
    pieces = []
    spans = [(cx - 3, cx + 3) for cx in RIBS[:4]] + [(RIBS[4] - 3, x1)]
    for a, b in spans:
        if a == RIBS[4] - 3:
            # Under the vent box the back side opens onto the wall vent plate.
            keep = lambda j, p, x: not (p[0] < 0 and (p[2] != "arc" or p[1] < ARC_C + 2.2))  # noqa: E731
        else:
            keep = full
        pieces.append(mesh.loft("tube", section_loops(F, a, b, keep), col, closed=False))
    # Gaps (and the mouth): only the corners and a torn strip of the sides survive.
    rng = random.Random(141)
    gaps = [(x0, RIBS[0] - 3)] + [(RIBS[k] + 3, RIBS[k + 1] - 3) for k in range(4)]
    for a, b in gaps:
        for side in (-1, 1):
            def keep(j, p, x, side=side):  # noqa: E306
                if p[0] * side < 0:
                    return False
                if p[2] == "corner":
                    return True
                return p[2] == "side"
            loops = section_loops(F, a, b, keep)
            # Ragged top edge: lift or drop the top point of each station.
            for loop in loops:
                top = loop[-1] if side < 0 else loop[0]
                top.z += F.len(rng.uniform(-0.3, 1.1))
            pieces.append(mesh.loft("torn", loops, col, closed=False))
    walls = mesh.join(pieces, "duct")
    mesh.solidify(walls, F.len(FOIL), offset=1.0)
    materials.assign(walls, "metal-hose")
    mesh.shade_smooth(walls, 50)
    mesh.shade_smooth(floor)
    return [floor, walls], gaps


def wires(F, col, gaps):
    """The bare helix wire across each torn gap, one turn per corrugation."""
    rings = []
    for a, b in gaps:
        x = math.floor(a / CORR["pitch"]) * CORR["pitch"] + CORR["pitch"]
        while x < b - 0.2:
            fy = floor_y(x)
            pts = [(x, fy + ARC_C + HALF * math.sin(t), HOSE["cz"] + HALF * math.cos(t))
                   for t in [math.pi * i / 14 for i in range(15)]]
            pts = [(x, fy + 1.2, HOSE["cz"] + HALF)] + pts + [(x, fy + 1.2, HOSE["cz"] - HALF)]
            rings.append(F.tube("wire", pts, 0.07, col, sides=6, resolution=2, smooth=False))
            x += CORR["pitch"]
    obj = mesh.join(rings, "helix")
    materials.assign(obj, "metal-wire")
    return obj


def jacket_loop(x, F, crest_drop=0.0):
    """Closed jacket cross-section at ``x``: outer arc to the crest, back along the foil."""
    fy = floor_y(x)
    zs = HALF + FOIL + 0.06
    # Outer half-ellipse from (+-zs, ARC_C) to the crest (0, JACKET_TOP): the jacket stays in the slot.
    outer = []
    side_low = 1.2
    outer.append((-zs, side_low))
    outer.append((-zs, ARC_C - 0.8))
    for i in range(13):
        t = math.pi - math.pi * i / 12  # back side over the crest to the machine side
        hz = JACKET_TOP - ARC_C - crest_drop
        outer.append((zs * math.cos(t), ARC_C + hz * math.sin(t)))
    outer.append((zs, ARC_C - 0.8))
    outer.append((zs, side_low))
    inner = []
    hi = HALF + FOIL
    inner.append((hi, side_low))
    for i in range(13):
        a = math.pi * i / 12
        inner.append((hi * math.cos(a), ARC_C + hi * math.sin(a)))
    inner.append((-hi, side_low))
    return [F.p(x, fy + h, HOSE["cz"] + z) for z, h in outer + inner]


def jackets(F, col):
    """Insulated jacket sections over ribs 0..3, ribbed, with a clamp band at each end."""
    objs, bands = [], []
    for cx in RIBS[:4]:
        a, b = cx - 3, cx + 3
        n = round((b - a) / STEP)
        loops = []
        for i in range(n + 1):
            x = a + (b - a) * i / n
            ripple = 0.22 * 0.5 * (1 - math.cos(2 * math.pi * (x - a) / 1.5)) if 0.4 < x - a < 5.6 else 0.0
            loops.append(jacket_loop(x, F, ripple))
        objs.append(mesh.loft(f"rib{RIBS.index(cx)}", loops, col, cap_start=True, cap_end=True))
        for xb in (a + 0.25, b - 0.45):
            band = mesh.loft("band", [jacket_loop(xb, F, -0.06), jacket_loop(xb + 0.2, F, -0.06)], col,
                             cap_start=True, cap_end=True)
            bands.append(band)
    for o in objs:
        materials.assign(o, "plastic-duct-jacket")
        mesh.shade_smooth(o, 45)
    clamp = mesh.join(bands, "clamps")
    materials.assign(clamp, "metal-clamp")
    return objs + [clamp]


def vent(F, col):
    """Rib 4 as the sheet-metal vent box over the duct's end, the periscope landing, the wall plate."""
    cx = RIBS[4]
    zmin, zmax = HOSE["cz"] - HALF, HOSE["cz"] + HALF
    top = clearance(cx) + 3
    box = F.box("ventBox", (cx - 3, clearance(cx), zmin), (cx + 3, top, zmax), col, radius=0.003)
    skirt = F.box("skirt", (cx - 3, floor_y(cx - 3) + 6.6, zmin), (cx - 2.9, clearance(cx), zmax), col)
    seams = [F.box("seam", (x - 0.05, top - 0.02, zmin + 0.3), (x + 0.05, top + 0.08, zmax - 0.3), col)
             for x in (cx - 1, cx + 1)]
    box = mesh.join([box, skirt, *seams], "ventBox")
    materials.assign(box, "metal-vent")

    # Landing: the periscope box in the corner, flat cap at the ramp top.
    landing = F.box("landing", (HOSE["endX"], 0, zmin), (ROOM_HX, HOSE["rise"], zmax), col, radius=0.003)
    mesh.inset(landing, lambda c, n: n.y > 0.9, 0.01, -0.0015)  # pressed face toward the machines
    rivets = [F.cyl("rivet", (x, HOSE["rise"], z), 0.12, 0.04, col, segments=8)
              for x in (HOSE["endX"] + 0.4, ROOM_HX - 0.4) for z in (zmin + 0.5, zmax - 0.5)]
    landing = mesh.join([landing, *rivets], "landing")
    materials.assign(landing, "metal-duct")

    # The louvered wall plate, inside the last rib's x range.
    plate = F.box("plate", (VENT["minX"], VENT["minY"], -50), (VENT["maxX"], VENT["maxY"], -49.75), col, radius=0.002)
    hole = F.box("opening", (VENT["minX"] + 0.6, VENT["minY"] + 0.6, -50.2), (VENT["maxX"] - 0.6, VENT["maxY"] - 0.6, -49.6), col)
    mesh.boolean(plate, hole)
    louvers = []
    y = VENT["minY"] + 1.0
    while y < VENT["maxY"] - 0.8:
        a = F.p(VENT["minX"] + 0.6, y, -49.95)
        b = F.p(VENT["maxX"] - 0.6, y, -49.95)
        loops = []
        for p in (a, b):
            # A slat tilted 35 degrees down toward the room, 0.5 m deep and 0.12 thick.
            d = F.len(0.5)
            t = F.len(0.12)
            dy, dz = d * math.cos(math.radians(35)), -d * math.sin(math.radians(35))
            loops.append([p, p + Vector((0, -dy, dz)), p + Vector((0, -dy, dz + t)), p + Vector((0, 0, t))])
        louvers.append(mesh.loft("louver", loops, col, cap_start=True, cap_end=True))
        y += 1.0
    back = F.box("ventDark", (VENT["minX"] + 0.6, VENT["minY"] + 0.6, -50.0), (VENT["maxX"] - 0.6, VENT["maxY"] - 0.6, -49.98), col)
    materials.assign(back, "metal-drain")
    plate = mesh.join([plate, *louvers], "ventPlate")
    materials.assign(plate, "metal-vent")
    plate = mesh.join([plate, back], "ventPlate")
    return [box, landing, plate]


def support(F, col):
    """The board ramp the duct lies on, boxed in to the floor: the brush wedge under the foil."""
    x0, x1 = HOSE["startX"], HOSE["endX"]
    zmin, zmax = HOSE["cz"] - HALF + 0.05, HOSE["cz"] + HALF - 0.05
    drop = FOIL + 0.02
    bot = [F.p(x0 + 0.2, 0, zmin), F.p(x1, 0, zmin), F.p(x1, 0, zmax), F.p(x0 + 0.2, 0, zmax)]
    top = [F.p(x1, floor_y(x1) - drop, zmin), F.p(x1, floor_y(x1) - drop, zmax)]
    import bmesh
    bm = bmesh.new()
    v = [bm.verts.new(p) for p in bot + top]
    bm.faces.new((v[0], v[1], v[2], v[3]))
    bm.faces.new((v[0], v[3], v[5], v[4]))  # slope (plank top)
    bm.faces.new((v[1], v[4], v[5], v[2]))  # tall end
    bm.faces.new((v[0], v[4], v[1]))
    bm.faces.new((v[3], v[2], v[5]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = mesh.from_bmesh("support", bm, col)
    materials.assign(obj, "wood-plank")
    return obj


def build(col, group, origin):
    F = Frame(origin)
    (floor, walls), gaps = duct(F, col)
    return [floor, walls, wires(F, col, gaps), *jackets(F, col), *vent(F, col), support(F, col)]


if __name__ == "__main__":
    prop.run("hose", ("metal-hose", "metal-vent"), build)
