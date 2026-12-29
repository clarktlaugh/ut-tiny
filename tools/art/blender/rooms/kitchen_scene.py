"""Assemble the Kitchen scene and light it (issue #226, docs/ART.md "The room pattern").

From the MapDef JSON (``npm run art:mapdef``, kept fresh by ``run.sh``) and the committed GLBs
this script builds the whole room in one Blender scene, in real meters:

- the shell from ``public/maps/kitchen/room/shell.glb`` and every prop GLB under
  ``public/maps/kitchen/props/`` (P110, P111, P112), each placed at its sidecar's ``placement``
  and scaled back from game to real meters (``lib/glb-decode.ts`` first writes meshopt-free
  copies under ``.cache/glb-plain/kitchen/``);
- a prop whose GLB is missing (its packet has not merged) is stood in by its brush boxes, and
  so is every brush no prop covers, so the scene is always complete and never fails on a
  missing file; the jump pads sit on brushes props model (the flour bag, the sponge, the
  toaster's slot) or in the pot's steam, so they need no boxes of their own;
- the lights of ``MapDef.lights`` in real units (``lib/lighting.py``): the daylight as a 5500 K
  sun of ``SUN_LUX`` along the MapDef direction through the window over the sink, a daytime
  sky fill in the opening and a sky card behind the glass; the ceiling fixture as a 3000 K
  emitter of ``FIXTURE_LUMENS`` inside the shell's frosted dome (the dome is the emitter the
  room sees, so the light's radius is the two bulbs' spread, not a globe's); each 4000 K
  under-cabinet point as an **area strip** the length of the upper cabinet over it, at
  ``LED_LUMENS_PER_M``; the fridge's 6500 K interior lamp as a point of ``FRIDGE_LAMP_LUMENS``;
  the world near black; the grey box's ambient entry is not a light here;
- scene-only dressing for Cycles (``dress_for_cycles``): the bulb globes glow for the camera
  only, glass casts no shadow, every ``emissive-*`` slot (the dome, the LED diffusers, the hood
  lamps, the fridge lamp, the range clock) draws its glow for camera rays and is plain diffuse
  for bounce rays, so the Cycles lights alone carry the light; the dome is also 70 % transparent
  to shadow rays (the lampshade cheat of P104); the two scheduled burner coils (the stove
  sidecar's ``scheduled`` table) glow deep orange for the camera;
- the signature detail (P114, ``detail/``): the decals of ``public/maps/kitchen/decals/index.json``
  (``tools/art/decals/kitchen.ts``: grout stains, water marks, the dried juice, scorch rings,
  fridge fingerprints, the cereal and flour labels, the magnets' prints) projected onto the
  assembled parts, and the seeded, instanced scatter of ``detail/kitchen_scatter.py`` (crumbs,
  oat hoops, kibble, flour), exported as ``decals.glb``, ``scatter.glb`` and ``detail.json`` next
  to the index (``--no-detail`` skips it, ``--no-detail-export`` keeps it in the scene only);
- cameras for the six ``MapDef.cameras``, three documented extra views (``EXTRA_LOOKS``) and
  ``--look EYE:TARGET`` for one more.

Then it saves ``.cache/kitchen-scene.blend`` for the bake (P115), renders each camera to a
linear EXR, picks one exposure for the map (the stops that put the pooled median of the room
cameras at middle grey, unless ``--exposure`` is given), tonemaps the EXRs through three.js'
ACES filmic at that exposure to the JPEG reference stills under ``docs/art/kitchen/``, and
records lights, exposure, the sun's footprint and timings in ``.cache/kitchen-scene.json`` and
``docs/art/kitchen/README.md``.

    npm run art:scene -- kitchen                                   # everything, 128 spp
    npm run art:scene -- kitchen --no-stills                       # assemble and save only
    npm run art:scene -- kitchen --cameras sink --samples 16 --size 480x270
"""

import argparse
import json
import math
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True  # keep __pycache__ out of the repo
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

from lib import brushes, export, lighting, materials, mesh, prop, render, units  # noqa: E402

import detail  # noqa: E402
from detail import kitchen_scatter  # noqa: E402

ROOT = export.ROOT
MAP_DIR = Path("public/maps/kitchen")
PROPS_DIR = MAP_DIR / "props"
SHELL_GLB = MAP_DIR / "room" / "shell.glb"
STILLS_DIR = Path("docs/art/kitchen")
BLEND = Path(".cache/kitchen-scene.blend")
RECORD = Path(".cache/kitchen-scene.json")
PLAIN_DIR = Path(".cache/glb-plain/kitchen")
DECODER = Path("tools/art/blender/lib/glb-decode.ts")

#: Photometric choices (docs/ART.md section 13, Kitchen). A kitchen in the afternoon with the
#: lights on: the window over the sink is the key light and the design's material showcase,
#: so the sun is bright enough to print the counter and the sink in daylight with colour left
#: in the stone, and the fixture, the strips and the fridge lamp read as practicals under it.
#: A real afternoon sun through glass is 30 klx, five stops over anything the fixture lights;
#: at ``SUN_LUX`` the sun patch sits about three stops over the fixture's floor light, which
#: ACES rolls off without clipping the granite to white.
FIXTURE_LUMENS = 2000.0  # two 75 W-equivalent A15 LEDs in the frosted dome
FIXTURE_KELVIN_FALLBACK = 3000.0
#: The dome (kitchen_shell.FIXTURE) is the emitter: the light's radius covers the two globes
#: (45 mm apart) so the dome's shadows are soft, and the sphere stays inside the dome.
FIXTURE_RADIUS = 0.05
SUN_LUX = 800.0
SKY_FILL_LUX = 300.0  # at the window plane: an overcast-bright sky, not the dusk of the bedroom
SKY_KELVIN = 7500.0
SKY_CARD_RADIANCE = 4.0  # W/m²/sr, camera-only: a daytime window reads near white
LED_LUMENS_PER_M = 180.0  # a 4000 K under-cabinet strip (the MapDef gives its points)
LED_STRIP_WIDTH = 0.012
FRIDGE_LAMP_LUMENS = 250.0  # a 25 W-equivalent appliance bulb, 6500 K by the MapDef
FRIDGE_LAMP_RADIUS = 0.015
#: ``emissive-dome``'s transmission for shadow rays (``dress_for_cycles``): frosted glass passes
#: 70 % of the bulbs' direct light; camera and bounce rays see a lit diffuser.
DOME_SHADOW_TRANSMISSION = (0.72, 0.70, 0.66)
#: Camera-ray radiance (W/m²/sr) each emissive slot draws; none of them lights the room (the
#: Cycles lights do). The dome and the lamps clip to white at the map exposure, as lamps do.
EMISSIVE_RADIANCE = {"emissive-dome": 2.5, "emissive-led": 8.0, "emissive-hoodlight": 6.0,
                     "emissive-fridgelamp": 6.0, "emissive-clock": 0.5}
#: The scheduled burner coils' glow for the camera: a deep orange at ``COIL_RADIANCE``, so the
#: coil reads red-orange at the map exposure (a real coil at 1000 K is dull red and lights
#: nothing). Keyed on ``pass_index`` 1, which only the hot coils carry.
COIL_RGB = (1.0, 0.16, 0.012)
COIL_RADIANCE = 0.05

SHELL_MATERIALS = ("tile-floor", "tile-grout", "ceiling-drywall", "wall-paint", "glass-window", "wood-door",
                   "stone-sill")

#: Prop name -> (brush materials, filter), the selections the P110, P111 and P112 scripts make
#: (their issues name the props). P163 (#292) models the spoon, the cookbook and the broom in
#: one GLB, ``leaners``; the three single-name entries stay as brush stand-ins only while no GLB
#: in ``FOLDED_INTO`` is there.
PROPS = {
    "cabinets": (("stone-counter", "wood-cabinet", "tile-backsplash"), None),
    "sink": (("steel-sink", "steel-disposal", "steel-faucet", "foam-sponge", "steel-rack"), None),
    "counter_props": (("wood-board", "steel-knife", "wood-knifehandle", "porcelain-bowl", "food-orange",
                       "plastic-toaster", "paper-flourbag"), None),
    "stove": (("enamel-stove", "steel-burner", "steel-pot", "steel-lid", "steel-hood", "fabric-towel"), None),
    "fridge": (("steel-fridge", "plastic-fridgeliner", "steel-fridgedoor", "glass-shelf", "plastic-jug",
                "plastic-crisper", "plastic-eggtray", "food-egg", "plastic-magnet", "paper-notepad",
                "paper-drawing", "cardboard-cereal"), None),
    "table": (("wood-table", "wood-chair", "fabric-cushion", "plastic-booster"), None),
    "floor_props": (("paper-kibblebag", "steel-dogbowl", "food-kibble", "food-juice"), None),
    "leaners": (("wood-spoon", "paper-cookbook", "wood-broom"), None),
    "spoon": (("wood-spoon",), None),
    "cookbook": (("paper-cookbook",), None),
    "broom": (("wood-broom",), None),
}
#: Pseudo-props another prop's GLB may model: no stand-in once any of those GLBs exists.
FOLDED_INTO = {"spoon": ("leaners", "utensils"), "cookbook": ("leaners", "utensils"),
               "broom": ("leaners", "utensils")}
#: The exposure is metered on the room cameras; ``floor`` is a pawn-eye view across the tiles.
ROOM_CAMERAS = ("overview", "sink", "stove", "fridge", "table")
#: Views the six MapDef cameras do not give but the design's light list asks for (game meters,
#: ``EYE:TARGET``): rendered after the cameras in a full run and listed in the README as extras.
EXTRA_LOOKS = {
    "strips": "-38,46,-36:-66,50,-69",  # the under-cabinet strips on the backsplash west of the window
    "fridgeinside": "72,28,-64:46,16,-10",  # from the fresh-food room out through the open door
    "burners": "10,50,-60:36,37,-64",  # along the back row of the cooktop: both scheduled coils, the pot beyond
}


def _args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="run.sh rooms/kitchen_scene.py")
    p.add_argument("--map", default=None, help="map key or art directory (ignored: this script is the kitchen's)")
    p.add_argument("--mapdef", default=None, help="MapDef JSON (default .cache/kitchen.mapdef.json)")
    p.add_argument("--props", default=str(PROPS_DIR), help="prop GLB directory (repo-relative)")
    p.add_argument("--shell", default=str(SHELL_GLB), help="shell GLB (repo-relative)")
    p.add_argument("--blend", default=str(BLEND), help="where to save the .blend")
    p.add_argument("--stills", default=str(STILLS_DIR), help="reference stills directory")
    p.add_argument("--no-stills", action="store_true", help="assemble and save only")
    p.add_argument("--cameras", default=None, help="comma list of MapDef cameras or EXTRA_LOOKS names (default all)")
    p.add_argument("--samples", type=int, default=128)
    p.add_argument("--size", default="960x540")
    p.add_argument("--exposure", type=float, default=None, help="manifest exposure (linear gain) instead of auto")
    p.add_argument("--no-denoise", action="store_true")
    p.add_argument("--look", default=None, metavar="EYE:TARGET",
                   help="an extra camera `look` from game EYE to TARGET; write --look=-40,6,40:-70,12,30 (a leading minus)")
    p.add_argument("--look-name", default="look", help="name of the --look still (default look)")
    p.add_argument("--no-detail", action="store_true", help="skip the decals and scatter (P114)")
    p.add_argument("--no-detail-export", action="store_true",
                   help="place the detail in the scene but do not rewrite decals.glb / scatter.glb")
    return p.parse_args(argv)


def look_pose(spec: str) -> dict:
    """``x,y,z:x,y,z`` (game meters) to a MapDef pose, as ``lookAt`` in src/maps does it."""
    eye, target = (tuple(float(v) for v in part.split(",")) for part in spec.split(":"))
    dx, dy, dz = (target[i] - eye[i] for i in range(3))
    return {"position": {"x": eye[0], "y": eye[1], "z": eye[2]},
            "yaw": math.atan2(-dx, -dz), "pitch": math.atan2(dy, math.hypot(dx, dz))}


# ---------------------------------------------------------------------------
# GLB import
# ---------------------------------------------------------------------------


def decode_all(pairs: list[tuple[Path, Path]]) -> None:
    """Write meshopt-free copies for Blender; one node run for every stale file."""
    stale = [(src, dst) for src, dst in pairs if not dst.exists() or dst.stat().st_mtime < src.stat().st_mtime]
    if not stale:
        return
    for _, dst in stale:
        dst.parent.mkdir(parents=True, exist_ok=True)
    args = ["node", str(ROOT / DECODER)]
    for src, dst in stale:
        args += [str(src), str(dst)]
    res = subprocess.run(args, cwd=ROOT, capture_output=True, text=True)
    if res.returncode != 0:
        sys.stderr.write(res.stdout + res.stderr)
        raise RuntimeError("glb-decode.ts failed")


def import_glb(plain: Path, name: str, placement, col):
    """Import a plain GLB under an empty that scales it from game to real meters at ``placement``."""
    before_objs = set(bpy.data.objects)
    before_cols = set(bpy.data.collections)
    bpy.ops.import_scene.gltf(filepath=str(plain), import_shading="NORMALS")
    new_objs = [o for o in bpy.data.objects if o not in before_objs]
    new_cols = [c for c in bpy.data.collections if c not in before_cols]

    root = bpy.data.objects.new(f"prop:{name}", None)
    root.empty_display_size = 0.2
    col.objects.link(root)
    root.location = units.blender_from_game(placement)
    root.scale = (1.0 / units.SCALE,) * 3
    for o in new_objs:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        col.objects.link(o)
        if o.parent is None or o.parent not in new_objs:
            o.parent = root
        o.name = f"{name}:{o.name}"
        if o.type == "MESH":
            for slot in o.material_slots:
                if slot.material is None:
                    continue
                base = slot.material.name.split(".")[0]
                slot.material = materials.get(base)
    for c in new_cols:
        bpy.data.collections.remove(c)
    return root, [o for o in new_objs if o.type == "MESH"]


def purge_orphans() -> None:
    for block in (bpy.data.materials, bpy.data.meshes, bpy.data.images):
        for datum in list(block):
            if datum.users == 0:
                block.remove(datum)


# ---------------------------------------------------------------------------
# Scene
# ---------------------------------------------------------------------------


def assemble(args, mapdef) -> dict:
    """Shell, props or their stand-ins and uncovered brushes. Returns what was loaded."""
    report = {"loaded": [], "standins": [], "uncovered": 0}
    props_dir = ROOT / args.props
    shell_glb = ROOT / args.shell
    jobs = [("shell", shell_glb, SHELL_MATERIALS, None)]
    jobs += [(name, props_dir / f"{name}.glb", mats, where) for name, (mats, where) in PROPS.items()]

    present = [(n, g) for n, g, _, _ in jobs if g.exists()]
    plain_of = {n: ROOT / PLAIN_DIR / f"{n}.glb" for n, _ in present}
    decode_all([(g, plain_of[n]) for n, g in present])

    covered: set[int] = set()
    for name, glb, mats, where in jobs:
        group = [b for b in brushes.by_material(mapdef, *mats) if where is None or where(b)]
        covered.update(b.index for b in group)
        col = mesh.collection(f"prop {name}" if name != "shell" else "shell")
        if glb.exists():
            side_path = glb.with_suffix(".bounds.json")
            side = json.loads(side_path.read_text()) if side_path.exists() else {}
            pl = side.get("placement") or {"x": 0, "y": 0, "z": 0}
            _, meshes = import_glb(plain_of[name], name, (pl["x"], pl["y"], pl["z"]), col)
            report["loaded"].append({"prop": name, "meshes": len(meshes),
                                     "triangles": sum(mesh.triangle_count(m) for m in meshes)})
        else:
            folded = any((props_dir / f"{other}.glb").exists() for other in FOLDED_INTO.get(name, ()))
            if not group or folded:
                continue
            for b, obj in zip(group, brushes.greybox(group, col, (0.0, 0.0, 0.0), name_prefix=f"{name}:brush")):
                materials.assign(obj, b.material)
            report["standins"].append({"prop": name, "brushes": len(group)})
    rest = [b for b in brushes.all_brushes(mapdef) if b.index not in covered]
    if rest:
        col = mesh.collection("uncovered brushes")
        for b, obj in zip(rest, brushes.greybox(rest, col, (0.0, 0.0, 0.0), name_prefix="brush")):
            materials.assign(obj, b.material)
        report["uncovered"] = len(rest)
    purge_orphans()
    return report


# ---------------------------------------------------------------------------
# Cycles dressing (scene-only: every material keeps its MaterialId name)
# ---------------------------------------------------------------------------


def _clear(mat):
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    return nt


def camera_glow_nodes(mat, rgb, radiance: float, diffuse_rgb, shadow_transmission=None) -> None:
    """Rewire ``mat`` in place: camera rays see an emitter of ``radiance`` (plus the diffuse
    surface), every other ray sees plain diffuse ``diffuse_rgb`` so the slot lights nothing;
    with ``shadow_transmission`` shadow rays pass through it that much (a diffuser over a lamp)."""
    nt = _clear(mat)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    diffuse = nt.nodes.new("ShaderNodeBsdfDiffuse")
    diffuse.inputs["Color"].default_value = (*diffuse_rgb, 1.0)
    diffuse.inputs["Roughness"].default_value = 0.6
    emit = nt.nodes.new("ShaderNodeEmission")
    emit.inputs["Color"].default_value = (*rgb, 1.0)
    emit.inputs["Strength"].default_value = float(radiance)
    lit = nt.nodes.new("ShaderNodeAddShader")
    nt.links.new(diffuse.outputs["BSDF"], lit.inputs[0])
    nt.links.new(emit.outputs["Emission"], lit.inputs[1])
    light_path = nt.nodes.new("ShaderNodeLightPath")
    by_camera = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(light_path.outputs["Is Camera Ray"], by_camera.inputs["Fac"])
    nt.links.new(diffuse.outputs["BSDF"], by_camera.inputs[1])
    nt.links.new(lit.outputs["Shader"], by_camera.inputs[2])
    last = by_camera
    if shadow_transmission is not None:
        transparent = nt.nodes.new("ShaderNodeBsdfTransparent")
        transparent.inputs["Color"].default_value = (*shadow_transmission, 1.0)
        by_shadow = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(light_path.outputs["Is Shadow Ray"], by_shadow.inputs["Fac"])
        nt.links.new(by_camera.outputs["Shader"], by_shadow.inputs[1])
        nt.links.new(transparent.outputs["BSDF"], by_shadow.inputs[2])
        last = by_shadow
    nt.links.new(last.outputs["Shader"], out.inputs["Surface"])


def coil_glow_nodes(mat) -> None:
    """``steel-burner`` in place: the coils whose object ``pass_index`` is 1 (the scheduled
    burners) add a deep-orange camera-only glow to the brushed steel; the others stay steel."""
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    out = nt.nodes.get("Material Output")
    if bsdf is None or out is None:
        return
    info = nt.nodes.new("ShaderNodeObjectInfo")
    hot = nt.nodes.new("ShaderNodeMath")
    hot.operation = "GREATER_THAN"
    hot.inputs[1].default_value = 0.5
    nt.links.new(info.outputs["Object Index"], hot.inputs[0])
    light_path = nt.nodes.new("ShaderNodeLightPath")
    gate = nt.nodes.new("ShaderNodeMath")
    gate.operation = "MULTIPLY"
    nt.links.new(hot.outputs["Value"], gate.inputs[0])
    nt.links.new(light_path.outputs["Is Camera Ray"], gate.inputs[1])
    emit = nt.nodes.new("ShaderNodeEmission")
    emit.inputs["Color"].default_value = (*COIL_RGB, 1.0)
    emit.inputs["Strength"].default_value = COIL_RADIANCE
    glow = nt.nodes.new("ShaderNodeAddShader")
    nt.links.new(bsdf.outputs["BSDF"], glow.inputs[0])
    nt.links.new(emit.outputs["Emission"], glow.inputs[1])
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(gate.outputs["Value"], mix.inputs["Fac"])
    nt.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
    nt.links.new(glow.outputs["Shader"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])


def hot_coils(props_dir: Path) -> list[str]:
    """Object names of the scheduled burner coils, from the stove sidecar's ``scheduled`` table."""
    side = props_dir / "stove.bounds.json"
    if not side.exists():
        return []
    table = json.loads(side.read_text()).get("scheduled") or {}
    return [f"stove:{node}" for node in table]


def dress_for_cycles(args, fixture_kelvin: float) -> dict:
    """Scene-only tweaks; returns what was dressed."""
    glow = lighting.emission_material("bulb-glow", lighting.kelvin_rgb(fixture_kelvin), 60.0)
    dressed = {"glowBulbs": 0, "shadowlessGlass": 0, "emissive": [], "hotCoils": []}
    for o in bpy.data.objects:
        if o.type != "MESH":
            continue
        slots = materials.slot_names(o)
        if "glass-bulb" in slots:
            o.visible_shadow = False
            o.visible_diffuse = False
            o.visible_glossy = False
            o.visible_transmission = False
            for slot in o.material_slots:
                if slot.material and slot.material.name == "glass-bulb":
                    slot.material = glow
            dressed["glowBulbs"] += 1
        elif any(s.startswith("glass-") for s in slots):
            o.visible_shadow = False
            dressed["shadowlessGlass"] += 1
    for mat in bpy.data.materials:
        if not mat.name.startswith("emissive-"):
            continue
        rgb = materials.COLORS["emissive"]
        base = tuple(materials._srgb_to_linear(((rgb >> s) & 0xFF) / 255) for s in (16, 8, 0))
        radiance = EMISSIVE_RADIANCE.get(mat.name, 2.0)
        if mat.name == "emissive-dome":
            camera_glow_nodes(mat, lighting.kelvin_rgb(fixture_kelvin), radiance, (0.92, 0.92, 0.90),
                              shadow_transmission=DOME_SHADOW_TRANSMISSION)
            mat.use_backface_culling = False
        elif mat.name == "emissive-fridgelamp":
            camera_glow_nodes(mat, lighting.kelvin_rgb(6500.0), radiance, (0.9, 0.9, 0.9))
        elif mat.name == "emissive-led":
            camera_glow_nodes(mat, lighting.kelvin_rgb(4000.0), radiance, (0.9, 0.9, 0.88))
        elif mat.name == "emissive-hoodlight":
            camera_glow_nodes(mat, lighting.kelvin_rgb(2700.0), radiance, (0.9, 0.88, 0.84))
        else:
            camera_glow_nodes(mat, base, radiance, (0.2, 0.22, 0.26))
        dressed["emissive"].append({"id": mat.name, "radiance": radiance})
    coils = hot_coils(ROOT / args.props)
    burner = bpy.data.materials.get("steel-burner")
    if coils and burner is not None:
        for name in coils:
            o = bpy.data.objects.get(name)
            if o is not None:
                o.pass_index = 1
                dressed["hotCoils"].append(name)
        coil_glow_nodes(burner)
    return dressed


# ---------------------------------------------------------------------------
# Lights
# ---------------------------------------------------------------------------


def light_role(ld: dict) -> str:
    """Which practical a MapDef point light is: the ceiling fixture (at the ceiling), an
    under-cabinet LED strip (4000 K under the uppers) or the fridge's lamp (the coolest)."""
    pos = ld.get("position") or {}
    k = float(ld["temperatureK"])
    if float(pos.get("y", 0)) >= 90:
        return "fixture"
    if k >= 6000:
        return "fridge"
    return "led"


def window_opening(mapdef) -> dict:
    """The ``glass-window`` brush in Blender real meters: x and z extents and the wall's face y."""
    glass = brushes.by_material(mapdef, "glass-window")
    (x0, y0, z0), (x1, y1, z1) = brushes.local_bounds(glass, (0.0, 0.0, 0.0))
    return {"x0": x0, "x1": x1, "z0": z0, "z1": z1, "y": max(y0, y1)}


def strip_over(mapdef, pos_b: Vector) -> tuple[Vector, float, float]:
    """The under-cabinet strip for a MapDef LED point: centred under the upper cabinet brush
    that stands over the point, the brush's length along its run less 0.1 m, lying along it.
    Returns (centre, length, yaw) in Blender units; a point under no upper gets a 0.5 m strip."""
    best = None
    for b in brushes.by_material(mapdef, "wood-cabinet"):
        (x0, y0, z0), (x1, y1, z1) = brushes.local_bounds(b, (0.0, 0.0, 0.0))
        if z0 < pos_b.z:  # an upper cabinet stands above the light
            continue
        if x0 - 0.02 <= pos_b.x <= x1 + 0.02 and y0 - 0.02 <= pos_b.y <= y1 + 0.02:
            best = (x0, y0, x1, y1)
            break
    if best is None:
        return Vector(pos_b), 0.5, 0.0
    x0, y0, x1, y1 = best
    along_x = (x1 - x0) >= (y1 - y0)
    if along_x:
        return Vector(((x0 + x1) / 2, pos_b.y, pos_b.z)), max(0.2, (x1 - x0) - 0.1), 0.0
    return Vector((pos_b.x, (y0 + y1) / 2, pos_b.z)), max(0.2, (y1 - y0) - 0.1), math.pi / 2


def lights(mapdef) -> tuple[list[dict], float]:
    """The MapDef's fixtures as Cycles lights in real units, plus the window's sky."""
    col = mesh.collection("lights")
    out = []
    fixture_kelvin = FIXTURE_KELVIN_FALLBACK
    led_n = 0
    for ld in mapdef.get("lights", []):
        k = float(ld["temperatureK"])
        if ld["kind"] == "point":
            role = light_role(ld)
            pos = units.blender_from_game(ld["position"])
            if role == "fixture":
                fixture_kelvin = k
                obj = lighting.point_light("Dome", pos, k, FIXTURE_LUMENS, FIXTURE_RADIUS, col,
                                           cast_shadow=bool(ld.get("castShadow", True)))
                out.append({"name": obj.name, "kind": "point", "role": role, "kelvin": k, "lumens": FIXTURE_LUMENS,
                            "watts": round(obj.data.energy, 4), "radius": FIXTURE_RADIUS,
                            "position": [round(c, 4) for c in pos]})
            elif role == "fridge":
                obj = lighting.point_light("FridgeLamp", pos, k, FRIDGE_LAMP_LUMENS, FRIDGE_LAMP_RADIUS, col,
                                           cast_shadow=bool(ld.get("castShadow", True)))
                out.append({"name": obj.name, "kind": "point", "role": role, "kelvin": k, "lumens": FRIDGE_LAMP_LUMENS,
                            "watts": round(obj.data.energy, 4), "radius": FRIDGE_LAMP_RADIUS,
                            "position": [round(c, 4) for c in pos]})
            else:
                led_n += 1
                centre, length, yaw = strip_over(mapdef, pos)
                lumens = LED_LUMENS_PER_M * length
                area = length * LED_STRIP_WIDTH
                # ``area_light`` takes lux on its own face; a strip of L lumens over area A puts L/A lux there.
                obj = lighting.area_light(f"LedStrip{led_n}", centre, (0, 0, -1), (length, LED_STRIP_WIDTH), k,
                                          lumens / area, col)
                obj.rotation_euler = (0.0, 0.0, yaw)
                out.append({"name": obj.name, "kind": "strip", "role": role, "kelvin": k, "lumens": round(lumens, 1),
                            "watts": round(obj.data.energy, 4), "length": round(length, 3),
                            "position": [round(c, 4) for c in centre]})
        elif ld["kind"] == "directional":
            d = ld["direction"]
            dirb = Vector((d["x"], -d["z"], d["y"]))
            obj = lighting.sun_light("Daylight", dirb, k, SUN_LUX, col=col)
            out.append({"name": obj.name, "kind": "sun", "kelvin": k, "lux": SUN_LUX,
                        "strength": round(obj.data.energy, 4), "direction": [round(c, 4) for c in dirb],
                        "elevationDeg": round(math.degrees(math.asin(-dirb.normalized().z)), 1)})
        else:
            out.append({"kind": ld["kind"], "kelvin": k, "note": "grey-box only; the bake carries the indirect light"})
    # Daytime sky through the window over the sink: a fill from the window plane and a card
    # the glass shows. The window is clear (no blinds), so the card is what the sink camera sees.
    w = window_opening(mapdef)
    cx, cz = (w["x0"] + w["x1"]) / 2, (w["z0"] + w["z1"]) / 2
    size = (w["x1"] - w["x0"] - 0.09, w["z1"] - w["z0"] - 0.09)
    fill = lighting.area_light("SkyFill", (cx, w["y"] + 0.03, cz), (0, -1, -0.3), size, SKY_KELVIN, SKY_FILL_LUX, col)
    out.append({"name": fill.name, "kind": "area", "kelvin": SKY_KELVIN, "lux": SKY_FILL_LUX,
                "watts": round(fill.data.energy, 4), "size": [round(s, 3) for s in size]})
    card = mesh.box("SkyCard", (size[0] + 1.0, 0.002, size[1] + 1.0), (cx, w["y"] + 0.35, cz), col)
    card.data.materials.append(lighting.emission_material("sky-card", lighting.kelvin_rgb(SKY_KELVIN), SKY_CARD_RADIANCE))
    card.visible_diffuse = card.visible_glossy = card.visible_transmission = card.visible_shadow = False
    lighting.dark_world(bpy.context.scene)
    return out, fixture_kelvin


def sun_footprint(mapdef) -> dict:
    """Where the window's sun lands (game meters): the opening's corners projected along the
    MapDef direction onto the counter top (36 m, where the ray is still over the counter) or
    else the floor. The README records it: the layout decides what the daylight rakes."""
    ld = next((l for l in mapdef.get("lights", []) if l["kind"] == "directional"), None)
    if not ld:
        return {}
    d = Vector((ld["direction"]["x"], ld["direction"]["y"], ld["direction"]["z"])).normalized()
    glass = brushes.by_material(mapdef, "glass-window")
    lo, hi = brushes.group_bounds(glass)
    counter = [b.bounds() for b in brushes.by_material(mapdef, "stone-counter")]
    top_y = max((b[1][1] for b in counter), default=0.0)
    wall_z = hi[2]
    corners = [(x, y, wall_z) for x in (lo[0], hi[0]) for y in (lo[1], hi[1])]

    def hit(c, plane_y):
        t = (plane_y - c[1]) / d.y
        return (round(c[0] + d.x * t, 1), plane_y, round(c[2] + d.z * t, 1))

    def on_a_counter(p):
        return any(b[0][0] <= p[0] <= b[1][0] and b[0][2] <= p[2] <= b[1][2] and abs(b[1][1] - top_y) < 1e-6
                   for b in counter)

    on_counter, on_floor = [], []
    for c in corners:
        p = hit(c, top_y)
        if on_a_counter(p):
            on_counter.append(p)
        else:
            on_floor.append(hit(c, 0.0))
    return {"counterHits": on_counter, "floorHits": on_floor,
            "note": "corner rays only; the counter gets sun where a hit lies on its top"}


# ---------------------------------------------------------------------------
# Stills
# ---------------------------------------------------------------------------


def add_detail(args, mapdef) -> dict | None:
    """P114's decals and scatter into the scene, and (unless told not to) their GLBs."""
    if args.no_detail:
        return None
    made = detail.add(mapdef, map_dir="kitchen", layout=kitchen_scatter)
    if not args.no_detail_export:
        detail.export(made, map_dir="kitchen", map_name=mapdef.get("name", "kitchen"),
                      generator="rooms/kitchen_scene.py")
    return {"decals": len(made["decals"]), "seconds": made["seconds"],
            "scatter": {k: len(v["objects"]) for k, v in made["scatter"].items()}}


def readme(stills_dir: Path, record: dict) -> None:
    """A Prettier-shaped index of the stills for the reviewer and the renderer packet."""
    lines = [
        "# Kitchen reference stills (P113)",
        "",
        "Cycles, CPU, denoised, rendered by `npm run art:scene -- kitchen` from the six",
        "`KITCHEN.cameras` poses at 960 × 540, tonemapped through three.js' ACES filmic at the",
        f"map exposure **{record['exposure']}** (Blender {record['stops']:+.2f} stops, Standard view",
        "transform; `docs/ART.md` section 13, Kitchen). The look target for the art renderer and",
        "the art tour (P116). Props that have not merged are brush stand-ins (listed below).",
        "",
        "| Still | Camera | Samples | Seconds |",
        "| ----- | ------ | ------: | ------: |",
    ]
    for cam, info in record["stills"].items():
        extra = " (extra view)" if cam in EXTRA_LOOKS else ""
        lines.append(f"| ![{cam}]({cam}.jpg) | `{cam}`{extra} | {info['samples']} | {info['seconds']:.0f} |")
    lines += ["", "The three extra views are not `MapDef.cameras`: they frame what the design's light list",
              "asks for and the six cameras do not reach (the under-cabinet strips on the backsplash at",
              "counter height, the fresh-food room from inside the fridge, the two scheduled coils glowing",
              "behind the pot); `EXTRA_LOOKS` in the scene script."]
    lines += ["", "Lights (`lib/lighting.py` units):", ""]
    for ld in record["lights"]:
        if ld["kind"] == "point":
            lines.append(f"- `{ld['name']}`: point, {ld['kelvin']:.0f} K, {ld['lumens']:.0f} lm ({ld['watts']} W), emitter radius {ld['radius']} m")
        elif ld["kind"] == "strip":
            lines.append(f"- `{ld['name']}`: area strip {ld['length']} m, {ld['kelvin']:.0f} K, {ld['lumens']:.0f} lm ({ld['watts']} W)")
        elif ld["kind"] == "sun":
            lines.append(f"- `{ld['name']}`: sun, {ld['kelvin']:.0f} K, {ld['lux']:.0f} lx ({ld['strength']} W/m²), {ld['elevationDeg']}° up")
        elif ld["kind"] == "area":
            lines.append(f"- `{ld['name']}`: area, {ld['kelvin']:.0f} K, {ld['lux']:.0f} lx at the window ({ld['watts']} W)")
        else:
            lines.append(f"- `{ld['kind']}` {ld['kelvin']:.0f} K: {ld['note']}")
    fp = record.get("sunFootprint") or {}
    if fp:
        counter = ", ".join(f"({x}, {z})" for x, _, z in fp["counterHits"]) or "none"
        floor = ", ".join(f"({x}, {z})" for x, _, z in fp["floorHits"]) or "none"
        lines += ["", f"Sun footprint (game meters): the window's corner rays reach the counter top at (x, z) {counter};",
                  f"the floor at {floor}."]
    a = record["assembly"]
    loaded = ", ".join(f"`{p['prop']}`" for p in a["loaded"]) or "none"
    standins = ", ".join(f"`{p['prop']}`" for p in a["standins"]) or "none"
    lines += ["", f"Loaded GLBs: {loaded}. Brush stand-ins: {standins}. Uncovered brushes drawn as boxes:",
              f"{a['uncovered']}.", ""]
    path = stills_dir / "README.md"
    path.write_text("\n".join(lines))
    try:  # `npm run format:check` covers docs/: let Prettier settle the table padding.
        subprocess.run(["npx", "--no-install", "prettier", "--write", str(path)], cwd=ROOT, check=False,
                       capture_output=True, text=True, timeout=120)
    except (OSError, subprocess.TimeoutExpired):
        pass


def main() -> None:
    args = _args()
    t0 = time.time()
    prop.reset_scene()
    scene = bpy.context.scene
    mapdef = brushes.load_mapdef(args.mapdef, "kitchen")
    assembly = assemble(args, mapdef)
    light_list, fixture_kelvin = lights(mapdef)
    dressed = dress_for_cycles(args, fixture_kelvin)
    detail_record = add_detail(args, mapdef)
    cams = {c["name"]: render.camera_from_pose(c["pose"], name=f"cam:{c['name']}") for c in mapdef["cameras"]}
    for name, spec in EXTRA_LOOKS.items():
        cams[name] = render.camera_from_pose(look_pose(spec), name=f"cam:{name}")
    if args.look:
        cams[args.look_name] = render.camera_from_pose(look_pose(args.look), name=f"cam:{args.look_name}")
    lighting.configure_linear(scene, 0.0)
    scene.render.threads_mode = "AUTO"
    assembled = time.time() - t0
    blend = ROOT / args.blend
    blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=True)
    print(f"assembled in {assembled:.1f} s: {len(assembly['loaded'])} GLBs, {len(assembly['standins'])} stand-ins, "
          f"{assembly['uncovered']} uncovered brushes; saved {blend}")

    record = {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "assembly": assembly,
              "assembleSeconds": round(assembled, 1), "lights": light_list, "dressed": dressed,
              "sunFootprint": sun_footprint(mapdef), "detail": detail_record, "stills": {}}
    if args.no_stills:
        (ROOT / RECORD).write_text(json.dumps(record, indent=2) + "\n")
        return

    width, height = (int(v) for v in args.size.lower().split("x"))
    names = args.cameras.split(",") if args.cameras else list(cams)
    exr_dir = ROOT / ".cache" / "kitchen-stills"
    frames = {}
    for name in names:
        t1 = time.time()
        exr = lighting.render_linear(scene, cams[name], exr_dir / f"{name}.exr", width, height, args.samples,
                                     denoise=not args.no_denoise)
        frames[name] = lighting.load_linear(exr)
        record["stills"][name] = {"samples": args.samples, "seconds": round(time.time() - t1, 1),
                                  "size": [width, height]}
        print(f"rendered {name} in {record['stills'][name]['seconds']} s")

    if args.exposure is not None:
        stops = lighting.stops_for(args.exposure)
    else:
        metered = [frames[n] for n in ROOM_CAMERAS if n in frames] or list(frames.values())
        stops = lighting.auto_stops(metered)
    exposure = round(lighting.exposure_multiplier(stops), 4)
    record["stops"] = stops
    record["exposure"] = exposure
    stills_dir = ROOT / args.stills
    for name, rgb in frames.items():
        out = lighting.write_jpeg(lighting.aces_tonemap(rgb, exposure), stills_dir / f"{name}.jpg")
        record["stills"][name]["bytes"] = out.stat().st_size
        print(f"wrote {out} ({record['stills'][name]['bytes']} bytes)")
    record["totalSeconds"] = round(time.time() - t0, 1)
    (ROOT / RECORD).write_text(json.dumps(record, indent=2) + "\n")
    if not args.cameras:  # a full run documents itself
        readme(stills_dir, record)
    print(f"exposure {exposure} ({stops:+.2f} stops); total {record['totalSeconds']} s")


if __name__ == "__main__":
    main()
