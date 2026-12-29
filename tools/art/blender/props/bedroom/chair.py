"""The rolling chair spun to face the room, and the backpack beside it (issue #216, route R9).

The chair is the way down from the desk: back rail 30 m, armrests 24, seat 18, then the
backpack (9) and the floor. A kids' task chair at 0.4 x 0.4 m (16 x 16 m game): a
five-star base on twin casters inside the base brush (its hub and leg tops at 2 m, where
a nav drop starts), a gas lift in the column brush, the seat cushion on its shell, the
backrest facing the desk with its top the 4 m wide back rail, and loop armrests whose
pads are the armrest brushes. The backpack lies on its back beside the chair, its front
panel the flat 9 m top; the front pocket and its zip stay flush with it. P168 made it read
as cloth: the main zip is a dark tape and coil round the side wall under the top, the top
handle a webbing loop standing out of the end nobody walks on, and the two padded shoulder
straps flop out of that end onto the floor as loops in the bag's fabric, with webbing tails
and adjuster buckles (render-only: collision stays on the 9 m brush).

Walkable tops sit on their brushes within 0.2 m game, bevels on their edges at 4 mm real
or under (docs/ART.md section 11). Modelled in game numbers through ``_place.Frame``; the
prop origin is the base's footprint center on the floor.
"""

import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mathutils import Vector  # noqa: E402

from lib import materials, mesh, prop  # noqa: E402
from props._place import Frame  # noqa: E402

EDGE = 0.004
CHAIR = {"x0": 28.0, "x1": 44.0, "z0": -22.0, "z1": -6.0, "seat": 18.0, "seat_thick": 2.0}
BACK = {"x0": 40.0, "x1": 44.0, "top": 30.0}
ARM = {"top": 24.0, "thick": 2.0, "width": 2.0, "x0": 30.0}
BASE = {"r": 7.0, "h": 2.0, "column_r": 1.5}
PACK = {"x0": 28.0, "x1": 44.0, "z0": -5.0, "z1": 7.0, "top": 9.0}
CX, CZ = (CHAIR["x0"] + CHAIR["x1"]) / 2, (CHAIR["z0"] + CHAIR["z1"]) / 2


def star_base(F, col):
    """Hub, five tapered legs with flat tops at the brush top, a twin caster under each tip."""
    h = BASE["h"]
    hub = F.cyl("hub", (CX, 0.8, CZ), 1.7, h - 0.8, col, segments=32)
    parts = [hub]
    casters = []
    tip_r = 5.9
    for k in range(5):
        a = 2 * math.pi * k / 5 + math.pi / 2  # one leg toward the room (-X)
        ux, uz = math.cos(a), math.sin(a)
        sx, sz = -uz, ux
        loops = []
        for r, w, y0 in ((1.2, 1.7, 0.8), (tip_r, 1.0, 1.3), (tip_r + 0.5, 0.8, 1.45)):
            loops.append([F.p(CX + ux * r + sx * w / 2, h, CZ + uz * r + sz * w / 2),
                          F.p(CX + ux * r - sx * w / 2, h, CZ + uz * r - sz * w / 2),
                          F.p(CX + ux * r - sx * w / 2, y0, CZ + uz * r - sz * w / 2),
                          F.p(CX + ux * r + sx * w / 2, y0, CZ + uz * r + sz * w / 2)])
        leg = mesh.loft("leg", loops, col, cap_start=True, cap_end=True)
        mesh.bevel(leg, 0.0015, 2, angle_deg=40)
        parts.append(leg)
        # Caster: a stem into the leg, a hood, two wheels side by side trailing the stem.
        px, pz = CX + ux * tip_r, CZ + uz * tip_r
        stem = F.cyl("stem", (px, 1.0, pz), 0.18, 0.35, col, segments=8)
        hood = F.box("hood", (px - 0.45, 0.75, pz - 0.45), (px + 0.45, 1.05, pz + 0.45), col, radius=0.002, segments=2)
        casters += [stem, hood]
        wheel_c = (px - uz * 0.0 + ux * 0.25, 0.5, pz + uz * 0.25)
        for off in (-0.22, 0.22):
            c = F.p(wheel_c[0] + sx * off, wheel_c[1], wheel_c[2] + sz * off)
            w = mesh.cylinder("wheel", F.len(0.5), F.len(0.3), tuple(c), col, segments=16, axis="X")
            # Turn the axle across the leg: wheels roll along the leg's direction.
            from mathutils import Matrix  # noqa: WPS433

            mesh.transform(w, Matrix.Translation(c) @ Matrix.Rotation(-a, 4, "Z") @ Matrix.Translation(-c))
            casters.append(w)
    base = mesh.join(parts, "chairBase")
    materials.assign(base, "plastic-chairbase")
    mesh.shade_smooth(base, 35)
    wheels = mesh.join(casters, "casters")
    materials.assign(wheels, "plastic-caster")
    mesh.shade_smooth(wheels, 40)
    return [base, wheels]


def gas_lift(F, col):
    top = CHAIR["seat"] - CHAIR["seat_thick"]
    cover = F.cyl("cover", (CX, BASE["h"], CZ), BASE["column_r"], 7.0, col, segments=32)
    rings = [F.cyl("ring", (CX, y, CZ), BASE["column_r"], 0.25, col, segments=32) for y in (4.0, 6.0)]
    cover = mesh.join([cover, *rings], "cover")
    materials.assign(cover, "plastic-cover")
    piston = F.cyl("piston", (CX, BASE["h"] + 7.0, CZ), 0.85, top - 0.6 - BASE["h"] - 7.0, col, segments=24)
    materials.assign(piston, "chrome-piston")
    plate = F.box("mechanism", (CX - 3.0, top - 0.6, CZ - 3.0), (CX + 3.0, top, CZ + 3.0), col, radius=0.002, segments=2)
    lever = F.tube("lever", [(CX + 1.0, top - 0.4, CZ + 2.8), (CX + 0.6, top - 0.5, CZ + 5.2), (CX - 0.6, top - 0.6, CZ + 6.6)],
                   0.15, col, sides=8)
    knob = F.cyl("knob", (CX - 0.6, top - 0.95, CZ + 6.6), 0.35, 0.7, col, segments=12)
    mech = mesh.join([plate, lever, knob], "mechanism")
    materials.assign(mech, "metal-mechanism")
    return mesh.join([cover, piston, mech], "gasLift")


def seat(F, col):
    c = CHAIR
    shell = F.box("shell", (c["x0"] + 0.3, c["seat"] - c["seat_thick"], c["z0"] + 0.3),
                  (BACK["x0"], c["seat"] - 1.4, c["z1"] - 0.3), col, radius=0.003, segments=2)
    materials.assign(shell, "plastic-chair")
    cushion = F.box("cushion", (c["x0"], c["seat"] - 1.4, c["z0"]), (BACK["x0"], c["seat"], c["z1"]), col, radius=EDGE,
                    segments=3)
    materials.assign(cushion, "fabric-seat")
    return mesh.join([shell, cushion], "seat")


def backrest(F, col):
    b, c = BACK, CHAIR
    pad = F.box("pad", (b["x0"], c["seat"], c["z0"]), (b["x1"] - 1.0, b["top"], c["z1"]), col, radius=EDGE, segments=3)
    materials.assign(pad, "fabric-seat")
    shell = F.box("shellBack", (b["x1"] - 1.0, c["seat"] - 2.0, c["z0"] + 0.2), (b["x1"], b["top"], c["z1"] - 0.2), col,
                  radius=EDGE, segments=3)
    materials.assign(shell, "plastic-chair")
    # Lumbar seam across the cushion's room-facing side (game -X face), sunk a hair.
    seam = F.box("seam", (b["x0"] - 0.02, 22.4, c["z0"] + 0.5), (b["x0"] + 0.05, 22.6, c["z1"] - 0.5), col)
    materials.assign(seam, "fabric-seam")
    return mesh.join([pad, shell, seam], "backrest")


def armrests(F, col):
    c, a = CHAIR, ARM
    parts = []
    for z0, z1 in ((c["z0"], c["z0"] + a["width"]), (c["z1"] - a["width"], c["z1"])):
        pad = F.box("pad", (a["x0"], a["top"] - a["thick"], z0), (BACK["x0"], a["top"], z1), col, radius=EDGE, segments=3)
        post = F.box("post", (a["x0"] + 0.6, c["seat"] - 1.6, z0 + 0.4), (a["x0"] + 1.8, a["top"] - a["thick"], z1 - 0.4), col,
                     radius=0.002, segments=2)
        parts += [pad, post]
    arms = mesh.join(parts, "armrests")
    materials.assign(arms, "plastic-chair")
    return arms


def backpack(F, col):
    p = PACK
    cx, cz = (p["x0"] + p["x1"]) / 2, (p["z0"] + p["z1"]) / 2
    hx, hz = (p["x1"] - p["x0"]) / 2, (p["z1"] - p["z0"]) / 2
    loops = []
    # (height, inset): a soft bottom that rolls in, straight sides, a flat top panel.
    for y, ins in ((0.0, 1.1), (0.25, 0.45), (0.9, 0.08), (2.0, 0.0), (8.75, 0.0), (p["top"], 0.25)):
        outline = mesh.rounded_rect(F.len(hx - ins), F.len(hz - ins), F.len(max(2.2 - ins, 0.6)), segments=6)
        base = F.p(cx, y, cz)
        loops.append([Vector((base.x + q.x, base.y + q.y, base.z)) for q in outline])
    body = mesh.loft("backpack", loops, col, cap_start=True, cap_end=True)
    mesh.shade_smooth(body, 50)
    materials.assign(body, "fabric-backpack")
    # The front pocket: a panel flush on the top, edged by its zip.
    pz0, pz1, px0, px1 = p["z0"] + 2.5, p["z1"] - 2.0, p["x0"] + 4.0, p["x1"] - 2.5
    outline = mesh.rounded_rect(F.len((px1 - px0) / 2), F.len((pz1 - pz0) / 2), F.len(1.6), segments=6)
    c = F.p((px0 + px1) / 2, p["top"] + 0.03, (pz0 + pz1) / 2)
    pocket = mesh.plate("pocket", [Vector((c.x + q.x, c.y + q.y, 0)) for q in outline], c.z, col)
    if pocket.data.polygons[0].normal.z < 0:
        pocket.data.flip_normals()
    materials.assign(pocket, "fabric-pocket")
    zip_pts = [(c.x + q.x, c.y + q.y, c.z + F.len(0.04)) for q in outline[::2]]
    zip_pts.append(zip_pts[0])
    zipper = _box_uv(mesh.tube("zip", zip_pts, F.len(0.07), col, sides=4, resolution=1, smooth=False))
    pull = F.box("pull", (px1 - 0.2, p["top"], (pz0 + pz1) / 2 - 0.25), (px1 + 1.3, p["top"] + 0.12, (pz0 + pz1) / 2 + 0.25), col)
    zipper = mesh.join([zipper, pull, main_zip(F, col, cx, cz, hx, hz)], "zip")
    materials.assign(zipper, "metal-zipper")
    tape = zip_tape(F, col, cx, cz, hx, hz)
    straps = mesh.join([*shoulder_straps(F, col), grab_handle(F, col), tape], "straps")
    materials.assign(straps, "fabric-strap")
    mesh.shade_smooth(straps, 40)
    pads = mesh.join(strap_pads(F, col), "strapPads")
    materials.assign(pads, "fabric-backpack")
    mesh.shade_smooth(pads, 40)
    return mesh.join([body, pocket, zipper, straps, pads], "backpack")


def _box_uv(obj):
    """Drop a curve's own UV0 so the joined part is box-projected as a whole (P168).

    ``mesh.join`` merges bmeshes: one part with a UV layer gives the joined mesh that layer
    and every other face zero UVs, which ``uv.ensure`` keeps. The backpack's body, pocket and
    straps then drew one texel of their set: the flat tint P107 saw.
    """
    for layer in list(obj.data.uv_layers):
        obj.data.uv_layers.remove(layer)
    return obj


#: The main compartment's zip runs round the side wall this far under the top panel (game m).
ZIP_Y = 7.7
#: Strap webbing (game m): 1 m wide is 2.5 cm real; the padded part of a shoulder strap is 2 m.
WEB = {"w": 1.0, "t": 0.12}
PAD = {"w": 2.0, "t": 0.45}


def _flat(w, t):
    """A flat strap's cross-section (``sweep`` profile): ``w`` across, ``t`` thick, eased corners."""
    hw, ht, e = w / 2, t / 2, min(w, t) * 0.35
    return [(-hw, -ht + e), (-hw + e, -ht), (hw - e, -ht), (hw, -ht + e), (hw, ht - e), (hw - e, ht), (-hw + e, ht),
            (-hw, ht - e)]


def _scaled(F, profile):
    return [(F.len(s), F.len(t)) for s, t in profile]


def _wall(F, cx, cz, hx, hz, y, out):
    """The bag's side wall outline at height ``y``, pushed ``out`` game meters (Blender points)."""
    outline = mesh.rounded_rect(F.len(hx + out), F.len(hz + out), F.len(2.2 + out), segments=6)
    base = F.p(cx, y, cz)
    return [Vector((base.x + q.x, base.y + q.y, base.z)) for q in outline]


def zip_tape(F, col, cx, cz, hx, hz):
    """The main zip's tape: a dark band round the side wall, the seam between top and body."""
    path = _wall(F, cx, cz, hx, hz, ZIP_Y, 0.02)
    return mesh.sweep("zipTape", path, _scaled(F, [(0.0, -0.32), (0.06, -0.32), (0.06, 0.32), (0.0, 0.32)]), col,
                      closed=True)


def main_zip(F, col, cx, cz, hx, hz):
    """The coil along the tape and two pulls parked at the handle end."""
    path = _wall(F, cx, cz, hx, hz, ZIP_Y, 0.08)
    coil = mesh.sweep("mainZip", path, _scaled(F, [(0.0, -0.09), (0.07, -0.09), (0.07, 0.09), (0.0, 0.09)]), col,
                      closed=True)
    pulls = []
    for zc in (cz - 2.8, cz + 2.8):
        slider = F.box("slider", (PACK["x0"] - 0.22, ZIP_Y - 0.2, zc - 0.3), (PACK["x0"] + 0.05, ZIP_Y + 0.2, zc + 0.3), col)
        tab = F.box("tab", (PACK["x0"] - 0.18, ZIP_Y - 1.4, zc - 0.18), (PACK["x0"] - 0.08, ZIP_Y - 0.2, zc + 0.18), col)
        pulls += [slider, tab]
    return mesh.join([coil, *pulls], "mainZip")


def _floor_loop(x_in, x_out, zc, half, y):
    """A strap's centre line: out from under the bag at ``zc - half``, round, and back at ``zc + half``."""
    pts = [(x_in, y + 0.6, zc - half), (PACK["x0"] + 0.6, y + 0.2, zc - half), (PACK["x0"] - 0.6, y, zc - half * 0.95)]
    n = 7
    for i in range(n + 1):
        a = -math.pi / 2 - math.pi * i / n
        pts.append((x_out + half + half * math.cos(a) * 1.15, y, zc + half * math.sin(a)))
    pts += [(PACK["x0"] - 0.6, y, zc + half * 0.95), (PACK["x0"] + 0.6, y + 0.2, zc + half), (x_in, y + 0.6, zc + half)]
    return pts


def shoulder_straps(F, col):
    """Webbing tails and adjuster buckles: the thin ends of the two shoulder straps on the floor.

    One tail lies in the gap between the padded loops, the other runs on past its loop's end.
    """
    x0 = PACK["x0"]
    zb, xb = STRAPS[1]
    tails = (
        ((x0 - 1.0, 0.0), (x0 - 2.5, 0.9), (x0 - 4.5, 1.0), (x0 - 5.6, 0.7), (x0 - 3.0, 0.95)),
        ((xb + 0.8, zb), (xb - 0.8, zb + 0.1), (xb - 2.6, zb + 0.6), (xb - 3.6, zb + 0.4), (xb - 1.9, zb + 0.15)),
    )
    parts = []
    for *path, (bx, bz) in tails:
        pts = [F.p(x, WEB["t"] / 2 + 0.01, z) for x, z in path]
        parts.append(mesh.sweep("tail", pts, _scaled(F, _flat(WEB["w"], WEB["t"])), col))
        parts.append(F.box("buckle", (bx - 0.45, 0.0, bz - 0.65), (bx + 0.45, 0.32, bz + 0.65), col, radius=0.0008,
                           segments=1))
    return parts


#: Padded shoulder straps: (centre z, how far out the loop's end reaches in x), game m.
STRAPS = ((-2.0, 23.0), (4.0, 24.2))


def strap_pads(F, col):
    """The padded shoulder straps: two loops flopped out of the handle end onto the floor."""
    parts = []
    for zc, x_out in STRAPS:
        pts = _floor_loop(PACK["x0"] + 3.0, x_out, zc, 1.3, PAD["t"] / 2 + 0.01)
        parts.append(mesh.sweep("pad", [F.p(*q) for q in pts], _scaled(F, _flat(PAD["w"], PAD["t"])), col))
    return parts


def grab_handle(F, col):
    """The top handle: a webbing loop standing out of the handle end, stitched under the zip."""
    zc = (PACK["z0"] + PACK["z1"]) / 2
    pts = [(PACK["x0"] + 0.3, 6.9, zc - 1.6), (PACK["x0"] - 0.5, 7.0, zc - 1.5), (PACK["x0"] - 1.3, 7.15, zc - 0.9),
           (PACK["x0"] - 1.55, 7.2, zc), (PACK["x0"] - 1.3, 7.15, zc + 0.9), (PACK["x0"] - 0.5, 7.0, zc + 1.5),
           (PACK["x0"] + 0.3, 6.9, zc + 1.6)]
    # Width up (game y), thickness across the loop: a ribbon standing on its edge.
    prof = [(t, s) for s, t in _flat(0.9, 0.2)]
    return mesh.sweep("handle", [F.p(*q) for q in pts], _scaled(F, prof), col, up=(0.0, 0.0, 1.0))



def build(col, group, origin):
    F = Frame(origin)
    return star_base(F, col) + [gas_lift(F, col), seat(F, col), backrest(F, col), armrests(F, col), backpack(F, col)]


if __name__ == "__main__":
    prop.run("chair", ("plastic-chairbase", "metal-column", "fabric-seat", "plastic-chair", "fabric-backpack"), build,
             anchor=("plastic-chairbase",), view=(-0.7, 0.45, 0.55))
