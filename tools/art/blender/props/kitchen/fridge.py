"""The top-freezer fridge in the back-right corner and everything on and in it (issue #224,
DESIGN §7.8, routes R9-R11, R13).

- ``cabinet``, ``freezerDoor``, ``fridgeLamp``: a 0.7 x 0.7 x 1.8 m stainless fridge
  (28 x 28 x 72 m game) on the ``steel-fridge`` and ``plastic-fridgeliner`` brushes. The
  fresh-food compartment is the open room the brushes leave (floor at 1 m, ceiling at
  48 m, the side arena of R11), lined in white plastic; the closed freezer above it is the
  front 2 m of the freezer brush with a grip pocket along its bottom edge. The top is the
  flat 72 m plateau (the Redeemer). The lamp in the compartment's ceiling is its own node
  in an ``emissive-*`` slot, for the renderer's cold light.
- ``door``, ``doorHandle``, ``doorBins``: the fresh-food door, swung open 90° on the
  fridge's west front corner, exactly the door brush (4 m thick, 2..50 m); steel outside,
  liner and gasket inside, two shallow bins high on the inner face (above anything a pawn
  stands on), the bar handle on the outside at the free end.
- ``eggTray``: the twelve-step ladder on the inner face of the door (R11), every tread at
  its cup brush top: the odd steps are moulded tray tiers, the even ones (``food-egg``
  brushes) carry two eggs lying in their cups with the crowns at the tread height.
- ``shelf``, ``jug``, ``crispers``: the glass shelf (12..13 m) with its trim and side
  rails, the milk jug (top flat at 12 m, the cap sunk in it, a handle cut through the
  corner), two crisper drawers whose glass covers are the 11 m floors, vegetables inside.
- ``magnet1``, ``sideMagnetA``, ``sideMagnetB``, ``notepad``, ``drawing``: the platforms
  down from the top (R10): chunky novelty magnets standing out from the freezer door and
  the fridge's west side, the notepad on its magnetic back, a child's drawing on card held
  to the open door by a round magnet. Each top is its brush top, each footprint its brush.
- ``cereal``: the cereal box at the back of the top.

Every walkable top sits on its brush within 0.2 m game (docs/ART.md section 11). Modelled in
game numbers through ``_place.Frame``; the prop origin is the cabinet's footprint centre on
the tiles. The fridge budget is 60 k triangles (its interior); it needs far less.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Matrix, Vector  # noqa: E402

from lib import materials, mesh, prop, soft  # noqa: E402
from props._place import Frame  # noqa: E402

EDGE = 0.004  # walkable edges, real meters (docs/ART.md section 11, rule 1)
# Game numbers from src/maps/kitchen.ts.
FRIDGE = {"x0": 52.0, "x1": 80.0, "z0": -70.0, "z1": -42.0, "top": 72.0, "wall": 2.0}
FRESH = {"x0": 54.0, "x1": 78.0, "z0": -68.0, "z1": -42.0, "floor": 1.0, "top": 48.0}
FREEZER_BOTTOM = 52.0
FREEZER_DOOR = 2.0  # the freezer door is the front 2 m of the freezer brush
DOOR = {"x0": 48.0, "x1": 52.0, "z0": -42.0, "z1": -14.0, "y0": 2.0, "y1": 50.0}
SHELF = {"z0": -56.0, "z1": -43.0, "top": 13.0, "thick": 1.0}
JUG = {"x0": 57.0, "x1": 63.0, "z0": -59.0, "z1": -53.0, "top": 12.0}
CRISPER = {"z0": -68.0, "z1": -58.0, "top": 11.0, "gap": 1.0}
EGG = {"x0": 52.0, "x1": 56.0, "cups": 12, "rise": 1.0}
EGG_RUN = (DOOR["z1"] - DOOR["z0"]) / EGG["cups"]
MAGNET_1 = {"x0": 54.0, "x1": 62.0, "z0": -42.0, "z1": -30.0, "top": 62.0}
NOTEPAD = {"x0": 52.0, "x1": 68.0, "z0": -42.0, "z1": -30.0, "top": 56.0}
DRAWING = {"x0": 36.0, "x1": 48.0, "z0": -42.0, "z1": -30.0, "top": 43.0}
SIDE_A = {"x0": 44.0, "x1": 52.0, "z0": -57.0, "z1": -48.0, "top": 63.0}
SIDE_B = {"x0": 44.0, "x1": 52.0, "z0": -50.0, "z1": -42.0, "top": 53.0}
CEREAL = {"x0": 70.0, "x1": 78.0, "z0": -69.0, "z1": -66.2, "h": 10.0}


def cup_bounds(k: int):
    """Footprint and top of egg cup ``k`` (0 at the door's far end, 11 at the hinge)."""
    top = (k + 1) * EGG["rise"]
    z1 = DOOR["z1"] - k * EGG_RUN
    return (EGG["x0"], 0.0, z1 - EGG_RUN), (EGG["x1"], top, z1), top


def to_game(F, c):
    """A Blender point (relative to the prop origin) back in game meters."""
    ox, oy, oz = F.o
    return Vector((ox + c.x * 40.0, oy + c.z * 40.0, oz - c.y * 40.0))


def cabinet(F, col):
    f, r = FRIDGE, FRESH
    body = F.box("cabinet", (f["x0"], 0.0, f["z0"]), (f["x1"], f["top"], f["z1"]), col, radius=EDGE)
    cavity = F.box("cavity", (r["x0"], r["floor"], r["z0"]), (r["x1"], r["top"], r["z1"] + 1.0), col, radius=0.01)
    mesh.boolean(body, cavity)
    slot = F.box("slot", (f["x0"] - 1.0, FREEZER_BOTTOM, f["z1"] - FREEZER_DOOR), (f["x1"] + 1.0, f["top"] + 1.0, f["z1"] + 1.0),
                 col)
    mesh.boolean(body, slot)
    materials.assign(body, "steel-fridge")

    def inside(c, n):
        g = to_game(F, c)
        return r["x0"] - 0.05 < g.x < r["x1"] + 0.05 and r["floor"] - 0.05 < g.y < r["top"] + 0.05 and g.z < r["z1"] - 0.05

    materials.assign_where(body, "plastic-fridgeliner", inside)
    grille = []
    for k in range(10):
        x = r["x0"] + 1.0 + k * 2.3
        grille.append(F.box("slot", (x, 0.15, r["z1"] - 0.02), (x + 1.6, 0.8, r["z1"] + 0.04), col))
    grille = mesh.join(grille, "grille")
    materials.assign(grille, "plastic-grille")
    # Rails for the shelf on the liner walls, and a ridge pair higher up (no shelf on them).
    rails = []
    for x0, x1 in ((r["x0"], r["x0"] + 0.6), (r["x1"] - 0.6, r["x1"])):
        for y in (SHELF["top"] - SHELF["thick"], 25.0, 37.0):
            rails.append(F.box("rail", (x0, y - 0.5, r["z0"] + 1.0), (x1, y, r["z1"] - 1.5), col, radius=0.002, segments=2))
    rails = mesh.join(rails, "rails")
    materials.assign(rails, "plastic-fridgeliner")
    body = mesh.join([body, grille, rails], "cabinet")

    door = F.box("freezerDoor", (f["x0"], FREEZER_BOTTOM + 0.15, f["z1"] - FREEZER_DOOR), (f["x1"], f["top"], f["z1"]), col,
                 radius=EDGE)
    pocket = F.box("pocket", (f["x0"] + 4.0, FREEZER_BOTTOM, f["z1"] - 0.8), (f["x1"] - 4.0, FREEZER_BOTTOM + 1.4, f["z1"] + 0.5),
                   col, radius=0.003)
    mesh.boolean(door, pocket)
    materials.assign(door, "steel-fridgedoor")
    gasket = F.box("gasket", (f["x0"] + 0.3, FREEZER_BOTTOM + 0.15, f["z1"] - FREEZER_DOOR - 0.3),
                   (f["x1"] - 0.3, f["top"] - 0.3, f["z1"] - FREEZER_DOOR + 0.02), col)
    materials.assign(gasket, "rubber-gasket")
    door = mesh.join([door, gasket], "freezerDoor")

    lamp = F.box("fridgeLamp", (64.0, r["top"] - 0.7, r["z1"] - 5.0), (68.0, r["top"], r["z1"] - 2.6), col, radius=0.004)
    materials.assign(lamp, "emissive-fridgelamp")
    return [body, door, lamp]


def fresh_door(F, col):
    d = DOOR
    door = F.box("door", (d["x0"], d["y0"], d["z0"]), (d["x1"], d["y1"], d["z1"]), col, radius=EDGE)
    materials.assign(door, "steel-fridgedoor")
    materials.assign_where(door, "plastic-doorliner", lambda c, n: n.x > 0.9)
    gasket = []
    g = 0.8
    for (y0, y1, z0, z1) in ((d["y0"] + 0.3, d["y0"] + 0.3 + g, d["z0"] + 0.3, d["z1"] - 0.3),
                             (d["y1"] - 0.3 - g, d["y1"] - 0.3, d["z0"] + 0.3, d["z1"] - 0.3),
                             (d["y0"] + 0.3, d["y1"] - 0.3, d["z0"] + 0.3, d["z0"] + 0.3 + g),
                             (d["y0"] + 0.3, d["y1"] - 0.3, d["z1"] - 0.3 - g, d["z1"] - 0.3)):
        gasket.append(F.box("gasket", (d["x1"] - 0.02, y0, z0), (d["x1"] + 0.25, y1, z1), col, radius=0.002, segments=2))
    gasket = mesh.join(gasket, "gasket")
    materials.assign(gasket, "rubber-gasket")
    door = mesh.join([door, gasket], "door")

    handle = []
    hx = d["x0"] - 1.1
    hz = d["z1"] - 2.4
    handle.append(mesh.cylinder("bar", F.len(0.55), F.len(24.0), tuple(F.p(hx, 30.0, hz)), col, segments=16))
    for y in (19.0, 41.0):
        handle.append(F.box("post", (hx, y - 0.5, hz - 0.45), (d["x0"], y + 0.5, hz + 0.45), col, radius=0.002, segments=2))
    handle = mesh.join(handle, "doorHandle")
    materials.assign(handle, "steel-handle")
    mesh.shade_smooth(handle, 40)

    # Two shallow bins high on the inner face, a few bottles standing in them.
    bins = []
    things = []
    for y in (24.0, 36.0):
        z0, z1 = d["z0"] + 2.5, d["z1"] - 1.5
        b = F.box("bin", (d["x1"], y, z0), (d["x1"] + 2.6, y + 3.0, z1), col, radius=0.002, segments=2)
        hollow = F.box("hollow", (d["x1"] + 0.25, y + 0.3, z0 + 0.25), (d["x1"] + 2.35, y + 4.0, z1 - 0.25), col)
        mesh.boolean(b, hollow)
        bins.append(b)
    bins = mesh.join(bins, "doorBins")
    materials.assign(bins, "plastic-doorbin")
    for (y, z, r, h, mid) in ((24.3, -36.0, 1.0, 7.5, "plastic-ketchup"), (24.3, -32.6, 1.0, 6.5, "plastic-mustard"),
                              (24.3, -22.0, 1.1, 5.0, "glass-jar"), (36.3, -38.0, 0.9, 5.5, "glass-jar"),
                              (36.3, -26.0, 1.1, 8.0, "plastic-bottle")):
        body = F.cyl("bottle", (d["x1"] + 1.3, y, z), r, h - 1.2, col, segments=16)
        neck = F.cyl("neck", (d["x1"] + 1.3, y + h - 1.2, z), r * 0.6, 1.2, col, segments=16, radius_top=r * 0.5)
        materials.assign(body, mid)
        materials.assign(neck, "plastic-cap")
        things += [body, neck]
    things = mesh.join(things, "bottles")
    mesh.shade_smooth(things, 40)
    bins = mesh.join([bins, things], "doorBins")
    return [door, handle, bins]


def egg_tray(F, col):
    parts = []
    for k in range(EGG["cups"]):
        lo, hi, top = cup_bounds(k)
        if k % 2:  # a moulded tier, its tread flat at the cup top
            tier = F.box("tier", lo, hi, col, radius=0.002, segments=2)
            materials.assign(tier, "plastic-eggtray")
            parts.append(tier)
            continue
        # A tier with two eggs lying in it, the crowns at the cup top.
        r = min(0.9, top / 2)
        tier = F.box("tier", lo, (hi[0], top - r * 0.8, hi[2]), col, radius=0.002, segments=2)
        materials.assign(tier, "plastic-eggtray")
        parts.append(tier)
        zc = (lo[2] + hi[2]) / 2
        for xc in (EGG["x0"] + 1.0, EGG["x1"] - 1.0):
            egg = soft.sphere("egg", 1.0, (0, 0, 0), col, subdivisions=2)
            for v in egg.data.vertices:  # an egg on its side: long along z, one end fuller
                x, y, z = v.co
                taper = 1.0 + 0.12 * y  # Blender -y is game +z
                v.co = Vector((x * F.len(r) * taper, y * F.len(min(1.1, EGG_RUN / 2 - 0.05)), z * F.len(r) * taper))
            egg.data.update()
            mesh.transform(egg, Matrix.Translation(F.p(xc, top - r, zc)))
            materials.assign(egg, "food-egg")
            parts.append(egg)
    tray = mesh.join(parts, "eggTray")
    mesh.shade_smooth(tray, 50)
    return [tray]


def interior(F, col):
    r, s = FRESH, SHELF
    glass = F.box("shelf", (r["x0"], s["top"] - s["thick"], s["z0"]), (r["x1"], s["top"], s["z1"] - 0.6), col, radius=0.002,
                  segments=2)
    materials.assign(glass, "glass-shelf")
    trim = F.box("trim", (r["x0"], s["top"] - s["thick"] - 0.2, s["z1"] - 0.6), (r["x1"], s["top"], s["z1"]), col,
                 radius=0.002, segments=2)
    materials.assign(trim, "plastic-trim")
    shelf = mesh.join([glass, trim], "shelf")

    j = JUG
    jug = F.box("jug", (j["x0"] + 0.05, r["floor"], j["z0"] + 0.05), (j["x1"] - 0.05, j["top"], j["z1"] - 0.05), col,
                radius=0.008, segments=4)
    grip = F.box("grip", (j["x1"] - 2.0, 6.0, j["z0"] - 1.0), (j["x1"] - 0.9, 10.3, j["z0"] + 3.2), col, radius=0.004)
    mesh.boolean(jug, grip)
    well = F.cyl("well", (j["x0"] + 2.0, j["top"] - 0.5, j["z1"] - 2.0), 1.4, 1.0, col, segments=24)
    mesh.boolean(jug, well)
    materials.assign(jug, "plastic-jug")
    cap = F.cyl("cap", (j["x0"] + 2.0, j["top"] - 0.5, j["z1"] - 2.0), 1.15, 0.5, col, segments=24)
    materials.assign(cap, "plastic-cap")
    label = F.box("label", (j["x0"] + 0.4, 3.0, j["z1"] - 0.08), (j["x1"] - 0.4, 7.0, j["z1"] - 0.02), col)
    materials.assign(label, "paper-label")
    jug = mesh.join([jug, cap, label], "jug")

    c = CRISPER
    mid = (r["x0"] + r["x1"]) / 2
    drawers = []
    for x0, x1 in ((r["x0"], mid - c["gap"] / 2), (mid + c["gap"] / 2, r["x1"])):
        bin_ = F.box("bin", (x0 + 0.2, r["floor"], c["z0"] + 0.2), (x1 - 0.2, c["top"] - 0.7, c["z1"]), col, radius=0.003,
                     segments=2)
        hollow = F.box("hollow", (x0 + 0.5, r["floor"] + 0.4, c["z0"] + 0.5), (x1 - 0.5, c["top"], c["z1"] - 0.5), col)
        mesh.boolean(bin_, hollow)
        lip = F.box("lip", (x0 + 2.0, c["top"] - 2.6, c["z1"] - 0.6), (x1 - 2.0, c["top"] - 1.7, c["z1"] + 0.0), col)
        mesh.boolean(bin_, lip)
        materials.assign(bin_, "plastic-crisper")
        cover = F.box("cover", (x0, c["top"] - 0.7, c["z0"]), (x1, c["top"], c["z1"]), col, radius=0.002, segments=2)
        materials.assign(cover, "glass-crisper")
        drawers += [bin_, cover]
    # Vegetables: a lettuce and carrots on the left, apples on the right.
    lettuce = soft.blob("lettuce", (F.len(6.0), F.len(5.0), F.len(5.0)), tuple(F.p(58.5, r["floor"] + 2.9, -63.0)), col,
                        seed=7)
    materials.assign(lettuce, "food-lettuce")
    drawers.append(lettuce)
    for i, (x, z) in enumerate(((61.6, -66.2), (61.4, -63.0), (61.8, -60.4))):
        carrot = F.tube("carrot", [(x, r["floor"] + 1.0 + 0.3 * i, z), (x + 3.4, r["floor"] + 1.2, z + 0.6)], 0.45, col, sides=8,
                        resolution=2)
        materials.assign(carrot, "food-carrot")
        drawers.append(carrot)
    for i, (x, z) in enumerate(((70.0, -64.0), (73.5, -62.5), (71.5, -60.6), (74.8, -65.8))):
        apple = soft.sphere("apple", F.len(1.6), tuple(F.p(x, r["floor"] + 1.9, z)), col, subdivisions=2)
        materials.assign(apple, "food-apple")
        drawers.append(apple)
    crispers = mesh.join(drawers, "crispers")
    return [shelf, jug, crispers]


def platform(name, F, col, p, mid, radius_x=None, thick=1.0, corners="out"):
    """A flat slab on a platform brush (top at ``p['top']``), its outer corners rounded."""
    x0, x1, z0, z1 = p["x0"], p["x1"], p["z0"], p["z1"]
    hx, hz = (x1 - x0) / 2, (z1 - z0) / 2
    rr = radius_x if radius_x is not None else min(hx, hz) * 0.6
    # rounded_rect radii order: (+x+y, -x+y, -x-y, +x-y) in Blender XY; Blender -y is game +z.
    radii = {"out": (0, 0, rr / 40.0, rr / 40.0), "west": (0, rr / 40.0, rr / 40.0, 0), "all": (rr / 40.0,) * 4}[corners]
    outline = mesh.rounded_rect(hx / 40.0, hz / 40.0, radii, segments=6)
    c = F.p((x0 + x1) / 2, p["top"], (z0 + z1) / 2)
    top = [Vector((c.x + q.x, c.y + q.y, c.z)) for q in outline]
    bottom = [Vector((q.x, q.y, q.z - thick / 40.0)) for q in top]
    slab = mesh.loft(name, [bottom, top], col, cap_start=True, cap_end=True)
    mesh.bevel(slab, 0.003, 2, angle_deg=40)
    materials.assign(slab, mid)
    return slab


def platforms(F, col):
    # Magnets: chunky tiles a hand-span wide, rounded where they stand out from the door.
    m1 = platform("magnet1", F, col, MAGNET_1, "plastic-magnet", radius_x=3.5)
    a = platform("sideMagnetA", F, col, SIDE_A, "plastic-magnet-blue", radius_x=3.5, corners="west")
    b = platform("sideMagnetB", F, col, SIDE_B, "plastic-magnet-yellow", radius_x=3.5, corners="west")

    n = NOTEPAD
    back = F.box("backing", (n["x0"], n["top"] - 1.0, n["z0"]), (n["x1"], n["top"] - 0.8, n["z1"]), col)
    materials.assign(back, "cardboard-backing")
    pad = F.box("pad", (n["x0"] + 0.1, n["top"] - 0.8, n["z0"]), (n["x1"] - 0.1, n["top"], n["z1"] - 0.1), col, radius=0.001,
                segments=2)
    materials.assign(pad, "paper-notepad")
    strip = F.box("strip", (n["x0"] + 0.1, n["top"] - 0.85, n["z0"]), (n["x1"] - 0.1, n["top"] + 0.05, n["z0"] + 1.2), col)
    materials.assign(strip, "paper-binding")
    clip = F.box("clip", (n["x0"] + 2.0, n["top"] - 2.2, n["z0"]), (n["x1"] - 2.0, n["top"] - 1.0, n["z0"] + 1.0), col,
                 radius=0.002, segments=2)
    materials.assign(clip, "plastic-magnet")
    notepad = mesh.join([pad, back, strip, clip], "notepad")

    d = DRAWING
    # Card stock, flat on the platform, its free end curling under by a few millimetres.
    rows = []
    nx, nz = 13, 7
    for j in range(nz):
        z = d["z0"] + (d["z1"] - d["z0"]) * j / (nz - 1)
        row = []
        for i in range(nx):
            x = d["x1"] - (d["x1"] - d["x0"]) * i / (nx - 1)
            curl = 0.5 * soft.smooth01((d["x0"] + 2.0 - x) / 2.0)
            row.append(tuple(F.p(x, d["top"] - curl, z)))
        rows.append(row)
    card = soft.sheet("drawing", rows, col)
    if card.data.polygons[0].normal.z < 0:
        card.data.flip_normals()
    mesh.solidify(card, F.len(0.4), offset=-1.0)
    mesh.apply_modifiers(card)
    materials.assign(card, "paper-drawing")
    button = F.cyl("button", (d["x1"] - 1.6, d["top"], (d["z0"] + d["z1"]) / 2), 1.1, 0.15, col, segments=24)
    materials.assign(button, "plastic-magnet-red")
    under = F.box("under", (d["x1"] - 1.0, d["top"] - 1.6, d["z0"] + 2.0), (d["x1"], d["top"] - 0.4, d["z1"] - 2.0), col,
                  radius=0.002, segments=2)
    materials.assign(under, "plastic-magnet-red")
    drawing = mesh.join([card, button, under], "drawing")
    return [m1, a, b, notepad, drawing]


def cereal(F, col):
    c = CEREAL
    y0 = FRIDGE["top"]
    box = F.box("cereal", (c["x0"] + 0.05, y0, c["z0"] + 0.05), (c["x1"] - 0.05, y0 + c["h"], c["z1"] - 0.05), col,
                radius=0.002, segments=2)
    mesh.inset(box, lambda cc, n: n.y < -0.9, 0.006, 0.0)  # the front panel, inside a printed border
    materials.assign(box, "cardboard-cereal")
    materials.assign_where(box, "paper-cereallabel",
                           lambda cc, n: n.y < -0.9 and abs(to_game(F, cc).x - (c["x0"] + c["x1"]) / 2) < 0.5)
    seam = F.box("seam", (c["x0"] + 0.2, y0 + c["h"] - 0.04, (c["z0"] + c["z1"]) / 2 - 0.06),
                 (c["x1"] - 0.2, y0 + c["h"], (c["z0"] + c["z1"]) / 2 + 0.06), col)
    materials.assign(seam, "cardboard-cereal")
    return [mesh.join([box, seam], "cereal")]


MATERIALS = ("steel-fridge", "plastic-fridgeliner", "steel-fridgedoor", "glass-shelf", "plastic-jug", "plastic-crisper",
             "plastic-eggtray", "food-egg", "plastic-magnet", "paper-notepad", "paper-drawing", "cardboard-cereal")
ORIGIN = ((FRIDGE["x0"] + FRIDGE["x1"]) / 2, 0.0, (FRIDGE["z0"] + FRIDGE["z1"]) / 2)


def build(col, group, origin):
    F = Frame(origin)
    return cabinet(F, col) + fresh_door(F, col) + egg_tray(F, col) + interior(F, col) + platforms(F, col) + cereal(F, col)


if __name__ == "__main__":
    prop.run("fridge", MATERIALS, build, origin=ORIGIN, view=(-0.55, 0.45, 0.7))
