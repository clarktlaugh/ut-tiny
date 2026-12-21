"""Mesh builders and modifier helpers that work in background Blender.

Builders return objects linked to a collection; the body of each is a bmesh.
Modifier helpers add a modifier and bake it right away through the depsgraph
(``apply_modifiers``), so no operator needs an editor context. Normals are left
clean: faces smooth, edges sharper than ``angle`` marked sharp (Blender 4.1+
derives the split normals from those flags).
"""

from __future__ import annotations

import math

import bmesh
import bpy
from mathutils import Matrix, Vector


def collection(name: str) -> bpy.types.Collection:
    """A collection linked to the scene, created on first use."""
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    return col


def from_bmesh(name: str, bm: bmesh.types.BMesh, col: bpy.types.Collection) -> bpy.types.Object:
    """An object with ``bm`` as its mesh (``bm`` is freed)."""
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.validate()
    obj = bpy.data.objects.new(name, me)
    col.objects.link(obj)
    return obj


def box(name, size, center, col, radius: float = 0.0, segments: int = 3) -> bpy.types.Object:
    """A box of full extents ``size`` at ``center``; ``radius`` > 0 bevels every edge."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    obj = from_bmesh(name, bm, col)
    if radius > 0:
        bevel(obj, radius, segments)
    return obj


def cylinder(name, radius, depth, center, col, segments: int = 32, axis: str = "Z",
             radius_top: float | None = None, caps: bool = True) -> bpy.types.Object:
    """A cylinder (or truncated cone with ``radius_top``) along ``axis`` through ``center``."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=segments,
                          radius1=radius, radius2=radius if radius_top is None else radius_top,
                          depth=depth)
    rot = {"Z": Matrix.Identity(4), "X": Matrix.Rotation(math.pi / 2, 4, "Y"),
           "Y": Matrix.Rotation(-math.pi / 2, 4, "X")}[axis]
    bmesh.ops.transform(bm, matrix=rot, verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    return from_bmesh(name, bm, col)


def rounded_rect(hx: float, hy: float, radius, segments: int = 6) -> list[Vector]:
    """Counter-clockwise outline of a rounded rectangle in the XY plane (z = 0).

    ``radius`` is one number or four, for the (+x+y, -x+y, -x-y, +x-y) corners; 0 keeps a corner sharp.
    """
    radii = (radius,) * 4 if isinstance(radius, (int, float)) else tuple(radius)
    pts = []
    corners = ((hx, hy, 0), (-hx, hy, math.pi / 2), (-hx, -hy, math.pi), (hx, -hy, -math.pi / 2))
    for (cx, cy, a0), r in zip(corners, radii):
        r = min(r, hx, hy)
        if r <= 0:
            pts.append(Vector((cx, cy, 0.0)))
            continue
        ox = cx - math.copysign(r, cx)
        oy = cy - math.copysign(r, cy)
        for i in range(segments + 1):
            a = a0 + (math.pi / 2) * i / segments
            pts.append(Vector((ox + r * math.cos(a), oy + r * math.sin(a), 0.0)))
    return pts


def plate(name, outline: list[Vector], z: float, col) -> bpy.types.Object:
    """A single flat n-gon face at height ``z`` from an XY outline (triangulated on export)."""
    return polygon(name, [(p.x, p.y, z) for p in outline], col)


def polygon(name, points, col) -> bpy.types.Object:
    """One planar n-gon face through 3D ``points`` (counter-clockwise seen from its front)."""
    bm = bmesh.new()
    bm.faces.new([bm.verts.new(p) for p in points])
    return from_bmesh(name, bm, col)


def loft(name, loops: list[list[Vector]], col, cap_start=False, cap_end=False, closed=True) -> bpy.types.Object:
    """Quads between consecutive loops of equal length (a tube), optional end caps for closed loops."""
    bm = bmesh.new()
    rings = [[bm.verts.new(p) for p in loop] for loop in loops]
    n = len(rings[0])
    span = n if closed else n - 1
    for a, b in zip(rings, rings[1:]):
        for i in range(span):
            bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
    if cap_start:
        bm.faces.new(list(reversed(rings[0])))
    if cap_end:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return from_bmesh(name, bm, col)


def sweep(name, path, profile, col, closed: bool = False, caps: bool = True,
          up=(0.0, 0.0, 1.0)) -> bpy.types.Object:
    """A 2D ``profile`` swept along a polyline ``path`` (rims, weavers, rails, strips).

    ``profile`` is a list of ``(s, t)`` points, counter-clockwise: ``s`` runs along the
    path's side vector (``tangent x up``, which points outward on a counter-clockwise
    path in the XY plane) and ``t`` along ``up``. Tangents are central differences, so
    corners are mitred: the side offset is stretched so both edges stay parallel to their
    segments, and a sharp rectangle path keeps sharp, exact corners. ``caps`` closes the
    ends of an open path.
    """
    pts = [Vector(p) for p in path]
    n = len(pts)
    upv = Vector(up).normalized()
    bm = bmesh.new()
    rings = []

    def seg_side(a, b):
        return (b - a).normalized().cross(upv).normalized()

    for i, p in enumerate(pts):
        prev = pts[i - 1] if (closed or i > 0) else None
        nxt = pts[(i + 1) % n] if (closed or i < n - 1) else None
        sides = [seg_side(a, b) for a, b in ((prev, p), (p, nxt)) if a is not None and b is not None]
        side = sum(sides, Vector()).normalized()
        miter = 1.0 / max(0.25, side.dot(sides[0]))
        t = (nxt if nxt is not None else p) - (prev if prev is not None else p)
        lift = side.cross(t.normalized()).normalized()
        rings.append([bm.verts.new(p + side * (s * miter) + lift * h) for s, h in profile])
    m = len(profile)
    for a, b in zip(rings, rings[1:] + (rings[:1] if closed else [])):
        for j in range(m):
            bm.faces.new((a[j], a[(j + 1) % m], b[(j + 1) % m], b[j]))
    if caps and not closed:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return from_bmesh(name, bm, col)


def tube(name, points: list, radius: float, col, sides: int = 8, resolution: int = 8,
         smooth: bool = True) -> bpy.types.Object:
    """A round tube along a smooth curve through ``points`` (hoses, cords)."""
    curve = bpy.data.curves.new(name + "_curve", "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = radius
    curve.bevel_resolution = max(0, sides // 4 - 1)
    curve.resolution_u = resolution
    curve.use_fill_caps = True
    spline = curve.splines.new("NURBS" if smooth else "POLY")
    spline.points.add(len(points) - 1)
    for p, pt in zip(spline.points, points):
        p.co = (pt[0], pt[1], pt[2], 1.0)
    spline.use_endpoint_u = True
    spline.order_u = min(4, len(points))
    tmp = bpy.data.objects.new(name + "_curve", curve)
    col.objects.link(tmp)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(depsgraph), depsgraph=depsgraph)
    bpy.data.objects.remove(tmp)
    bpy.data.curves.remove(curve)
    me.name = name
    obj = bpy.data.objects.new(name, me)
    col.objects.link(obj)
    shade_smooth(obj)
    return obj


def apply_modifiers(obj: bpy.types.Object) -> None:
    """Bake the modifier stack into the mesh (depsgraph evaluation, no operators)."""
    if not obj.modifiers:
        return
    depsgraph = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph), depsgraph=depsgraph)
    old = obj.data
    name = old.name
    old.name = name + "_pre"
    me.name = name
    obj.data = me
    obj.modifiers.clear()
    if old.users == 0:
        bpy.data.meshes.remove(old)


def bevel(obj, width: float, segments: int = 3, angle_deg: float = 30.0, clamp: bool = True) -> None:
    """Bevel edges sharper than ``angle_deg`` and bake it."""
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle_deg)
    mod.use_clamp_overlap = clamp
    mod.harden_normals = False
    apply_modifiers(obj)
    shade_smooth(obj)


def boolean(obj, cutter, operation: str = "DIFFERENCE", keep_cutter: bool = False) -> None:
    """Exact boolean of ``obj`` with ``cutter`` (DIFFERENCE, UNION or INTERSECT), baked."""
    mod = obj.modifiers.new("Boolean", "BOOLEAN")
    mod.operation = operation
    mod.solver = "EXACT"
    mod.object = cutter
    apply_modifiers(obj)
    if not keep_cutter:
        remove(cutter)


def solidify(obj, thickness: float, offset: float = -1.0, even: bool = True) -> None:
    """Give a surface thickness (negative ``offset`` grows inward along the normal)."""
    mod = obj.modifiers.new("Solidify", "SOLIDIFY")
    mod.thickness = thickness
    mod.offset = offset
    mod.use_even_offset = even
    apply_modifiers(obj)


def array(obj, count: int, offset) -> None:
    """``count`` copies spaced by the constant ``offset`` vector, merged into one mesh."""
    mod = obj.modifiers.new("Array", "ARRAY")
    mod.count = count
    mod.use_relative_offset = False
    mod.use_constant_offset = True
    mod.constant_offset_displace = Vector(offset)
    apply_modifiers(obj)


def inset(obj, predicate, thickness: float, depth: float = 0.0) -> list[int]:
    """Inset the faces whose center satisfies ``predicate(center, normal)``; negative ``depth`` sinks them.

    Match whole faces by their center: after a bevel, corner patches share the big face's normal.
    """
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    bm.faces.ensure_lookup_table()
    faces = [f for f in bm.faces if predicate(f.calc_center_median(), f.normal)]
    res = bmesh.ops.inset_region(bm, faces=faces, thickness=thickness, depth=depth,
                                 use_even_offset=True, use_boundary=True)
    inner = [f.index for f in faces]
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return inner


def shade_smooth(obj, angle_deg: float = 30.0) -> None:
    """Smooth faces; edges with a crease sharper than ``angle_deg`` stay sharp."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.normal_update()
    limit = math.radians(angle_deg)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2:
            e.smooth = e.calc_face_angle(0.0) <= limit
        else:
            e.smooth = False
    bm.to_mesh(me)
    bm.free()
    me.update()


def join(objs: list[bpy.types.Object], name: str) -> bpy.types.Object:
    """Merge objects (modifiers baked, materials kept by slot name) into the first one, renamed."""
    target = objs[0]
    bm = bmesh.new()
    slot_names: list[str] = []
    for o in objs:
        apply_modifiers(o)
        for m in o.data.materials:
            if m.name not in slot_names:
                slot_names.append(m.name)
    for o in objs:
        remap = [slot_names.index(m.name) for m in o.data.materials]
        tmp = o.data.copy()
        tmp.transform(o.matrix_world)
        before = len(bm.faces)
        bm.from_mesh(tmp)
        bm.faces.ensure_lookup_table()
        for f in bm.faces[before:]:
            f.material_index = remap[f.material_index] if remap else 0
        bpy.data.meshes.remove(tmp)
    me = bpy.data.meshes.new(name)
    for n in slot_names:  # slots before the faces: to_mesh clamps indices to the slot count
        me.materials.append(bpy.data.materials[n])
    bm.to_mesh(me)
    bm.free()
    for o in objs[1:]:
        remove(o)
    old = target.data
    target.data = me
    target.name = name
    target.matrix_world = Matrix.Identity(4)
    if old.users == 0:
        bpy.data.meshes.remove(old)
    me.validate()
    return target


def transform(obj, matrix: Matrix) -> None:
    """Bake a transform into the mesh data (object transform stays identity)."""
    obj.data.transform(matrix)
    obj.data.update()


def remove(obj) -> None:
    """Delete an object and its mesh if nothing else uses it."""
    me = obj.data
    bpy.data.objects.remove(obj)
    if me is not None and me.users == 0:
        bpy.data.meshes.remove(me)


def triangle_count(obj) -> int:
    """Triangles after triangulation of the current mesh."""
    me = obj.data
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def bounds(obj) -> tuple[Vector, Vector]:
    """Object-space axis-aligned bounds of the mesh vertices."""
    co = [v.co for v in obj.data.vertices]
    lo = Vector((min(p.x for p in co), min(p.y for p in co), min(p.z for p in co)))
    hi = Vector((max(p.x for p in co), max(p.y for p in co), max(p.z for p in co)))
    return lo, hi
