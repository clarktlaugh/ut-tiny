"""What stands on the kitchen counter, and the flour on the floor (#223, P110).

- ``board``: the end-grain cutting board (16 x 14 x 1.6 m, 40 x 35 x 4 cm) on its brush, corner
  radius 1.1 cm (the walkable top stays within 0.2 m of the brush's corners), rubber feet
  hidden under it.
- ``knifeBlade``, ``knifeHandle``: the chef's knife lying flat across the basin, the 1.4 m
  bridge of route R4. The blade's flat is the brush top at 36.4 m from the bolster to the
  tip, the cutting edge ground down 0.12 m along its last 0.5 m of width; the tip curves up
  to the spine in the last 3 m on the west counter. The handle is two scales on a full tang
  with three rivets, its top at 36.4 m.
- ``bowl``: a porcelain fruit bowl whose rim is the brush top at 40 m, a foot ring, five
  oranges filling it to the rim; ``oranges``: the four on top, one on each ``food-orange``
  brush (round, their tops at 43.6 m), each with its stem button.
- ``toaster``: a two-slot toaster on its brush, rounded upright corners, a flat top whose
  edges round 3.75 mm (the top is walkable and the pad's floor); the two slots inside the
  pad's footprint, a crumb tray, a browning dial and the lever channel on the front, feet.
  ``toast``: the two slices down in the slots, their crusts 0.15 m under the top, and
  ``toasterLever``: the lever down in its channel. The toaster is a scheduled pad, not a
  mover (``MapDef.movers`` has none in the kitchen), so both are modelled at the toasting
  pose as their own nodes, for the renderer to pop with ``JumpPadState.active`` if it wants.
- ``flourBag``: the paper bag lying on its side, slumped, its open end toward +X, and
  ``flour``: the heap spilling out of it, both within the ``paper-flourbag`` brush (0.4 m,
  the flour pad's floor).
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


def board(F, col, group):
    b = one(group, "wood-board")
    lo, hi = b.bounds()
    outline = rounded_outline(lo[0], lo[2], hi[0], hi[2], 0.45, 4)
    body = prism(F, "boardBody", outline, lo[1] + 0.12, hi[1], col, bevel=EDGE)
    materials.assign(body, "wood-board")
    feet = [F.cyl(f"foot{i}", (x, lo[1], z), 0.9, 0.12, col, segments=12)
            for i, (x, z) in enumerate(((lo[0] + 2, lo[2] + 2), (hi[0] - 2, lo[2] + 2), (lo[0] + 2, hi[2] - 2),
                                        (hi[0] - 2, hi[2] - 2)))]
    for f in feet:
        materials.assign(f, "rubber-feet")
    obj = mesh.join([body, *feet], "board")
    mesh.shade_smooth(obj, 40)
    return obj


def knife(F, col, group):
    blade_b, handle_b = one(group, "steel-knife"), one(group, "wood-knifehandle")
    blo, bhi = blade_b.bounds()
    hlo, hhi = handle_b.bounds()
    y0, y1 = blo[1], bhi[1]
    spine, edge = bhi[2], blo[2]  # the spine on the north side (z -52.3), the edge toward the room
    tip_x, heel_x = blo[0], bhi[0]
    # Plan outline: the spine straight to the tip, the edge straight to 3 m from the tip, then curving up to it.
    pts = [(heel_x, spine), (tip_x + 0.5, spine), (tip_x, spine - 0.25)]
    for i in range(1, 9):
        t = i / 9
        x = tip_x + 3.0 * t
        z = (spine - 0.25) + (edge - (spine - 0.25)) * math.sin(t * math.pi / 2)
        pts.append((x, z))
    pts.append((heel_x - 0.6, edge))
    pts.append((heel_x, edge + 0.1))
    blade = prism(F, "blade", list(reversed(pts)), y0 + 0.16, y1, col)
    # The grind: the edge-side 0.5 m slopes down 0.12 m.
    bm_edge = edge + 0.5
    for v in blade.data.vertices:
        gz = -v.co.y * 40 + F.o[2]
        gy = v.co.z * 40 + F.o[1]
        if gz < bm_edge and gy > y1 - 0.01:
            v.co.z -= F.len(0.12 * (bm_edge - gz) / 0.5)
    blade.data.update()
    mesh.shade_smooth(blade, 25)
    bolster = F.box("bolster", (heel_x - 0.5, y0 + 0.04, edge + 0.15), (heel_x + 0.05, y1, spine), col, radius=0.0015,
                    segments=1)
    b = mesh.join([blade, bolster], "knifeBlade")
    materials.assign(b, "steel-knife")

    hx0, hx1 = hlo[0] + 0.05, hhi[0]
    z0, z1 = hlo[2], hhi[2]
    tang = F.box("tang", (hx0, y0 + 0.17, z0 + 0.08), (hx1 - 0.1, y0 + 0.23, z1 - 0.08), col)
    materials.assign(tang, "steel-knife")
    scales = []
    for i, (ya, yb) in enumerate(((y0, y0 + 0.17), (y0 + 0.23, y1))):
        sc = F.box(f"scale{i}", (hx0, ya, z0), (hx1, yb, z1), col, radius=0.002, segments=2)
        materials.assign(sc, "wood-knifehandle")
        scales.append(sc)
    rivets = []
    for i in range(3):
        x = hx0 + (hx1 - hx0) * (0.2 + 0.3 * i)
        rv = F.cyl(f"rivet{i}", (x, y1 - 0.02, (z0 + z1) / 2), 0.22, 0.03, col, segments=12)
        materials.assign(rv, "steel-rivet")
        rivets.append(rv)
    h = mesh.join([*scales, tang, *rivets], "knifeHandle")
    mesh.shade_smooth(h, 40)
    return [b, h]


def orange(F, name, cx, cy, cz, r, col, seed):
    """An orange: a slightly lumpy sphere with a stem button on top."""
    body = soft.sphere(name + "_b", F.len(r), tuple(F.p(cx, cy, cz)), col, subdivisions=3)
    rng = random.Random(seed)
    c = F.p(cx, cy, cz)
    bumps = [(Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1))).normalized(), rng.uniform(3, 6)) for _ in range(4)]
    for v in body.data.vertices:
        d = (v.co - c)
        dn = d.normalized()
        k = 1.0 + 0.012 * sum(math.cos(f * dn.dot(a)) for a, f in bumps) / len(bumps)
        if dn.z > 0.85:
            k = min(k, 1.0)
        v.co = c + d * k
    body.data.update()
    materials.assign(body, "food-orange")
    stem = F.cyl(name + "_s", (cx, cy + r - 0.06, cz), 0.22, 0.08, col, segments=8)
    materials.assign(stem, "food-orangestem")
    obj = mesh.join([body, stem], name)
    mesh.shade_smooth(obj, 80)
    return obj


def bowl(F, col, group):
    b = one(group, "porcelain-bowl")
    cx, cz = b.position[0], b.position[2]
    y0 = b.position[1] - b.size[1] / 2
    R = b.size[0] / 2
    H = b.size[1]
    seg = 48
    # Lathe profile (radius, height above the counter): foot ring, outer wall, rim, inner wall, well.
    prof = [(0.0, 0.25), (R * 0.42, 0.25), (R * 0.42, 0.0), (R * 0.5, 0.0), (R * 0.52, 0.35), (R * 0.75, 1.2),
            (R * 0.92, 2.6), (R * 0.995, H - 0.15), (R, H), (R - 0.3, H), (R - 0.35, H - 0.2), (R * 0.86, 2.6),
            (R * 0.68, 1.3), (R * 0.4, 0.75), (0.0, 0.7)]
    loops = [[F.p(cx + max(r, 1e-4) * math.cos(2 * math.pi * i / seg), y0 + h,
                  cz + max(r, 1e-4) * math.sin(2 * math.pi * i / seg)) for i in range(seg)] for r, h in prof]
    body = mesh.loft("bowlBody", loops, col)
    materials.assign(body, "porcelain-bowl")
    mesh.shade_smooth(body, 50)
    # Five oranges fill the well to the rim: four round the side and one in the middle, a little lower.
    fill = []
    ro = 1.8
    for i in range(4):
        a = math.pi / 4 + i * math.pi / 2 + 0.25
        fill.append(orange(F, f"fill{i}", cx + 2.7 * math.cos(a), y0 + H - 1.65, cz + 2.7 * math.sin(a), ro, col, 10 + i))
    fill.append(orange(F, "fill4", cx, y0 + H - 1.75, cz, ro, col, 20))
    obj = mesh.join([body, *fill], "bowl")
    return obj


def oranges(F, col, group):
    out = []
    for i, b in enumerate(sorted((b for b in group if b.material == "food-orange"), key=lambda b: b.position)):
        r = b.size[0] / 2
        out.append(orange(F, f"orange{i}", b.position[0], b.position[1], b.position[2], r, col, i))
    return mesh.join(out, "oranges")


def toaster(F, col, group):
    b = one(group, "plastic-toaster")
    lo, hi = b.bounds()
    y0, y1 = lo[1], hi[1]
    # The slot pad's footprint: src/maps/kitchen.ts SLOT (x 46..50, z -67..-61).
    sx0, sx1, sz0, sz1 = 46.0, 50.0, -67.0, -61.0
    slots = [(sx0 + 0.25, sx0 + 1.65), (sx1 - 1.65, sx1 - 0.25)]
    outline = rounded_outline(lo[0], lo[2], hi[0], hi[2], 1.0, 6)
    body = prism(F, "shell", outline, y0 + 0.3, y1, col, bevel=0.0)
    mesh.bevel(body, 0.00375, 2, angle_deg=60)
    # Two slots 3 m deep through the top (the toast fills them to 0.15 m under it).
    for i, (a, c) in enumerate(slots):
        cutter = F.box(f"cut{i}", (a, y1 - 3.0, sz0 + 0.3), (c, y1 + 1.0, sz1 - 0.3), col)
        mesh.boolean(body, cutter)
    # The lever's channel in the front (+Z) face, east of the spoon.
    lever_x = (hi[0] - 1.3, hi[0] - 0.5)
    chan = F.box("chan", (lever_x[0], y0 + 2.0, hi[2] - 0.5), (lever_x[1], y1 - 1.2, hi[2] + 1.0), col)
    mesh.boolean(body, chan)
    materials.assign(body, "plastic-toaster")
    materials.assign_where(body, "chrome-toaster", lambda c, n: n.z > 0.5)
    slot_lin = []
    for i, (a, c) in enumerate(slots):
        lin = F.box(f"liner{i}", (a + 0.05, y1 - 3.0, sz0 + 0.35), (c - 0.05, y1 - 2.9, sz1 - 0.35), col)
        slot_lin.append(lin)
    tray = F.box("crumbTray", (lo[0] + 1.6, y0 + 0.35, hi[2] - 0.1), (hi[0] - 2.2, y0 + 0.95, hi[2] + 0.15), col,
                 radius=0.001, segments=1)
    dial = F.cyl("dial", (lo[0] + 2.0, y0 + 3.2, hi[2] - 0.05), 0.7, 0.2, col, segments=16)
    mesh.transform(dial, _about(F.p(lo[0] + 2.0, y0 + 3.3, hi[2]), Matrix.Rotation(math.pi / 2, 4, "X")))
    feet = [F.box(f"foot{i}", (x - 0.4, y0, z - 0.4), (x + 0.4, y0 + 0.3, z + 0.4), col)
            for i, (x, z) in enumerate(((lo[0] + 1.2, lo[2] + 1.2), (hi[0] - 1.2, lo[2] + 1.2), (lo[0] + 1.2, hi[2] - 1.2),
                                        (hi[0] - 1.2, hi[2] - 1.2)))]
    trim = mesh.join([*slot_lin, tray, dial, *feet], "trim")
    materials.assign(trim, "plastic-toastertrim")
    shell = mesh.join([body, trim], "toaster")
    mesh.shade_smooth(shell, 40)

    toast = []
    for i, (a, c) in enumerate(slots):
        sl = F.box(f"slice{i}", (a + 0.25, y1 - 2.95, sz0 + 0.45), (c - 0.25, y1 - 0.15, sz1 - 0.45), col, radius=0.002,
                   segments=2)
        materials.assign(sl, "food-toast")
        materials.assign_where(sl, "food-crust", lambda cc, n: abs(n.y) > 0.5 or n.z > 0.5)
        toast.append(sl)
    toast_obj = mesh.join(toast, "toast")

    lever = F.box("lever", (lever_x[0] - 0.35, y0 + 2.6, hi[2] - 0.7), (lever_x[1] + 0.35, y0 + 3.4, hi[2] + 0.15), col,
                  radius=0.0015, segments=2)
    materials.assign(lever, "plastic-lever")
    lever.name = "toasterLever"
    return [shell, toast_obj, lever]


def _about(p, m):
    return Matrix.Translation(p) @ m @ Matrix.Translation(-p)


def flour(F, col, group):
    b = one(group, "paper-flourbag")
    lo, hi = b.bounds()
    H = hi[1] - lo[1]
    rng = random.Random(223)
    # The bag lies on its side along X, its closed bottom at the west end, slumped: a sheet over a soft profile.
    bx0, bx1 = lo[0] + 0.15, lo[0] + 3.6
    bz0, bz1 = lo[2] + 0.6, hi[2] - 0.6
    nu, nv = 14, 10
    waves = soft.Waves(0.03, (0.6, 1.6), 5, seed=223)
    rows = []
    for j in range(nv + 1):
        v = j / nv
        ang = math.pi * v
        row = []
        for i in range(nu + 1):
            u = i / nu
            x = bx0 + (bx1 - bx0) * u
            slump = 0.55 + 0.25 * (1 - u)
            yy = lo[1] + 0.02 + (H - 0.14) * slump * math.sin(ang) * (0.92 + waves(x, v * 4))
            zz = (bz0 + bz1) / 2 - (bz1 - bz0) / 2 * math.cos(ang) * (1.0 + 0.06 * math.sin(3 * u))
            row.append(F.p(x, max(yy, lo[1] + 0.02), zz))
        rows.append(row)
    bag = soft.sheet("bagSkin", rows, col)
    mesh.solidify(bag, F.len(0.04), offset=0.0)
    end = mesh.polygon("bagEnd", [F.p(bx0, lo[1] + 0.02, z) for z in (bz0, bz1)] + [F.p(bx0, lo[1] + 0.2, (bz0 + bz1) / 2)],
                       col)
    bag_obj = mesh.join([bag, end], "flourBag")
    materials.assign(bag_obj, "paper-flourbag")
    mesh.shade_smooth(bag_obj, 60)

    # The heap: a lumpy mound out of the bag's mouth, its top at the brush top, and a dusting round it.
    heap = soft.blob("heap", (F.len(3.0), F.len(3.6), F.len(H - 0.02)), tuple(F.p(bx1 + 1.0, lo[1] + 0.01 + (H - 0.02) / 2,
                     (lo[2] + hi[2]) / 2)), col, yaw=0.2, lumpiness=0.25, seed=5)
    dust = []
    for i in range(7):
        x = rng.uniform(bx1 - 0.5, hi[0] - 0.4)
        z = rng.uniform(lo[2] + 0.4, hi[2] - 0.4)
        s = rng.uniform(0.6, 1.2)
        dust.append(soft.blob(f"dust{i}", (F.len(s), F.len(s * 0.8), F.len(0.08)), tuple(F.p(x, lo[1] + 0.04, z)), col,
                              yaw=rng.uniform(0, 3), seed=30 + i, subdivisions=2))
    fl = mesh.join([heap, *dust], "flour")
    materials.assign(fl, "food-flour")
    return [bag_obj, fl]


def build(col, group, origin):
    F = Frame(origin)
    parts = [board(F, col, group)]
    parts += knife(F, col, group)
    parts += [bowl(F, col, group), oranges(F, col, group)]
    parts += toaster(F, col, group)
    parts += flour(F, col, group)
    return parts


if __name__ == "__main__":
    prop.run("counter_props", ("wood-board", "steel-knife", "wood-knifehandle", "porcelain-bowl", "food-orange",
                               "plastic-toaster", "paper-flourbag"), build, anchor=("wood-board",))
