"""The two floor-standing speaker towers and the two subwoofers (issue #233, DESIGN §7.2,
route R7).

- ``towerLeft``/``towerRight``: 0.25 x 0.35 x 1.4 m towers (10 x 14 x 56 m game) on the
  ``wood-speaker`` brushes, veneered cabinets with rounded vertical edges on a black plinth.
  The top is the flat 56 m landing of the sub's pad (the Sniper, the Shock Rifle) with 4 mm
  edges; the cable drapes over its back edge (``screen.py``).
- ``grilleLeft``/``grilleRight``, ``driversLeft``/``driversRight``: the front is the
  ``fabric-grille`` brush. The cloth (on its frame, with a badge) covers the woofer section; the
  two midranges and the tweeter between them (a D'Appolito row) stand on the black baffle
  above it, their rims on the brush's front plane and their cones recessed into the cabinet.
  The exposed drivers say "speaker" from the couch, which a full-height cloth would not.
- ``subLeft``/``subRight``, ``subTopLeft``/``subTopRight``, ``subGrilleLeft``/``subGrilleRight``,
  ``subClothLeft``/``subClothRight``: 0.45 m cubes (18 m) on the ``wood-subwoofer`` brushes,
  their tops flush with the bench's 18 m ledge. Each fires upward: the top plate has a round
  opening over the pad and a steel mesh grille in it, flush with the top (the walkable plane of
  the pad), so a pawn stands on the grille and sees the cone under it. The front is the
  ``fabric-grille`` cloth over the port.
- ``subConeLeft``/``subConeRight``: the 10-inch cone, surround and dust cap, its own node at
  rest 1.1 m under the grille. The pads fire on a beat (0.6 s of every 1.5 s, the right sub on
  the off beat); the sidecar's ``scheduled`` table names the jump pad each cone pulses with,
  so the renderer can drive it from ``JumpPadState.active``.

Modelled in game numbers through ``_place.Frame``; the prop origin is the four cabinets'
footprint centre on the carpet.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402
from _screenwall import (  # noqa: E402
    EDGE, SIDES, SUB, TOWER, WALL_Z, face_away_from, lathe, sub_cx, sub_x, tower_x,
)

SIDE_NAME = {-1: "Left", 1: "Right"}
BAFFLE_Z = TOWER["z1"] - TOWER["cloth"]  # the cabinet's front, behind the cloth brush
CLOTH_TOP = 29.0  # the cloth covers the woofers; the drivers above stand on the baffle
PLINTH = 1.4
CORNER = 0.6  # vertical edges of the tower, game meters (1.5 cm)
SUB_TOP = 1.0  # top plate thickness
CONE = {"r": 5.0, "hole": 5.6, "rest": SUB["top"] - 1.1}


def rounded_loop(F, x0, x1, z0, z1, y, r, seg=4):
    """A rounded rectangle in plan at height ``y`` (game), counter-clockwise from above."""
    pts = []
    corners = ((x1 - r, z1 - r, 0), (x0 + r, z1 - r, 90), (x0 + r, z0 + r, 180), (x1 - r, z0 + r, 270))
    for cx, cz, a0 in corners:
        for k in range(seg + 1):
            a = math.radians(a0 + 90 * k / seg)
            pts.append(F.p(cx + r * math.cos(a), y, cz + r * math.sin(a)))
    return pts


def tower(F, col, s):
    x0, x1 = tower_x(s)
    t = TOWER
    z0 = t["z0"]
    body = mesh.loft("cab", [rounded_loop(F, x0, x1, z0, BAFFLE_Z, y, CORNER) for y in (PLINTH, t["top"])], col,
                     cap_start=True, cap_end=True)
    materials.assign(body, "wood-speaker")
    mesh.shade_smooth(body, 35)
    # The black baffle above the cloth, a 1 mm inlay on the front.
    baffle = F.box("baffle", (x0 + 0.4, CLOTH_TOP, BAFFLE_Z - 0.1), (x1 - 0.4, t["top"] - 0.6, BAFFLE_Z + 0.04), col,
                   radius=0.002, segments=2)
    materials.assign(baffle, "plastic-baffle")
    plinth = F.box("plinth", (x0 + 0.15, 0.0, z0 + 0.15), (x1 - 0.15, PLINTH + 0.05, BAFFLE_Z - 0.15), col,
                   radius=0.003, segments=2)
    materials.assign(plinth, "plastic-plinth")
    feet = [F.cyl("foot", (x, 0.0, z), 0.5, 0.3, col, segments=10, radius_top=0.3)
            for x in (x0 + 1.2, x1 - 1.2) for z in (z0 + 1.2, BAFFLE_Z - 1.2)]
    feet = mesh.join(feet, "feet")
    materials.assign(feet, "rubber-foot")
    # (No binding posts: the tower's back stands against the bench's front, where nobody sees it.)
    cab = mesh.join([body, baffle, plinth, feet], f"tower{SIDE_NAME[s]}")

    cloth = F.box("cloth", (x0 + 0.5, 2.0, BAFFLE_Z), (x1 - 0.5, CLOTH_TOP, t["z1"]), col, radius=0.003)
    materials.assign(cloth, "fabric-grille")
    badge = F.box("badge", ((x0 + x1) / 2 - 1.2, 3.4, t["z1"] - 0.02), ((x0 + x1) / 2 + 1.2, 4.0, t["z1"] + 0.06), col,
                  radius=0.001, segments=1)
    materials.assign(badge, "metal-badge")
    grille = mesh.join([cloth, badge], f"grille{SIDE_NAME[s]}")
    return [cab, grille, drivers(F, col, s)]


def drivers(F, col, s):
    """Two midranges and a tweeter between them, rims on the front plane, cones into the cabinet."""
    x0, x1 = tower_x(s)
    cx = (x0 + x1) / 2
    front = TOWER["z1"]
    parts = []
    for cy in (36.0, 49.0):  # midranges, 13 cm
        frame = lathe("frame", F, col, "z", (cx, cy), [(2.95, BAFFLE_Z), (2.95, front - 0.2), (2.75, front - 0.12),
                                                       (2.45, front - 0.12)], segments=36)
        materials.assign(frame, "metal-driverframe")
        surround = lathe("surround", F, col, "z", (cx, cy), [(2.45, front - 0.12), (2.3, front - 0.02),
                                                             (2.1, front - 0.02), (1.95, front - 0.15)], segments=36)
        materials.assign(surround, "rubber-surround")
        cone = lathe("cone", F, col, "z", (cx, cy), [(1.95, front - 0.15), (1.2, BAFFLE_Z - 0.5), (0.75, BAFFLE_Z - 0.75)],
                     segments=36)
        materials.assign(cone, "plastic-cone")
        cap = lathe("dustcap", F, col, "z", (cx, cy), [(0.75, BAFFLE_Z - 0.75), (0.55, BAFFLE_Z - 0.45),
                                                       (0.25, BAFFLE_Z - 0.32), (0.0, BAFFLE_Z - 0.3)], segments=24)
        materials.assign(cap, "plastic-cone")
        parts += [frame, surround, cone, cap]
    cy = 42.5  # the tweeter, 2.5 cm dome in a shallow waveguide
    plate = lathe("tweeterplate", F, col, "z", (cx, cy), [(2.0, BAFFLE_Z), (2.0, front - 0.18), (1.7, front - 0.1),
                                                          (0.75, BAFFLE_Z - 0.1)], segments=32)
    materials.assign(plate, "metal-driverframe")
    dome = lathe("dome", F, col, "z", (cx, cy), [(0.75, BAFFLE_Z - 0.1)] + [
        (0.75 * math.cos(a), BAFFLE_Z - 0.1 + 0.32 * math.sin(a)) for a in (0.5, 0.9, 1.25, 1.5707)], segments=24)
    materials.assign(dome, "metal-tweeter")
    parts += [plate, dome]
    for o in parts:
        face_away_from(o, F.p(cx, cy, TOWER["z0"]))
        mesh.shade_smooth(o, 50)
    return mesh.join(parts, f"drivers{SIDE_NAME[s]}")


def sub(F, col, s):
    x0, x1 = sub_x(s)
    cx, cz = sub_cx(s), SUB["pad_z"]
    z0, z1 = WALL_Z + 0.1, SUB["front"]
    top = SUB["top"]
    body = F.box("subbody", (x0, 0.4, z0), (x1, top - SUB_TOP, z1), col, radius=0.004)
    materials.assign(body, "wood-subwoofer")
    feet = [F.cyl("foot", (x, 0.0, z), 0.9, 0.4, col, segments=12) for x in (x0 + 2.0, x1 - 2.0)
            for z in (z0 + 2.0, z1 - 2.0)]
    feet = mesh.join(feet, "feet")
    materials.assign(feet, "rubber-foot")
    # The well under the opening, black, so the grille reads against it.
    well = lathe("well", F, col, "y", (cx, cz), [(CONE["hole"], top - SUB_TOP + 0.02), (CONE["hole"], CONE["rest"] - 1.6),
                                                 (0.0, CONE["rest"] - 1.6)], segments=40)
    face_away_from(well, F.p(cx, CONE["rest"], cz), toward=True)
    materials.assign(well, "plastic-basket")
    cab = mesh.join([body, feet, well], f"sub{SIDE_NAME[s]}")

    plate = F.box("subtop", (x0, top - SUB_TOP, z0), (x1, top, z1), col, radius=EDGE)
    hole = F.cyl("hole", (cx, top - SUB_TOP - 0.5, cz), CONE["hole"], SUB_TOP + 1.0, col, segments=48)
    mesh.boolean(plate, hole)
    materials.assign(plate, "wood-subwoofer")
    plate.name = f"subTop{SIDE_NAME[s]}"

    # The steel grille: a flush trim ring and a wire mesh, every wire's top on the 18 m plane.
    ring = lathe("ring", F, col, "y", (cx, cz), [(CONE["hole"] + 0.25, top), (CONE["r"] - 0.1, top),
                                                 (CONE["r"] - 0.1, top - 0.45), (CONE["hole"], top - 0.45),
                                                 (CONE["hole"], top - 0.05)], segments=48, cap_start=False)
    bars = []
    pitch, w = 0.7, 0.16
    n = int(CONE["r"] / pitch)
    for k in range(-n, n + 1):
        off = k * pitch
        half = math.sqrt(max(CONE["r"] ** 2 - off ** 2, 0.0)) - 0.05
        if half < 0.3:
            continue
        bars.append(F.box("bar", (cx - half, top - 0.22, cz + off - w / 2), (cx + half, top, cz + off + w / 2), col))
        bars.append(F.box("bar", (cx + off - w / 2, top - 0.3, cz - half), (cx + off + w / 2, top - 0.08, cz + half), col))
    grille = mesh.join([ring] + bars, f"subGrille{SIDE_NAME[s]}")
    materials.assign(grille, "metal-subgrille")

    cloth = F.box("cloth", (x0 + 1.0, 1.0, z1), (x1 - 1.0, top - 1.0, SUB["front"] + 0.5), col, radius=0.003)
    materials.assign(cloth, "fabric-grille")
    badge = F.box("badge", (cx - 1.4, 2.2, SUB["front"] + 0.48), (cx + 1.4, 2.8, SUB["front"] + 0.56), col,
                  radius=0.001, segments=1)
    materials.assign(badge, "metal-badge")
    front = mesh.join([cloth, badge], f"subCloth{SIDE_NAME[s]}")
    return [cab, plate, grille, front, cone(F, col, s)]


def cone(F, col, s):
    """The upward-firing cone at rest: surround, cone and dust cap (the pulsing node)."""
    cx, cz = sub_cx(s), SUB["pad_z"]
    y = CONE["rest"]
    surround = lathe("surround", F, col, "y", (cx, cz), [(CONE["hole"] - 0.05, y - 0.1), (5.2, y + 0.18), (4.7, y + 0.25),
                                                         (4.35, y)], segments=48)
    materials.assign(surround, "rubber-surround")
    paper = lathe("cone", F, col, "y", (cx, cz), [(4.35, y), (3.0, y - 0.8), (1.6, y - 1.5)], segments=48)
    materials.assign(paper, "paper-cone")
    cap = lathe("dustcap", F, col, "y", (cx, cz), [(1.6, y - 1.5)] + [
        (1.6 * math.cos(a), y - 1.5 + 0.7 * math.sin(a)) for a in (0.5, 0.95, 1.3, 1.5707)], segments=32)
    materials.assign(cap, "paper-cone")
    parts = [surround, paper, cap]
    for o in parts:
        face_away_from(o, F.p(cx, y - 4.0, cz))
        mesh.shade_smooth(o, 50)
    return mesh.join(parts, f"subCone{SIDE_NAME[s]}")


def scheduled_cones(mapdef):
    """Cone node -> index of the scheduled jump pad on that sub (``JumpPadState.active``)."""
    out = {}
    for i, pad in enumerate(mapdef.get("jumpPads", [])):
        if not pad.get("schedule"):
            continue
        for s in SIDES:
            p = pad["position"]
            if abs(p["x"] - sub_cx(s)) < 0.5 and abs(p["z"] - SUB["pad_z"]) < 0.5:
                out[f"subCone{SIDE_NAME[s]}"] = {"jumpPad": i}
    return out


MATERIALS = ("wood-speaker", "wood-subwoofer", "fabric-grille")


def build(col, group, origin):
    F = Frame(origin)
    parts = []
    for s in SIDES:
        parts += tower(F, col, s) + sub(F, col, s)
    return parts


if __name__ == "__main__":
    from lib import brushes

    _mapdef = brushes.load_mapdef()
    prop.run("speakers", MATERIALS, build, view=(0.55, 0.45, 0.7), sidecar={"scheduled": scheduled_cones(_mapdef)})
