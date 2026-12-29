"""Assemble the Kid's Bedroom scene and light it (issue #217, docs/ART.md "The room pattern").

From the MapDef JSON (``npm run art:mapdef``, kept fresh by ``run.sh``) and the committed GLBs
this script builds the whole room in one Blender scene, in real meters:

- the shell from ``public/maps/bedroom/room/shell.glb`` and every prop GLB under
  ``public/maps/bedroom/props/`` (P102, P103), each placed at its sidecar's ``placement`` and
  scaled back from game to real meters (``lib/glb-decode.ts`` first writes meshopt-free copies
  under ``.cache/glb-plain/bedroom/``);
- a prop whose GLB is missing (its packet has not merged) is stood in by its brush boxes, and
  so is every brush no prop covers, the two jump pads and the three train cars at their
  ``phase`` along the loop, so the scene is always complete and never fails on a missing file;
- the lights of ``MapDef.lights`` in real units (``lib/lighting.py``): the ceiling fixture as a
  2700 K bulb of ``FIXTURE_LUMENS`` inside the shell's paper drum (the drum is the emitter the
  room sees, so the light's radius is the drum's, not the globe's), the late sun as a 5500 K sun
  of ``SUN_LUX`` along the MapDef direction through the window and its blinds, the night-light
  as a 2200 K ``NIGHT_LIGHT_LUMENS`` point at the MapDef position, the laptop screen as a 6500 K
  point of ``LAPTOP_LUMENS``, a dusk-sky fill (an area light in the window) and a sky card
  behind the glass, the world near black; the grey box's ambient entry is not a light here;
- cameras for the six ``MapDef.cameras`` (``--look EYE:TARGET`` adds one more);
- the signature detail (P105, ``detail/``): the decals of ``public/maps/bedroom/decals/index.json``
  (``tools/art/decals/bedroom.ts``: crayon drawings, stickers, chest wear, book spines, the
  train's livery) projected onto the props, and the seeded, instanced scatter of
  ``detail/bedroom_scatter.py`` (dust bunnies, fluff, crumbs, bricks, crayons), exported as
  ``decals.glb``, ``scatter.glb`` and ``detail.json`` next to the index (``--no-detail`` skips
  it, ``--no-detail-export`` keeps it in the scene only).

Then it saves ``.cache/bedroom-scene.blend`` for the bake (P106), renders each camera to a
linear EXR, picks one exposure for the map (the stops that put the pooled median of the room
cameras at middle grey, unless ``--exposure`` is given), tonemaps the EXRs through three.js'
ACES filmic at that exposure to the JPEG reference stills under ``docs/art/bedroom/``, and
records lights, exposure, the sun's footprint and timings in ``.cache/bedroom-scene.json`` and
``docs/art/bedroom/README.md``.

    npm run art:scene -- bedroom                                   # everything, 128 spp
    npm run art:scene -- bedroom --no-stills                       # assemble and save only
    npm run art:scene -- bedroom --cameras bed --samples 16 --size 480x270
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
from detail import bedroom_scatter  # noqa: E402

ROOT = export.ROOT
MAP_DIR = Path("public/maps/bedroom")
PROPS_DIR = MAP_DIR / "props"
SHELL_GLB = MAP_DIR / "room" / "shell.glb"
STILLS_DIR = Path("docs/art/bedroom")
BLEND = Path(".cache/bedroom-scene.blend")
RECORD = Path(".cache/bedroom-scene.json")
PLAIN_DIR = Path(".cache/glb-plain/bedroom")
DECODER = Path("tools/art/blender/lib/glb-decode.ts")

#: Photometric choices (docs/ART.md section 13, Kid's Bedroom). A kid's room at dusk with the
#: light on: the ceiling fixture is a 75 W-equivalent A19 in a paper drum (the drum eats about
#: a stop, so the room sits where a 60 W bare bulb would put it); the sun is late and low in
#: the sky but the MapDef fixes its elevation at 37.7 degrees, so its illuminance is set, not
#: measured: about two stops over the fixture's floor light, so the blind bars print bright with
#: colour left in them instead of clipping to white (a real afternoon sun would be seven stops
#: over the fixture and nothing else in the frame would read).
FIXTURE_LUMENS = 1100.0
FIXTURE_KELVIN_FALLBACK = 2700.0
#: The paper drum (bedroom_shell.FIXTURE) is the emitter: the light's radius is a little under
#: the drum's so the whole sphere stays inside the shade (soft shadows, like a real shade).
FIXTURE_RADIUS = 0.10
SUN_LUX = 700.0
SKY_FILL_LUX = 120.0  # at the window plane
SKY_KELVIN = 8000.0  # a clear sky at dusk
SKY_CARD_RADIANCE = 1.2  # W/m²/sr, camera-only: what the glass shows between the slats
NIGHT_LIGHT_LUMENS = 20.0  # a 1.5 W plug-in LED night-light, bright enough to pool in a lit room
NIGHT_LIGHT_RADIUS = 0.012
LAPTOP_LUMENS = 40.0  # a 13-inch screen at full brightness
LAPTOP_RADIUS = 0.030
#: ``paper-shade``'s transmission for shadow rays (``dress_for_cycles``): 60 % of the bulb's
#: direct light passes the paper, warmed; camera and bounce rays see diffuse paper lit from
#: both sides. A path-traced translucent drum needs thousands of samples to converge.
SHADE_SHADOW_TRANSMISSION = (0.62, 0.55, 0.45)
#: The shell's window opening (bedroom_shell reads it from the ``glass-window`` brush; kept here
#: for the sky fill and the sun footprint), real meters, Blender axes (+Y = back wall).
WINDOW = {"x0": -0.35, "x1": 0.65, "z0": 0.9, "z1": 1.9}

SHELL_MATERIALS = ("carpet-floor", "metal-duct", "ceiling-drywall", "wall-paint", "glass-window", "wood-door",
                   "metal-register")


def _shelf_book(b):
    # Mirrors props/bedroom/bookshelf.py: the books on and in the shelf; the picture book on the
    # floor in front of it (z > -48 game) is its own stand-in.
    return b.bounds()[1][2] <= -48 + 1e-6


def _shelf_block(b):
    # The toy block on bookshelf level 1 (x 42..49 game); the spilled blocks by the chest are x < 10.
    return b.position[0] > 20


def _chest_block(b):
    return not _shelf_block(b)


#: Prop name -> (brush materials, filter), the selections the P102 and P103 scripts make (their
#: issues name the props; a brush a prop script leaves out shows up as an uncovered box). The
#: last five have no prop packet yet: they stay brush stand-ins until a script of that name lands,
#: or until the prop in ``FOLDED_INTO`` that models them is there.
PROPS = {
    "bed": (("fabric-mattress", "wood-bedleg", "wood-headboard", "fabric-duvet", "fabric-pillow"), None),
    "toy_chest": (("wood-chest", "wood-tray", "wood-block", "plastic-block"), _chest_block),
    "bookshelf": (("laminate-shelf", "paper-book", "plastic-block", "metal-trophy"),
                  lambda b: (b.material != "paper-book" or _shelf_book(b)) and (b.material != "plastic-block" or _shelf_block(b))),
    "desk": (("laminate-desk", "plastic-laptop", "emissive-screen", "plastic-cup", "metal-lampbase", "metal-lamp"), None),
    "chair": (("plastic-chairbase", "metal-column", "fabric-seat", "plastic-chair"), None),
    "train": (("wood-track",), None),
    "pads": (("foam-block",), None),
    "night_light": (("emissive-nightlight",), None),
    "dust_bunnies": (("fabric-dustbunny",), None),
    "rug": (("carpet-rug",), None),
    "moving_box": (("cardboard-box",), None),
    "backpack": (("fabric-backpack",), None),
    "floor_book": (("paper-book",), lambda b: not _shelf_book(b)),
}
#: Pseudo-props another prop's GLB models (P102: the bed carries the dust bunnies, the bookshelf
#: the book on the floor; P103: the desk the moving box, the chair the backpack): no stand-in
#: once that GLB exists.
FOLDED_INTO = {"dust_bunnies": "bed", "floor_book": "bookshelf", "moving_box": "desk", "backpack": "chair"}
#: Stand-in materials for the two ``jumpPads`` (no brush, no material): the foam block pile
#: by the desk and the whoopee cushion by the bed, in MapDef order (pads.py replaces both).
PAD_MATERIALS = ("foam-block", "rubber-cushion")
#: The exposure is metered on the room cameras; ``train`` is a floor-level close view.
ROOM_CAMERAS = ("overview", "bed", "chest", "bookshelf", "desk")
#: Views the six MapDef cameras do not give but the design's light list asks for (game meters,
#: ``EYE:TARGET``): rendered after the cameras in a full run and listed in the README as extras.
EXTRA_LOOKS = {
    "nightlight": "-56,26,54:-70,11,30",  # the warm pool at the socket, over the duvet ramp
    "underbed": "-24,5,24:-64,2,-50",  # the crawl space toward the Super Shield corner
    "bars": "-12,28,36:-40,10,-8",  # the blind bars raking the duvet and the carpet by the bed (P160)
}


def _args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="run.sh rooms/bedroom_scene.py")
    p.add_argument("--map", default=None, help="map key or art directory (ignored: this script is the bedroom's)")
    p.add_argument("--mapdef", default=None, help="MapDef JSON (default .cache/kids-bedroom.mapdef.json)")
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
    p.add_argument("--no-detail", action="store_true", help="skip the decals and scatter (P105)")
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


def mover_rest_brush(mover: dict, index: int) -> brushes.Brush:
    """A mover's brush at its tick-0 pose: ``phase`` of the way along its loop (as ``MoverSystem``
    places it), so the stand-in cars are spread round the track like the sim's."""
    b = mover["brush"]
    motion = mover["motion"]
    pos = tuple(float(b["position"][k]) for k in "xyz")
    if motion.get("kind") == "path" and motion.get("waypoints"):
        pts = [tuple(float(w[k]) for k in "xyz") for w in motion["waypoints"]]
        if motion.get("mode", "loop") == "loop":
            pts = pts + [pts[0]]
        seg = [math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1)]
        total = sum(seg)
        d = (float(mover.get("phase", 0.0)) % 1.0) * total
        for i, length in enumerate(seg):
            if d <= length or i == len(seg) - 1:
                t = d / length if length else 0.0
                pos = tuple(pts[i][k] + (pts[i + 1][k] - pts[i][k]) * t for k in range(3))
                break
            d -= length
    return brushes.Brush(1000 + index, b["shape"], b["material"], pos, tuple(float(b["size"][k]) for k in "xyz"),
                         float(b.get("yaw") or 0.0))


def assemble(args, mapdef) -> dict:
    """Shell, props or their stand-ins, uncovered brushes, pads and movers. Returns what was loaded."""
    report = {"loaded": [], "standins": [], "uncovered": 0, "pads": 0, "movers": 0}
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
            if not group or (props_dir / f"{FOLDED_INTO.get(name, name)}.glb").exists():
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

    # Jump pads and movers are not brushes: boxes of their own unless a prop GLB stood in for them.
    if not (props_dir / "pads.glb").exists() and mapdef.get("jumpPads"):
        col = mesh.collection("prop pads")
        pads = [brushes.Brush(2000 + i, "box", PAD_MATERIALS[min(i, len(PAD_MATERIALS) - 1)],
                              tuple(float(p["position"][k]) for k in "xyz"), tuple(float(p["size"][k]) for k in "xyz"))
                for i, p in enumerate(mapdef["jumpPads"])]
        for b, obj in zip(pads, brushes.greybox(pads, col, (0.0, 0.0, 0.0), name_prefix="pad:brush")):
            materials.assign(obj, b.material)
        report["pads"] = len(pads)
    if not (props_dir / "train.glb").exists() and mapdef.get("movers"):
        col = mesh.collection("prop train")
        cars = [mover_rest_brush(m, i) for i, m in enumerate(mapdef["movers"])]
        for b, obj in zip(cars, brushes.greybox(cars, col, (0.0, 0.0, 0.0), name_prefix="mover:brush")):
            materials.assign(obj, b.material)
        report["movers"] = len(cars)
    purge_orphans()
    return report


def dress_for_cycles() -> None:
    """Scene-only tweaks: the bulb globe glows for the camera only, glass casts no shadow, the
    paper shade is a two-sided diffuser that lets most of the bulb's direct light through."""
    glow = lighting.emission_material("bulb-glow", lighting.kelvin_rgb(FIXTURE_KELVIN_FALLBACK), 60.0)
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
        elif any(s.startswith("glass-") for s in slots):
            o.visible_shadow = False
    shade = bpy.data.materials.get("paper-shade")
    if shade is not None:
        paper_shade_nodes(shade)


def paper_shade_nodes(mat) -> None:
    """Rewire ``paper-shade`` in place (same name, so the bake exports the same slot): camera and
    bounce rays see white paper (diffuse + translucent), shadow rays see it ``SHADE_SHADOW_TRANSMISSION``
    transparent, the lampshade cheat that converges in a hundred samples."""
    mat.use_nodes = True
    mat.use_backface_culling = False
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    diffuse = nt.nodes.new("ShaderNodeBsdfDiffuse")
    diffuse.inputs["Color"].default_value = (0.92, 0.90, 0.86, 1.0)
    diffuse.inputs["Roughness"].default_value = 0.8
    translucent = nt.nodes.new("ShaderNodeBsdfTranslucent")
    translucent.inputs["Color"].default_value = (0.95, 0.90, 0.80, 1.0)
    paper = nt.nodes.new("ShaderNodeMixShader")
    paper.inputs["Fac"].default_value = 0.45
    nt.links.new(diffuse.outputs["BSDF"], paper.inputs[1])
    nt.links.new(translucent.outputs["BSDF"], paper.inputs[2])
    transparent = nt.nodes.new("ShaderNodeBsdfTransparent")
    transparent.inputs["Color"].default_value = (*SHADE_SHADOW_TRANSMISSION, 1.0)
    light_path = nt.nodes.new("ShaderNodeLightPath")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(light_path.outputs["Is Shadow Ray"], mix.inputs["Fac"])
    nt.links.new(paper.outputs["Shader"], mix.inputs[1])
    nt.links.new(transparent.outputs["BSDF"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])


def light_role(ld: dict) -> str:
    """Which practical a MapDef point light is: the ceiling fixture (under the ceiling), the
    night-light (the coolest, at the wall socket) or the laptop screen (the only cool one)."""
    pos = ld.get("position") or {}
    if float(pos.get("y", 0)) >= 80:
        return "fixture"
    if float(ld["temperatureK"]) <= 2400:
        return "nightlight"
    return "laptop"


def lights(mapdef) -> list[dict]:
    """The MapDef's fixtures as Cycles lights in real units, plus the window's sky."""
    col = mesh.collection("lights")
    out = []
    for ld in mapdef.get("lights", []):
        k = float(ld["temperatureK"])
        if ld["kind"] == "point":
            role = light_role(ld)
            pos = units.blender_from_game(ld["position"])
            name, lumens, radius = {
                "fixture": ("Bulb", FIXTURE_LUMENS, FIXTURE_RADIUS),
                "nightlight": ("NightLight", NIGHT_LIGHT_LUMENS, NIGHT_LIGHT_RADIUS),
                "laptop": ("LaptopScreen", LAPTOP_LUMENS, LAPTOP_RADIUS),
            }[role]
            # Cycles shadows stay on for every practical: ``castShadow`` in the MapDef picks the
            # renderer's one real-time shadow light (the sun, P160), not whether a light occludes.
            obj = lighting.point_light(name, pos, k, lumens, radius, col, cast_shadow=True)
            out.append({"name": obj.name, "kind": "point", "role": role, "kelvin": k, "lumens": lumens,
                        "realtime": bool(ld.get("castShadow")),
                        "watts": round(obj.data.energy, 4), "radius": radius,
                        "position": [round(c, 4) for c in pos]})
        elif ld["kind"] == "directional":
            d = ld["direction"]
            dirb = Vector((d["x"], -d["z"], d["y"]))
            obj = lighting.sun_light("Daylight", dirb, k, SUN_LUX, col=col)
            out.append({"name": obj.name, "kind": "sun", "kelvin": k, "lux": SUN_LUX,
                        "realtime": bool(ld.get("castShadow")),
                        "strength": round(obj.data.energy, 4), "direction": [round(c, 4) for c in dirb],
                        "elevationDeg": round(math.degrees(math.asin(-dirb.normalized().z)), 1)})
        else:
            out.append({"kind": ld["kind"], "kelvin": k, "note": "grey-box only; the bake carries the indirect light"})
    # Dusk sky through the blinds: a weak fill from the window plane and a card the glass shows.
    w = WINDOW
    cx, cz = (w["x0"] + w["x1"]) / 2, (w["z0"] + w["z1"]) / 2
    size = (w["x1"] - w["x0"] - 0.09, w["z1"] - w["z0"] - 0.09)
    fill = lighting.area_light("SkyFill", (cx, 1.5 + 0.03, cz), (0, -1, -0.2), size, SKY_KELVIN, SKY_FILL_LUX, col)
    out.append({"name": fill.name, "kind": "area", "kelvin": SKY_KELVIN, "lux": SKY_FILL_LUX,
                "watts": round(fill.data.energy, 4), "size": list(size)})
    card = mesh.box("SkyCard", (size[0] + 1.0, 0.002, size[1] + 1.0), (cx, 1.5 + 0.35, cz), col)
    card.data.materials.append(lighting.emission_material("sky-card", lighting.kelvin_rgb(SKY_KELVIN), SKY_CARD_RADIANCE))
    card.visible_diffuse = card.visible_glossy = card.visible_transmission = card.visible_shadow = False
    lighting.dark_world(bpy.context.scene)
    return out


def sun_footprint(mapdef) -> dict:
    """Where the window's sun lands (game meters): each corner of the opening traced along the
    MapDef direction to the first room surface it meets (the carpet or a wall), the corner rays
    that land on the bed plateau, and the share of a 24 × 24 grid of rays through the opening
    that reaches the plateau and the duvet ramp first (nothing but the bed and the room box is
    traced). The README records it: the layout decides whether the bars rake the duvet, and the
    renderer fits the sun's shadow camera to this patch (P160)."""
    ld = next((l for l in mapdef.get("lights", []) if l["kind"] == "directional"), None)
    if not ld:
        return {}
    d = Vector((ld["direction"]["x"], ld["direction"]["y"], ld["direction"]["z"])).normalized()
    w = WINDOW
    s = units.SCALE
    wz = -1.5 * s  # the window's room face, game z
    floor_lo, floor_hi = brushes.group_bounds(brushes.by_material(mapdef, "carpet-floor"))
    room = {"x0": floor_lo[0], "x1": floor_hi[0], "z0": floor_lo[2], "z1": floor_hi[2], "y": floor_hi[1]}
    for b in brushes.by_material(mapdef, "wall-paint"):  # the carpet runs under the walls: use their room faces
        lo, hi = b.bounds()
        if hi[0] - lo[0] < hi[2] - lo[2]:  # a side wall, thin in x
            if hi[0] <= 0:
                room["x0"] = max(room["x0"], hi[0])
            else:
                room["x1"] = min(room["x1"], lo[0])
        elif hi[2] <= 0:
            room["z0"] = max(room["z0"], hi[2])
        else:
            room["z1"] = min(room["z1"], lo[2])
    bed = brushes.by_material(mapdef, "fabric-mattress")
    bed_lo, bed_hi = brushes.group_bounds(bed) if bed else (None, None)
    ramp = next((b for b in brushes.by_material(mapdef, "fabric-duvet") if b.bounds()[0][1] <= 0.5), None)

    def first_hit(o):
        """The first of floor, side walls, front wall along the ray from ``o``: (point, surface)."""
        best = None
        for name, axis, value in (("floor", 1, room["y"]), ("left wall", 0, room["x0"]),
                                  ("right wall", 0, room["x1"]), ("front wall", 2, room["z1"])):
            if abs(d[axis]) < 1e-9:
                continue
            t = (value - o[axis]) / d[axis]
            if t <= 0:
                continue
            p = [o[i] + d[i] * t for i in range(3)]
            inside = (room["x0"] - 0.01 <= p[0] <= room["x1"] + 0.01 and room["z0"] - 0.01 <= p[2] <= room["z1"] + 0.01
                      and p[1] >= room["y"] - 0.01)
            if inside and (best is None or t < best[0]):
                best = (t, p, name)
        return best

    def on_plateau(o):
        if bed_lo is None:
            return None
        t = (bed_hi[1] - o[1]) / d.y
        p = [o[i] + d[i] * t for i in range(3)]
        return p if bed_lo[0] <= p[0] <= bed_hi[0] and bed_lo[2] <= p[2] <= bed_hi[2] else None

    def on_ramp(o):
        """The duvet ramp as the plane from the plateau edge (bed foot, 22 m) to the carpet."""
        if ramp is None or bed_lo is None:
            return None
        lo, hi = ramp.bounds()
        z_top, z_foot, top = bed_hi[2], hi[2], bed_hi[1]
        # y = top * (z_foot - z) / (z_foot - z_top)  ->  a·p = c
        k = top / (z_foot - z_top)
        denom = d.y + k * d.z
        if abs(denom) < 1e-9:
            return None
        t = (top + k * (z_top - o[2]) - o[1]) / denom
        p = [o[i] + d[i] * t for i in range(3)]
        return p if t > 0 and lo[0] <= p[0] <= hi[0] and z_top <= p[2] <= z_foot else None

    r1 = lambda v: round(v, 1)  # noqa: E731
    corners = [(x * s, z * s, wz) for x in (w["x0"], w["x1"]) for z in (w["z0"], w["z1"])]  # game x, y, z
    hits, plateau = [], []
    for c in corners:
        h = first_hit(c)
        if h:
            hits.append({"x": r1(h[1][0]), "y": r1(h[1][1]), "z": r1(h[1][2]), "surface": h[2]})
        p = on_plateau(c)
        if p:
            plateau.append((r1(p[0]), r1(p[1]), r1(p[2])))
    n, on_bed, on_duvet = 24, 0, 0
    for i in range(n):
        for j in range(n):
            o = (((w["x0"] + (w["x1"] - w["x0"]) * (i + 0.5) / n) * s), ((w["z0"] + (w["z1"] - w["z0"]) * (j + 0.5) / n) * s), wz)
            hp, hr = on_plateau(o), on_ramp(o)
            if hp and (not hr or hp[1] >= hr[1]):
                on_bed += 1
            elif hr:
                on_duvet += 1
    return {"direction": [round(c, 4) for c in d], "elevationDeg": round(math.degrees(math.asin(-d.y)), 1),
            "cornerHits": hits,
            "floorCorners": [(h["x"], h["y"], h["z"]) for h in hits if h["surface"] == "floor"],
            "bedPlateauHits": plateau,
            "bedPlateauShare": round(on_bed / (n * n), 3), "duvetRampShare": round(on_duvet / (n * n), 3),
            "note": "first room surface along each corner ray; the shares are of a 24 x 24 grid of rays "
                    "through the opening, the bed and the room box alone traced"}


# ---------------------------------------------------------------------------
# Stills
# ---------------------------------------------------------------------------


def mover_targets(props_dir: Path) -> dict:
    """Decal target -> ``MapDef.movers`` index, from the train sidecar's ``movers`` table (P103)."""
    side = props_dir / "train.bounds.json"
    if not side.exists():
        return {}
    table = json.loads(side.read_text()).get("movers") or {}
    return {f"train:{node}": int(info["index"]) for node, info in table.items()}


def add_detail(args, mapdef) -> dict | None:
    """P105's decals and scatter into the scene, and (unless told not to) their GLBs."""
    if args.no_detail:
        return None
    made = detail.add(mapdef, map_dir="bedroom", layout=bedroom_scatter)
    if not args.no_detail_export:
        detail.export(made, map_dir="bedroom", map_name=mapdef.get("name", "kids-bedroom"),
                      generator="rooms/bedroom_scene.py", movers=mover_targets(ROOT / args.props))
    return {"decals": len(made["decals"]), "seconds": made["seconds"],
            "scatter": {k: len(v["objects"]) for k, v in made["scatter"].items()}}


def readme(stills_dir: Path, record: dict) -> None:
    """A Prettier-shaped index of the stills for the reviewer and the renderer packet."""
    lines = [
        "# Kid's Bedroom reference stills (P104, P160)",
        "",
        "Cycles, CPU, denoised, rendered by `npm run art:scene -- bedroom` from the six",
        "`KIDS_BEDROOM.cameras` poses at 960 × 540, tonemapped through three.js' ACES filmic at the",
        f"map exposure **{record['exposure']}** (Blender {record['stops']:+.2f} stops, Standard view",
        "transform; `docs/ART.md` section 13, Kid's Bedroom). The look target for the art renderer",
        "and the art tour (P107). Props that have not merged are brush stand-ins (listed below).",
        "",
        "| Still | Camera | Samples | Seconds |",
        "| ----- | ------ | ------: | ------: |",
    ]
    for cam, info in record["stills"].items():
        extra = " (extra view)" if cam in EXTRA_LOOKS else ""
        lines.append(f"| ![{cam}]({cam}.jpg) | `{cam}`{extra} | {info['samples']} | {info['seconds']:.0f} |")
    lines += ["", "The three extra views are not `MapDef.cameras`: they frame what the design's light list",
              "asks for and the six cameras do not reach (the night-light's pool at the socket, the crawl",
              "space under the bed, the blind bars on the carpet); `EXTRA_LOOKS` in the scene script."]
    lines += ["", "Lights (`lib/lighting.py` units):", ""]
    for ld in record["lights"]:
        if ld["kind"] == "point":
            lines.append(f"- `{ld['name']}`: point, {ld['kelvin']:.0f} K, {ld['lumens']:.0f} lm ({ld['watts']} W), emitter radius {ld['radius']} m")
        elif ld["kind"] == "sun":
            lines.append(f"- `{ld['name']}`: sun, {ld['kelvin']:.0f} K, {ld['lux']:.0f} lx ({ld['strength']} W/m²), {ld['elevationDeg']}° up")
        elif ld["kind"] == "area":
            lines.append(f"- `{ld['name']}`: area, {ld['kelvin']:.0f} K, {ld['lux']:.0f} lx at the window ({ld['watts']} W)")
        else:
            lines.append(f"- `{ld['kind']}` {ld['kelvin']:.0f} K: {ld['note']}")
    fp = record.get("sunFootprint") or {}
    if fp:
        corners = "; ".join(f"({h['x']}, {h['y']}, {h['z']}) on the {h['surface']}" for h in fp["cornerHits"])
        bed = ", ".join(f"({x}, {z})" for x, _, z in fp["bedPlateauHits"]) or "none"
        lines += ["", f"Sun footprint (game meters, direction {tuple(fp['direction'])}, {fp['elevationDeg']}° up): the",
                  f"window's corner rays land at (x, y, z) {corners}. Corner rays on the bed plateau",
                  f"(x, z): {bed}. Of a 24 × 24 grid of rays through the opening,",
                  f"{fp['bedPlateauShare'] * 100:.0f} % land on the bed plateau and {fp['duvetRampShare'] * 100:.0f} % on the duvet ramp"
                  + (" (it falls away from the window and the plateau's foot shades it)." if not fp["duvetRampShare"] else "."),
                  "The sun is the map's real-time shadow light (P160): the bake leaves its direct term to the",
                  "renderer's `DirectionalLight`, whose shadow camera is fitted to this patch."]
    a = record["assembly"]
    loaded = ", ".join(f"`{p['prop']}`" for p in a["loaded"]) or "none"
    standins = ", ".join(f"`{p['prop']}`" for p in a["standins"]) or "none"
    lines += ["", f"Loaded GLBs: {loaded}. Brush stand-ins: {standins}. Uncovered brushes drawn as boxes:",
              f"{a['uncovered']}; jump pads as boxes: {a['pads']}; train cars at their phase: {a['movers']}.", ""]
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
    mapdef = brushes.load_mapdef(args.mapdef, "bedroom")
    assembly = assemble(args, mapdef)
    light_list = lights(mapdef)
    dress_for_cycles()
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
          f"{assembly['uncovered']} uncovered brushes, {assembly['pads']} pads, {assembly['movers']} cars; saved {blend}")

    record = {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "assembly": assembly,
              "assembleSeconds": round(assembled, 1), "lights": light_list, "sunFootprint": sun_footprint(mapdef),
              "detail": detail_record, "stills": {}}
    if args.no_stills:
        (ROOT / RECORD).write_text(json.dumps(record, indent=2) + "\n")
        return

    width, height = (int(v) for v in args.size.lower().split("x"))
    names = args.cameras.split(",") if args.cameras else list(cams)
    exr_dir = ROOT / ".cache" / "bedroom-stills"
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
