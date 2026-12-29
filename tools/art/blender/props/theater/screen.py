"""The wall-size screen, its bezel ledge, the wall mount and the hanging cable (issue #233,
DESIGN §7.2, routes R8, R9, R10).

- ``panel``, ``bezel``, ``screen``: an 88-inch panel, 1.95 x 1.1 m (78 x 44 m game), on the
  ``plastic-bezel`` brush. The body runs back to the wall (a flush mount: the brush is solid to
  the wall and the top of it is the walkable ledge), its 5 cm border round the glass. ``bezel``
  is the top ledge at 64 m, the full depth of the brush, where the Redeemer sits (R8) and the
  translocator lands (R10). ``screen`` is the glass on the ``emissive-screen`` brush, 1 mm proud
  of the border: the slot the renderer animates. A small logo and a standby LED on the chin.
- ``mount``: the flush mount's wall plate, hidden behind the panel, and its two J-hooks that
  stick out past the panel's top corners. The hooks carry the cable.
- ``cableLeft``/``cableRight`` with ``coil*``, ``rung*0``..``rung*4``, ``longLoop*A``/``B``:
  the panel's cable bundle in its 4 cm braided sleeve (``plastic-cable``), one continuous
  cable per side cut into named parts that meet end to end. It leaves the panel's back at the
  top corner, drapes over the hook, hangs in a flaked coil beside the panel (the coil brush, its
  top 62 m), then steps down five loops toward the tower, one rung per brush, 1 m apart (R8's
  climb), drapes over the tower's back edge, hangs in the two long loops beside and behind the
  tower (the way down, R9) and dives into a wall plate over the receiver (right) or the cable
  box (left), 14 cm over its top. Each walkable run's top is its brush top; the bends between runs are ``cable*``.
  Nothing hangs above the rungs, the coil or the bezel (strings or ties up there would be in the
  hops' way), so the sleeve reads as stiff, which a 4 cm braided bundle is.

Modelled in game numbers through ``_place.Frame``; the prop origin is the panel's footprint
centre on its lowest surface.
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
    CABLE_R, COIL, EDGE, LONG_LOOPS, PANEL, RUNGS, SIDES, WALL_Z, CablePath,
)

BACK_Z = WALL_Z + 0.15  # the panel's back: a 4 mm shadow gap to the wall hides the mount plate
HOOK = {"x": 40.3, "y": 62.4, "z": -69.3, "r": 0.2}
SIDE_NAME = {-1: "Left", 1: "Right"}
PLATE_Y = 32.6  # the wall plate: 5.8 m (14 cm) over the receiver and the cable box


def panel(F, col):
    p = PANEL
    front = p["z1"] - p["face"]  # the border's face; the glass stands on it
    body = F.box("panel", (p["x0"], p["y0"], BACK_Z), (p["x1"], p["top"] - 0.4, front), col, radius=0.006)
    materials.assign(body, "plastic-bezel")
    # A 1 mm lip round the glass so the border reads as a frame.
    b = p["border"]
    lip_parts = []
    for (x0, y0, x1, y1) in ((p["x0"] + 0.3, p["y0"] + 0.3, p["x1"] - 0.3, p["y0"] + b),
                             (p["x0"] + 0.3, p["top"] - b, p["x1"] - 0.3, p["top"] - 0.5),
                             (p["x0"] + 0.3, p["y0"] + b, p["x0"] + b, p["top"] - b),
                             (p["x1"] - b, p["y0"] + b, p["x1"] - 0.3, p["top"] - b)):
        lip_parts.append(F.box("lip", (x0, y0, front - 0.1), (x1, y1, front + 0.04), col, radius=0.002, segments=2))
    lip = mesh.join(lip_parts, "lip")
    materials.assign(lip, "plastic-bezel")
    logo = F.box("logo", (-1.4, p["y0"] + 0.7, front - 0.02), (1.4, p["y0"] + 1.1, front + 0.07), col)
    materials.assign(logo, "metal-logo")
    led = F.cyl("led", (30.0, p["y0"] + 0.2, front - 0.1), 0.12, 0.25, col, segments=8)
    materials.assign(led, "emissive-standby")
    body = mesh.join([body, lip, logo, led], "panel")

    ledge = F.box("bezel", (p["x0"], p["top"] - 0.6, BACK_Z), (p["x1"], p["top"], front), col, radius=EDGE)
    materials.assign(ledge, "plastic-bezel")

    glass = F.box("screen", (p["x0"] + b, p["y0"] + b, front - 0.05), (p["x1"] - b, p["top"] - b, p["z1"]), col,
                  radius=0.001, segments=1)
    materials.assign(glass, "emissive-screen")
    return [body, ledge, glass]


def mount(F, col):
    plate = F.box("mount", (-24.0, 36.0, WALL_Z), (24.0, 56.0, BACK_Z), col)
    rails = [F.box("rail", (x - 1.0, 34.0, WALL_Z), (x + 1.0, 58.0, BACK_Z), col) for x in (-18.0, 18.0)]
    parts = [plate] + rails
    for s in SIDES:
        h = HOOK
        # An arm from behind the panel out past its top corner, its tip turned up: the cable rests on it.
        arm = F.tube("hook", [(s * 37.0, h["y"], h["z"]), (s * (h["x"] - 0.3), h["y"], h["z"]),
                              (s * (h["x"] + 0.15), h["y"] + 0.2, h["z"]), (s * (h["x"] + 0.35), h["y"] + 0.9, h["z"])],
                     h["r"], col, sides=8, resolution=4)
        parts.append(arm)
    for o in parts:
        materials.assign(o, "metal-mount")
    obj = mesh.join(parts, "mount")
    return [obj]


def cable_path(s):
    """The right-side cable mirrored to ``s``: see the module docstring."""
    X = float(s)
    P = CablePath((X * 36.5, 62.6, -69.25))
    hook_top = HOOK["y"] + HOOK["r"] + CABLE_R
    # Out of the panel's back, up over the hook.
    P.line("cable", (X * 38.6, 62.6, -69.25), step=1.0)
    P.bend("cable", (X * (HOOK["x"] - 0.3), hook_top, -69.25), (X, 0.0, 0.0), n=6)
    # Down into the coil: a flaked run along the panel's side, 5 half-turns, its top at 62.
    c = COIL
    y_c = c["top"] - CABLE_R
    amp = c["length"] / 2 - CABLE_R
    x0, x1 = 41.4, c["cx"] + c["width"] / 2 - CABLE_R
    # Straight down behind the coil (against the wall, outside its top), then into its inner end.
    P.bend("cable", (X * 40.7, y_c + 0.5, -69.3), (0.0, -1.0, 0.0), n=8)
    P.bend("cable", (X * x0, y_c, c["z"] - amp), (X, 0.0, 0.0), n=8)
    P.curve(f"coil{SIDE_NAME[s]}", lambda t: (X * (x0 + (x1 - x0) * t), y_c, c["z"] - amp * math.cos(5 * math.pi * t)), 60)
    # Off the coil's outer end into the highest rung, then down the stair one rung at a time.
    top_r = RUNGS[-1]
    z_back = top_r["z"] - top_r["length"] / 2
    P.bend("cable", (X * top_r["cx"], top_r["top"] - CABLE_R, z_back + 0.5), (0.0, 0.0, 1.0), n=12,
           start_tangent=(X, 0.0, 0.0))
    for k in range(len(RUNGS) - 1, -1, -1):
        r = RUNGS[k]
        y = r["top"] - CABLE_R
        z_front = r["z"] + r["length"] / 2
        P.line(f"rung{SIDE_NAME[s]}{k}", (X * r["cx"], y, z_front - (0.4 if k else 0.3)), step=0.7)
        if k:
            P.bend("cable", (X * r["cx"], y - 1.0, z_front + 0.4), (0.0, 0.0, 1.0), n=8)
    # Draped over the tower's back edge and down behind it (clear of the tower: x < 44 or z < -52).
    P.through("cable", [(X * 45.3, 55.0, -52.85), (X * 44.0, 51.0, -53.0), (X * 43.2, 47.6, -52.6),
                        (X * 43.2, 45.7, -51.7)], n=8)
    a, b = LONG_LOOPS
    ya = a["top"] - CABLE_R
    a_back, a_front = a["z"] - 0.75, a["z"] + 0.75
    a_in, a_out = a["cx"] - a["width"] / 2 + CABLE_R + 0.75, 42.6
    P.bend("cable", (X * a_out, ya, a_back), (-X, 0.0, 0.0), n=10, start_tangent=(0.0, -0.3, 1.0))
    name_a = f"longLoop{SIDE_NAME[s]}A"
    P.line(name_a, (X * a_in, ya, a_back), step=1.0)
    P.bend(name_a, (X * a_in, ya, a_front), (X, 0.0, 0.0), n=10, scale=2.0)
    P.line(name_a, (X * a_out, ya, a_front), step=1.0)
    # Down the tower's inner face (x 43.2, outside it) to the low loop behind it.
    yb = b["top"] - CABLE_R
    b_x0, b_x1 = b["cx"] - b["width"] / 2 + CABLE_R + 0.75, b["cx"] + b["width"] / 2 - CABLE_R - 0.75
    b_out = b["cx"] + b["width"] / 2 - CABLE_R
    zs = [b["z"] - b["length"] / 2 + 0.75 + 1.5 * i for i in range(4)][::-1]  # -51.75 .. -56.25
    # Down in front of the low loop (under the long loop, outside the low loop's top), then into it.
    P.through("cable", [(X * 43.2, 43.4, -49.4), (X * 43.2, 39.0, -50.4), (X * 43.2, yb + 0.7, -50.6)], n=8)
    P.bend("cable", (X * b_out, yb, zs[0]), (-X, 0.0, 0.0), n=10, start_tangent=(0.0, -0.4, -1.0))
    name_b = f"longLoop{SIDE_NAME[s]}B"
    for i, z in enumerate(zs):
        going_in = i % 2 == 0
        end_x = b_x0 if going_in else (b_x1 if i < len(zs) - 1 else b_out)
        P.line(name_b, (X * end_x, yb, z), step=1.0)
        if i < len(zs) - 1:
            P.bend(name_b, (X * end_x, yb, zs[i + 1]), (X if going_in else -X, 0.0, 0.0), n=10, scale=2.0)
    # Back to the wall over the receiver (or the cable box), high enough to stay out of the way of a
    # pawn on its top, into the wall plate.
    P.bend("cable", (X * 43.5, 33.8, -57.8), (0.0, -0.3, -1.0), n=8, start_tangent=(X, 0.0, 0.0))
    P.through("cable", [(X * 43.0, PLATE_Y, -63.0), (X * 42.4, PLATE_Y, -67.5), (X * 42.2, PLATE_Y, -70.6)], n=8)
    return P


def cables(F, col):
    out = []
    for s in SIDES:
        for name, pieces in cable_path(s).parts().items():
            part = name if name != "cable" else f"cable{SIDE_NAME[s]}"
            tubes = [F.tube(f"{part}_piece", pts, CABLE_R, col, sides=12, resolution=1, smooth=False) for pts in pieces]
            obj = mesh.join(tubes, part) if len(tubes) > 1 else tubes[0]
            obj.name = part
            materials.assign(obj, "plastic-cable")
            mesh.shade_smooth(obj, 60)
            out.append(obj)
    # Low-voltage pass-through plates in the wall where the cables dive in.
    plates = []
    for s in SIDES:
        plate = F.box("plate", (s * 40.6, PLATE_Y - 1.6, WALL_Z), (s * 43.8, PLATE_Y + 1.6, WALL_Z + 0.12), col,
                      radius=0.001, segments=1)
        materials.assign(plate, "plastic-wallplate")
        grommet = F.cyl("grommet", (s * 42.2, PLATE_Y, WALL_Z + 0.05), 1.0, 0.1, col, segments=16)
        mesh.transform(grommet, _about_x(F, (s * 42.2, PLATE_Y, WALL_Z + 0.05)))
        materials.assign(grommet, "rubber-grommet")
        plates += [plate, grommet]
    out.append(mesh.join(plates, "wallPlates"))
    return out


def _about_x(F, gp):
    """Turn a cylinder standing on Y (Blender Z) to face the room (Blender -Y) about game point ``gp``."""
    from mathutils import Matrix

    c = F.p(*gp)
    return Matrix.Translation(c) @ Matrix.Rotation(math.pi / 2, 4, "X") @ Matrix.Translation(-c)


MATERIALS = ("plastic-bezel", "emissive-screen", "plastic-cable")


def build(col, group, origin):
    F = Frame(origin)
    return panel(F, col) + mount(F, col) + cables(F, col)


if __name__ == "__main__":
    prop.run("screen", MATERIALS, build, view=(0.45, 0.35, 0.82))
