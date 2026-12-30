"""Shared pieces of the bake scripts (issue #143, docs/ART.md "The bake pattern").

The three bake scripts (``lightmaps.py``, ``probes.py``, ``environment.py``) open the
assembled scene P69 saved (``.cache/<map>-scene.blend``), render with Cycles on the CPU and
write their results under ``.cache/bake/<map>/`` for the packer (``tools/art/pack/pack-bundle.ts``).
What they share lives here: the map lookup (the registry, ``lib/maps.py``), the quality presets, the argument parser, the
static-mesh selection, bake plumbing (target image, pass filters, pixels in and out of
numpy, the compositor denoiser), EXR output and the inside-geometry test.

Units: the scene is in real meters, Blender Z-up (``lib/units.py``); every number the packer
reads (probe bounds, exposure) is written in game meters, Y-up.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

from lib import maps, units, uv

ROOT = Path(__file__).resolve().parents[4]

#: Art directory -> the map exposure P69's pattern metered from the reference stills
#: (docs/ART.md section 13). The scene record only holds it after a full stills run, so the
#: bake carries the documented figure; an M6 room packet adds its map's row.
EXPOSURE = {
    "laundry": 19.03,
    "bedroom": 32.0,
    "kitchen": 38.0546,
    # P121: the middle-grey metering (+6.00 stops) opened down 1.5 stops for the dim room.
    "theater": 22.6274,
}

#: Art directory -> where the environment cubemap is captured, in game meters, when a room
#: author chose a point other than the room centre (docs/ART.md section 13). The kitchen's
#: metals are seen from between the sink and the table (P113's decision).
ENVIRONMENT_CENTER = {
    "kitchen": (-10.0, 48.0, -20.0),
}


def map_info(key_or_dir: str) -> dict:
    """What the chain needs to know about a registered map (``lib/maps.py``, P96)."""
    row = maps.resolve(key_or_dir)
    d = row["dir"]
    return {
        "dir": d,
        "name": row["key"],
        "mapdef": row["mapdef"],
        "scene": f".cache/{d}-scene.blend",
        "record": f".cache/{d}-scene.json",
        "exposure": EXPOSURE.get(d),
        "environment_center": ENVIRONMENT_CENTER.get(d),
    }

#: The quality knobs (docs/ART.md section 14). ``atlas`` is the lightmap edge in texels,
#: ``samples`` the Cycles samples per lightmap pass, ``probe_samples`` per probe sphere texel,
#: ``env_samples`` per environment face pixel, ``env_size`` the cubemap face edge.
QUALITY = {
    "preview": {"atlas": 1024, "samples": 64, "probe_samples": 64, "env_samples": 64, "env_size": 256},
    "production": {"atlas": 2048, "samples": 512, "probe_samples": 256, "env_samples": 384, "env_size": 256},
}

#: ``MapDef.lights`` kinds that can be a map's real-time shadow light (P160).
REALTIME_KINDS = ("point", "spot", "directional")
#: How close a Cycles light must sit to its MapDef light to be it: 1 cm for a point light,
#: and a direction within about 0.8 degrees for the sun.
LIGHT_MATCH_DISTANCE = 0.01
LIGHT_MATCH_COS = 0.9999
#: Camera-only emitters the assembly adds (``laundry_scene.dress_for_cycles``): never exported.
CAMERA_ONLY_MATERIALS = ("sky-card",)
#: P74's signature detail lives in these collections and ships in its own GLBs
#: (``decals.glb``, ``scatter.glb``, wired by P81): the bake drops it from the scene so
#: the atlas and ``scene.glb`` hold the static geometry alone and no offset decal quad
#: makes the face under it look enclosed.
DETAIL_COLLECTIONS = ("detail decals", "detail scatter", "export tmp")
#: The bulb globe wears this emission material in the scene; the GLB gets its real slot back.
GLOW_MATERIAL, GLOW_SLOT = "bulb-glow", "glass-bulb"
LIGHTMAP_UV = uv.LIGHTMAP


def parse_args(prog: str, add=None) -> argparse.Namespace:
    """``run.sh bake/<script>.py -- [map] [--quality q] [...]``; ``add(parser)`` adds extras."""
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog=f"run.sh bake/{prog}")
    p.add_argument("map", nargs="?", default="laundry",
                   type=lambda m: maps.resolve(m)["dir"], help="map key or art directory (default laundry)")
    p.add_argument("--quality", default="preview", choices=sorted(QUALITY))
    p.add_argument("--blend", default=None, help="assembled scene (default .cache/<map>-scene.blend)")
    p.add_argument("--out", default=None, help="bake directory (default .cache/bake/<map>)")
    p.add_argument("--samples", type=int, default=None, help="override the preset's Cycles samples")
    p.add_argument("--no-denoise", action="store_true")
    if add:
        add(p)
    args = p.parse_args(argv)
    args.preset = dict(QUALITY[args.quality])
    if args.samples:
        for k in ("samples", "probe_samples", "env_samples"):
            args.preset[k] = args.samples
    args.map_info = map_info(args.map)
    args.blend_path = ROOT / (args.blend or args.map_info["scene"])
    args.out_dir = ROOT / (args.out or f".cache/bake/{args.map}")
    args.out_dir.mkdir(parents=True, exist_ok=True)
    return args


def open_scene(args, movers_glb: Path | None = None) -> bpy.types.Scene:
    """Open the assembled ``.blend`` (fails loudly: the scene script makes it in seconds).

    The detail collections and the mover parts (``take_movers``) leave the scene; with
    ``movers_glb`` the movers are exported there first (the lightmap step does that)."""
    if not args.blend_path.exists():
        raise SystemExit(f"{args.blend_path} missing; run: tools/art/blender/run.sh rooms/{args.map}_scene.py --no-stills")
    bpy.ops.wm.open_mainfile(filepath=str(args.blend_path))
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.render.threads_mode = "AUTO"
    scene.render.use_persistent_data = True
    dropped = drop_detail()
    if dropped:
        print(f"dropped {dropped} detail objects (decals and scatter ship in their own GLBs)")
    movers = take_movers(args, movers_glb)
    if movers:
        print(f"took {movers['objects']} mover objects out of the bake ({movers['movers']} movers"
              f"{', exported to ' + movers['file'] if movers.get('file') else ''})")
    hot = clear_pass_index()
    if hot:
        print(f"cleared pass_index on {hot} objects (camera-only glows stay out of the bake)")
    return scene


def clear_pass_index() -> int:
    """Zero every object's ``pass_index``. The kitchen's scene keys the scheduled burner
    coils' camera-only glow on it (``rooms/kitchen_scene.py`` ``coil_glow_nodes``): those
    coils are on half the time in the game, so the bake (whose environment capture is a
    camera render) sees them as plain steel (P115)."""
    n = 0
    for obj in bpy.data.objects:
        if getattr(obj, "pass_index", 0):
            obj.pass_index = 0
            n += 1
    return n


def drop_detail() -> int:
    """Remove P74's decal and scatter objects (and their collections) from the open scene."""
    n = 0
    for name in DETAIL_COLLECTIONS:
        col = bpy.data.collections.get(name)
        if col is None:
            continue
        for o in list(col.all_objects):
            bpy.data.objects.remove(o, do_unlink=True)
            n += 1
        bpy.data.collections.remove(col)
    return n


def mover_parts(args) -> dict[str, dict]:
    """Scene object name -> ``{"index", "rest"}`` for every prop node a sidecar's ``movers``
    table names (P103's train: ``train:trainEngine`` is ``MapDef.movers[0]``, modelled at
    ``rest``, the mover brush's position, in game meters)."""
    out: dict[str, dict] = {}
    props = ROOT / "public" / "maps" / args.map / "props"
    for side in sorted(props.glob("*.bounds.json")) if props.exists() else []:
        table = json.loads(side.read_text()).get("movers") or {}
        prop = side.name[: -len(".bounds.json")]
        for node, row in table.items():
            out[f"{prop}:{node}"] = {"index": int(row["index"]), "rest": row["rest"]}
    return out


def take_movers(args, export: Path | None = None) -> dict | None:
    """Remove the mover parts (``mover_parts``) from the open scene: they move, so the atlas,
    the probes, the environment and ``scene.glb`` must not hold them where the props have
    them (all three cars at the loop's first corner). With ``export``, write them first as a
    GLB in game meters, Y-up, one node ``mover:<index>`` per mover in mover-local space (the
    rest position at the origin), for the renderer to hang on the mover's view (P106)."""
    parts = mover_parts(args)
    if not parts:
        if export is not None and export.exists():
            export.unlink()
        return None
    by_index: dict[int, list] = {}
    rest_of: dict[int, dict] = {}
    for o in bpy.data.objects:
        root = o
        while root is not None and root.name not in parts:
            root = root.parent
        if root is None or o.type != "MESH":
            continue
        row = parts[root.name]
        by_index.setdefault(row["index"], []).append(o)
        rest_of[row["index"]] = row["rest"]
    if not by_index:
        return None
    objs = [o for group in by_index.values() for o in group]
    report: dict = {"movers": len(by_index), "objects": len(objs)}
    if export is not None:
        report.update(_export_movers(by_index, rest_of, export))
    for o in objs:
        bpy.data.objects.remove(o, do_unlink=True)
    bpy.context.view_layer.update()
    return report


def _export_movers(by_index: dict, rest_of: dict, path: Path) -> dict:
    """One joined mesh per mover, its rest position at the origin, in game meters, Y-up."""
    made = []
    for index in sorted(by_index):
        rest = rest_of[index]
        offset = Vector(units.blender_from_game((rest["x"], rest["y"], rest["z"])))
        pieces = []
        for o in by_index[index]:
            me = o.data.copy()
            me.transform(o.matrix_world)
            if o.matrix_world.determinant() < 0:
                me.flip_normals()
            me.transform(Matrix.Translation(-offset))
            me.transform(Matrix.Scale(units.SCALE, 4))
            piece = bpy.data.objects.new(f"mover-piece:{index}", me)
            bpy.context.scene.collection.objects.link(piece)
            pieces.append(piece)
        select_only(pieces)
        bpy.context.view_layer.objects.active = pieces[0]
        if len(pieces) > 1:
            bpy.ops.object.join()
        car = bpy.context.view_layer.objects.active
        car.name = f"mover:{index}"
        made.append(car)
    select_only(made)
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True, export_apply=True,
        export_yup=True, export_texcoords=True, export_normals=True, export_materials="EXPORT",
        export_image_format="NONE", export_cameras=False, export_lights=False,
        export_animations=False, export_skins=False, export_morph=False, export_extras=False,
    )
    triangles = 0
    for car in made:
        triangles += sum(len(p.vertices) - 2 for p in car.data.polygons)
        me = car.data
        bpy.data.objects.remove(car, do_unlink=True)
        bpy.data.meshes.remove(me)
    return {"file": str(path.relative_to(ROOT)), "bytes": path.stat().st_size, "triangles": triangles}


def load_mapdef(args) -> dict:
    return json.loads((ROOT / args.map_info["mapdef"]).read_text())


def exposure_for(args) -> float:
    """The map exposure: P69's record when a full stills run wrote it, else the map table."""
    record = ROOT / args.map_info["record"]
    if record.exists():
        data = json.loads(record.read_text())
        if isinstance(data.get("exposure"), (int, float)) and data["exposure"] > 0:
            return float(data["exposure"])
    if args.map_info["exposure"] is None:
        raise SystemExit(f"no exposure for {args.map}: add it to bake/common.py EXPOSURE or run the stills")
    return float(args.map_info["exposure"])


# ---------------------------------------------------------------------------
# Scene queries
# ---------------------------------------------------------------------------


def material_names(obj) -> list[str]:
    return [s.material.name for s in obj.material_slots if s.material]


def static_meshes() -> list[bpy.types.Object]:
    """Every mesh the bundle ships: all of the assembly but the camera-only emitters."""
    out = []
    for o in bpy.data.objects:
        if o.type != "MESH" or o.hide_render:
            continue
        if any(m in CAMERA_ONLY_MATERIALS for m in material_names(o)):
            continue
        out.append(o)
    return sorted(out, key=lambda o: o.name)


def scene_lights() -> dict[str, bpy.types.Object]:
    return {o.name: o for o in bpy.data.objects if o.type == "LIGHT"}


def realtime_light_def(mapdef: dict) -> tuple[int, dict] | None:
    """The map's one real-time shadow light (docs/ART.md section 8, P160): the first
    ``castShadow`` entry of ``MapDef.lights`` of any kind, else the first point light (the
    renderer's fallback, ``MapView.realtimeLight``). Its index and ``LightDef``; None for a map
    without one."""
    lights = mapdef.get("lights", [])
    for i, ld in enumerate(lights):
        if ld.get("castShadow") and ld.get("kind") in REALTIME_KINDS:
            return i, ld
    for i, ld in enumerate(lights):
        if ld.get("kind") == "point":
            return i, ld
    return None


def _light_direction(obj) -> Vector:
    """Where a Cycles sun (or spot) shines, Blender axes: its local -Z."""
    return (obj.matrix_world.to_quaternion() @ Vector((0.0, 0.0, -1.0))).normalized()


def realtime_lights(mapdef: dict) -> list[bpy.types.Object]:
    """The Cycles light(s) standing for the map's real-time light, whose direct term the bake
    leaves to the renderer: the light at its MapDef position (a point or spot light, the
    laundry's ``Bulb``) or the sun along its MapDef direction (the bedroom's ``Daylight``).
    Matched by place, not by name, so every room script's naming works."""
    found = realtime_light_def(mapdef)
    if not found:
        return []
    _, ld = found
    out = []
    for obj in scene_lights().values():
        kind = obj.data.type
        if ld["kind"] == "directional":
            d = ld.get("direction") or {"x": 0.0, "y": -1.0, "z": 0.0}
            want = Vector((d["x"], -d["z"], d["y"])).normalized()
            if kind == "SUN" and _light_direction(obj).dot(want) >= LIGHT_MATCH_COS:
                out.append(obj)
        elif ld.get("position") and kind in ("POINT", "SPOT"):
            want = Vector(units.blender_from_game(ld["position"]))
            if (obj.matrix_world.translation - want).length <= LIGHT_MATCH_DISTANCE:
                out.append(obj)
    return sorted(out, key=lambda o: o.name)


def realtime_record(mapdef: dict, realtime: list) -> dict:
    """What a bake step records about the real-time light: the MapDef entry the rule picked
    and the Cycles light(s) it matched."""
    found = realtime_light_def(mapdef)
    if not found:
        return {"rule": "first castShadow MapDef light", "index": None, "lights": []}
    i, ld = found
    return {"rule": "first castShadow MapDef light", "index": i, "kind": ld["kind"],
            "castShadow": bool(ld.get("castShadow")), "lights": [o.name for o in realtime]}


#: Material-id prefixes of the brushes that make a room's shell: the laundry's
#: ``floor-concrete``, ``ceiling-drywall`` and ``wall-<side>``, the bedroom's
#: ``carpet-floor`` pieces and its four ``wall-paint`` slabs (P106), the kitchen's
#: 56 ``tile-floor`` tiles on their ``tile-grout`` bed (P115).
SHELL_PREFIXES = ("floor-", "carpet-floor", "tile-floor", "tile-grout", "ceiling-", "wall-")


def shell_slabs(mapdef: dict) -> list[dict]:
    """The floor, ceiling and wall slabs: unrotated shell-material brushes that are thin on
    one axis (under a quarter of the smaller of the other two). A map may split a slab into
    pieces (the bedroom's floor round its register)."""
    out = []
    for b in mapdef["brushes"]:
        if not str(b.get("material", "")).startswith(SHELL_PREFIXES) or b.get("yaw"):
            continue
        s = sorted((b["size"]["x"], b["size"]["y"], b["size"]["z"]))
        if s[0] < 0.25 * s[1]:
            out.append(b)
    return out


def room_interior(mapdef: dict):
    """Game-space box of the air inside the shell slabs (``shell_slabs``): on each axis, the
    inner faces of the slabs that are thin on it, those below the middle of the shell bounding
    the room from below and those above from above. Returns (min, max) tuples."""
    shells = shell_slabs(mapdef)
    boxes = []
    for b in shells:
        p = (b["position"]["x"], b["position"]["y"], b["position"]["z"])
        s = (b["size"]["x"], b["size"]["y"], b["size"]["z"])
        boxes.append((p, s, min(range(3), key=lambda i: s[i])))  # the thin axis of a slab
    lo = [-math.inf] * 3
    hi = [math.inf] * 3
    for axis in range(3):
        on = [(p, s) for p, s, a in boxes if a == axis]
        if not on:
            continue
        mid = (min(p[axis] for p, _ in on) + max(p[axis] for p, _ in on)) / 2
        for p, s in on:
            if p[axis] > mid:
                hi[axis] = min(hi[axis], p[axis] - s[axis] / 2)
            else:
                lo[axis] = max(lo[axis], p[axis] + s[axis] / 2)
    if not all(math.isfinite(v) for v in lo + hi):
        raise RuntimeError(f"expected a floor, a ceiling and four walls among {len(shells)} shell brushes")
    return tuple(lo), tuple(hi)


# ---------------------------------------------------------------------------
# Transforms and UVs
# ---------------------------------------------------------------------------


def bake_world_transforms(objs) -> None:
    """Write each object's world matrix into its mesh (real meters, no parents), so UV island
    areas, bakes and the export all see the same geometry. Shared meshes are split first."""
    for o in objs:
        if o.data.users > 1:
            o.data = o.data.copy()
    for o in objs:
        m = o.matrix_world.copy()
        o.data.transform(m)
        if m.determinant() < 0:
            o.data.flip_normals()
        o.parent = None
        o.matrix_world.identity()
    for o in list(bpy.data.objects):
        if o.type == "EMPTY" and not o.children:
            bpy.data.objects.remove(o)
    bpy.context.view_layer.update()


def ensure_lightmap_uv(obj) -> None:
    """The second UV set becomes ``Lightmap`` (glTF import names it ``UVMap.001``); an object
    without UVs (a brush stand-in) gets both sets from ``lib/uv``."""
    layers = obj.data.uv_layers
    if LIGHTMAP_UV in layers:
        pass
    elif len(layers) >= 2:
        layers[1].name = LIGHTMAP_UV
    elif len(layers) == 1 and layers[0].name != uv.UV0:
        layers[0].name = uv.UV0
    if not layers:
        uv.box_project(obj)
    if LIGHTMAP_UV not in layers:
        uv.lightmap_unwrap(obj)
    layers.active = layers[LIGHTMAP_UV]
    layers[LIGHTMAP_UV].active_render = True


def uv_areas(obj, layer_name: str) -> tuple[float, float]:
    """(world area in m², UV area) of a mesh whose transforms are baked in."""
    me = obj.data
    layer = me.uv_layers[layer_name]
    world = 0.0
    tex = 0.0
    uvs = layer.data
    for poly in me.polygons:
        world += poly.area
        loops = poly.loop_indices
        a = 0.0
        for i in range(1, len(loops) - 1):
            u0, u1, u2 = uvs[loops[0]].uv, uvs[loops[i]].uv, uvs[loops[i + 1]].uv
            a += abs((u1.x - u0.x) * (u2.y - u0.y) - (u2.x - u0.x) * (u1.y - u0.y)) / 2
        tex += a
    return world, tex


# ---------------------------------------------------------------------------
# Bake plumbing
# ---------------------------------------------------------------------------


def new_float_image(name: str, width: int, height: int) -> bpy.types.Image:
    img = bpy.data.images.get(name)
    if img is not None:
        bpy.data.images.remove(img)
    img = bpy.data.images.new(name, width, height, float_buffer=True, alpha=True)
    img.colorspace_settings.name = "Non-Color"
    img.generated_color = (0.0, 0.0, 0.0, 0.0)
    return img


def point_materials_at(objs, image: bpy.types.Image) -> list[bpy.types.Material]:
    """Give every material of ``objs`` an active, unlinked Image Texture node on ``image``: that
    node is where ``bpy.ops.object.bake`` writes."""
    mats = []
    for o in objs:
        for slot in o.material_slots:
            m = slot.material
            if m is None or m in mats:
                continue
            mats.append(m)
            m.use_nodes = True
            node = m.node_tree.nodes.get("BakeTarget") or m.node_tree.nodes.new("ShaderNodeTexImage")
            node.name = node.label = "BakeTarget"
            node.image = image
            m.node_tree.nodes.active = node
    return mats


def select_only(objs) -> None:
    vl = bpy.context.view_layer
    for o in vl.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    vl.objects.active = objs[0] if objs else None


def configure_cycles(scene, samples: int) -> None:
    """Bake settings: no adaptive sampling (bakes ignore it anyway), the light tree on, the
    same bounce and caustic choices as the reference stills."""
    scene.cycles.samples = int(samples)
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.cycles.use_light_tree = True
    scene.cycles.caustics_reflective = False
    scene.cycles.caustics_refractive = False
    scene.cycles.blur_glossy = 1.0
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 6
    scene.cycles.seed = 1
    scene.render.bake.target = "IMAGE_TEXTURES"
    scene.render.bake.use_clear = True
    scene.render.bake.use_selected_to_active = False


def bake_diffuse(scene, objs, image, pass_filter: set[str], uv_layer: str, margin_px: int) -> np.ndarray:
    """Bake the diffuse lighting (no color) of ``objs`` into ``image`` and return it as
    float32 ``(height, width, 4)``, alpha 1 where a texel was written."""
    select_only(objs)
    scene.render.bake.margin = int(margin_px)
    scene.render.bake.margin_type = "ADJACENT_FACES"
    bpy.ops.object.bake(type="DIFFUSE", pass_filter=set(pass_filter), uv_layer=uv_layer,
                        margin=int(margin_px), margin_type="ADJACENT_FACES", use_clear=True,
                        target="IMAGE_TEXTURES")
    return image_pixels(image)


def image_pixels(image) -> np.ndarray:
    w, h = image.size
    buf = np.empty(w * h * image.channels, dtype=np.float32)
    image.pixels.foreach_get(buf)
    return buf.reshape(h, w, image.channels)


def set_image_pixels(image, rgba: np.ndarray) -> None:
    image.pixels.foreach_set(np.ascontiguousarray(rgba, dtype=np.float32).ravel())
    image.update()


def dilate(rgba: np.ndarray, iterations: int = 64) -> np.ndarray:
    """Flood the unwritten texels (alpha 0) from their nearest written neighbours, so mipmaps
    and the denoiser never average chart edges with black. Whatever is still empty after
    ``iterations`` rings is filled with the mean of the written texels."""
    out = rgba.copy()
    filled = out[..., 3] > 0
    rgb = out[..., :3]
    if not filled.any():
        return out
    for _ in range(iterations):
        if filled.all():
            break
        acc = np.zeros_like(rgb)
        cnt = np.zeros(filled.shape, dtype=np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dx == 0 and dy == 0:
                    continue
                src = np.roll(np.roll(filled, dy, axis=0), dx, axis=1)
                srgb = np.roll(np.roll(rgb, dy, axis=0), dx, axis=1)
                acc += srgb * src[..., None]
                cnt += src
        ring = (~filled) & (cnt > 0)
        rgb[ring] = acc[ring] / cnt[ring][:, None]
        filled |= ring
    if not filled.all():
        rgb[~filled] = rgb[filled].mean(axis=0)
    out[..., 3] = 1.0
    return out


def denoise(rgba: np.ndarray, name: str = "denoise") -> np.ndarray:
    """OpenImageDenoise through a compositor-only scene (no view layer rendered)."""
    h, w = rgba.shape[:2]
    src = new_float_image(f"{name}-src", w, h)
    set_image_pixels(src, rgba)
    dn = bpy.data.scenes.get("Denoise") or bpy.data.scenes.new("Denoise")
    dn.use_nodes = True
    nt = dn.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    inp = nt.nodes.new("CompositorNodeImage")
    inp.image = src
    node = nt.nodes.new("CompositorNodeDenoise")
    node.use_hdr = True
    node.prefilter = "ACCURATE"
    comp = nt.nodes.new("CompositorNodeComposite")
    nt.links.new(inp.outputs["Image"], node.inputs["Image"])
    nt.links.new(node.outputs["Image"], comp.inputs["Image"])
    dn.render.resolution_x, dn.render.resolution_y = w, h
    dn.render.resolution_percentage = 100
    for vl in dn.view_layers:
        vl.use = False
    if dn.camera is None:
        cam = bpy.data.objects.new("denoise-cam", bpy.data.cameras.new("denoise-cam"))
        dn.collection.objects.link(cam)
        dn.camera = cam
    dn.view_settings.view_transform = "Standard"
    dn.view_settings.look = "None"
    out = ROOT / ".cache" / "bake" / f"{name}.exr"
    out.parent.mkdir(parents=True, exist_ok=True)
    img = dn.render.image_settings
    img.file_format = "OPEN_EXR"
    img.color_mode = "RGBA"
    img.color_depth = "32"
    img.exr_codec = "NONE"
    dn.render.filepath = str(out)
    bpy.ops.render.render(write_still=True, scene=dn.name)
    loaded = bpy.data.images.load(str(out), check_existing=False)
    loaded.colorspace_settings.name = "Non-Color"
    try:
        result = image_pixels(loaded)
    finally:
        bpy.data.images.remove(loaded)
        bpy.data.images.remove(src)
        out.unlink(missing_ok=True)
    result[..., 3] = rgba[..., 3]
    return result


def write_exr(path: Path, rgb: np.ndarray, half: bool = True) -> Path:
    """Linear RGB(A) float32 ``(height, width, 3|4)`` to an EXR (ZIP), row 0 at the bottom."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    h, w = rgb.shape[:2]
    img = new_float_image(f"exr:{path.name}", w, h)
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., : rgb.shape[2]] = rgb
    set_image_pixels(img, rgba)
    img.filepath_raw = str(path)
    img.file_format = "OPEN_EXR"
    scene = bpy.context.scene
    settings = scene.render.image_settings
    keep = (settings.file_format, settings.color_mode, settings.color_depth, settings.exr_codec)
    settings.file_format = "OPEN_EXR"
    settings.color_mode = "RGB"
    settings.color_depth = "16" if half else "32"
    settings.exr_codec = "ZIP"
    try:
        img.save_render(str(path), scene=scene)
    finally:
        settings.file_format, settings.color_mode, settings.color_depth, settings.exr_codec = keep
        bpy.data.images.remove(img)
    return path


def write_json(path: Path, data: dict) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n")


# ---------------------------------------------------------------------------
# Geometry queries
# ---------------------------------------------------------------------------

_DIRS = [Vector(v) for v in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))]


def inside_geometry(point: Vector, max_distance: float = 2.0) -> bool:
    """True when ``point`` (Blender meters) sits inside a closed mesh: a ray in any axis
    direction first hits a back face. The props are closed solids (``lib/materials``
    exports them single-sided), so one back face is proof enough."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    scene = bpy.context.scene
    for d in _DIRS:
        hit, _loc, normal, _idx, obj, _m = scene.ray_cast(depsgraph, point, d, distance=max_distance)
        if hit and obj is not None and obj.type == "MESH" and normal.dot(d) > 1e-6:
            return True
    return False


class Timer:
    def __init__(self):
        self.t0 = time.time()
        self.marks: dict[str, float] = {}
        self.last = self.t0

    def mark(self, name: str) -> float:
        now = time.time()
        self.marks[name] = round(now - self.last, 1)
        self.last = now
        return self.marks[name]

    def total(self) -> float:
        return round(time.time() - self.t0, 1)
