"""Units, axes and origin conventions (docs/ART.md section 3).

Real meters in Blender (Z-up). Game meters are real x ``SCALE`` with +Y up:
the glTF exporter turns Blender ``(x, y, z)`` into ``(x, z, -y)``, so a prop
modelled facing Blender -Y faces the game's +Z (toward the front wall).

A prop's origin is the center of its footprint on the floor: ``z = 0`` is the
floor, ``x`` and ``y`` are centered. The scene assembly places the GLB at the
game-space ``placement`` the sidecar records.
"""

from __future__ import annotations

from mathutils import Vector

#: Game meters per real meter (``MapDef.scale``).
SCALE = 40.0


def game_from_blender(v, scale: float = SCALE) -> Vector:
    """Blender real-meter point (Z-up) to game meters (Y-up)."""
    return Vector((v[0] * scale, v[2] * scale, -v[1] * scale))


def blender_from_game(v, scale: float = SCALE) -> Vector:
    """Game-meter point (Y-up) to Blender real meters (Z-up). Accepts dicts with x/y/z."""
    if isinstance(v, dict):
        v = (v["x"], v["y"], v["z"])
    return Vector((v[0] / scale, -v[2] / scale, v[1] / scale))


def real(game_length: float, scale: float = SCALE) -> float:
    """A game length in real meters."""
    return game_length / scale


def game(real_length: float, scale: float = SCALE) -> float:
    """A real length in game meters."""
    return real_length * scale


def game_bounds(points, scale: float = SCALE, offset=None):
    """Axis-aligned game-space bounds of Blender points, plus an optional game-space offset.

    Returns ``{"min": {x, y, z}, "max": {x, y, z}}`` or ``None`` for no points.
    """
    lo = [float("inf")] * 3
    hi = [float("-inf")] * 3
    for p in points:
        g = game_from_blender(p, scale)
        for i in range(3):
            lo[i] = min(lo[i], g[i])
            hi[i] = max(hi[i], g[i])
    if lo[0] == float("inf"):
        return None
    off = (0.0, 0.0, 0.0) if offset is None else (offset[0], offset[1], offset[2])
    rnd = lambda a: round(a, 4)  # noqa: E731
    return {
        "min": {"x": rnd(lo[0] + off[0]), "y": rnd(lo[1] + off[1]), "z": rnd(lo[2] + off[2])},
        "max": {"x": rnd(hi[0] + off[0]), "y": rnd(hi[1] + off[1]), "z": rnd(hi[2] + off[2])},
    }
