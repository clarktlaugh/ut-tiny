"""The plug-in night-light on the left wall by the bed (issue #216, DESIGN §7.5).

A duplex outlet cover on the wall, the night-light plugged into its upper socket and a
frosted dome lens on its front: the ``emissive-nightlight`` brush is the whole lamp,
0.05 x 0.1 x 0.1 m real (2 x 4 x 4 m game) against the wall at x = -70. The lens is
its own ``nightLightBulb`` node in an ``emissive-*`` slot, so the renderer can drive the
glow; the housing, the light sensor and the outlet cover are plastic. The cover is
render-only and lies on the wall (0.15 m game proud), the lower socket shows under the
lamp. Modelled in game numbers through ``_place.Frame``; the prop origin is the
brush's footprint center at its bottom (y 10).
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402

WALL_X = -70.0
#: The brush box: x -70..-68, y 10..14, z 28..32.
LAMP = {"x1": -68.0, "y0": 10.0, "y1": 14.0, "z0": 28.0, "z1": 32.0}
PLATE = {"proud": 0.15, "y0": 6.4, "y1": 13.6, "z0": 28.6, "z1": 31.4}


def plate(F, col):
    """Outlet cover with the lower receptacle face, its two slots and the screw between."""
    p = PLATE
    cover = F.box("nightLightPlate", (WALL_X, p["y0"], p["z0"]), (WALL_X + p["proud"], p["y1"], p["z1"]), col,
                  radius=0.0012, segments=2)
    sock = F.box("socket", (WALL_X + p["proud"] - 0.02, 7.3, 29.2), (WALL_X + p["proud"] + 0.12, 9.5, 30.8), col,
                 radius=0.002, segments=2)
    screw = mesh.cylinder("screw", F.len(0.22), F.len(0.06), tuple(F.p(WALL_X + p["proud"] + 0.02, 9.95, 30.0)), col,
                          segments=12, axis="X")
    cover = mesh.join([cover, sock, screw], "nightLightPlate")
    materials.assign(cover, "plastic-outlet")
    # Dark slots in the lower socket's face (game +X is Blender +X).
    face_x = F.p(WALL_X + p["proud"] + 0.12, 0, 0).x
    materials.assign_where(cover, "plastic-slot", lambda c, n: n.x > 0.9 and abs(c.x - face_x) < 1e-4
                           and abs(c.z - F.p(0, 8.4, 0).z) < F.len(0.5))
    slots = [F.box("slot", (WALL_X + p["proud"] + 0.1, 7.9, z0), (WALL_X + p["proud"] + 0.13, 8.9, z0 + 0.18), col)
             for z0 in (29.55, 30.27)]
    slots = mesh.join(slots, "slots")
    materials.assign(slots, "plastic-slot")
    return mesh.join([cover, slots], "nightLightPlate")


def housing(F, col):
    """Rounded body against the cover, a light sensor dot under the lens."""
    lamp = LAMP
    body = F.box("nightLight", (WALL_X + PLATE["proud"], lamp["y0"], lamp["z0"]),
                 (lamp["x1"] - 0.7, lamp["y1"], lamp["z1"]), col, radius=0.006, segments=4)
    sensor = mesh.cylinder("sensor", F.len(0.25), F.len(0.1), tuple(F.p(lamp["x1"] - 0.66, 10.55, 30.0)), col,
                           segments=16, axis="X")
    materials.assign(sensor, "plastic-sensor")
    materials.assign(body, "plastic-nightlight")
    obj = mesh.join([body, sensor], "nightLight")
    mesh.shade_smooth(obj, 35)
    return obj


def lens(F, col):
    """A frosted dome on the front: rounded-rectangle rings stepping in toward the tip."""
    lamp = LAMP
    cy, cz = 12.15, 30.0
    hz, hy = 1.75, 1.6
    base_x = lamp["x1"] - 0.75
    loops = []
    # (fraction of the 0.75 m depth, scale of the outline): a soft dome.
    for t, s in ((0.0, 1.0), (0.35, 0.97), (0.6, 0.88), (0.8, 0.72), (0.93, 0.5), (1.0, 0.2)):
        outline = mesh.rounded_rect(F.len(hz * s), F.len(hy * s), F.len(0.9 * s), segments=5)
        x = F.p(base_x + 0.75 * t, 0, 0).x
        c = F.p(0, cy, cz)
        loops.append([(x, c.y + q.x, c.z + q.y) for q in outline])
    from mathutils import Vector  # noqa: WPS433 (Blender-only)

    obj = mesh.loft("nightLightBulb", [[Vector(p) for p in loop] for loop in loops], col, cap_start=True, cap_end=True)
    materials.assign(obj, "emissive-nightlight")
    mesh.shade_smooth(obj, 60)
    return obj


def build(col, group, origin):
    F = Frame(origin)
    return [plate(F, col), housing(F, col), lens(F, col)]


if __name__ == "__main__":
    prop.run("night_light", ("emissive-nightlight",), build, view=(0.75, 0.3, 0.5))
