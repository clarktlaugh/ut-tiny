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


def smooth01(t: float) -> float:
    """Smoothstep on ``t`` clamped to 0..1."""
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def sheet(name, rows, col, closed_u: bool = False, flip: bool = False):
    """One quad surface through ``rows[j][i]`` (Blender points); all rows the same length.

    Faces wind so the normal is ``d/du x d/dv`` (``i`` along a row, ``j`` across rows), or the
    reverse with ``flip``. ``closed_u`` joins each row's last point to its first.
    """
    bm = bmesh.new()
    grid = [[bm.verts.new(Vector(p)) for p in row] for row in rows]
    n = len(grid[0])
    span = n if closed_u else n - 1
    for a, b in zip(grid, grid[1:]):
        for i in range(span):
            k = (i + 1) % n
            quad = (a[i], a[k], b[k], b[i])
            bm.faces.new(tuple(reversed(quad)) if flip else quad)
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
         subdivisions: int = 3, flat_bottom: bool = True):
    """A lumpy ellipsoid filling the box ``size`` (full extents) at ``center``, turned ``yaw`` about Z.

    The surface is an icosphere pushed in and out by up to ``lumpiness`` of its radius, then
    scaled so its bounds are the box again; ``flat_bottom`` squashes the lower half onto the
    box's floor, as a soft thing sits.
    """
    rng = random.Random(seed)
    bumps = [(Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1))).normalized(), rng.uniform(2.0, 5.0),
              rng.uniform(-1, 1)) for _ in range(7)]
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    for v in bm.verts:
        d = v.co.normalized()
        r = 1.0 + lumpiness * sum(a * math.cos(k * d.dot(axis)) for axis, k, a in bumps) / len(bumps)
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
    obj = mesh.from_bmesh(name, bm, col)
    mesh.shade_smooth(obj, 80)
    return obj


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
