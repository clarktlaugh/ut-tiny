"""The heap of clothes on the left of the floor (issue #141, route R9).

Five garments dumped on top of each other, each a layer 2.5 cm thick: a jumble of
laundry at the bottom, a towel, a shirt whose sleeves trail over the towel, a
sweater, and a crumpled T-shirt on top as the 5 m perch. The ``fabric-clothes``
brushes are five yawed boxes stepping up 1 m each, so the heap is one heightfield
over the floor: each layer is flat (wrinkles of a few millimeters) on its brush's
footprint and rolls steeply off its edge onto the layer below. Sleeves and a
trouser leg lie on the next layer down, 0.15 m (4 mm) thick, so every step top
stays within 0.2 m of its brush. Faces are split into one part per layer (the
layer that wins the height there) plus the trailing sleeves.
"""

import math
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import bmesh  # noqa: E402

from lib import brushes, materials, mesh, prop  # noqa: E402
from props._place import Frame, brush_local, brush_world, rect_sdf, top  # noqa: E402

RES = 0.3  # grid pitch, game meters (7.5 mm)
SLOPE = 6.0  # riser steepness off a layer edge (a 5 m column flares 0.8 m)
BLEND = 0.12  # rounding of the layer edge: 0.18 m down at the brush edge
WRINKLE = 0.06  # top-surface wrinkles (1.5 mm)
EDGE_WOBBLE = 0.06  # layer outlines wander this far around the brush edge
SLEEVE = 0.15  # cloth lying on the layer below

LAYERS = ("fabric-clothes", "fabric-towel", "fabric-shirt-blue", "fabric-sweater", "fabric-shirt")
#: Trailing pieces: (layer index, local start x, z, direction in radians, length, half width).
SLEEVES = [
    (2, 5.6, 3.0, 0.5, 3.2, 0.8),  # shirt sleeves over the towel
    (2, -5.6, -2.5, math.pi + 0.3, 3.0, 0.8),
    (1, -7.6, 6.5, math.pi * 0.85, 3.4, 1.4),  # towel corner flopped onto the jumble
    (3, 4.0, -4.6, -1.3, 2.6, 0.7),  # sweater cuff onto the shirt
    (0, 9.4, -10.5, -0.6, 4.0, 1.6),  # trouser leg onto the floor
]


def falloff(d, slope=SLOPE):
    """Drop below a layer's top at signed distance ``d`` from its edge (0 inside).

    The rounded lip is the same everywhere (0.18 m down at the brush edge); below it
    the side falls at ``slope``, which varies around a layer so its flanks fold.
    """
    if d <= -BLEND:
        return 0.0
    if d < BLEND:
        return SLOPE * (d + BLEND) ** 2 / (4 * BLEND)
    return SLOPE * BLEND + slope * (d - BLEND)


def smooth01(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


class Heap:
    def __init__(self, lumps, seed=68):
        self.lumps = lumps
        rng = random.Random(seed)
        self.waves = [[(rng.uniform(0, 2 * math.pi), rng.uniform(0.6, 2.2), rng.uniform(0, 2 * math.pi))
                       for _ in range(5)] for _ in lumps]
        self.edges = [[(rng.uniform(1.5, 4.0), rng.uniform(0, 2 * math.pi)) for _ in range(3)] for _ in lumps]
        self.sleeves = []
        for (i, lx, lz, ang, length, hw) in SLEEVES:
            b = lumps[i]
            sx, sz = brush_world(b, lx, lz)
            dx, dz = brush_world(b, lx + math.cos(ang) * length, lz + math.sin(ang) * length)
            self.sleeves.append((i, (sx, sz), (dx, dz), hw))

    def wrinkle(self, i, x, z):
        s = 0.0
        for ang, lam, ph in self.waves[i]:
            s += math.sin((x * math.cos(ang) + z * math.sin(ang)) * 2 * math.pi / lam + ph)
        return WRINKLE * (0.5 + 0.5 * s / len(self.waves[i])) - WRINKLE  # in [-WRINKLE, 0]

    def layer(self, i, x, z):
        b = self.lumps[i]
        lx, lz = brush_local(b, x, z)
        d = rect_sdf(lx, lz, b.size[0] / 2, b.size[2] / 2)
        ang = math.atan2(lz, lx)
        d += sum(EDGE_WOBBLE / 3 * math.sin(k * ang + ph) for k, ph in self.edges[i])
        # Folds down the flanks: the side flares more or less with the angle around the layer.
        k0, ph0 = self.edges[i][0]
        # Never shallower than SLOPE, so a 5 m column flares under a meter past its brush.
        slope = SLOPE * (1 + 0.7 * abs(math.sin(round(k0 * 3) * ang + ph0) * math.sin(5 * ang + 1.3 * ph0)))
        return top(b) - falloff(d, slope) + (self.wrinkle(i, x, z) if d < 0 else 0.0)

    def sleeve(self, x, z, k):
        """Extra thickness at (x, z) from sleeves of layers at or above ``k``, the layer there."""
        best = 0.0
        for parent, (ax, az), (bx, bz), hw in self.sleeves:
            if parent < k:
                continue
            dx, dz = bx - ax, bz - az
            t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)))
            dist = math.hypot(x - ax - t * dx, z - az - t * dz)
            best = max(best, smooth01((hw - dist) / 0.35) * (0.6 + 0.4 * math.cos(t * 7.0)))
        return SLEEVE * best

    def height(self, x, z):
        """(height, winning layer, sleeve share)."""
        vals = [self.layer(i, x, z) for i in range(len(self.lumps))]
        k = max(range(len(vals)), key=vals.__getitem__)
        h = max(0.0, vals[k])
        sl = self.sleeve(x, z, k)
        return h + sl, k, sl


def build(col, group, origin):
    F = Frame(origin)
    lumps = sorted((b for b in group if b.material == "fabric-clothes"), key=top)
    heap = Heap(lumps)
    lo, hi = brushes.group_bounds(group)
    x0, x1 = lo[0] - 2.5, hi[0] + 2.5
    z0, z1 = lo[2] - 2.5, hi[2] + 2.5
    nx, nz = round((x1 - x0) / RES), round((z1 - z0) / RES)
    grid = {}
    for j in range(nz + 1):
        for i in range(nx + 1):
            x, z = x0 + (x1 - x0) * i / nx, z0 + (z1 - z0) * j / nz
            grid[i, j] = (x, z, *heap.height(x, z))

    buckets = {}
    for j in range(nz):
        for i in range(nx):
            cell = [grid[i, j], grid[i + 1, j], grid[i + 1, j + 1], grid[i, j + 1]]
            if all(c[2] < 0.03 for c in cell):
                continue
            # The garment is the layer most corners belong to; the part is the step whose top the
            # cell's highest corner is within 0.2 m of (risers go to the step above them).
            owners = [c[3] for c in cell]
            owner = max(set(owners), key=owners.count)
            hmax = max(c[2] for c in cell)
            step = max(1, math.ceil(hmax - 0.2))
            name = "sleeves" if sum(c[4] > 0.05 for c in cell) >= 3 else f"step{step}"
            buckets.setdefault(name, []).append((owner, cell))

    parts = []
    for name, cells in sorted(buckets.items()):
        used = sorted({owner for owner, _ in cells})
        bm = bmesh.new()
        verts = {}
        for owner, cell in cells:
            vs = []
            for x, z, h, _, _ in cell:
                key = (round(x, 4), round(z, 4))
                if key not in verts:
                    verts[key] = bm.verts.new(F.p(x, h, z))
                vs.append(verts[key])
            f = bm.faces.new(vs)
            f.material_index = used.index(owner)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        for f in bm.faces:  # everything faces up
            if f.normal.z < 0:
                f.normal_flip()
        obj = mesh.from_bmesh(name, bm, col)
        for k in used:
            obj.data.materials.append(materials.get(LAYERS[k]))
        mesh.shade_smooth(obj, 70)
        parts.append(obj)
    return parts


if __name__ == "__main__":
    prop.run("clothes_pile", ("fabric-clothes",), build)
