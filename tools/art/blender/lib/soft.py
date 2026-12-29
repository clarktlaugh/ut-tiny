"""Soft and round shapes the box-and-tube builders in ``mesh`` lack (P102).

``sheet`` turns a grid of points into one quad surface (a duvet, a draped corner, a
pillow skin), ``sphere`` and ``blob`` make balls and lumpy soft things (a toy ball,
dust bunnies, a plush toy), and ``waves`` is a seeded sum of plane waves for wrinkles
that stay inside a known amplitude, so a walkable top keeps to its brush plane.
"""

from __future__ import annotations

import math
import random

import bmesh
from mathutils import Matrix, Vector

from . import mesh
from .uv import UV0


def smooth01(t: float) -> float:
    """Smoothstep on ``t`` clamped to 0..1."""
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def cosine01(t: float) -> float:
    """Half a cosine wave from 0 to 1 on ``t`` clamped to 0..1: a cloth roll's profile (P164)."""
    t = max(0.0, min(1.0, t))
    return 0.5 - 0.5 * math.cos(math.pi * t)


def surface_uv(rows, tile: float = 1.0, anchor: tuple[int, int] | None = None):
    """UV0 for a sheet by distance along its surface, in real meters / ``tile`` (P164).

    ``u`` runs along each row and ``v`` across the rows, measured from the point ``anchor``
    (``(i, j)``, default the middle of the grid) where they equal its plan position (Blender
    x, y), so a flat region gets the same UVs as ``uv.box_project`` from above and a fold's
    flank or a hanging edge carries the print at the same density as the top, with no seam.
    The sign of each direction comes from the plan coordinate at the anchor.
    """
    nj, ni = len(rows), len(rows[0])
    i0, j0 = anchor if anchor is not None else (ni // 2, nj // 2)

    def dist(p, q):
        return math.sqrt(sum((p[k] - q[k]) ** 2 for k in range(3)))

    def walk(points, start, axis):
        """Signed arc length of ``points`` from index ``start``, plus its plan coordinate there."""
        out = [0.0] * len(points)
        sign = 1.0
        if len(points) > 1:
            a, b = (start, start + 1) if start + 1 < len(points) else (start - 1, start)
            sign = 1.0 if points[b][axis] >= points[a][axis] else -1.0
        for k in range(start + 1, len(points)):
            out[k] = out[k - 1] + dist(points[k], points[k - 1])
        for k in range(start - 1, -1, -1):
            out[k] = out[k + 1] - dist(points[k], points[k + 1])
        return [points[start][axis] + sign * d for d in out]

    us = [walk(row, i0, 0) for row in rows]
    vs_cols = [walk([rows[j][i] for j in range(nj)], j0, 1) for i in range(ni)]
    return [[(us[j][i] / tile, vs_cols[i][j] / tile) for i in range(ni)] for j in range(nj)]


def sheet(name, rows, col, closed_u: bool = False, flip: bool = False, uvs=None):
    """One quad surface through ``rows[j][i]`` (Blender points); all rows the same length.

    Faces wind so the normal is ``d/du x d/dv`` (``i`` along a row, ``j`` across rows), or the
    reverse with ``flip``. ``closed_u`` joins each row's last point to its first. ``uvs`` (the
    same shape as ``rows``, for example from ``surface_uv``) writes UV0, which the export then
    keeps instead of box-projecting.
    """
    bm = bmesh.new()
    grid = [[bm.verts.new(Vector(p)) for p in row] for row in rows]
    layer = bm.loops.layers.uv.new(UV0) if uvs is not None else None
    n = len(grid[0])
    span = n if closed_u else n - 1
    for j, (a, b) in enumerate(zip(grid, grid[1:])):
        for i in range(span):
            k = (i + 1) % n
            quad = (a[i], a[k], b[k], b[i])
            ids = ((j, i), (j, k), (j + 1, k), (j + 1, i))
            if flip:
                quad, ids = tuple(reversed(quad)), tuple(reversed(ids))
            face = bm.faces.new(quad)
            if layer is not None:
                for loop, (jj, ii) in zip(face.loops, ids):
                    loop[layer].uv = uvs[jj][ii]
    return mesh.from_bmesh(name, bm, col)


def sphere(name, radius: float, center, col, subdivisions: int = 3):
    """An icosphere of ``radius`` at ``center`` (a UV sphere's poles gave a different GLB per run)."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=radius)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    obj = mesh.from_bmesh(name, bm, col)
    mesh.shade_smooth(obj, 80)
    return obj


def blob(name, size, center, col, yaw: float = 0.0, lumpiness: float = 0.18, seed: int = 0,
         subdivisions: int = 3, flat_bottom: bool = True, fuzz: float = 0.0, uv_tile: float | None = None):
    """A lumpy ellipsoid filling the box ``size`` (full extents) at ``center``, turned ``yaw`` about Z.

    The surface is an icosphere pushed in and out by up to ``lumpiness`` of its radius, then
    scaled so its bounds are the box again; ``flat_bottom`` squashes the lower half onto the
    box's floor, as a soft thing sits. ``fuzz`` adds 28 round tufts (about a third of the
    radius across, up to 1.5 ``fuzz`` of it high, coarse enough for a level-3 icosphere): a
    cauliflower of fluff that stays smooth under smooth shading (P164's dust bunnies; a
    per-vertex jitter read as crumpled foil and plane-wave bumps as stripes). ``uv_tile``
    writes UV0 by latitude and longitude on the undeformed sphere, in real meters (the mean
    half extent as the radius) per ``uv_tile``: a box projection broke a ball into patches with
    a seam wherever the projection axis changed and streaked the steep sides.
    """
    rng = random.Random(seed)
    bumps = [(Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1))).normalized(), rng.uniform(2.0, 5.0),
              rng.uniform(-1, 1)) for _ in range(7)]
    tufts = [(Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1))).normalized(), rng.uniform(0.6, 1.0))
             for _ in range(28)]
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    dirs = {}
    for v in bm.verts:
        d = v.co.normalized()
        dirs[v] = d.copy()
        r = 1.0 + lumpiness * sum(a * math.cos(k * d.dot(axis)) for axis, k, a in bumps) / len(bumps)
        if fuzz:
            # Round tufts (a gaussian of the angle to each centre, sigma 0.3 rad): plane waves
            # made ring ridges that read as stripes.
            r *= 1.0 + fuzz * min(1.5, sum(h * math.exp(-(1.0 - d.dot(c)) / 0.09) for c, h in tufts))
        p = d * r
        if flat_bottom and p.z < 0:
            p.z *= 0.45
        v.co = p
    lo = Vector((min(v.co[i] for v in bm.verts) for i in range(3)))
    hi = Vector((max(v.co[i] for v in bm.verts) for i in range(3)))
    for v in bm.verts:
        v.co = Vector(((v.co[i] - lo[i]) / (hi[i] - lo[i]) * size[i] - size[i] / 2 for i in range(3)))
    bmesh.ops.transform(bm, matrix=Matrix.Rotation(yaw, 4, "Z"), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    if uv_tile:
        _sphere_uv(bm, dirs, sum(size) / 6 / uv_tile)
    obj = mesh.from_bmesh(name, bm, col)
    mesh.shade_smooth(obj, 80)
    return obj


def _sphere_uv(bm, dirs, scale: float) -> None:
    """UV0 = (longitude, colatitude) × ``scale`` from each vertex's sphere direction ``dirs[v]``.

    A face that straddles the longitude seam gets 2 pi added to its western corners, and a
    pole vertex (no longitude) takes its face's mean longitude.
    """
    layer = bm.loops.layers.uv.get(UV0) or bm.loops.layers.uv.new(UV0)
    for f in bm.faces:
        ds = [dirs[lp.vert] for lp in f.loops]
        lon = [math.atan2(d.y, d.x) if d.x * d.x + d.y * d.y > 1e-10 else None for d in ds]
        known = [a for a in lon if a is not None]
        if max(known) - min(known) > math.pi:
            lon = [a + 2 * math.pi if a is not None and a < 0 else a for a in lon]
            known = [a for a in lon if a is not None]
        mean = sum(known) / len(known)
        for lp, d, a in zip(f.loops, ds, lon):
            lp[layer].uv = ((mean if a is None else a) * scale, math.acos(max(-1.0, min(1.0, d.z))) * scale)


class Waves:
    """A seeded sum of plane waves in ``[-amplitude, amplitude]`` (wrinkles, rumples, folds)."""

    def __init__(self, amplitude: float, wavelengths=(1.0, 3.0), count: int = 5, seed: int = 0):
        rng = random.Random(seed)
        self.amplitude = amplitude
        self.waves = [(rng.uniform(0, math.pi), rng.uniform(*wavelengths), rng.uniform(0, 2 * math.pi))
                      for _ in range(count)]

    def __call__(self, x: float, y: float) -> float:
        s = sum(math.sin((x * math.cos(a) + y * math.sin(a)) * 2 * math.pi / lam + ph) for a, lam, ph in self.waves)
        return self.amplitude * s / len(self.waves)
