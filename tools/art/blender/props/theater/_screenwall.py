"""Game numbers of the Home Theater's screen wall (``src/maps/home-theater.ts``, P117), shared by
``screen.py``, ``speakers.py`` and ``console.py`` (issue #233), and a cable builder.

Game meters, +Y up, the screen wall at z = -70; ``side`` is -1 (left) or +1 (right), the map is
symmetric about x = 0 along this wall. Keep these in step with the TypeScript constants; the
batch test (``tests/art/theater-props-2.test.ts``) reads the brushes themselves, so a drift
shows up there.
"""

from __future__ import annotations

import math

EDGE = 0.004  # walkable edges, real meters (docs/ART.md section 11, rule 1)
WALL_Z = -70.0
SIDES = (-1, 1)

BENCH = {"x0": -50.0, "x1": 50.0, "z0": WALL_Z, "z1": -52.0, "top": 18.0}
SUB = {"width": 18.0, "top": 18.0, "front": BENCH["z1"] - 0.5, "pad_z": -61.0}
TOWER = {"x0": 44.0, "x1": 54.0, "z0": -52.0, "z1": -38.0, "top": 56.0, "cloth": 0.3}
PANEL = {"x0": -39.0, "x1": 39.0, "y0": 28.0, "top": 64.0, "z0": WALL_Z, "z1": -65.0, "border": 2.0, "face": 0.5}
RECEIVER = {"x0": 26.0, "x1": 44.0, "z0": WALL_Z, "z1": -55.0, "top": 26.0}
DISPLAY = {"x0": 30.0, "x1": 40.0, "y0": 21.0, "y1": 22.5, "depth": 0.3}
VENTS = {"x0": 27.0, "x1": 43.0, "z0": WALL_Z, "z1": -63.0}
CABLE_BOX = {"x0": -44.0, "x1": -26.0, "z0": WALL_Z, "z1": -57.0, "top": 26.0}
CENTRE = {"x0": -12.0, "x1": 12.0, "z0": -64.0, "z1": -56.0, "top": 25.0}
CANDLE = {"x": -47.0, "z": -60.0, "r": 0.8, "h": 0.8}

CABLE_R = 0.8  # the 1.6 m (4 cm) sleeve
RUNG_COUNT = 5
COIL = {"top": 62.0, "cx": 43.8, "width": 7.6, "z": -67.5, "length": 3.2}
RUNG_LENGTH = (COIL["z"] + COIL["length"] / 2 - TOWER["z0"]) / -RUNG_COUNT
RUNGS = [
    {"top": TOWER["top"] + 1 + k, "cx": 46.0, "width": 1.6,
     "z": TOWER["z0"] - RUNG_LENGTH * (k + 0.5), "length": RUNG_LENGTH}
    for k in range(RUNG_COUNT)
]
LONG_LOOPS = [
    {"top": 46.0, "cx": 40.0, "width": 8.0, "z": -49.5, "length": 3.0},
    {"top": 36.0, "cx": 41.0, "width": 6.0, "z": -54.0, "length": 6.0},
]


def sub_x(side: int) -> tuple[float, float]:
    """The sub on ``side``: its x extent (flush against the bench's end)."""
    return (BENCH["x1"], BENCH["x1"] + SUB["width"]) if side > 0 else (-BENCH["x1"] - SUB["width"], -BENCH["x1"])


def sub_cx(side: int) -> float:
    return side * (BENCH["x1"] + SUB["width"] / 2)


def tower_x(side: int) -> tuple[float, float]:
    return (TOWER["x0"], TOWER["x1"]) if side > 0 else (-TOWER["x1"], -TOWER["x0"])


def mirror(side: int, x0: float, x1: float) -> tuple[float, float]:
    """A right-side x span on ``side``, low end first."""
    return (x0, x1) if side > 0 else (-x1, -x0)


class CablePath:
    """A polyline in game meters built from straight runs and smooth (Hermite) bends, with
    named index ranges so one continuous cable can be cut into named parts (the walkable runs
    and the connectors between them) that meet end to end."""

    def __init__(self, start):
        self.pts = [tuple(float(c) for c in start)]
        self.spans: list[tuple[str, int, int]] = []

    @property
    def end(self):
        return self.pts[-1]

    def _tangent(self):
        a, b = self.pts[-2], self.pts[-1]
        d = [b[i] - a[i] for i in range(3)]
        n = math.sqrt(sum(c * c for c in d)) or 1.0
        return [c / n for c in d]

    def line(self, name: str, to, step: float = 1.0):
        """A straight run from the current end to ``to``."""
        a = self.end
        n = max(1, math.ceil(math.dist(a, to) / step))
        i0 = len(self.pts) - 1
        for k in range(1, n + 1):
            t = k / n
            self.pts.append(tuple(a[i] + (to[i] - a[i]) * t for i in range(3)))
        self.spans.append((name, i0, len(self.pts) - 1))
        return self

    def bend(self, name: str, to, tangent, n: int = 10, start_tangent=None, scale: float = 1.0):
        """A Hermite bend from the current end (along its last direction, or ``start_tangent``)
        to ``to`` arriving along ``tangent``; tangent lengths are the chord times ``scale``."""
        a = self.end
        t0 = start_tangent or self._tangent()
        chord = math.dist(a, to) * scale
        m0 = [c * chord for c in _unit(t0)]
        m1 = [c * chord for c in _unit(tangent)]
        i0 = len(self.pts) - 1
        for k in range(1, n + 1):
            t = k / n
            h00, h10 = 2 * t**3 - 3 * t**2 + 1, t**3 - 2 * t**2 + t
            h01, h11 = -2 * t**3 + 3 * t**2, t**3 - t**2
            self.pts.append(tuple(h00 * a[i] + h10 * m0[i] + h01 * to[i] + h11 * m1[i] for i in range(3)))
        self.spans.append((name, i0, len(self.pts) - 1))
        return self

    def through(self, name: str, waypoints, n: int = 8):
        """A Catmull-Rom curve from the current end through ``waypoints`` (the last is the end)."""
        ctrl = [self.pts[-2] if len(self.pts) > 1 else self.end, self.end, *waypoints]
        ctrl.append(tuple(2 * ctrl[-1][i] - ctrl[-2][i] for i in range(3)))
        i0 = len(self.pts) - 1
        for j in range(1, len(ctrl) - 2):
            p0, p1, p2, p3 = ctrl[j - 1], ctrl[j], ctrl[j + 1], ctrl[j + 2]
            for k in range(1, n + 1):
                t = k / n
                self.pts.append(tuple(
                    0.5 * (2 * p1[i] + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t * t
                           + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t**3)
                    for i in range(3)))
        self.spans.append((name, i0, len(self.pts) - 1))
        return self

    def curve(self, name: str, fn, n: int):
        """Points ``fn(t)`` for t in (0, 1]; ``fn(0)`` should be the current end."""
        i0 = len(self.pts) - 1
        for k in range(1, n + 1):
            self.pts.append(tuple(float(c) for c in fn(k / n)))
        self.spans.append((name, i0, len(self.pts) - 1))
        return self

    def parts(self) -> dict[str, list[list[tuple]]]:
        """Name -> list of polylines (a name used for several spans gets several pieces)."""
        out: dict[str, list[list[tuple]]] = {}
        for name, i0, i1 in self.spans:
            out.setdefault(name, []).append(self.pts[i0:i1 + 1])
        return out


def _unit(v):
    n = math.sqrt(sum(c * c for c in v)) or 1.0
    return [c / n for c in v]


def lathe(name, F, col, axis: str, centre, profile, segments: int = 40, cap_start: bool = False,
          cap_end: bool = False):
    """A solid of revolution in game numbers. ``axis`` "y" turns ``profile`` (game ``(radius,
    y)`` points) about the vertical through ``centre`` (x, z); "z" turns ``(radius, z)`` points
    about the horizontal through ``centre`` (x, y), for drivers facing the room."""
    from lib import mesh

    loops = []
    for r, h in profile:
        ring = []
        for i in range(segments):
            a = 2 * math.pi * i / segments
            if axis == "y":
                ring.append(F.p(centre[0] + r * math.cos(a), h, centre[1] + r * math.sin(a)))
            else:
                ring.append(F.p(centre[0] + r * math.cos(a), centre[1] + r * math.sin(a), h))
        loops.append(ring)
    return mesh.loft(name, loops, col, cap_start=cap_start, cap_end=cap_end)


def face_away_from(obj, point, toward: bool = False) -> None:
    """Orient an open surface's normals away from (or ``toward``) a Blender ``point`` by its
    first face, so a well or a cone reads from the side it is seen from."""
    import bmesh
    from mathutils import Vector

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    f = bm.faces[len(bm.faces) // 2]
    out = (f.calc_center_median() - Vector(point)).dot(f.normal) > 0
    if out == toward:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
