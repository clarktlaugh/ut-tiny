"""Model in game coordinates: the batch-2 props (sink, hose, clothesline, pile, floor
fixtures) copy many brush faces exactly, so their scripts place geometry by the game
numbers in ``src/maps/laundry-room.ts`` and let ``Frame`` turn them into the prop's
Blender space (real meters, Z-up, relative to the prop origin).
"""

from __future__ import annotations

import math

from mathutils import Vector

from lib import mesh, units

S = units.SCALE


class Frame:
    """Game meters (Y-up, placed in the map) to Blender real meters around ``origin``."""

    def __init__(self, origin):
        self.o = tuple(float(c) for c in origin)

    def p(self, x: float, y: float, z: float) -> Vector:
        """A game point as a Blender point."""
        ox, oy, oz = self.o
        return Vector(((x - ox) / S, -(z - oz) / S, (y - oy) / S))

    @staticmethod
    def len(g: float) -> float:
        """A game length in real meters."""
        return g / S

    def box(self, name, gmin, gmax, col, radius: float = 0.0, segments: int = 3):
        """A box between two game corners (``(x, y, z)`` tuples); ``radius`` in real meters."""
        a, b = self.p(*gmin), self.p(*gmax)
        lo = Vector((min(a.x, b.x), min(a.y, b.y), min(a.z, b.z)))
        hi = Vector((max(a.x, b.x), max(a.y, b.y), max(a.z, b.z)))
        return mesh.box(name, tuple(hi - lo), tuple((hi + lo) / 2), col, radius=radius, segments=segments)

    def cyl(self, name, base, radius: float, height: float, col, segments: int = 32, radius_top=None):
        """A cylinder standing on game ``base`` (center of its bottom), game radius and height."""
        c = self.p(base[0], base[1] + height / 2, base[2])
        rt = None if radius_top is None else radius_top / S
        return mesh.cylinder(name, radius / S, height / S, tuple(c), col, segments=segments, radius_top=rt)

    def tube(self, name, points, radius: float, col, **kw):
        """A tube through game points with a game radius."""
        return mesh.tube(name, [tuple(self.p(*q)) for q in points], radius / S, col, **kw)


def brush_local(b, x: float, z: float) -> tuple[float, float]:
    """World (x, z) in a yawed brush's local frame (game yaw turns +X toward -Z)."""
    dx, dz = x - b.position[0], z - b.position[2]
    c, s = math.cos(b.yaw), math.sin(b.yaw)
    return dx * c - dz * s, dx * s + dz * c


def brush_world(b, lx: float, lz: float) -> tuple[float, float]:
    """Inverse of ``brush_local``."""
    c, s = math.cos(b.yaw), math.sin(b.yaw)
    return b.position[0] + lx * c + lz * s, b.position[2] - lx * s + lz * c


def rect_sdf(lx: float, lz: float, hx: float, hz: float) -> float:
    """Signed distance to a centered rectangle (negative inside)."""
    qx, qz = abs(lx) - hx, abs(lz) - hz
    outside = math.hypot(max(qx, 0.0), max(qz, 0.0))
    return outside + min(max(qx, qz), 0.0)


def top(b) -> float:
    """Top face height of a brush."""
    return b.position[1] + b.size[1] / 2
