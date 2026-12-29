"""Shared builders for the kitchen batch-1 props (#223, P110): cabinet runs and plan prisms.

``Run`` models a cabinet face in its own frame: ``u`` along the run, ``y`` up, ``w`` out
of the face (``w = 0`` on the brush face), so the back run (faces +Z game) and the west
run (faces +X game) share one door-and-handle builder. ``prism`` extrudes a plan outline
(game ``(x, z)`` points) between two heights, for the L-shaped counter top, the toaster's
rounded body and the cutting board. Everything takes game meters and returns Blender
objects through ``props._place.Frame``.
"""

from __future__ import annotations

import bmesh
from mathutils import Vector

from lib import materials, mesh
from props._place import Frame

#: Bevel on walkable edges (real meters): under the 5 mm tolerance (docs/ART.md section 11).
EDGE = 0.003


def prism(F: Frame, name: str, outline, y0: float, y1: float, col, bevel: float = 0.0, segments: int = 2):
    """A solid between game heights ``y0`` and ``y1`` over the plan ``outline`` (game ``(x, z)``).

    The outline may wind either way; the faces are recalculated outward. ``bevel`` (real
    meters) rounds every edge sharper than 30°, so keep it at ``EDGE`` on a walkable top.
    """
    bm = bmesh.new()
    bottom = [bm.verts.new(F.p(x, y0, z)) for x, z in outline]
    top = [bm.verts.new(F.p(x, y1, z)) for x, z in outline]
    n = len(outline)
    bm.faces.new(bottom)
    bm.faces.new(top)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bottom[i], bottom[j], top[j], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = mesh.from_bmesh(name, bm, col)
    if bevel > 0:
        mesh.bevel(obj, bevel, segments)
    return obj


def rounded_outline(x0: float, z0: float, x1: float, z1: float, r: float, segments: int = 4):
    """Plan outline (game ``(x, z)``) of a rectangle with corner radius ``r``."""
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    pts = mesh.rounded_rect((x1 - x0) / 2, (z1 - z0) / 2, r, segments)
    return [(cx + p.x, cz + p.y) for p in pts]


class Run:
    """A cabinet face: ``axis`` ``"z"`` (the back run) or ``"x"`` (the west run) at game ``face``.

    ``out`` is +1 when the face looks toward +axis. ``u`` is game X on a ``"z"`` run and
    game Z on an ``"x"`` run; ``w`` is meters out of the face.
    """

    def __init__(self, F: Frame, axis: str, face: float, out: int = 1):
        self.F, self.axis, self.face, self.out = F, axis, face, out

    def g(self, u: float, y: float, w: float) -> tuple[float, float, float]:
        """Game point of run coordinates."""
        n = self.face + self.out * w
        return (u, y, n) if self.axis == "z" else (n, y, u)

    def normal(self) -> Vector:
        """The face normal in Blender axes (game +Z is Blender -Y)."""
        return Vector((0, -self.out, 0)) if self.axis == "z" else Vector((self.out, 0, 0))

    def box(self, name, u0, u1, y0, y1, w0, w1, col, radius: float = 0.0, segments: int = 2):
        return self.F.box(name, self.g(u0, y0, w0), self.g(u1, y1, w1), col, radius=radius, segments=segments)

    def front(self, obj, tol: float = 0.9):
        """Predicate for ``mesh.inset``: faces looking out of the run."""
        n0 = self.normal()
        return lambda c, n: n.dot(n0) > tol

    def door(self, name, u0, u1, y0, y1, col, thick: float = 0.72, rail: float = 2.4, material: str = "wood-cabinet",
             panel: bool = True):
        """A shaker door or drawer front from ``w = 0`` to ``thick``: a frame and a recessed centre panel."""
        d = self.box(name, u0, u1, y0, y1, 0.0, thick, col, radius=0.0015, segments=1)
        if panel and min(u1 - u0, y1 - y0) > 2.5 * rail:
            n0 = self.normal()
            mesh.inset(d, lambda c, n: n.dot(n0) > 0.9, self.F.len(rail), -self.F.len(0.16))
        materials.assign(d, material)
        return d

    def bar(self, name, u, y, length: float, col, vertical: bool = False, w0: float = 0.72, proud: float = 1.0,
            radius: float = 0.22):
        """A bar pull centred at ``(u, y)``: a rod ``proud`` meters out on two standoffs."""
        F = self.F
        half = length / 2
        ends = [(u, y - half), (u, y + half)] if vertical else [(u - half, y), (u + half, y)]
        rod_w = w0 + proud - radius
        a, b = (F.p(*self.g(eu, ey, rod_w)) for eu, ey in ends)
        rod = mesh.cylinder(name + "_rod", F.len(radius), (b - a).length + F.len(2 * radius), tuple((a + b) / 2), col,
                            segments=8, axis="Z" if vertical else ("X" if self.axis == "z" else "Y"))
        pieces = [rod]
        inset = 0.12 * length
        for i, (eu, ey) in enumerate(ends):
            if vertical:
                ey += inset if i == 0 else -inset
            else:
                eu += inset if i == 0 else -inset
            p0, p1 = F.p(*self.g(eu, ey, w0)), F.p(*self.g(eu, ey, rod_w))
            axis = "Y" if self.axis == "z" else "X"
            pieces.append(mesh.cylinder(f"{name}_s{i}", F.len(radius * 0.8), (p1 - p0).length, tuple((p0 + p1) / 2),
                                        col, segments=8, axis=axis))
        obj = mesh.join(pieces, name)
        materials.assign(obj, "metal-handle")
        return obj
