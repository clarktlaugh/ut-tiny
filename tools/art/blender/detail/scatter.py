"""Seeded, instanced small props: lint, dust bunnies, socks, clothespins, detergent granules (P74).

No particle system: every position comes from ``random.Random(SEED)`` and a
downward ray into the assembled scene, so a re-run places the same instances
and each one sits on the surface it was meant for (a sample whose ray lands on
anything else, a foot, a prop, a basket, is dropped). Floor items keep clear of
spawns, pickups and jump pads, so nothing tiny hides a gameplay marker.

Each kind is one mesh shared by all its instances (linked duplicates under an
empty ``scatter:<kind>``), so the glTF exporter writes one
``EXT_mesh_gpu_instancing`` node per kind, which three.js draws as one
``InstancedMesh``: one draw call per kind. The whole scatter is capped at
``BUDGET`` instances. Instances share their mesh, so they cannot own lightmap
space: the scatter is lit by the probes like a dynamic object (the bake should
skip the ``detail scatter`` collection); the shared mesh still carries a
``Lightmap`` UV set so every exported mesh has ``TEXCOORD_1``.

Regions are in game meters (the MapDef's frame), the meshes in real meters.

This module is also the laundry room's layout. Another map passes its own (P105:
``detail/bedroom_scatter.py``) to ``plan`` and ``place``: any object with ``SEED``,
``BUDGET``, ``KINDS``, ``REGIONS``, and optionally ``MARKER_CLEARANCE``, ``STILL_COLORS``
and ``RAY_DISTANCE`` (real meters) in this module's shapes.
"""

from __future__ import annotations

import math
import random

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

from lib import materials, mesh, units, uv

SEED = 74
#: The issue's hard cap on instances, all kinds together.
BUDGET = 400
#: Floor items keep this far (game meters, horizontal) from spawns, pickups and jump pads.
MARKER_CLEARANCE = 4.0
#: Ray start heights (real meters): just under the machines' 1 cm foot gap for floor items.
FLOOR_RAY_Z = 0.004

# ---------------------------------------------------------------------------
# Meshes (real meters, origin at the footprint centre on the surface, Z up)
# ---------------------------------------------------------------------------


def _blob(name, col, subdiv, size, jitter, seed):
    """A jittered, flattened icosphere sitting on z = 0 (a hair embedded)."""
    rand = random.Random(seed)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    for v in bm.verts:
        f = 1.0 + jitter * (rand.random() * 2 - 1)
        v.co = Vector((v.co.x * size[0] * f, v.co.y * size[1] * f, v.co.z * size[2] * f))
    lo = min(v.co.z for v in bm.verts)
    for v in bm.verts:
        v.co.z = max(v.co.z - lo - 0.0002, -0.0002)
    obj = mesh.from_bmesh(name, bm, col)
    mesh.shade_smooth(obj, 80)
    return obj


#: Still colours for ids the family placeholder would paint mauve or blue (sRGB). The game's
#: material library needs matching ``MATERIAL_OVERRIDES`` tints (a follow-up outside these paths).
STILL_COLORS = {"fabric-lint": 0xBDBFC6, "fabric-dust": 0x9A958C, "plastic-granule": 0xA9D6E8}


def _still_color(material_id: str, colors: dict | None = None) -> None:
    hexv = (STILL_COLORS if colors is None else colors).get(material_id)
    mat = bpy.data.materials.get(material_id)
    if hexv is None or mat is None or not mat.use_nodes:
        return
    lin = [((((hexv >> s) & 0xFF) / 255) + 0.055) / 1.055 for s in (16, 8, 0)]
    mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*[c ** 2.4 for c in lin], 1.0)


def lint_mesh(col):
    obj = _blob("scatter-lint", col, 2, (0.004, 0.003, 0.0016), 0.35, 1)
    materials.assign(obj, "fabric-lint")
    return obj


def dust_mesh(col):
    # 6 mm tall at most (x 1.15 scale stays under the machines' 10 mm foot gap).
    obj = _blob("scatter-dust", col, 3, (0.016, 0.012, 0.0026), 0.4, 2)
    materials.assign(obj, "fabric-dust")
    return obj


def granule_mesh(col):
    obj = _blob("scatter-granule", col, 1, (0.0011, 0.0011, 0.0008), 0.3, 3)
    materials.assign(obj, "plastic-granule")
    return obj


def sock_mesh(col):
    """A dropped ankle sock: a flattened tube bent at the heel, about 21 cm long."""
    pts = [(-0.10, 0.0, 0.0), (-0.03, 0.002, 0.0), (0.02, 0.004, 0.0), (0.05, 0.02, 0.0),
           (0.07, 0.06, 0.0), (0.075, 0.095, 0.0)]
    obj = mesh.tube("scatter-sock", pts, 0.012, col, sides=8, resolution=4)
    me = obj.data
    lo = min(v.co.z for v in me.vertices)
    mesh.transform(obj, Matrix.Translation((0, -0.03, 0)) @ Matrix.Diagonal((1, 1, 0.33, 1))
                   @ Matrix.Translation((0, 0, -lo)))
    materials.assign(obj, "fabric-sock")
    return obj


def clothespin_mesh(col):
    """A spring clothespin lying on its side: two prongs and the coil, all one wood slot (one draw)."""
    t, w, length = 0.0045, 0.009, 0.072
    prongs = []
    for k in (0, 1):
        p = mesh.box(f"prong{k}", (length, w, t), (0, 0, t / 2 + k * (t + 0.0012)), col, radius=0.001, segments=1)
        # Tips open a little, as a dropped pin does.
        mesh.transform(p, Matrix.Translation((0.03, 0, 0)) @ Matrix.Rotation(math.radians(2.5 if k else -1.0), 4, "Y")
                       @ Matrix.Translation((-0.03, 0, 0)))
        prongs.append(p)
    coil = mesh.cylinder("coil", 0.0042, w + 0.002, (0.006, 0, t + 0.0006), col, segments=10, axis="Y")
    obj = mesh.join([*prongs, coil], "scatter-clothespin")
    lo = min(v.co.z for v in obj.data.vertices)
    mesh.transform(obj, Matrix.Translation((0, 0, -lo)))
    materials.assign(obj, "wood-clothespin")
    mesh.shade_smooth(obj, 40)
    return obj


#: kind -> mesh builder, scale range, whether it is a floor item (marker clearance applies).
KINDS = {
    "lint": (lint_mesh, (0.6, 1.4), True),
    "dust": (dust_mesh, (0.7, 1.15), True),
    "sock": (sock_mesh, (0.95, 1.05), True),
    "clothespin": (clothespin_mesh, (1.0, 1.0), True),
    "granule": (granule_mesh, (0.7, 1.4), False),
}

# ---------------------------------------------------------------------------
# Regions (game meters)
# ---------------------------------------------------------------------------

WALL_X, WALL_Z = 60.0, 50.0
BASEBOARD = 0.36  # proud of the wall (laundry_shell.BASEBOARD thick 9 mm)
DOOR = (9.5, 46.5)  # the door opening on the right wall (x 60), z range


def _rect(x0, x1, z0, z1):
    return lambda r: (r.uniform(x0, x1), r.uniform(z0, z1))


def _gauss(cx, cz, sx, sz, x0, x1, z0, z1):
    def f(r):
        return (min(x1, max(x0, r.gauss(cx, sx))), min(z1, max(z0, r.gauss(cz, sz))))
    return f


def _baseboard(corner_bias: float):
    """A point in front of the baseboard on any wall; ``corner_bias`` > 0 favours the corners."""
    def f(r):
        wall = r.choice(("left", "right", "back", "front"))
        half = WALL_Z if wall in ("left", "right") else WALL_X
        if corner_bias > 0:
            s = 1.0 - min(1.0, r.expovariate(corner_bias))
            t = (s if r.random() < 0.5 else -s) * half
        else:
            t = r.uniform(-half, half)
        d = BASEBOARD + r.uniform(0.1, 1.0)
        if wall == "left":
            return (-WALL_X + d, t)
        if wall == "right":
            if DOOR[0] - 1 < t < DOOR[1] + 1:
                return None
            return (WALL_X - d, t)
        if wall == "back":
            return (t, -WALL_Z + d)
        return (t, WALL_Z - d)
    return f


def _under_cabinet(x0, x1, z0, z1):
    """A point in a band around a machine's footprint: 1.2 m inside its edge to 1 m outside."""
    def f(r):
        side = r.choice(("front", "front", "left", "right"))
        if side == "front":
            return (r.uniform(x0, x1), r.uniform(z1 - 1.2, z1 + 1.0))
        x = r.uniform(x0 - 1.0, x0 + 1.2) if side == "left" else r.uniform(x1 - 1.2, x1 + 1.0)
        return (x, r.uniform(z0, z1))
    return f


#: (kind, count, sampler, ray start y (game), surfaces the ray must hit, min spacing (game m)).
REGIONS = [
    ("lint", 28, _rect(37, 59, -19.5, -9), FLOOR_RAY_Z * 40, ("shell:floor",), 0.6),
    ("lint", 14, _rect(37, 46, -24.5, -21), 34.8, ("dryer:top",), 0.4),
    ("lint", 40, _baseboard(0.0), FLOOR_RAY_Z * 40, ("shell:floor",), 0.8),
    ("lint", 18, _rect(-34, -20, -26, 12), FLOOR_RAY_Z * 40, ("shell:floor",), 0.8),
    ("dust", 12, _under_cabinet(8, 32, -44, -20), FLOOR_RAY_Z * 40, ("shell:floor",), 1.2),
    ("dust", 12, _under_cabinet(36, 60, -44, -20), FLOOR_RAY_Z * 40, ("shell:floor",), 1.2),
    ("dust", 26, _baseboard(3.0), FLOOR_RAY_Z * 40, ("shell:floor",), 1.4),
    ("dust", 10, _rect(-26, 30, 26, 47), FLOOR_RAY_Z * 40, ("shell:floor",), 1.6),
    ("sock", 1, _rect(-24, -20, 38, 42), FLOOR_RAY_Z * 40, ("shell:floor",), 6.0),
    ("sock", 1, _rect(-28, -25, -28, -25), FLOOR_RAY_Z * 40, ("shell:floor",), 6.0),
    ("sock", 1, _rect(33, 36, 20, 24), FLOOR_RAY_Z * 40, ("shell:floor",), 6.0),
    ("clothespin", 1, _rect(5, 7, -6, -4), FLOOR_RAY_Z * 40, ("shell:floor",), 3.0),
    ("clothespin", 1, _rect(-32, -30, 11, 13), FLOOR_RAY_Z * 40, ("shell:floor",), 3.0),
    ("granule", 160, _gauss(-19.4, -41.4, 2.6, 0.7, -27, -12, -42.9, -40.25), 72.8, ("shelf:shelf",), 0.12),
]


def _markers(mapdef) -> list[tuple[float, float, float]]:
    pts = [(s["position"]["x"], s["position"]["y"], s["position"]["z"]) for s in mapdef.get("spawns", [])]
    pts += [(p["position"]["x"], p["position"]["y"], p["position"]["z"]) for p in mapdef.get("pickups", [])]
    pts += [(j["position"]["x"], j["position"]["y"], j["position"]["z"]) for j in mapdef.get("jumpPads", [])]
    return pts


def _hit_ok(obj, allowed) -> bool:
    """The hit object is one of ``allowed``; an entry ending in ``*`` is a name prefix (``rug:*``)."""
    name = obj.name.split(".")[0] if obj else ""
    return any(name.startswith(a[:-1]) if a.endswith("*") else (name == a or name.startswith(a + "."))
               for a in allowed)


def _layout(layout):
    """The layout module or object (default: this module, the laundry room's)."""
    import sys
    return layout if layout is not None else sys.modules[__name__]


def plan(mapdef, layout=None) -> list[dict]:
    """Every instance as ``{kind, location (real), yaw, scale}``; raycasts only, nothing is added."""
    lay = _layout(layout)
    kinds_def = lay.KINDS
    clearance = getattr(lay, "MARKER_CLEARANCE", MARKER_CLEARANCE)
    reach = getattr(lay, "RAY_DISTANCE", 0.08)
    r = random.Random(lay.SEED)
    scene = bpy.context.scene
    depsgraph = bpy.context.evaluated_depsgraph_get()
    markers = _markers(mapdef)
    placed: list[dict] = []
    for kind, count, sampler, ray_y, allowed, spacing in lay.REGIONS:
        floor_item = kinds_def[kind][2]
        got, tries = 0, 0
        while got < count and tries < count * 60:
            tries += 1
            xz = sampler(r)
            if xz is None:
                continue
            gx, gz = xz
            if floor_item and any(math.hypot(gx - mx, gz - mz) < clearance and abs(my - ray_y) < 4
                                  for mx, my, mz in markers):
                continue
            if any(p["kind"] == kind and math.hypot(gx - p["game"][0], gz - p["game"][2]) < spacing for p in placed):
                continue
            origin = units.blender_from_game((gx, ray_y, gz))
            hit, loc, normal, _i, obj, _m = scene.ray_cast(depsgraph, origin, Vector((0, 0, -1)), distance=reach)
            if not hit or not _hit_ok(obj, allowed) or normal.z < 0.95:
                continue
            lo, hi = kinds_def[kind][1]
            placed.append({"kind": kind, "location": Vector(loc), "yaw": r.uniform(0, 2 * math.pi),
                           "scale": r.uniform(lo, hi), "game": tuple(units.game_from_blender(loc))})
            got += 1
        if got < count:
            print(f"scatter: {kind} placed {got}/{count} in its region after {tries} tries")
    if len(placed) > lay.BUDGET:
        raise RuntimeError(f"scatter: {len(placed)} instances over the {lay.BUDGET} budget")
    return placed


def place(mapdef, col=None, layout=None) -> dict:
    """Plan, then add the instances to the scene. Returns ``{kind: {mesh, objects, empty}}``."""
    lay = _layout(layout)
    col = col or mesh.collection("detail scatter")
    instances = plan(mapdef, lay)
    shadow_kinds = getattr(lay, "SHADOW_KINDS", ("sock", "clothespin"))
    kinds: dict[str, dict] = {}
    for kind, (builder, _scale, _floor) in lay.KINDS.items():
        items = [p for p in instances if p["kind"] == kind]
        if not items:
            continue
        template = builder(col)
        _still_color(template.data.materials[0].name, getattr(lay, "STILL_COLORS", STILL_COLORS))
        uv.ensure(template)
        root = bpy.data.objects.new(f"scatter:{kind}", None)
        root.empty_display_size = 0.02
        col.objects.link(root)
        objs = []
        for k, p in enumerate(items):
            obj = template if k == 0 else bpy.data.objects.new(f"scatter:{kind}:{k}", template.data)
            if k == 0:
                obj.name = f"scatter:{kind}:0"
            else:
                col.objects.link(obj)
            obj.parent = root
            obj.location = p["location"]
            obj.rotation_euler = Euler((0, 0, p["yaw"]))
            obj.scale = (p["scale"],) * 3
            obj.visible_shadow = kind in shadow_kinds  # specks cast nothing worth a shadow ray
            objs.append(obj)
        kinds[kind] = {"mesh": template.data, "objects": objs, "empty": root}
    total = sum(len(k["objects"]) for k in kinds.values())
    print("scatter: " + ", ".join(f"{k} {len(v['objects'])}" for k, v in kinds.items()) + f" ({total} instances)")
    return kinds
