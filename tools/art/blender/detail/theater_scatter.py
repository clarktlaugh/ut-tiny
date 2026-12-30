"""The Home Theater scatter layout (P122), for ``scatter.plan`` and ``scatter.place``.

The close-up life of a movie night (docs/DESIGN.md section 7, "dust, scuffs, fingerprints and
lint are the signature detail"): popcorn spilled round the bowl on the coffee table, dropped on
the carpet under and in front of the table, along the couch's front lip and down the two trenches
between the seat cushions, where it always ends up; unpopped kernels round the bowl and in the
trenches; crumbs on the two outer seat cushions; and chip crumbs round the chip bag on the floor
off the table's left end.

Same rules as the laundry room's (``scatter.py``): seeded (``SEED``), every instance on the
surface its ray was meant for (a sample that lands on the bowl, a kernel brush, the coaster, the
remote, the pillow, the chip bag, the spill or a cushion's flank is dropped), one instanced node
per kind, ``BUDGET`` instances in all, floor items ``MARKER_CLEARANCE`` clear of spawns, pickups
and pads.

``MARKER_CLEARANCE`` is 2.5 game m here, not the other rooms' 4: the trenches are 4.5 m wide and
carry three health vials and the rocket launcher (left) and the remote's three button pads and a
vial (right) along 24 m, so at 4 m nothing could land in them, and the trenches are where spilled
popcorn goes. A 2 cm piece of popcorn 2.5 m (6 cm) from a pickup's centre does not hide it.

Material ids: ``food-popcorn`` (P119's bowl fill) for the popcorn and ``food-crumb`` (the food
family's toasted orange) for the kernels and the crumbs, so the game tints them as it tints the
props beside them.
"""

from __future__ import annotations

import math

from mathutils import Matrix

from lib import materials, mesh

from .scatter import _blob

SEED = 122
BUDGET = 400
MARKER_CLEARANCE = 2.5
#: Rays start this high (game m): over the carpet (y 0), the table top (16), the couch's deck
#: (the lip and the trench floors, 16) and the seat cushions (22).
FLOOR_RAY_Y = 0.16
TABLE_RAY_Y = 16.6
DECK_RAY_Y = 16.6
SEAT_RAY_Y = 22.6
RAY_DISTANCE = 0.08
#: Popcorn is big enough to cast a contact shadow; kernels and crumbs are not.
SHADOW_KINDS = ("popcorn",)
#: Still colours (sRGB) = the game's tints for these ids, so the stills match the renderer.
STILL_COLORS = {"food-popcorn": 0xF1DC9A, "food-crumb": 0xD8923A}

# ---------------------------------------------------------------------------
# Meshes (real meters, origin at the footprint centre on the surface, Z up)
# ---------------------------------------------------------------------------


def popcorn_mesh(col):
    """A popped kernel, about 22 x 18 x 14 mm: five lumpy lobes round a small core."""
    lobes = [_blob("lobe", col, 1, (0.0055, 0.005, 0.0045), 0.35, 31)]
    for k, (a, up) in enumerate(((0.3, 0.2), (1.6, -0.1), (2.9, 0.35), (4.3, 0.0), (5.4, 0.5))):
        r = 0.0058 + 0.0008 * (k % 2)
        lobe = _blob(f"lobe{k}", col, 1, (r, r * 0.9, r * 0.8), 0.4, 32 + k)
        d = 0.0055
        mesh.transform(lobe, Matrix.Translation((math.cos(a) * d, math.sin(a) * d * 0.8, up * 0.006)))
        lobes.append(lobe)
    obj = mesh.join(lobes, "scatter-popcorn")
    lo = min(v.co.z for v in obj.data.vertices)
    for v in obj.data.vertices:
        v.co.z -= lo + 0.0003  # a hair embedded, as the blobs are
    materials.assign(obj, "food-popcorn")
    mesh.shade_smooth(obj, 80)
    return obj


def kernel_mesh(col):
    """An unpopped kernel (an old maid), about 6 x 5 x 3.5 mm: a flattened teardrop."""
    obj = _blob("scatter-kernel", col, 1, (0.003, 0.0024, 0.0017), 0.12, 33)
    for v in obj.data.vertices:  # narrow one end to the tip cap
        if v.co.x > 0:
            f = 1.0 - 0.45 * (v.co.x / 0.003)
            v.co.y *= f
            v.co.z = v.co.z * (0.7 + 0.3 * f)
    lo = min(v.co.z for v in obj.data.vertices)
    for v in obj.data.vertices:
        v.co.z -= lo + 0.0002
    materials.assign(obj, "food-crumb")
    return obj


def crumb_mesh(col):
    """A crumb or a chip's shard, about 4 x 3 x 1 mm: a thin, lumpy flake."""
    obj = _blob("scatter-crumb", col, 1, (0.002, 0.0015, 0.0005), 0.4, 34)
    materials.assign(obj, "food-crumb")
    return obj


#: kind -> mesh builder, scale range, whether it is a floor item (marker clearance applies).
KINDS = {
    "popcorn": (popcorn_mesh, (0.8, 1.15), True),
    "kernel": (kernel_mesh, (0.85, 1.15), True),
    "crumb": (crumb_mesh, (0.6, 1.6), True),
}

# ---------------------------------------------------------------------------
# Regions (game meters)
# ---------------------------------------------------------------------------

#: The popcorn bowl (``HOME_THEATER`` ``BOWL``: centre, outer radius) and the chip bag's middle.
BOWL = (-16.0, -16.0, 6.0)
CHIP_BAG = (-37.0, -19.0)
#: The trenches between the seat cushions (x ranges, inside the cushions' flanks) and their length.
TRENCH_L = (-14.1, -10.3)
TRENCH_R = (10.3, 14.1)
TRENCH_Z = (3.3, 26.7)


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


TABLE = ("coffee_table:tableTop",)
DECK = ("couch:frame",)
CARPET = ("shell:floor",)

#: (kind, count, sampler, ray start y (game), surfaces the ray must hit, min spacing (game m)).
REGIONS = [
    # Popcorn: round the bowl on the table (rays onto the bowl, the kernel stair or the coaster
    # drop out), on the carpet under and in front of the table (most of it on the couch side),
    # along the couch's front lip, and down both trenches.
    ("popcorn", 30, _annulus(BOWL[0], BOWL[1], BOWL[2] + 0.5, 13.0, 1.8), TABLE_RAY_Y, TABLE, 0.9),
    ("popcorn", 45, _gauss(BOWL[0], -6, 11, 7, -44, 16, -34, -0.6), FLOOR_RAY_Y, CARPET, 1.0),
    ("popcorn", 12, _rect(-34, 34, 0.5, 2.5), DECK_RAY_Y, DECK, 2.0),
    ("popcorn", 10, _rect(TRENCH_L[0], TRENCH_L[1], *TRENCH_Z), DECK_RAY_Y, DECK, 1.1),
    ("popcorn", 8, _rect(TRENCH_R[0], TRENCH_R[1], *TRENCH_Z), DECK_RAY_Y, DECK, 1.1),
    # Unpopped kernels: at the bowl's foot and in the trenches.
    ("kernel", 14, _annulus(BOWL[0], BOWL[1], BOWL[2] + 0.2, 9.0, 1.5), TABLE_RAY_Y, TABLE, 0.4),
    ("kernel", 7, _rect(TRENCH_L[0], TRENCH_L[1], *TRENCH_Z), DECK_RAY_Y, DECK, 0.5),
    ("kernel", 6, _rect(TRENCH_R[0], TRENCH_R[1], *TRENCH_Z), DECK_RAY_Y, DECK, 0.5),
    # Crumbs on the two outer seat cushions (the pillow on the left one drops its rays) and chip
    # crumbs on the carpet round the bag.
    ("crumb", 30, _rect(-33, -16, 4, 26), SEAT_RAY_Y, ("couch:seatLeft",), 0.5),
    ("crumb", 30, _rect(16, 33, 4, 26), SEAT_RAY_Y, ("couch:seatRight",), 0.5),
    ("crumb", 40, _gauss(CHIP_BAG[0], CHIP_BAG[1], 5, 6, -50, -26, -32, -6), FLOOR_RAY_Y, CARPET, 0.35),
]

assert sum(r[1] for r in REGIONS) <= BUDGET, "theater scatter regions ask for more than the budget"
