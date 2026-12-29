"""Kitchen cabinets, counter top and backsplash (#223, P110).

The ``wood-cabinet``, ``stone-counter`` and ``tile-backsplash`` brushes of ``src/maps/kitchen.ts``:
the counter run along the back wall (west of the sink, between the sink and the stove, the
stub between the stove and the fridge) and its return along the west wall, 0.9 m high with
a 5 cm overhang over 2 cm shaker doors, and the upper cabinets to the ceiling (a soffit, so
no dusty tops) west of the window and between the window and the hood.

- ``counterTop``: one stone slab per run, the L of the west corner as one piece, its top at
  36 m and its front edge on the brush edge (bevel 3 mm); the sink's front and back rims
  (the farmhouse apron) are the same stone, down to the basin floor at 28 m.
- ``lowerCabinets``: carcass boxes on the body brushes, shaker doors and drawer fronts proud
  of the body face (the counter's overhang shields them: nobody gets closer than its edge),
  a 60 cm dishwasher panel beside the sink, the sink base's two doors under the apron, a
  20 cm pull-out on the stub; ``toeKick`` on the kick brushes; ``handles`` bar pulls.
- ``upperCabinets``: the carcass recessed behind doors flush with the brush face, a row of
  short doors above to the ceiling, a 1 m light rail where the doors run past the recessed
  bottom; ``ledStrips``: aluminium channels with an ``emissive-led`` diffuser in that recess,
  all inside the brushes; ``upperHandles``.
- ``backsplash``: the tile band on its brushes, a pencil liner where its top is open
  (between the window and the fridge), two outlets.
"""

import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402
from props.kitchen._counters import EDGE, Run, prism  # noqa: E402

# Game meters, from src/maps/kitchen.ts (checked against the brushes by tests/art/kitchen-props-1.test.ts).
ROOM_Z = -70.0
TOP_Y, SLAB = 36.0, 2.0
BACK_FRONT, WEST_FRONT, WEST_END = -46.0, -56.0, 10.0
BODY_BACK, BODY_WEST = -48.0, -58.0  # the body faces, 2 m behind the counter edge
KICK_BACK, KICK_WEST, KICK_Y = -50.0, -60.0, 4.0
BASIN_FLOOR = 28.0
UPPER_Y, CEIL = 56.0, 104.0
GAP = 0.15  # door reveal (4 mm)
DOOR = 0.72  # door thickness (1.8 cm)
DRAWER_H = 6.0  # drawer front height (15 cm)
UPPER_SPLIT = 92.0  # the short top doors start here


def counter_top(F, col, group):
    """Stone slabs on the ``stone-counter`` brushes, the L in the west corner as one prism."""
    stone = [b for b in group if b.material == "stone-counter"]
    rims = [b for b in stone if b.size[1] > SLAB + 0.5]
    slabs = [b for b in stone if b not in rims]
    pieces = []
    west_l = [b for b in slabs if b.bounds()[0][0] <= -79.9]
    if len(west_l) == 2:
        outline = [(-80, ROOM_Z), (-42, ROOM_Z), (-42, BACK_FRONT), (WEST_FRONT, BACK_FRONT), (WEST_FRONT, WEST_END),
                   (-80, WEST_END)]
        pieces.append(prism(F, "counter_L", outline, TOP_Y - SLAB, TOP_Y, col, bevel=EDGE))
        slabs = [b for b in slabs if b not in west_l]
    for i, b in enumerate(slabs + rims):
        lo, hi = b.bounds()
        pieces.append(F.box(f"counter_{i}", lo, hi, col, radius=EDGE, segments=2))
    top = mesh.join(pieces, "counterTop")
    materials.assign(top, "stone-counter")
    mesh.shade_smooth(top, 40)
    return top


def lower_runs(F, col, group):
    """Carcass, doors and drawers, toe kicks and handles of the lower cabinets."""
    wood = [b for b in group if b.material == "wood-cabinet"]
    lower = [b for b in wood if b.bounds()[1][1] <= TOP_Y]
    kicks = [b for b in lower if b.bounds()[1][1] <= KICK_Y + 0.01]
    bodies = [b for b in lower if b not in kicks]

    carcass = [F.box(f"body{b.index}", *b.bounds(), col) for b in bodies]
    # The 2 m pocket behind the west run's face, where the back run's body stops short of the counter edge.
    carcass.append(F.box("cornerFill", (-80, KICK_Y, BODY_BACK), (BODY_WEST, TOP_Y - SLAB, BACK_FRONT), col))
    doors, handles, dish = [], [], []

    back = Run(F, "z", BODY_BACK)
    west = Run(F, "x", BODY_WEST)
    body_top = TOP_Y - SLAB

    def unit(run, name, u0, u1, y0=KICK_Y, y1=body_top, drawer=True, pull_side=None):
        """A drawer over a door (or a door alone) between ``u0`` and ``u1``."""
        g = GAP / 2
        if drawer:
            doors.append(run.door(f"{name}_drawer", u0 + g, u1 - g, y1 - DRAWER_H + g, y1 - g, col))
            handles.append(run.bar(f"{name}_dp", (u0 + u1) / 2, y1 - DRAWER_H / 2, min(5.1, 0.5 * (u1 - u0)), col))
            y1 -= DRAWER_H
        doors.append(run.door(f"{name}_door", u0 + g, u1 - g, y0 + g, y1 - g, col))
        side = pull_side if pull_side is not None else 1
        hu = u1 - 1.6 if side > 0 else u0 + 1.6
        handles.append(run.bar(f"{name}_pull", hu, y1 - 4.0, 5.1, col, vertical=True))

    # Back run west of the sink: the visible 40 cm past the corner.
    unit(back, "bw", BODY_WEST, -42.0, pull_side=1)
    # The sink base: two doors under the apron (the stone rim runs 28..36 m above them).
    unit(back, "sinkL", -42.0, -34.0, y1=BASIN_FLOOR, drawer=False, pull_side=1)
    unit(back, "sinkR", -34.0, -26.0, y1=BASIN_FLOOR, drawer=False, pull_side=-1)
    # Between the sink and the stove: a 60 cm dishwasher beside the sink, a three-drawer stack.
    g = GAP / 2
    panel = back.door("dishwasher", -26.0 + g, -2.0 - g, KICK_Y + g, body_top - g, col, panel=False,
                      material="steel-dishwasher")
    band = back.box("dishwasher_band", -26.0 + g, -2.0 - g, body_top - 4.0, body_top - g, DOOR, DOOR + 0.08, col)
    materials.assign(band, "plastic-dishwasher")
    dish += [panel, band]
    handles.append(back.bar("dishwasher_bar", -14.0, body_top - 5.2, 16.0, col, proud=1.1))
    drawers = [(KICK_Y, KICK_Y + 12.0), (KICK_Y + 12.0, KICK_Y + 22.0), (KICK_Y + 22.0, body_top)]
    for i, (y0, y1) in enumerate(drawers):
        doors.append(back.door(f"stack_{i}", -2.0 + g, 14.0 - g, y0 + g, y1 - g, col))
        handles.append(back.bar(f"stack_{i}p", 6.0, (y0 + y1) / 2 + (1.5 if i < 2 else 0), 6.4, col))
    # The stub between the stove and the fridge: a 20 cm pull-out under a drawer.
    unit(back, "stub", 44.0, 52.0, pull_side=-1)
    # The west run's return: three 47 cm units from the corner to its end.
    edges = [-46.0, -27.33, -8.67, WEST_END]
    for i, (u0, u1) in enumerate(zip(edges, edges[1:])):
        unit(west, f"w{i}", u0, u1, pull_side=-1 if i == 0 else 1)
    # The corner: the back run's body face (x < -58) is hidden behind the west run's carcass.

    for c in carcass:
        materials.assign(c, "wood-cabinet")
    carcass_obj = mesh.join(carcass + doors + dish, "lowerCabinets")
    kick = mesh.join([F.box(f"kick{b.index}", *b.bounds(), col) for b in kicks] +
                     [F.box("kickFill", (-80, 0.0, KICK_BACK), (KICK_WEST, KICK_Y, BACK_FRONT), col)], "toeKick")
    materials.assign(kick, "wood-toekick")
    handle_obj = mesh.join(handles, "handles")
    mesh.shade_smooth(handle_obj, 50)
    return [carcass_obj, kick, handle_obj]


def upper_runs(F, col, group):
    """Upper cabinets: carcass recessed behind flush doors, light rail, LED channels, handles."""
    uppers = [b for b in group if b.material == "wood-cabinet" and b.bounds()[0][1] >= UPPER_Y - 0.01]
    carcass, doors, handles, leds = [], [], [], []
    runs = []
    for b in uppers:
        lo, hi = b.bounds()
        if hi[2] - lo[2] > 40:  # the west run: 14 m deep along X, faces +X at x = -66 from z -56 to 0
            runs.append((Run(F, "x", hi[0] - DOOR), -56.0, hi[2], b, 4))
        else:  # the back run either side of the window: faces +Z at z = -56
            u0 = max(lo[0], -66.0)
            n = max(1, round((hi[0] - u0) / 15))
            runs.append((Run(F, "z", hi[2] - DOOR), u0, hi[0], b, n))
        # Carcass: the brush less the door thickness on the face and 1 m at the bottom (the LED recess).
        if hi[2] - lo[2] > 40:
            carcass.append(F.box(f"uc{b.index}", (lo[0], UPPER_Y + 1.0, lo[2]), (hi[0] - DOOR, CEIL, hi[2]), col))
        else:
            carcass.append(F.box(f"uc{b.index}", (lo[0], UPPER_Y + 1.0, lo[2]), (hi[0], CEIL, hi[2] - DOOR), col))
    g = GAP / 2
    for run, u0, u1, b, n in runs:
        width = (u1 - u0) / n
        for i in range(n):
            a, c = u0 + i * width, u0 + (i + 1) * width
            doors.append(run.door(f"ud{b.index}_{i}", a + g, c - g, UPPER_Y, UPPER_SPLIT - g, col))
            doors.append(run.door(f"ut{b.index}_{i}", a + g, c - g, UPPER_SPLIT + g, CEIL - 0.3, col))
            hu = c - 1.6 if i % 2 == 0 else a + 1.6
            handles.append(run.bar(f"uh{b.index}_{i}", hu, UPPER_Y + 4.0, 5.1, col, vertical=True))
        # LED channel 2.5 cm wide, 3.5 cm behind the door face, in the recess under the carcass.
        ch = run.box(f"led{b.index}", u0 + 1.0, u1 - 1.0, UPPER_Y + 0.35, UPPER_Y + 1.0, -3.5, -2.5, col)
        materials.assign(ch, "metal-ledchannel")
        diff = run.box(f"ledd{b.index}", u0 + 1.2, u1 - 1.2, UPPER_Y + 0.3, UPPER_Y + 0.36, -3.4, -2.6, col)
        materials.assign(diff, "emissive-led")
        leds += [ch, diff]
        # Side panels at the run's open ends close the recess down to the door bottoms.
    for x in (-46.0 - 0.6, -14.0, 14.0 - 0.6):
        carcass.append(F.box(f"ucEnd{x}", (x, UPPER_Y, ROOM_Z), (x + 0.6, UPPER_Y + 1.0, -56.0 - DOOR), col))
    carcass.append(F.box("ucEndW", (-66.0 - DOOR, UPPER_Y, -0.6), (-80.0, UPPER_Y + 1.0, 0.0), col))
    for c in carcass:
        materials.assign(c, "wood-cabinet")
    up = mesh.join(carcass + doors, "upperCabinets")
    led = mesh.join(leds, "ledStrips")
    hnd = mesh.join(handles, "upperHandles")
    mesh.shade_smooth(hnd, 50)
    return [up, led, hnd]


def backsplash(F, col, group):
    """The tile band, a pencil liner along its open top, two outlets."""
    tiles = [b for b in group if b.material == "tile-backsplash"]
    pieces = [F.box(f"bs{b.index}", *b.bounds(), col) for b in tiles]
    bs = mesh.join(pieces, "bs_tiles")
    materials.assign(bs, "tile-backsplash")
    liner = F.box("liner", (14.0, UPPER_Y - 0.6, ROOM_Z), (52.0, UPPER_Y, ROOM_Z + 0.8), col, radius=0.002, segments=2)
    materials.assign(liner, "tile-liner")
    outlets = []
    for i, x in enumerate((-62.0, 4.0)):
        plate = F.box(f"outlet{i}", (x - 1.4, 41.5, ROOM_Z + 0.5), (x + 1.4, 46.0, ROOM_Z + 0.62), col, radius=0.0015,
                      segments=1)
        outlets.append(plate)
    out = mesh.join(outlets, "outlets")
    materials.assign(out, "plastic-outlet")
    return [mesh.join([bs, liner, out], "backsplash")]


def build(col, group, origin):
    F = Frame(origin)
    parts = [counter_top(F, col, group)]
    parts += lower_runs(F, col, group)
    parts += upper_runs(F, col, group)
    parts += backsplash(F, col, group)
    return parts


if __name__ == "__main__":
    prop.run("cabinets", ("stone-counter", "wood-cabinet", "tile-backsplash"), build)
