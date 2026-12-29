"""The Kitchen scatter layout (P114), for ``scatter.plan`` and ``scatter.place``.

The close-up life of a kitchen (docs/DESIGN.md section 7, "dust, scuffs, fingerprints and lint
are the signature detail"): toast crumbs on the cutting board, on the granite in front of it and
round the toaster, and on the tiles under the table; honey-oat hoops under the toddler's booster
seat and on the place mat; kibble thrown round the dog bowl and by the kibble bag; and flour
grains blown out of the slumped bag's open end on the floor in front of the west counter.

Same rules as the laundry room's (``scatter.py``): seeded (``SEED``), every instance on the
surface its ray was meant for (a sample that lands on a chair leg, the spoon, a kibble heap, the
flour heap or a grout line is dropped), one instanced node per kind, ``BUDGET`` instances in all,
floor items ``MARKER_CLEARANCE`` clear of spawns, pickups and pads. The flour grains are the one
exception: they belong round the bag, which is the flour jump pad, and a 1.5 mm grain cannot hide
a marker, so the kind is not a floor item (no clearance).

Material ids: ``food-crumb`` (P105's row, the food family's toasted orange) for the crumbs and the
hoops, ``food-kibble`` (P109's row, as ``floor_props.py``'s heaps), and ``food-flour`` (P110's
heap), so the game tints them as it tints the props beside them.
"""

from __future__ import annotations

import math

from lib import materials, mesh

from .scatter import _blob

SEED = 114
BUDGET = 400
MARKER_CLEARANCE = 4.0
#: Rays start this high (game m): over the tiles' tops (y 0), the counter (36), the cutting
#: board (37.6) and the table (30; the place mat 30.08).
FLOOR_RAY_Y = 0.16
COUNTER_RAY_Y = 36.6
BOARD_RAY_Y = 38.2
TABLE_RAY_Y = 30.6
RAY_DISTANCE = 0.08
#: Kibble and hoops are big enough to cast a contact shadow; crumbs and flour are not.
SHADOW_KINDS = ("kibble", "hoop")
#: Still colours (sRGB) = the game's tints for these ids, so the stills match the renderer.
STILL_COLORS = {"food-crumb": 0xD8923A, "food-kibble": 0x8A5A34, "food-flour": 0xF2EEE4}

# ---------------------------------------------------------------------------
# Meshes (real meters, origin at the footprint centre on the surface, Z up)
# ---------------------------------------------------------------------------


def crumb_mesh(col):
    """A toast crumb, about 3 x 2.4 x 1.8 mm: a lumpy low-poly blob."""
    obj = _blob("scatter-crumb", col, 1, (0.0016, 0.0012, 0.0009), 0.4, 21)
    materials.assign(obj, "food-crumb")
    return obj


def flour_mesh(col):
    """A grain of flour clumped with its neighbours, about 1.5 mm across."""
    obj = _blob("scatter-flour", col, 1, (0.0008, 0.0007, 0.0004), 0.3, 22)
    materials.assign(obj, "food-flour")
    return obj


def kibble_mesh(col):
    """One piece of dry dog food: a 13.5 mm puck 6 mm thick, the size ``floor_props.py`` heaps."""
    obj = mesh.cylinder("scatter-kibble", 0.00675, 0.006, (0, 0, 0.003), col, segments=7)
    mesh.bevel(obj, 0.0012, 1, angle_deg=40)
    lo = min(v.co.z for v in obj.data.vertices)
    for v in obj.data.vertices:
        v.co.z -= lo + 0.0002  # a hair embedded, as the blobs are
    materials.assign(obj, "food-kibble")
    mesh.shade_smooth(obj, 60)
    return obj


def hoop_mesh(col):
    """An oat hoop lying flat: a ring 11 mm across, 3.5 mm thick, a 4 mm hole."""
    pts = [(math.cos(a) * 0.00375, math.sin(a) * 0.00375, 0.0017)
           for a in (2 * math.pi * k / 12 for k in range(12))]
    obj = mesh.tube("scatter-hoop", pts + [pts[0]], 0.00175, col, sides=6, resolution=1)
    lo = min(v.co.z for v in obj.data.vertices)
    for v in obj.data.vertices:
        v.co.z -= lo + 0.0002
    materials.assign(obj, "food-crumb")
    mesh.shade_smooth(obj, 60)
    return obj


#: kind -> mesh builder, scale range, whether it is a floor item (marker clearance applies).
KINDS = {
    "crumb": (crumb_mesh, (0.6, 1.5), True),
    "hoop": (hoop_mesh, (0.92, 1.08), True),
    "kibble": (kibble_mesh, (0.85, 1.1), True),
    "flour": (flour_mesh, (0.6, 1.6), False),
}

# ---------------------------------------------------------------------------
# Regions (game meters)
# ---------------------------------------------------------------------------

#: The dog bowl (``KITCHEN`` ``DOG_BOWL``: centre, rim radius) and the flour bag's open end.
DOG_BOWL = (68.0, 56.0, 5.0)
FLOUR_MOUTH = (-46.0, -2.5)


def _rect(x0, x1, z0, z1):
    return lambda r: (r.uniform(x0, x1), r.uniform(z0, z1))


def _gauss(cx, cz, sx, sz, x0, x1, z0, z1):
    def f(r):
        return (min(x1, max(x0, r.gauss(cx, sx))), min(z1, max(z0, r.gauss(cz, sz))))
    return f


def _annulus(cx, cz, r0, r1, bias=1.0):
    """A point between ``r0`` and ``r1`` of a centre; ``bias`` > 1 crowds the inner edge."""
    def f(r):
        a = r.uniform(0, 2 * math.pi)
        d = r0 + (r1 - r0) * r.random() ** bias
        return (cx + math.cos(a) * d, cz + math.sin(a) * d)
    return f


def _fan(cx, cz, toward, spread, reach, x0, x1, z0, z1):
    """A plume blown out of an opening: angle ``toward`` (radians, game x/z) +- ``spread``."""
    def f(r):
        a = toward + r.gauss(0, spread)
        d = reach * min(1.0, r.expovariate(2.2))
        return (min(x1, max(x0, cx + math.cos(a) * d)), min(z1, max(z0, cz + math.sin(a) * d)))
    return f


TILES = ("shell:tiles",)
COUNTER = ("cabinets:counterTop",)

#: (kind, count, sampler, ray start y (game), surfaces the ray must hit, min spacing (game m)).
REGIONS = [
    # Toast crumbs: on the board, on the granite in front of it, round the toaster (the spoon
    # leans there; samples on it are dropped), on the tiles under the table and the stove's end.
    ("crumb", 24, _rect(-23, -9, -65, -53), BOARD_RAY_Y, ("counter_props:board",), 0.35),
    ("crumb", 34, _rect(-27, -6, -51.6, -46.4), COUNTER_RAY_Y, COUNTER, 0.35),
    ("crumb", 30, _gauss(48, -55, 2.4, 3.5, 44.4, 51.8, -58.2, -46.3), COUNTER_RAY_Y, COUNTER, 0.3),
    ("crumb", 60, _rect(2, 46, 10, 38), FLOOR_RAY_Y, TILES, 0.5),
    ("crumb", 16, _rect(44, 52, -45, -38), FLOOR_RAY_Y, TILES, 0.5),
    # Oat hoops: under the north chair's booster seat and on the place mat in front of it.
    ("hoop", 18, _gauss(20, 14, 6, 6, 6, 34, 2, 28), FLOOR_RAY_Y, TILES, 1.0),
    ("hoop", 6, _rect(12, 28, 11, 22), TABLE_RAY_Y, ("table:placeMat", "table:tableTop"), 1.2),
    # Kibble: flung round the bowl (a heap stands on each kibble brush; rays onto one drop out)
    # and a few spilled at the kibble bag's south edge.
    ("kibble", 36, _annulus(DOG_BOWL[0], DOG_BOWL[1], DOG_BOWL[2] + 0.6, 14.0, 1.6), FLOOR_RAY_Y, TILES, 0.8),
    ("kibble", 6, _rect(54, 66, 48.6, 51.5), FLOOR_RAY_Y, TILES, 0.9),
    # Flour: a plume out of the bag's open end (+x), thinning with distance.
    ("flour", 120, _fan(FLOUR_MOUTH[0], FLOUR_MOUTH[1], 0.0, 0.55, 9.0, -48.5, -36, -9, 4), FLOOR_RAY_Y, TILES, 0.12),
]

assert sum(r[1] for r in REGIONS) <= BUDGET, "kitchen scatter regions ask for more than the budget"
