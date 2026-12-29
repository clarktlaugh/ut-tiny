"""The Kid's Bedroom scatter layout (P105), for ``scatter.plan`` and ``scatter.place``.

The close-up life of a kid's floor (docs/DESIGN.md section 7, "dust, scuffs, fingerprints and
lint are the signature detail"): dust bunnies and fluff in the crawl space under the bed and
along its wall, cracker crumbs round the desk chair and on the desk top, loose interlocking
bricks (2 x 4 red and yellow, 2 x 2 blue) on the carpet by the toy chest, on the rug and by the
bookshelf, and crayons under the two crayon drawings on the walls (``decals/bedroom.ts``).

Same rules as the laundry room's (``scatter.py``): seeded (``SEED``), every instance on the
surface its ray was meant for (a sample that lands on a leg, a pad, a block or the track is
dropped), floor items ``MARKER_CLEARANCE`` clear of spawns, pickups and pads, one instanced
node per kind, ``BUDGET`` instances in all. Nothing lands on the train's track or within a car's
reach of it (``TRACK_CLEARANCE``), so the movers never pass through a brick.

Material ids reuse the bedroom's rows in ``src/render/materials/materialDef.ts`` so the game
already tints them: ``plastic-block`` (red), ``plastic-train`` (yellow), ``plastic-chair``
(blue), ``plastic-cup`` (green), ``fabric-dustbunny`` and P74's ``fabric-dust``; the crumbs are
``food-crumb``, which takes the ``food`` family's toasted orange.
"""

from __future__ import annotations

import math

from mathutils import Matrix

from lib import materials, mesh

from .scatter import _blob, dust_mesh

SEED = 105
BUDGET = 400
MARKER_CLEARANCE = 4.0
#: Game meters kept clear of the train's loop centreline (the cars are 3.5 m wide, the track 4).
TRACK_CLEARANCE = 4.5
#: The loop the three cars run (``KIDS_BEDROOM.movers``): x -16..20, z -32..36.
TRACK = (-16.0, 20.0, -32.0, 36.0)
#: Rays start this high (game m): over the carpet, under the bed frame and the rug's 0.3 m top.
FLOOR_RAY_Y = 0.16
RUG_RAY_Y = 0.6
DESK_RAY_Y = 30.6
RAY_DISTANCE = 0.08
#: Bricks and crayons are big enough to cast a contact shadow; fluff and crumbs are not.
SHADOW_KINDS = ("brickRed", "brickYellow", "brickBlue", "crayonRed", "crayonBlue", "crayonGreen")
#: Still colours (sRGB) = the game's tints for these ids, so the stills match the renderer.
STILL_COLORS = {
    "plastic-block": 0xD8382E, "plastic-train": 0xE2A620, "plastic-chair": 0x2F5FB0,
    "plastic-cup": 0x3A9A64, "fabric-dustbunny": 0xB4B0A8, "fabric-dust": 0x9A958C,
}

# ---------------------------------------------------------------------------
# Meshes (real meters, origin at the footprint centre on the surface, Z up)
# ---------------------------------------------------------------------------

STUD_R, STUD_H, PITCH, BRICK_H = 0.0024, 0.0017, 0.008, 0.0096


def _brick(name, studs_x, studs_y, col, material_id):
    """An interlocking toy brick, studs up: a softened body and ``studs_x`` x ``studs_y`` studs."""
    w, d = studs_x * PITCH - 0.0002, studs_y * PITCH - 0.0002
    parts = [mesh.box(f"{name}-body", (w, d, BRICK_H), (0, 0, BRICK_H / 2), col, radius=0.0004, segments=1)]
    for i in range(studs_x):
        for j in range(studs_y):
            x = (i - (studs_x - 1) / 2) * PITCH
            y = (j - (studs_y - 1) / 2) * PITCH
            parts.append(mesh.cylinder(f"{name}-stud{i}{j}", STUD_R, STUD_H, (x, y, BRICK_H + STUD_H / 2 - 0.0001),
                                       col, segments=10))
    obj = mesh.join(parts, name)
    materials.assign(obj, material_id)
    mesh.shade_smooth(obj, 40)
    return obj


def _crayon(name, col, material_id):
    """A crayon lying on its side along X: an 8 mm wax stick 80 mm long with a cone tip."""
    r, length, tip = 0.004, 0.08, 0.011
    body = mesh.cylinder(f"{name}-body", r, length - tip, (-tip / 2, 0, r), col, segments=10, axis="X")
    cone = mesh.cylinder(f"{name}-tip", r, tip, ((length - tip) / 2, 0, r), col, segments=10, axis="X",
                         radius_top=r * 0.3)
    obj = mesh.join([body, cone], name)
    # Worn flat a hair where it rests, so it sits on the carpet instead of balancing on a line.
    for v in obj.data.vertices:
        v.co.z = max(v.co.z, 0.0003)
    lo = min(v.co.z for v in obj.data.vertices)
    mesh.transform(obj, Matrix.Translation((0, 0, -lo)))
    materials.assign(obj, material_id)
    mesh.shade_smooth(obj, 50)
    return obj


def dustbunny_mesh(col):
    """A grey felted clump of hair and fluff, about 6 x 4.5 x 1.6 cm."""
    obj = _blob("scatter-dustbunny", col, 3, (0.03, 0.022, 0.008), 0.45, 11)
    materials.assign(obj, "fabric-dustbunny")
    return obj


def crumb_mesh(col):
    """A cracker crumb, about 4 x 3 x 2.4 mm: a lumpy low-poly blob."""
    obj = _blob("scatter-crumb", col, 1, (0.002, 0.0015, 0.0012), 0.35, 12)
    materials.assign(obj, "food-crumb")
    return obj


def _bedroom_dust(col):
    obj = dust_mesh(col)
    obj.data.name = obj.name = "scatter-fluff"
    return obj


#: kind -> mesh builder, scale range, whether it is a floor item (marker clearance applies).
KINDS = {
    "dustbunny": (dustbunny_mesh, (0.6, 1.4), True),
    "fluff": (_bedroom_dust, (0.7, 1.3), True),
    "crumb": (crumb_mesh, (0.6, 1.5), True),
    "brickRed": (lambda col: _brick("scatter-brickRed", 4, 2, col, "plastic-block"), (1.0, 1.0), True),
    "brickYellow": (lambda col: _brick("scatter-brickYellow", 4, 2, col, "plastic-train"), (1.0, 1.0), True),
    "brickBlue": (lambda col: _brick("scatter-brickBlue", 2, 2, col, "plastic-chair"), (1.0, 1.0), True),
    "crayonRed": (lambda col: _crayon("scatter-crayonRed", col, "plastic-block"), (0.9, 1.0), True),
    "crayonBlue": (lambda col: _crayon("scatter-crayonBlue", col, "plastic-chair"), (0.7, 1.0), True),
    "crayonGreen": (lambda col: _crayon("scatter-crayonGreen", col, "plastic-cup"), (0.8, 1.0), True),
}

# ---------------------------------------------------------------------------
# Regions (game meters)
# ---------------------------------------------------------------------------


def near_track(x: float, z: float, clearance: float = TRACK_CLEARANCE) -> bool:
    """Within ``clearance`` of the train loop's centreline."""
    x0, x1, z0, z1 = TRACK
    dx = max(x0 - x, 0.0, x - x1)
    dz = max(z0 - z, 0.0, z - z1)
    if dx or dz:  # outside the loop: distance to its nearest edge or corner
        return math.hypot(dx, dz) <= clearance
    return min(x - x0, x1 - x, z - z0, z1 - z) <= clearance  # inside: distance to the nearest side


def _off_track(sampler):
    def f(r):
        p = sampler(r)
        return None if p is None or near_track(*p) else p
    return f


def _rect(x0, x1, z0, z1):
    return _off_track(lambda r: (r.uniform(x0, x1), r.uniform(z0, z1)))


def _corner(cx, cz, sx, sz, x0, x1, z0, z1):
    """Gaussian about a corner or a wall line, clamped to a box: dust gathers where air is still."""
    def f(r):
        return (min(x1, max(x0, r.gauss(cx, sx))), min(z1, max(z0, r.gauss(cz, sz))))
    return _off_track(f)


#: The bed's crawl space (inside the legs) and the strip of carpet along the left wall.
UNDER_BED = (-69.0, -33.0, -57.0, 14.0)

#: (kind, count, sampler, ray start y (game), surfaces the ray must hit, min spacing (game m)).
REGIONS = [
    # Dust bunnies: most in the far corner and along the wall under the bed, a few out in the open.
    ("dustbunny", 16, _corner(-68, -55, 4, 10, *UNDER_BED), FLOOR_RAY_Y, ("shell:floor",), 2.4),
    ("dustbunny", 12, _corner(-67, -20, 3, 22, *UNDER_BED), FLOOR_RAY_Y, ("shell:floor",), 2.4),
    ("dustbunny", 6, _rect(-60, -36, -50, 10), FLOOR_RAY_Y, ("shell:floor",), 3.0),
    ("fluff", 40, _rect(*UNDER_BED), FLOOR_RAY_Y, ("shell:floor",), 1.0),
    ("fluff", 14, _corner(68, -10, 1.0, 30, 66, 69.5, -45, 56), FLOOR_RAY_Y, ("shell:floor",), 1.2),
    ("fluff", 12, _corner(-68, 52, 1.2, 4, -69.5, -64, 40, 59.5), FLOOR_RAY_Y, ("shell:floor",), 1.2),
    # Cracker crumbs round the chair and on the desk by the pencil cup.
    ("crumb", 60, _corner(34, -10, 6, 8, 22, 48, -26, 12), FLOOR_RAY_Y, ("shell:floor",), 0.35),
    ("crumb", 34, _rect(46.5, 56, -32, -8), DESK_RAY_Y, ("desk:deskTop",), 0.3),
    # Loose bricks: in front of the toy chest, on the rug, by the bookshelf, one under the bed.
    ("brickRed", 6, _rect(-30, 8, -42, -36), FLOOR_RAY_Y, ("shell:floor",), 1.5),
    ("brickRed", 5, _rect(-12, 16, -12, 16), RUG_RAY_Y, ("rug:*",), 1.5),
    ("brickRed", 2, _rect(28, 60, -46, -28), FLOOR_RAY_Y, ("shell:floor",), 1.5),
    ("brickYellow", 5, _rect(-30, 8, -42, -36), FLOOR_RAY_Y, ("shell:floor",), 1.5),
    ("brickYellow", 5, _rect(-12, 16, -12, 16), RUG_RAY_Y, ("rug:*",), 1.5),
    ("brickYellow", 1, _rect(-38, -34, -20, 8), FLOOR_RAY_Y, ("shell:floor",), 1.5),
    ("brickBlue", 6, _rect(-30, 8, -42, -36), FLOOR_RAY_Y, ("shell:floor",), 1.2),
    ("brickBlue", 6, _rect(-12, 16, -12, 16), RUG_RAY_Y, ("rug:*",), 1.2),
    ("brickBlue", 3, _rect(28, 60, -46, -28), FLOOR_RAY_Y, ("shell:floor",), 1.2),
    # Crayons under the drawings on the back wall (x 8..28) and the front wall (x -46..-18).
    ("crayonRed", 2, _rect(6, 28, -51, -40), FLOOR_RAY_Y, ("shell:floor",), 2.0),
    ("crayonBlue", 2, _rect(6, 28, -51, -40), FLOOR_RAY_Y, ("shell:floor",), 2.0),
    ("crayonGreen", 2, _rect(6, 28, -51, -40), FLOOR_RAY_Y, ("shell:floor",), 2.0),
    ("crayonRed", 1, _rect(-46, -18, 46, 58), FLOOR_RAY_Y, ("shell:floor",), 2.0),
    ("crayonBlue", 2, _rect(-46, -18, 46, 58), FLOOR_RAY_Y, ("shell:floor",), 2.0),
    ("crayonGreen", 1, _rect(-46, -18, 46, 58), FLOOR_RAY_Y, ("shell:floor",), 2.0),
]

assert sum(r[1] for r in REGIONS) <= BUDGET, "bedroom scatter regions ask for more than the budget"
