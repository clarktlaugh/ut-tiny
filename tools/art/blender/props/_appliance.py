"""Shared pieces of the two laundry appliances (washer.py, dryer.py): the enamel
cabinet on rubber feet, the top deck and the power cord. Real meters, Z-up,
origin at the footprint center on the floor, front toward -Y.
"""

from __future__ import annotations

from lib import materials, mesh

#: Real cabinet size (docs/DESIGN.md section 3): 0.6 x 0.6 footprint, 0.85 tall.
W, D, H = 0.6, 0.6, 0.85
FOOT_H = 0.01  # gap under the cabinet, on the feet
DECK_H = 0.03  # the separate top deck; the seam between deck and body reads as a panel line
EDGE = 0.004  # deck edge bevel; under the 5 mm (0.2 game-meter) tolerance of docs/ART.md
BODY_EDGE = 0.008  # the body's edges are not walked on, so they can be rounder
WALL_GAP = 0.15  # the back wall stands this far behind the cabinet (game z -50 vs -44)


def feet(col, material="rubber-foot"):
    """Four feet, 1 cm tall, so the cabinet floats a hair over the floor as a real one does."""
    objs = [
        mesh.cylinder("foot", 0.018, FOOT_H, (sx * 0.25, sy * 0.25, FOOT_H / 2), col, segments=16)
        for sx in (-1, 1) for sy in (-1, 1)
    ]
    for o in objs:
        materials.assign(o, material)
    return mesh.join(objs, "feet")


def cabinet(col, material, kick_seam_z=0.07):
    """The body from the feet to the deck, bevelled, with a kick-plate seam groove around it."""
    top = H - DECK_H
    body = mesh.box("cabinet", (W, D, top - FOOT_H), (0, 0, (top + FOOT_H) / 2), col, radius=BODY_EDGE)
    frame = mesh.box("seam_outer", (W + 0.01, D + 0.01, 0.002), (0, 0, kick_seam_z), col)
    inner = mesh.box("seam_inner", (W - 0.004, D - 0.004, 0.01), (0, 0, kick_seam_z), col)
    mesh.boolean(frame, inner)
    mesh.boolean(body, frame)
    # The front is a separate pressed panel: inset 15 mm and sunk 1.5 mm.
    mesh.inset(body, lambda c, n: n.y < -0.9 and abs(c.x) < 0.01 and c.z > kick_seam_z + 0.05, 0.015, -0.0015)
    materials.assign(body, material)
    mesh.shade_smooth(body)
    return body


def deck(col, material):
    """The top deck (z 0.82..0.85), bevelled. Callers cut openings into it before the UVs."""
    obj = mesh.box("top", (W, D, DECK_H), (0, 0, H - DECK_H / 2), col, radius=EDGE)
    materials.assign(obj, material)
    return obj


def cord(col, x, outlet_z=1.1, material="rubber-cord"):
    """A power cord from the back panel at ``x`` to a plug on the wall behind the machine."""
    wall = D / 2 + WALL_GAP
    line = mesh.tube("cord", [(x, D / 2, 0.30), (x - 0.02, D / 2 + 0.06, 0.22),
                              (x - 0.04, D / 2 + 0.12, 0.6), (x - 0.04, wall - 0.01, outlet_z)],
                     0.004, col, sides=8)
    materials.assign(line, material)
    plug = mesh.box("plug", (0.03, 0.02, 0.04), (x - 0.04, wall - 0.01, outlet_z), col, radius=0.002)
    materials.assign(plug, "plastic-plug")
    return mesh.join([line, plug], "cord")
