"""What lies on the kitchen floor by the table: the kibble bag, the dog bowl, kibble heaps and the
juice spill with paper towels (issue #225, P112; DESIGN §7.8, route R12's last step).

- ``kibbleBag``: a pillow-pack of dog food lying flat against the east chair, on the
  ``paper-kibblebag`` brush (0.4 x 0.4 x 0.25 m). Its top is the 10 m step down from the
  cushion: flat to the brush's edges, rounded 3 mm there; the crimped seals sit on the end
  faces under the top, a label panel lies 0.01 m proud of the top.
- ``dogBowl``: a stainless dog bowl on its rubber base ring inside the ``steel-dogbowl``
  cylinder, its rolled rim at the brush's 1.4 m top; ``bowlWater``: the water 1.5 mm under
  the rim (0.06 m game), so the water volume over the bowl meets a surface.
- ``kibble``: a heap of 14 pieces on each ``food-kibble`` brush, its top piece at the brush's
  1.6 m, every piece inside its cylinder.
- ``juice``: the spill as one irregular puddle and three drops inside the ``food-juice`` film
  (0.1 m game) under the slippery volume.
- ``paperTowels``: two sheets torn off the roll and laid flat in the spill's east end, soaking.
  The issue asks for a paper towel roll; no brush stands for one, and a 4.8 m roll a pawn walks
  through would show that collision is somewhere else, so the towels are flat sheets only.

The sponge pad named in the issue is the sponge in the sink (P110's ``sink.py``); the flour
pad is P110's ``counter_props.py``. Modelled in game numbers through ``_place.Frame``; the
prop origin is the kibble bag's footprint centre on the tiles.
"""

import math
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Matrix, Vector  # noqa: E402

from lib import materials, mesh, prop, soft  # noqa: E402
from props._place import Frame  # noqa: E402
from props.kitchen._counters import EDGE, prism, rounded_outline  # noqa: E402


def one(group, material):
    found = [b for b in group if b.material == material]
    assert len(found) == 1, (material, len(found))
    return found[0]


def kibble_bag(F, col, group):
    lo, hi = one(group, "paper-kibblebag").bounds()
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    body = prism(F, "bagBody", rounded_outline(x0 + 0.02, z0 + 0.02, x1 - 0.02, z1 - 0.02, 0.9, 4), y0, y1, col,
                 bevel=EDGE)
    materials.assign(body, "paper-kibblebag")
    # The label: a printed panel 0.01 m proud of the top (well inside the 0.2 m tolerance).
    label = mesh.polygon("label", [F.p(x, y1 + 0.01, z) for x, z in reversed(
        rounded_outline(x0 + 2.3, z0 + 2.3, x1 - 2.3, z1 - 2.3, 0.6, 3))], col)
    if label.data.polygons[0].normal.z < 0:
        label.data.flip_normals()
    materials.assign(label, "paper-kibblelabel")
    mesh.shade_smooth(body, 40)
    # Crimped seals on the two end faces (x0 and x1), under the top and inside the brush.
    seals = []
    for i, (xa, xb) in enumerate(((x0 + 0.02, x0 + 0.18), (x1 - 0.18, x1 - 0.02))):
        for k in range(9):
            y = y0 + 3.0 + k * 0.6
            seals.append(F.box(f"crimp{i}_{k}", (xa, y, z0 + 1.2), (xb, y + 0.3, z1 - 1.2), col))
    seal = mesh.join(seals, "seals")
    materials.assign(seal, "paper-kibblebagseal")
    return mesh.join([body, label, seal], "kibbleBag")


def dog_bowl(F, col, group):
    b = one(group, "steel-dogbowl")
    cx, cz = b.position[0], b.position[2]
    y0 = b.position[1] - b.size[1] / 2
    R = b.size[0] / 2
    H = b.size[1]
    seg = 48

    def ring(r, h):
        return [F.p(cx + max(r, 1e-4) * math.cos(2 * math.pi * i / seg), y0 + h,
                    cz + max(r, 1e-4) * math.sin(2 * math.pi * i / seg)) for i in range(seg)]

    # Lathe: the rolled rim at the top, the flared wall down to the base, the inner wall and well.
    rim = 0.14
    prof = [(R * 0.62, 0.18), (R * 0.9, 0.5), (R - 0.12, H - 0.3), (R - 0.02, H - rim), (R - rim, H),
            (R - 2 * rim, H - rim), (R - 0.32, H - 0.3), (R * 0.88, 0.62), (R * 0.6, 0.3), (0.0, 0.28)]
    body = mesh.loft("bowlSteel", [ring(r, h) for r, h in prof], col)
    materials.assign(body, "steel-dogbowl")
    base = mesh.loft("bowlBase", [ring(R * 0.6, 0.0), ring(R * 0.92, 0.0), ring(R * 0.92, 0.22), ring(R * 0.62, 0.22)],
                     col)
    materials.assign(base, "rubber-dogbowl")
    bowl = mesh.join([body, base], "dogBowl")
    mesh.shade_smooth(bowl, 50)
    # The water: a disc 0.06 m under the rim, out to the inner wall at that height.
    hw = H - 0.06
    t = (hw - 0.62) / ((H - 0.3) - 0.62)
    rw = R * 0.88 + (R - 0.32 - R * 0.88) * min(t, 1.0)
    water = mesh.polygon("bowlWater", list(reversed(ring(rw, hw))), col)
    if water.data.polygons[0].normal.z < 0:
        water.data.flip_normals()
    materials.assign(water, "water-dogbowl")
    return [bowl, water]


def kibble(F, col, group):
    pieces = []
    for h, b in enumerate(sorted((b for b in group if b.material == "food-kibble"), key=lambda b: b.position)):
        rng = random.Random(225 + h)
        cx, cz = b.position[0], b.position[2]
        y0 = b.position[1] - b.size[1] / 2
        top = y0 + b.size[1]
        R = b.size[0] / 2
        # Rings of pieces, each layer smaller and higher; one piece crowns the heap at the top.
        layers = ((7, R - 0.35, y0 + 0.17), (4, R - 0.75, y0 + 0.46), (2, 0.3, y0 + 0.82))
        spots = [(r, a, y) for n, r, y in layers for a in [2 * math.pi * k / n + rng.uniform(-0.3, 0.3) for k in range(n)]]
        for k, (r, a, y) in enumerate(spots + [(0.0, 0.0, top - 0.14)]):
            px, pz = cx + r * math.cos(a), cz + r * math.sin(a)
            p = mesh.cylinder(f"k{h}_{k}", F.len(0.27), F.len(0.24), (0, 0, 0), col, segments=7)
            tilt = 0.0 if k == len(spots) else rng.uniform(-0.45, 0.45)
            m = Matrix.Rotation(rng.uniform(0, math.pi), 4, "Z") @ Matrix.Rotation(tilt, 4, "X")
            mesh.transform(p, Matrix.Translation(F.p(px, y, pz)) @ m)
            pieces.append(p)
    obj = mesh.join(pieces, "kibble")
    materials.assign(obj, "food-kibble")
    mesh.shade_smooth(obj, 60)
    return obj


def juice(F, col, group):
    lo, hi = one(group, "food-juice").bounds()
    cx, cz = (lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2
    ax, az = (hi[0] - lo[0]) / 2 - 0.6, (hi[2] - lo[2]) / 2 - 0.6
    rng = random.Random(225)
    harm = [(k, rng.uniform(0.04, 0.12) / k ** 0.5, rng.uniform(0, 2 * math.pi)) for k in range(2, 7)]
    n = 72
    raw = []
    for i in range(n):
        a = 2 * math.pi * i / n
        r = 0.86 + sum(amp * math.cos(k * a + ph) for k, amp, ph in harm)
        raw.append((math.cos(a) * r, math.sin(a) * r))
    sx = max(abs(p[0]) for p in raw)
    sz = max(abs(p[1]) for p in raw)
    outline = [(cx + ax * p[0] / sx * 0.97, cz + az * p[1] / sz * 0.97) for p in raw]
    film = (lo[1] + 0.01, lo[1] + 0.07)
    pools = [prism(F, "puddle", outline, *film, col)]
    for i, (dx, dz, r) in enumerate(((-12.0, 9.0, 0.9), (-13.4, -8.5, 0.6), (13.6, -9.6, 0.7))):
        pts = [(cx + dx + r * math.cos(2 * math.pi * k / 12), cz + dz + r * math.sin(2 * math.pi * k / 12))
               for k in range(12)]
        pools.append(prism(F, f"drop{i}", pts, *film, col))
    obj = mesh.join(pools, "juice")
    mesh.bevel(obj, 0.0006, 1, angle_deg=60)
    materials.assign(obj, "food-juice")
    mesh.shade_smooth(obj, 60)

    # Two towel sheets (28 cm square, 11.2 m game) laid in the east end, wrinkled, soaked flat.
    sheets = []
    wav = soft.Waves(0.05, (1.5, 4.0), 5, seed=225)
    for j, (sx0, sz0, yaw) in enumerate(((hi[0] - 13.0, cz - 7.0, 0.18), (hi[0] - 18.5, cz - 3.5, -0.3))):
        rows = []
        size = 11.2
        for v in range(9):
            row = []
            for u in range(9):
                lx, lz = size * u / 8 - size / 2, size * v / 8 - size / 2
                gx = sx0 + size / 2 + lx * math.cos(yaw) - lz * math.sin(yaw)
                gz = sz0 + size / 2 + lx * math.sin(yaw) + lz * math.cos(yaw)
                row.append(F.p(gx, lo[1] + 0.09 + 0.03 * j + abs(wav(gx, gz)), gz))
            rows.append(row)
        sh = soft.sheet(f"sheet{j}", rows, col, flip=True)
        mesh.solidify(sh, F.len(0.02), offset=-1.0)
        sheets.append(sh)
    towels = mesh.join(sheets, "paperTowels")
    materials.assign(towels, "paper-towel")
    mesh.shade_smooth(towels, 60)
    return [obj, towels]


def build(col, group, origin):
    F = Frame(origin)
    parts = [kibble_bag(F, col, group)]
    parts += dog_bowl(F, col, group)
    parts.append(kibble(F, col, group))
    parts += juice(F, col, group)
    return parts


if __name__ == "__main__":
    prop.run("floor_props", ("paper-kibblebag", "steel-dogbowl", "food-kibble", "food-juice"), build,
             view=(0.3, 0.7, 0.65))
