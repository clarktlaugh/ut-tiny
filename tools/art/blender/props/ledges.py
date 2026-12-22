"""The three catch ledges on the right wall (issue #168, P80; brushes from P51).

P51 put three ``metal-bracket`` brushes on the right wall (x 60) so bots and
players have a way down from the shelf and the clothesline beam: the shelf-end
catch at game y 61 in the back corner, and two ledges at y 49 and y 38 that
step down onto the dryer top. Each is modelled as a short shelf of bent sheet
steel screwed to the drywall: a top plate whose top face and footprint are
exactly the brush top (the walkable surface, edges bevelled under 5 mm), a
turned-down lip on its three free sides to the brush bottom, and triangular
gusset brackets under it with a wall flange and two screws each. Everything
below the brush is render-only and stays within the brush footprint, so it
cannot catch anything the sim does not.

``tests/art/props-touchups.test.ts`` holds the three tops to their brushes.
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from lib import brushes, materials, mesh, prop  # noqa: E402

SHEET = 0.002  # sheet-steel gauge
EDGE = 0.0015  # walkable edge bevel, under the 5 mm tolerance
GUSSET = {"thick": 0.003, "drop": 0.6, "inset": 0.022}  # drop is a fraction of the ledge depth
FLANGE = {"width": 0.02, "thick": 0.002}
SCREW = {"radius": 0.0045, "head": 0.002}

#: Part names by brush top (game y): the shelf-end catch, the upper and the lower ledge.
NAMES = {61.0: "catchShelf", 49.0: "ledgeUpper", 38.0: "ledgeLower"}


def ledge(col, name, lo, hi):
    """Top plate with lips on the free sides (the wall side is at ``hi[0]``)."""
    w, d = hi[0] - lo[0], hi[1] - lo[1]
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    h = hi[2] - lo[2]
    pieces = [mesh.box(name + "_plate", (w, d, SHEET), (cx, cy, hi[2] - SHEET / 2), col, radius=EDGE, segments=2)]
    zc = hi[2] - SHEET - (h - SHEET) / 2
    lip_h = h - SHEET
    pieces.append(mesh.box(name + "_lipFront", (SHEET, d, lip_h), (lo[0] + SHEET / 2, cy, zc), col, radius=0.0006))
    for y in (lo[1] + SHEET / 2, hi[1] - SHEET / 2):
        pieces.append(mesh.box(name + "_lipSide", (w - SHEET, SHEET, lip_h), (cx + SHEET / 2, y, zc), col, radius=0.0006))
    obj = mesh.join(pieces, name)
    materials.assign(obj, "metal-bracket")
    mesh.shade_smooth(obj)
    return obj


def gussets(col, name, lo, hi):
    """Triangular brackets under the plate, each with a wall flange and two screws into the drywall."""
    depth, span = hi[0] - lo[0], hi[1] - lo[1]
    wall, top = hi[0], lo[2]
    drop = depth * GUSSET["drop"]
    t = GUSSET["thick"]
    ys = [(lo[1] + hi[1]) / 2] if span < 0.15 else [lo[1] + GUSSET["inset"], hi[1] - GUSSET["inset"]]
    steel, screws = [], []
    for i, y in enumerate(ys):
        tri = mesh.polygon(f"{name}_web{i}", [(wall - FLANGE["thick"], y, top), (lo[0] + SHEET + 0.004, y, top),
                                              (wall - FLANGE["thick"], y, top - drop)], col)
        mesh.solidify(tri, t, offset=0.0)
        steel.append(tri)
        fz = top - drop / 2
        steel.append(mesh.box(f"{name}_flange{i}", (FLANGE["thick"], FLANGE["width"], drop),
                              (wall - FLANGE["thick"] / 2, y, fz), col, radius=0.0006))
        for k, z in enumerate((top - 0.012, top - drop + 0.012)):
            screws.append(mesh.cylinder(f"{name}_screw{i}{k}", SCREW["radius"], SCREW["head"],
                                        (wall - FLANGE["thick"] - SCREW["head"] / 2, y, z), col, segments=12, axis="X"))
    web = mesh.join(steel, name + "_steel")
    materials.assign(web, "metal-bracket")
    for s in screws:
        materials.assign(s, "metal-screw")
    obj = mesh.join([web, *screws], name + "Bracket")
    mesh.shade_smooth(obj)
    return obj


def build(col, group, origin):
    parts = []
    for b in sorted(group, key=lambda b: -b.position[1]):
        top = b.position[1] + b.size[1] / 2
        name = NAMES[round(top, 1)]
        lo, hi = brushes.local_bounds(b, origin)
        parts += [ledge(col, name, lo, hi), gussets(col, name, lo, hi)]
    return parts


def ledge_brush(b):
    """The inverse of ``shelf.py``'s ``_shelf_brush`` for ``metal-bracket``: the right-wall catch ledges."""
    return b.material == "metal-bracket" and not (abs(b.position[0]) <= 21 and b.size[0] <= 1)


if __name__ == "__main__":
    prop.run("ledges", ("metal-bracket",), build, where=ledge_brush)
