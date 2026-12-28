"""Bake the light probe grid of a room (issue #143, docs/ART.md "The bake pattern").

A regular grid of SH9 probes over the air inside the shell (``MapDef`` brushes, game meters,
inset from the surfaces), written as ``.cache/bake/<map>/probes.bin`` in the manifest's
layout: ``dims.x × dims.y × dims.z`` probes of 27 little-endian float32, probe ``(ix, iy, iz)``
at index ``(iz × dims.y + iy) × dims.x + ix``, 9 coefficients × RGB in the order three.js'
``SphericalHarmonics3.fromArray`` reads (``getBasisAt``: Y00, Y1-1, Y10, Y11, Y2-2, Y2-1,
Y20, Y21, Y22), in game axes (Y up).

How a probe is measured: every probe is a small white sphere (1 cm) and one Cycles bake of
the **diffuse lighting without colour** writes each sphere's irradiance E(n) over the sphere
of normals into a tile of one image. The mixed-lighting rule holds as in the atlas (P160): one
pass bakes every light but the map's real-time one, direct and indirect, a second bakes the
real-time light's indirect term alone (its bounce), and they add; the real-time light's
direct term is the renderer's ``PointLight`` or ``DirectionalLight`` on top, so a moving
object is never lit by it twice. That is the cosine-convolved radiance, exactly what an SH9 irradiance probe
represents, so the radiance coefficients three.js expects are ``∫ E(n) Y_lm(n) dn / Â_l``
with ``Â = (π, 2π/3, π/4)`` per band. One bake for the whole grid replaces hundreds of
cubemap renders and gives a band-limited result with no aliasing from l > 2 content.

Each sphere is a cube-sphere with one quad per texel of a 24 × 16 tile (three cube faces
across, two down), so a texel is exactly one direction and the poles of a lat-long sphere
never come up. The spheres keep their ray visibility (a hidden target bakes nothing); at
1 cm and 40 cm apart they shade each other by well under a thousandth.

A probe inside a closed mesh (a drum, a cabinet, a wall) is detected by ray casts (a back
face first) and filled from its nearest valid neighbours, so a pawn clipping a prop never
goes black. ``probes.json`` beside the binary records bounds, dims, the valid mask and times.

    tools/art/blender/run.sh bake/probes.py laundry --quality preview
    tools/art/blender/run.sh bake/probes.py laundry --dims 8x6x7 --inset 4
"""

from __future__ import annotations

import math
import struct
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402

from bake import common  # noqa: E402
from lib import mesh, units  # noqa: E402

#: Default grid (issue #143: about 8 × 5 × 7; six levels put a row just above the machine
#: tops and one just above the shelf).
DEFAULT_DIMS = (8, 6, 7)
#: Game meters between the grid and the shell's inner faces.
DEFAULT_INSET = 4.0
#: Probe sphere radius, real meters (0.4 game m).
SPHERE_RADIUS = 0.01
#: Texels per sphere tile: three cube faces across, two down.
TILE_W, TILE_H = 24, 16
#: Cycles' diffuse pass is E / π.
IRRADIANCE_SCALE = math.pi
#: Band factors of the cosine lobe: irradiance SH = Â_l × radiance SH.
A_BANDS = (math.pi, 2.0 * math.pi / 3.0, math.pi / 4.0)


def _extra(p):
    p.add_argument("--dims", default=None, help="grid dims ix x iy x iz (default 8x6x7)")
    p.add_argument("--inset", type=float, default=DEFAULT_INSET, help="game meters in from the shell")
    p.add_argument("--bounds", default=None, help="min.x,min.y,min.z:max.x,max.y,max.z in game meters")


def grid_from_args(args, mapdef) -> tuple[tuple, tuple, tuple]:
    dims = tuple(int(v) for v in args.dims.lower().split("x")) if args.dims else DEFAULT_DIMS
    if len(dims) != 3 or min(dims) < 1:
        raise SystemExit(f"bad --dims {args.dims}")
    if args.bounds:
        lo, hi = (tuple(float(v) for v in part.split(",")) for part in args.bounds.split(":"))
    else:
        lo, hi = common.room_interior(mapdef)
        lo = tuple(v + args.inset for v in lo)
        hi = tuple(v - args.inset for v in hi)
    return dims, lo, hi


def probe_positions(dims, lo, hi):
    """Game-space positions in manifest order (x fastest, then y, then z)."""
    out = []
    for iz in range(dims[2]):
        for iy in range(dims[1]):
            for ix in range(dims[0]):
                f = [(i / (d - 1)) if d > 1 else 0.0 for i, d in zip((ix, iy, iz), dims)]
                out.append(tuple(lo[k] + f[k] * (hi[k] - lo[k]) for k in range(3)))
    return out


# ---------------------------------------------------------------------------
# Spheres
# ---------------------------------------------------------------------------


#: Cube faces in game axes: (forward, right, up); laid out in a tile as two rows of three.
CUBE_FACES = (
    ((1, 0, 0), (0, 0, -1), (0, 1, 0)),
    ((-1, 0, 0), (0, 0, 1), (0, 1, 0)),
    ((0, 1, 0), (1, 0, 0), (0, 0, -1)),
    ((0, -1, 0), (1, 0, 0), (0, 0, 1)),
    ((0, 0, 1), (1, 0, 0), (0, 1, 0)),
    ((0, 0, -1), (-1, 0, 0), (0, 1, 0)),
)
FACE_N = 8  # cells per cube face edge; the tile is 3 × FACE_N wide and 2 × FACE_N high


def _game_to_blender(v) -> Vector:
    return Vector((v[0], -v[2], v[1]))


def _cell_direction(face: int, s: float, t: float):
    """Game-space direction of cube-face coordinates ``s, t`` in −1..1 (``t`` up the image)."""
    f, r, u = (np.array(v, dtype=np.float64) for v in CUBE_FACES[face])
    d = f + s * r + t * u
    return d / np.linalg.norm(d)


def make_sphere(name: str, center, tile_rect, col):
    """A cube-sphere whose ``Lightmap`` UVs tile ``tile_rect`` (u0, v0, u1, v1) with one quad per
    texel: face ``k`` of ``CUBE_FACES`` fills cell column ``k % 3``, row ``k // 3`` of the tile, so
    the baked texel at tile (col, row) is the irradiance for the normal ``tile_directions``
    gives. No poles, no degenerate faces, full coverage with a zero bake margin."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new(common.LIGHTMAP_UV)
    u0, v0, u1, v1 = tile_rect
    du = (u1 - u0) / TILE_W
    dv = (v1 - v0) / TILE_H
    c = Vector(center)
    for k in range(6):
        fx, fy = k % 3, k // 3
        grid = [[None] * (FACE_N + 1) for _ in range(FACE_N + 1)]
        for j in range(FACE_N + 1):
            for i in range(FACE_N + 1):
                d = _cell_direction(k, 2.0 * i / FACE_N - 1.0, 2.0 * j / FACE_N - 1.0)
                grid[j][i] = bm.verts.new(c + _game_to_blender(d) * SPHERE_RADIUS)
        for j in range(FACE_N):
            for i in range(FACE_N):
                face = bm.faces.new([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]])
                col_px = fx * FACE_N + i
                row_px = fy * FACE_N + j
                cells = [(col_px, row_px), (col_px + 1, row_px), (col_px + 1, row_px + 1), (col_px, row_px + 1)]
                for loop, (cx, cy) in zip(face.loops, cells):
                    loop[uv_layer].uv = (u0 + cx * du, v0 + cy * dv)
    bm.normal_update()
    return mesh.from_bmesh(name, bm, col)


def white_material():
    mat = bpy.data.materials.get("probe-white")
    if mat is None:
        mat = bpy.data.materials.new("probe-white")
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
        bsdf.inputs["Roughness"].default_value = 1.0
    return mat


# ---------------------------------------------------------------------------
# SH projection
# ---------------------------------------------------------------------------


def _basis(d: np.ndarray) -> np.ndarray:
    """three.js ``SphericalHarmonics3.getBasisAt`` for unit vectors ``d`` (..., 3) in game axes."""
    x, y, z = d[..., 0], d[..., 1], d[..., 2]
    return np.stack([
        np.full_like(x, 0.282095),
        0.488603 * y,
        0.488603 * z,
        0.488603 * x,
        1.092548 * x * y,
        1.092548 * y * z,
        0.315392 * (3.0 * z * z - 1.0),
        1.092548 * x * z,
        0.546274 * (x * x - y * y),
    ], axis=-1)


def tile_directions() -> tuple[np.ndarray, np.ndarray]:
    """Game-space directions (TILE_H, TILE_W, 3) and solid-angle weights of a tile's texels,
    row 0 at the bottom, matching ``make_sphere``."""
    dirs = np.zeros((TILE_H, TILE_W, 3), dtype=np.float64)
    weight = np.zeros((TILE_H, TILE_W), dtype=np.float64)
    cell = 2.0 / FACE_N
    for k in range(6):
        fx, fy = k % 3, k // 3
        for j in range(FACE_N):
            for i in range(FACE_N):
                s = (i + 0.5) * cell - 1.0
                t = (j + 0.5) * cell - 1.0
                dirs[fy * FACE_N + j, fx * FACE_N + i] = _cell_direction(k, s, t)
                weight[fy * FACE_N + j, fx * FACE_N + i] = cell * cell / (1.0 + s * s + t * t) ** 1.5
    return dirs, weight


def project_sh(irradiance: np.ndarray, dirs: np.ndarray, weight: np.ndarray) -> np.ndarray:
    """Radiance SH9 × RGB (9, 3) from an irradiance tile E(n) (TILE_H, TILE_W, 3)."""
    basis = _basis(dirs)  # (H, W, 9)
    w = weight * (4.0 * np.pi / weight.sum())
    e_sh = np.einsum("hw,hwk,hwc->kc", w, basis, irradiance)
    bands = np.array([A_BANDS[0]] + [A_BANDS[1]] * 3 + [A_BANDS[2]] * 5, dtype=np.float64)
    return e_sh / bands[:, None]


def fill_invalid(coeffs: np.ndarray, valid: np.ndarray, dims) -> np.ndarray:
    """Replace invalid probes by the mean of their valid 6-neighbours, ring by ring."""
    nx, ny, nz = dims
    out = coeffs.copy()
    ok = valid.copy()
    idx = lambda ix, iy, iz: (iz * ny + iy) * nx + ix  # noqa: E731
    while not ok.all():
        progressed = False
        new_ok = ok.copy()
        for iz in range(nz):
            for iy in range(ny):
                for ix in range(nx):
                    i = idx(ix, iy, iz)
                    if ok[i]:
                        continue
                    acc = []
                    for dx, dy, dz in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)):
                        jx, jy, jz = ix + dx, iy + dy, iz + dz
                        if 0 <= jx < nx and 0 <= jy < ny and 0 <= jz < nz and ok[idx(jx, jy, jz)]:
                            acc.append(out[idx(jx, jy, jz)])
                    if acc:
                        out[i] = np.mean(acc, axis=0)
                        new_ok[i] = True
                        progressed = True
        ok = new_ok
        if not progressed:
            out[~ok] = out[ok].mean(axis=0) if ok.any() else 0.0
            break
    return out


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def bake_split(scene, spheres, image, mapdef) -> tuple[np.ndarray, dict]:
    """Every light but the real-time one (direct + indirect), plus the real-time light's
    indirect term alone, the split ``lightmaps.bake_passes`` makes for the atlas."""
    lights = common.scene_lights()
    realtime = common.realtime_lights(mapdef)
    others = [o for o in lights.values() if o not in realtime]
    for o in realtime:
        o.hide_render = True
    a = common.bake_diffuse(scene, spheres, image, {"DIRECT", "INDIRECT"}, common.LIGHTMAP_UV, 0)
    for o in realtime:
        o.hide_render = False
    out = a
    if realtime:
        world = scene.world
        bg = world.node_tree.nodes.get("Background") if world and world.use_nodes else None
        strength = bg.inputs["Strength"].default_value if bg else None
        for o in others:
            o.hide_render = True
        if bg:
            bg.inputs["Strength"].default_value = 0.0
        b = common.bake_diffuse(scene, spheres, image, {"INDIRECT"}, common.LIGHTMAP_UV, 0)
        for o in others:
            o.hide_render = False
        if bg:
            bg.inputs["Strength"].default_value = strength
        out = a.copy()
        out[..., :3] += b[..., :3]
    lighting = {"realtimeRule": common.realtime_record(mapdef, realtime),
                "directExcluded": [o.name for o in realtime], "directBaked": [o.name for o in others]}
    return out, lighting


def main() -> None:
    args = common.parse_args("probes.py", _extra)
    timer = common.Timer()
    scene = common.open_scene(args)
    mapdef = common.load_mapdef(args)
    dims, lo, hi = grid_from_args(args, mapdef)
    positions = probe_positions(dims, lo, hi)
    n = len(positions)
    samples = args.preset["probe_samples"]

    # Everything static gets its transforms baked so the ray casts and the bake agree.
    statics = common.static_meshes()
    common.bake_world_transforms(statics)
    bpy.context.view_layer.update()
    valid = np.array([not common.inside_geometry(units.blender_from_game(p)) for p in positions])
    timer.mark("inside")

    # One tile per probe in a grid image.
    cols = math.ceil(math.sqrt(n * TILE_H / TILE_W))
    rows = math.ceil(n / cols)
    width, height = cols * TILE_W, rows * TILE_H
    col = mesh.collection("probes")
    mat = white_material()
    spheres = []
    for i, p in enumerate(positions):
        if not valid[i]:
            continue
        cx, cy = i % cols, i // cols
        rect = (cx * TILE_W / width, cy * TILE_H / height, (cx + 1) * TILE_W / width, (cy + 1) * TILE_H / height)
        s = make_sphere(f"probe:{i}", units.blender_from_game(p), rect, col)
        s.data.materials.append(mat)
        s["probe"] = i
        spheres.append(s)
    image = common.new_float_image("Probes", width, height)
    common.point_materials_at(spheres, image)
    common.configure_cycles(scene, samples)
    rgba, lighting = bake_split(scene, spheres, image, mapdef)
    print(f"baked {len(spheres)} probe spheres ({width}×{height}, {samples} spp) in {timer.mark('bake')} s; "
          f"direct term left to the renderer: {', '.join(lighting['directExcluded']) or 'none'}")

    dirs, weight = tile_directions()
    coeffs = np.zeros((n, 9, 3), dtype=np.float64)
    for s in spheres:
        i = int(s["probe"])
        cx, cy = i % cols, i // cols
        tile = rgba[cy * TILE_H:(cy + 1) * TILE_H, cx * TILE_W:(cx + 1) * TILE_W, :3].astype(np.float64)
        coeffs[i] = project_sh(tile * IRRADIANCE_SCALE, dirs, weight)
    coeffs = fill_invalid(coeffs, valid, dims)
    timer.mark("project")

    out = args.out_dir / "probes.bin"
    flat = coeffs.reshape(n, 27).astype("<f4")
    out.write_bytes(flat.tobytes())
    dc = coeffs[:, 0, :] * 0.886227  # ambient irradiance per probe, for the record
    record = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "map": args.map, "mapName": args.map_info["name"], "quality": args.quality,
        "bounds": {"min": dict(zip("xyz", lo)), "max": dict(zip("xyz", hi))},
        "dims": dict(zip("xyz", dims)), "count": n, "bytes": out.stat().st_size,
        "valid": int(valid.sum()), "invalid": [i for i in range(n) if not valid[i]],
        "samples": samples, "sphereRadius": SPHERE_RADIUS, "tile": [TILE_W, TILE_H],
        "irradianceScale": IRRADIANCE_SCALE, "lighting": lighting,
        "ambient": {"min": round(float(dc.min()), 6), "median": round(float(np.median(dc)), 6),
                    "max": round(float(dc.max()), 6)},
        "seconds": timer.marks, "totalSeconds": timer.total(),
    }
    common.write_json(args.out_dir / "probes.json", record)
    print(f"wrote {out} ({record['bytes']} bytes, {n} probes, {record['valid']} valid) in {record['totalSeconds']} s")
    print(f"ambient irradiance median {record['ambient']['median']}, max {record['ambient']['max']}")


if __name__ == "__main__":
    main()
