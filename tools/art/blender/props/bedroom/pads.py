"""The two jump pads and the foam block pile (issue #216, DESIGN §7.5, routes R2 and R6).

- ``foamCube0``, ``foamCube1``: the two 6 m foam blocks (15 cm real play cubes) beside the
  desk, turned as their yawed brushes are; their tops are walkable (nav drops start there)
  so they are flat at 6 m with 4 mm edges.
- ``foamPad``: the pad that throws you onto the desk, a slab of foam lying flat; pads are
  sensors (``MapDef.jumpPads``), so the model fills the pad box, its top the pad's 1 m.
- ``whoopeeCushion``, ``whoopeeNozzle``: the whoopee cushion against the bed that throws
  you onto it, a rubber bladder whose crown is the pad top inside the 8 m pad box, and its
  flattened neck lying on the carpet toward the room (render-only, ankle high).

The pads are read from the MapDef JSON (``jumpPads``: the foam pad first, then the
cushion), so the models follow the map if the pads move. Modelled in game numbers through
``_place.Frame``; the prop origin is the cube pile's footprint center on the floor.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Matrix  # noqa: E402

from lib import brushes, materials, mesh, prop  # noqa: E402
from props._place import Frame, top  # noqa: E402

EDGE = 0.004


def pad_box(p):
    """(min, max) game corners of a ``JumpPadDef``."""
    c, s = p["position"], p["size"]
    return ((c["x"] - s["x"] / 2, c["y"] - s["y"] / 2, c["z"] - s["z"] / 2),
            (c["x"] + s["x"] / 2, c["y"] + s["y"] / 2, c["z"] + s["z"] / 2))


def cube(F, col, b, name):
    """A foam play cube on its yawed brush, rounded 4 mm edges."""
    sx, sy, sz = b.size
    obj = mesh.box(name, (F.len(sx), F.len(sz), F.len(sy)), (0, 0, F.len(sy) / 2), col, radius=EDGE, segments=3)
    c = F.p(b.position[0], b.position[1] - sy / 2, b.position[2])
    mesh.transform(obj, Matrix.Translation(c) @ Matrix.Rotation(b.yaw, 4, "Z"))
    materials.assign(obj, "foam-block")
    return obj


def foam_pad(F, col, p):
    lo, hi = pad_box(p)
    slab = F.box("foamPad", (lo[0], 0.0, lo[2]), (hi[0], hi[1], hi[2]), col, radius=EDGE, segments=3)
    materials.assign(slab, "foam-pad")
    # A pressed seam round the sides where two layers of foam were glued.
    seam = F.box("seam", (lo[0] - 0.02, 0.45, lo[2] - 0.02), (hi[0] + 0.02, 0.5, hi[2] + 0.02), col)
    materials.assign(seam, "foam-seam")
    return mesh.join([slab, seam], "foamPad")


def whoopee(F, col, p):
    lo, hi = pad_box(p)
    cx, cz = (lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2
    r = min(hi[0] - lo[0], hi[2] - lo[2]) / 2 - 0.1
    h = hi[1]
    seg = 48
    loops = []
    # (radius fraction, height fraction): a squashed bladder with a welded seam round its middle.
    for fr, fh in ((0.93, 0.0), (0.985, 0.08), (1.0, 0.2), (1.0, 0.26), (0.985, 0.34), (0.92, 0.55), (0.78, 0.76),
                   (0.58, 0.9), (0.34, 0.98), (0.12, 1.0)):
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            ring.append(F.p(cx + r * fr * math.cos(a), h * fh, cz + r * fr * math.sin(a)))
        loops.append(ring)
    body = mesh.loft("whoopeeCushion", loops, col, cap_start=True, cap_end=True)
    mesh.shade_smooth(body, 60)
    materials.assign(body, "rubber-whoopee")
    seam_h = h * 0.23
    materials.assign_where(body, "rubber-seam", lambda c, n: abs(c.z - F.len(seam_h)) < F.len(h * 0.04))
    # The neck: a flattened tube out of the bladder's room side (+x), lying on the carpet.
    x0 = cx + r * 0.9
    pts = [(x0 - 0.6, 0.32, cz), (x0 + 0.6, 0.22, cz + 0.1), (x0 + 1.6, 0.18, cz + 0.4), (x0 + 2.4, 0.16, cz + 0.3)]
    neck = F.tube("whoopeeNozzle", pts, 0.42, col, sides=12)
    lowest = min(v.co.z for v in neck.data.vertices)
    c = F.p(cx, 0.0, cz)
    mesh.transform(neck, Matrix.Translation((0, 0, c.z - lowest)))
    # Squash it: a flat rubber neck, half as tall as wide.
    zmid = c.z
    mesh.transform(neck, Matrix.Translation((0, 0, zmid)) @ Matrix.Diagonal((1, 1, 0.5, 1)) @ Matrix.Translation((0, 0, -zmid)))
    materials.assign(neck, "rubber-whoopee")
    return [body, neck]


def build(col, group, origin):
    F = Frame(origin)
    cubes = sorted((b for b in group if b.material == "foam-block"), key=lambda b: b.position[0])
    parts = [cube(F, col, b, f"foamCube{k}") for k, b in enumerate(cubes)]
    pads = brushes.load_mapdef().get("jumpPads", [])
    if len(pads) != 2 or not (pads[0]["position"]["x"] > 0 > pads[1]["position"]["x"]):
        raise SystemExit("pads: expected the foam pad (desk side) then the whoopee cushion (bed side)")
    parts.append(foam_pad(F, col, pads[0]))
    parts += whoopee(F, col, pads[1])
    assert all(abs(top(b) - 6.0) < 1e-6 for b in cubes)
    return parts


if __name__ == "__main__":
    prop.run("pads", ("foam-block",), build, view=(-0.2, 0.7, 0.75))
