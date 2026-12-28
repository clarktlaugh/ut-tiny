"""Kitchen sink, faucet, disposal, drying rack and sponge (#223, P110).

The basin of ``src/maps/kitchen.ts`` is 16 x 22 m (0.4 x 0.55 m real) between the stone rims
(``cabinets``' apron) and the two ``steel-sink`` side walls, its floor at 28 m with the
disposal's 4 m hole in the middle; the water fills it to 34 m (a volume, drawn by the
renderer).

- ``basin``: a steel liner on the brush faces, the floor's top at 28 m round a
  rounded-square drain (corner radius 0.45 m, so the opening stays within 0.2 m of the
  square hole the sim has), a rolled lip on the side walls' tops.
- ``disposal``: the black rubber splash guard flush with the floor round the hole, its
  throat down to the grinder plate at 20 m (the ``steel-disposal`` brush top) with its two
  lugs; the kill volume is the throat's bottom 4 m.
- ``faucet``: a gooseneck pull-down inside the ``steel-faucet`` brushes: deck plate, column,
  the neck arching forward to the spray head over the basin, the lever on the column's front.
- ``rack``: the drying rack's ten 1 m steps (the ``steel-rack`` ribs) as a coated wire frame:
  a stepped side frame at each end, three cross wires per tread whose tops are the rib tops,
  a riser wire on each step; ``dripTray`` the plastic tray under it with its spout.
- ``sponge``: the yellow foam block with its green scouring pad on top (the pad's launch
  surface at 29 m).
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import bmesh  # noqa: E402

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame, top  # noqa: E402

BASIN = {"x0": -42.0, "x1": -26.0, "z0": -69.0, "z1": -47.0, "floor": 28.0, "rim": 36.0}
LINER = 0.5  # game meters (12 mm): steel plus its sound-deadening pad
DRAIN = {"x": -34.0, "z": -58.0, "half": 2.0, "r": 0.45}
GRINDER_Y = 20.0
WIRE = 0.25  # game meters (6 mm coated wire)


def rounded_square(cx, cz, half, r, n_per_side=6, corner_seg=4):
    """Counter-clockwise points (game x, z) of a rounded square, sampled evenly for lofting."""
    pts = []
    for (sx, sz, a0) in ((1, 1, 0.0), (-1, 1, math.pi / 2), (-1, -1, math.pi), (1, -1, -math.pi / 2)):
        ox, oz = cx + sx * (half - r), cz + sz * (half - r)
        for i in range(corner_seg + 1):
            a = a0 + (math.pi / 2) * i / corner_seg
            pts.append((ox + r * math.cos(a), oz + r * math.sin(a)))
    return pts


def ray_to_rect(cx, cz, px, pz, x0, x1, z0, z1):
    """Where the ray from (cx, cz) through (px, pz) leaves the rectangle."""
    dx, dz = px - cx, pz - cz
    ts = []
    for edge, d, c in ((x0, dx, cx), (x1, dx, cx)):
        if abs(d) > 1e-9:
            ts.append((edge - c) / d)
    for edge, d, c in ((z0, dz, cz), (z1, dz, cz)):
        if abs(d) > 1e-9:
            ts.append((edge - c) / d)
    t = min(t for t in ts if t > 0)
    return cx + dx * t, cz + dz * t


def face_up(obj) -> None:
    """Point a flat surface's normals up (+Z) so ``solidify`` grows it downward."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    down = [f for f in bm.faces if f.normal.z < 0]
    if down:
        bmesh.ops.reverse_faces(bm, faces=down)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def basin(F, col, group):
    """Steel liner: floor round the drain, back and front plates on the stone, the brush side walls."""
    b = BASIN
    inner = rounded_square(DRAIN["x"], DRAIN["z"], DRAIN["half"], DRAIN["r"])
    outer = [ray_to_rect(DRAIN["x"], DRAIN["z"], x, z, b["x0"], b["x1"], b["z0"], b["z1"]) for x, z in inner]
    # The rectangle's corners: insert them where the ray crosses a corner diagonal.
    corners = [(b["x1"], b["z1"]), (b["x0"], b["z1"]), (b["x0"], b["z0"]), (b["x1"], b["z0"])]
    ang = lambda x, z: math.atan2(z - DRAIN["z"], x - DRAIN["x"]) % (2 * math.pi)  # noqa: E731
    ring_in, ring_out = [], []
    for i, (p, q) in enumerate(zip(inner, outer)):
        ring_in.append(p)
        ring_out.append(q)
        a0, a1 = ang(*q), ang(*outer[(i + 1) % len(outer)])
        for c in corners:
            ac = ang(*c)
            between = a0 < ac < a1 if a0 < a1 else (ac > a0 or ac < a1)
            if between:
                nxt = inner[(i + 1) % len(inner)]
                ring_in.append(((p[0] + nxt[0]) / 2, (p[1] + nxt[1]) / 2))
                ring_out.append(c)
    floor_top = [[F.p(x, b["floor"], z) for x, z in ring_out], [F.p(x, b["floor"], z) for x, z in ring_in]]
    floor = mesh.loft("basinFloor", floor_top, col)
    face_up(floor)
    mesh.solidify(floor, F.len(LINER), offset=-1.0)
    # Faces of the drain's collar drop with the throat (``disposal``).
    pieces = [floor]
    # The end plates lie on the stone rims' faces, 5 mm thick so they stay on the basin's brushes.
    pieces.append(F.box("linerBack", (b["x0"], b["floor"] - LINER, b["z0"] - 0.2), (b["x1"], b["rim"], b["z0"]), col))
    pieces.append(F.box("linerFront", (b["x0"], b["floor"] - LINER, b["z1"]), (b["x1"], b["rim"], b["z1"] + 0.2), col))
    for s in (s for s in group if s.material == "steel-sink"):
        lo, hi = s.bounds()
        pieces.append(F.box(f"side{s.index}", lo, hi, col, radius=0.002, segments=2))
    obj = mesh.join(pieces, "basin")
    materials.assign(obj, "steel-sink")
    mesh.shade_smooth(obj, 40)
    return obj


def disposal(F, col, group):
    """Rubber splash guard round the hole, the throat, the grinder plate and its lugs."""
    d = DRAIN
    loops = []
    for y, grow in ((BASIN["floor"], 0.0), (BASIN["floor"] - 0.6, 0.0), (BASIN["floor"] - 2.0, -0.1),
                    (GRINDER_Y + 1.0, -0.1)):
        loops.append([F.p(x, y, z) for x, z in rounded_square(d["x"], d["z"], d["half"] + grow, d["r"])])
    throat = mesh.loft("throat", loops, col)
    mesh.solidify(throat, F.len(0.2), offset=1.0)
    materials.assign(throat, "rubber-disposal")
    # The splash guard's flaps: eight wedges folded down into the throat, their tips meeting short of the middle.
    flaps = []
    for i in range(8):
        a = 2 * math.pi * (i + 0.5) / 8
        w = 0.32
        base = [(d["x"] + 1.85 * math.cos(a + s * w), d["z"] + 1.85 * math.sin(a + s * w)) for s in (-1, 1)]
        tip = (d["x"] + 0.6 * math.cos(a), d["z"] + 0.6 * math.sin(a))
        flaps.append(mesh.polygon(f"flap{i}", [F.p(base[0][0], BASIN["floor"] - 0.25, base[0][1]),
                                             F.p(base[1][0], BASIN["floor"] - 0.25, base[1][1]),
                                             F.p(tip[0], BASIN["floor"] - 1.6, tip[1])], col))
    flap = mesh.join(flaps, "flaps")
    mesh.solidify(flap, F.len(0.12))
    materials.assign(flap, "rubber-disposal")
    grinder = F.cyl("grinder", (d["x"], GRINDER_Y - 0.6, d["z"]), 1.95, 0.6, col, segments=24)
    lugs = [F.box(f"lug{i}", (d["x"] + sx * 1.2 - 0.25, GRINDER_Y, d["z"] - 0.5), (d["x"] + sx * 1.2 + 0.25, GRINDER_Y + 0.5,
                                                                              d["z"] + 0.5), col) for i, sx in enumerate((-1, 1))]
    steel = mesh.join([grinder, *lugs], "grinderPlate")
    materials.assign(steel, "steel-disposal")
    obj = mesh.join([throat, flap, steel], "disposal")
    mesh.shade_smooth(obj, 35)
    return obj


def faucet(F, col, group):
    """Deck plate, column, gooseneck and spray head, lever: inside the two ``steel-faucet`` brushes."""
    col_b = next(b for b in group if b.material == "steel-faucet" and b.shape == "cylinder")
    spout = next(b for b in group if b.material == "steel-faucet" and b.shape == "box")
    x, z = col_b.position[0], col_b.position[2]
    y0 = col_b.position[1] - col_b.size[1] / 2
    r = col_b.size[0] / 2
    s_lo, s_hi = spout.bounds()
    plate = F.cyl("deck", (x, y0, z), r, 0.4, col, segments=32)
    column = F.cyl("column", (x, y0 + 0.4, z), r * 0.62, 14.0, col, segments=24, radius_top=r * 0.5)
    collar = F.cyl("collar", (x, y0 + 9.5, z), r * 0.72, 2.2, col, segments=24)
    neck_r = 0.42
    top_y = s_hi[1] - neck_r
    pts = [(x, y0 + 14.0, z), (x, top_y - 1.5, z + 0.3), (x, top_y, z + 2.2), (x, top_y, s_hi[2] - 3.2),
           (x, top_y - 0.5, s_hi[2] - 1.0), (x, s_lo[1] + 0.6, s_hi[2] - neck_r - 0.1)]
    neck = F.tube("neck", pts, neck_r, col, sides=12, resolution=10)
    head_c = (x, s_lo[1] - 0.6, s_hi[2] - 0.55)
    head = F.cyl("head", (head_c[0], s_lo[1] - 1.6, head_c[2]), 0.45, 2.2, col, segments=16, radius_top=0.5)
    lever_pts = [(x, y0 + 10.6, z + r * 0.6), (x, y0 + 12.0, z + 2.2), (x, y0 + 13.2, z + 3.6)]
    lever = F.tube("lever", lever_pts, 0.28, col, sides=8, resolution=6)
    obj = mesh.join([plate, column, collar, neck, head, lever], "faucet")
    materials.assign(obj, "steel-faucet")
    materials.assign_where(obj, "rubber-sprayface", lambda c, n: n.z < -0.9 and c.z < F.p(0, s_lo[1] - 1.4, 0).z)
    mesh.shade_smooth(obj, 45)
    return obj


def rack(F, col, group):
    """Coated wire drying rack on the ten ``steel-rack`` ribs: side frames, tread wires, risers."""
    ribs = sorted((b for b in group if b.material == "steel-rack"), key=top)
    lo = [b.bounds()[0] for b in ribs]
    hi = [b.bounds()[1] for b in ribs]
    x0, x1 = min(p[0] for p in lo), max(p[0] for p in hi)
    base = lo[0][1]
    r = WIRE
    pieces = []
    # Side frames: the stair profile at each end, from the front foot up the steps and down the back.
    for i, x in enumerate((x0 + r, x1 - r)):
        prof = [(x, base + r, hi[0][2] - r)]
        for k, b in enumerate(ribs):
            y = hi[k][1] - r
            prof.append((x, y, hi[k][2] - r))
            prof.append((x, y, lo[k][2] + r))
        prof.append((x, base + r, lo[-1][2] + r))
        pieces.append(F.tube(f"side{i}", prof, r, col, sides=8, smooth=False))
        # The foot rail along the counter closes the frame.
        pieces.append(F.tube(f"foot{i}", [(x, base + r, lo[-1][2] + r), (x, base + r, hi[0][2] - r)], r, col, sides=8,
                             smooth=False))
    # Tread wires: three per step along X, their tops on the rib tops; a riser wire half way up each step.
    for k in range(len(ribs)):
        y = hi[k][1] - r
        for j, f in enumerate((0.12, 0.5, 0.88)):
            zz = lo[k][2] + (hi[k][2] - lo[k][2]) * f
            pieces.append(F.tube(f"t{k}_{j}", [(x0 + r, y, zz), (x1 - r, y, zz)], r, col, sides=8, smooth=False))
        yr = hi[k][1] - 0.55
        pieces.append(F.tube(f"r{k}", [(x0 + r, yr, hi[k][2] - r), (x1 - r, yr, hi[k][2] - r)], r * 0.8, col, sides=6,
                             smooth=False))
    # Upright fingers on the top step's back edge, for plates stood against the window.
    obj = mesh.join(pieces, "rack")
    materials.assign(obj, "steel-rack")
    mesh.shade_smooth(obj, 50)

    tray_lo = (x0 + 0.3, base, lo[-1][2] + 0.3)
    tray_hi = (x1 - 0.3, base + 0.45, hi[0][2] - 0.3)
    tray = F.box("trayBase", tray_lo, tray_hi, col, radius=0.003, segments=2)
    mesh.inset(tray, lambda c, n: n.z > 0.9, F.len(0.35), -F.len(0.3))
    spout = F.box("traySpout", (x1 - 0.3, base + 0.1, hi[0][2] - 4.0), (x1 + 0.0, base + 0.35, hi[0][2] - 2.0), col)
    dt = mesh.join([tray, spout], "dripTray")
    materials.assign(dt, "plastic-draintray")
    return [obj, dt]


def sponge(F, col, group):
    """Yellow foam under a green scouring pad; the pad's top is the brush top."""
    b = next(b for b in group if b.material == "foam-sponge")
    lo, hi = b.bounds()
    split = hi[1] - 0.3
    foam = F.box("foam", (lo[0] + 0.05, lo[1], lo[2] + 0.05), (hi[0] - 0.05, split, hi[2] - 0.05), col, radius=0.004,
                 segments=3)
    materials.assign(foam, "foam-sponge")
    pad = F.box("pad", (lo[0], split, lo[2]), (hi[0], hi[1], hi[2]), col, radius=0.0015, segments=2)
    materials.assign(pad, "fabric-scourpad")
    obj = mesh.join([foam, pad], "sponge")
    mesh.shade_smooth(obj, 40)
    return obj


def build(col, group, origin):
    F = Frame(origin)
    parts = [basin(F, col, group), disposal(F, col, group), faucet(F, col, group)]
    parts += rack(F, col, group)
    parts.append(sponge(F, col, group))
    return parts


if __name__ == "__main__":
    prop.run("sink", ("steel-sink", "steel-disposal", "steel-faucet", "foam-sponge", "steel-rack"), build,
             anchor=("steel-sink",))
