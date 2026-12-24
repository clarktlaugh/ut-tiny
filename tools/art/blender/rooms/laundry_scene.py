"""Assemble the laundry room scene and light it (issue #142, docs/ART.md "The room pattern").

From the MapDef JSON (``npm run art:mapdef``, kept fresh by ``run.sh``) and the committed
GLBs this script builds the whole room in one Blender scene, in real meters:

- the shell from ``public/maps/laundry/room/shell.glb`` and every prop GLB under
  ``public/maps/laundry/props/``, each placed at its sidecar's ``placement`` and scaled
  back from game to real meters (Blender's importer has no meshopt decoder, so
  ``lib/glb-decode.ts`` first writes plain copies under ``.cache/glb-plain/``);
- a prop whose GLB is missing (its packet has not merged) is stood in by its brush
  boxes, and so is every brush no prop covers (none since P80 modelled the P51 catch ledges), so the scene is
  always complete and never fails on a missing file;
- the lights of ``MapDef.lights`` in real units (``lib/lighting.py``): the bare bulb as a
  2700 K Cycles point light of ``BULB_LUMENS`` with the A19 globe's radius, the daylight
  slit as a 5500 K sun of ``SUN_LUX`` travelling along the MapDef direction through the
  shell's window, a weak sky fill (an area light in the window) and a sky card behind
  the glass, the world near black; the grey box's ambient entry is not a light here;
- cameras for the six ``MapDef.cameras``;
- the signature detail (P74, ``detail/``): label, print and wear decals projected onto
  the props from ``public/maps/laundry/decals/index.json``, and the seeded, instanced
  scatter (lint, dust bunnies, socks, clothespins, detergent granules), exported again
  as ``decals.glb`` and ``scatter.glb`` next to the index (``--no-detail`` skips it,
  ``--no-detail-export`` keeps it in the scene only).

Then it saves ``.cache/laundry-scene.blend`` for the bake packet (P70), renders each
camera to a linear EXR, picks one exposure for the map (the stops that put the pooled
median of the room cameras at middle grey, unless ``--exposure`` is given), tonemaps the
EXRs through three.js' ACES filmic at that exposure to the JPEG reference stills under
``docs/art/laundry/``, and records lights, exposure and timings in
``.cache/laundry-scene.json`` and ``docs/art/laundry/README.md``.

    tools/art/blender/run.sh rooms/laundry_scene.py                   # everything, 128 spp
    tools/art/blender/run.sh rooms/laundry_scene.py --no-stills       # assemble and save only
    tools/art/blender/run.sh rooms/laundry_scene.py --cameras machines --samples 16 --size 480x270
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

import detail  # noqa: E402
from lib import brushes, export, lighting, materials, mesh, prop, render, units  # noqa: E402

ROOT = export.ROOT
PROPS_DIR = Path("public/maps/laundry/props")
SHELL_GLB = Path("public/maps/laundry/room/shell.glb")
STILLS_DIR = Path("docs/art/laundry")
BLEND = Path(".cache/laundry-scene.blend")
RECORD = Path(".cache/laundry-scene.json")
PLAIN_DIR = Path(".cache/glb-plain")
DECODER = Path("tools/art/blender/lib/glb-decode.ts")

#: Photometric choices (docs/ART.md section 13): a 100 W-equivalent bare bulb, and a low sun
#: through a dusty basement slit with an overcast-sky fill, balanced so both sources read
#: in one exposure (a real noon sun would be ten stops over the bulb and print as white).
BULB_LUMENS = 1600.0
BULB_RADIUS = 0.030  # A19 globe
SUN_LUX = 1500.0
SKY_FILL_LUX = 700.0  # at the window plane
SKY_KELVIN = 6500.0
SKY_CARD_RADIANCE = 4.0  # W/m²/sr, camera-only: what the glass shows
#: The dryer's drum lamp (game meters): a real dryer lights its drum when the door is open, and
#: neither room source reaches the drum (the bulb enters the opening at 75 degrees, the sun travels
#: away from it), so the Super Shield room reads by its own 10 W appliance bulb. Static: baked.
#: It sits inside the lens dome dryer.py puts on the drum ceiling just inside the opening (P80).
DRUM_LAMP = {"position": (48.0, 29.0, -22.0), "lumens": 80.0, "kelvin": 2700.0, "radius": 0.008}
#: The shell's window slit (laundry_shell.WINDOW), real meters, Blender axes (+Y = back wall).
WINDOW = {"x0": -0.45, "x1": 0.75, "z0": 1.88, "z1": 2.23}

SHELL_MATERIALS = ("floor-concrete", "ceiling-drywall", "wall-back", "wall-front", "wall-left", "wall-right")


def _shelf_brush(b):
    # Mirrors props/shelf.py: metal-bracket is shared with the right-wall catch ledges.
    return b.material != "metal-bracket" or (abs(b.position[0]) <= 21 and b.size[0] <= 1)


def _ledge_brush(b):
    # Mirrors props/ledges.py: the inverse of _shelf_brush for metal-bracket (the right-wall catch ledges).
    return b.material == "metal-bracket" and not _shelf_brush(b)


#: Prop name -> (brush materials, filter), the same selections the prop scripts make.
PROPS = {
    "washer": (("enamel-washer", "enamel-lid"), None),
    "dryer": (("enamel-dryer", "enamel-door"), None),
    "shelf": (("wood-shelf", "plastic-detergent", "cardboard-sheets", "plastic-bleach", "metal-bracket"), _shelf_brush),
    "table": (("wood-table", "metal-leg"), None),
    "basket": (("fabric-basket",), None),
    # plastic-iron: P79's collision under the iron body the P67 model already draws (ironing_board.py
    # selects only the first two; the extra id only marks those brushes covered here).
    "ironing_board": (("fabric-ironing-board", "metal-iron", "plastic-iron"), None),
    "sink": (("porcelain-sink", "porcelain-rim", "chrome-faucet", "metal-pipe"), None),
    "hose": (("metal-hose", "metal-vent"), None),
    "clothesline": (("rubber-clothesline", "fabric-shirt", "fabric-sock", "fabric-towel"), None),
    "clothes_pile": (("fabric-clothes",), None),
    "floor_fixtures": (("steel-drain", "wood-door"), None),
    "ledges": (("metal-bracket",), _ledge_brush),
}
ROOM_CAMERAS = ("overview", "machines", "table", "sink")  # the exposure is metered on these


def _args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="run.sh rooms/laundry_scene.py")
    p.add_argument("--mapdef", default=None, help="MapDef JSON (default .cache/<key>.mapdef.json of the map this script names)")
    p.add_argument("--props", default=str(PROPS_DIR), help="prop GLB directory (repo-relative)")
    p.add_argument("--shell", default=str(SHELL_GLB), help="shell GLB (repo-relative)")
    p.add_argument("--blend", default=str(BLEND), help="where to save the .blend")
    p.add_argument("--stills", default=str(STILLS_DIR), help="reference stills directory")
    p.add_argument("--no-stills", action="store_true", help="assemble and save only")
    p.add_argument("--cameras", default=None, help="comma list of MapDef cameras (default all)")
    p.add_argument("--samples", type=int, default=128)
    p.add_argument("--size", default="960x540")
    p.add_argument("--exposure", type=float, default=None, help="manifest exposure (linear gain) instead of auto")
    p.add_argument("--no-denoise", action="store_true")
    p.add_argument("--no-detail", action="store_true", help="skip the decals and scatter (P74)")
    p.add_argument("--no-detail-export", action="store_true",
                   help="place the detail in the scene but do not rewrite decals.glb / scatter.glb")
    p.add_argument("--look", default=None, metavar="EYE:TARGET",
                   help="an extra camera `look` from game EYE to TARGET, e.g. -10,20,10:48,15,-30 (debugging)")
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
    """Shell, props or their stand-ins, uncovered brushes. Returns what was loaded."""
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
            side = json.loads(glb.with_suffix(".bounds.json").read_text()) if glb.with_suffix(".bounds.json").exists() else {}
            pl = side.get("placement") or {"x": 0, "y": 0, "z": 0}
            placement = (pl["x"], pl["y"], pl["z"])
            _, meshes = import_glb(plain_of[name], name, placement, col)
            report["loaded"].append({"prop": name, "meshes": len(meshes),
                                     "triangles": sum(mesh.triangle_count(m) for m in meshes)})
        else:
            if not group:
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


def dress_for_cycles() -> None:
    """Scene-only tweaks: the bulb globe glows for the camera only, glass casts no shadow."""
    glow = lighting.emission_material("bulb-glow", lighting.kelvin_rgb(2700.0), 60.0)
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


def lights(mapdef) -> list[dict]:
    """The MapDef's fixtures as Cycles lights in real units, plus the window's sky."""
    col = mesh.collection("lights")
    out = []
    for i, ld in enumerate(mapdef.get("lights", [])):
        k = float(ld["temperatureK"])
        if ld["kind"] == "point":
            pos = units.blender_from_game(ld["position"])
            obj = lighting.point_light(f"Bulb{i if i else ''}", pos, k, BULB_LUMENS, BULB_RADIUS, col,
                                       cast_shadow=bool(ld.get("castShadow", True)))
            out.append({"name": obj.name, "kind": "point", "kelvin": k, "lumens": BULB_LUMENS,
                        "watts": round(obj.data.energy, 4), "radius": BULB_RADIUS,
                        "position": [round(c, 4) for c in pos]})
        elif ld["kind"] == "directional":
            d = ld["direction"]
            dirb = Vector((d["x"], -d["z"], d["y"]))
            obj = lighting.sun_light("Daylight", dirb, k, SUN_LUX, col=col)
            out.append({"name": obj.name, "kind": "sun", "kelvin": k, "lux": SUN_LUX,
                        "strength": round(obj.data.energy, 4), "direction": [round(c, 4) for c in dirb]})
        else:
            out.append({"kind": ld["kind"], "kelvin": k, "note": "grey-box only; the bake carries the indirect light"})
    # The dryer's drum lamp, inside the top of the door opening.
    lamp = lighting.point_light("DrumLamp", units.blender_from_game(DRUM_LAMP["position"]), DRUM_LAMP["kelvin"],
                                DRUM_LAMP["lumens"], DRUM_LAMP["radius"], col)
    out.append({"name": lamp.name, "kind": "point", "kelvin": DRUM_LAMP["kelvin"], "lumens": DRUM_LAMP["lumens"],
                "watts": round(lamp.data.energy, 4), "radius": DRUM_LAMP["radius"],
                "position": [round(c, 4) for c in lamp.location], "note": "dryer drum lamp, not in MapDef.lights"})
    # Sky through the slit: a weak fill from the window plane and a card the glass can show.
    w = WINDOW
    cx, cz = (w["x0"] + w["x1"]) / 2, (w["z0"] + w["z1"]) / 2
    size = (w["x1"] - w["x0"] - 0.08, w["z1"] - w["z0"] - 0.08)
    fill = lighting.area_light("SkyFill", (cx, 1.25 + 0.03, cz), (0, -1, -0.15), size, SKY_KELVIN, SKY_FILL_LUX, col)
    out.append({"name": fill.name, "kind": "area", "kelvin": SKY_KELVIN, "lux": SKY_FILL_LUX,
                "watts": round(fill.data.energy, 4), "size": list(size)})
    card = mesh.box("SkyCard", (size[0] + 0.6, 0.002, size[1] + 0.6), (cx, 1.25 + 0.3, cz), col)
    card.data.materials.append(lighting.emission_material("sky-card", lighting.kelvin_rgb(SKY_KELVIN), SKY_CARD_RADIANCE))
    card.visible_diffuse = card.visible_glossy = card.visible_transmission = card.visible_shadow = False
    lighting.dark_world(bpy.context.scene)
    return out


# ---------------------------------------------------------------------------
# Stills
# ---------------------------------------------------------------------------


def readme(stills_dir: Path, record: dict) -> None:
    """A Prettier-shaped index of the stills for the reviewer and the renderer packet."""
    lines = [
        "# Laundry room reference stills (P69)",
        "",
        "Cycles, CPU, denoised, rendered by `tools/art/blender/run.sh rooms/laundry_scene.py` from the",
        "six `LAUNDRY_ROOM.cameras` poses at 960 × 540, tonemapped through three.js' ACES filmic at the",
        f"map exposure **{record['exposure']}** (Blender {record['stops']:+.2f} stops, Standard view",
        "transform; `docs/ART.md` section 13). The look target for the art renderer (P72) and the art",
        "tour (P76).",
        "",
        "| Still | Camera | Samples | Seconds |",
        "| ----- | ------ | ------: | ------: |",
    ]
    for cam, info in record["stills"].items():
        lines.append(f"| ![{cam}]({cam}.jpg) | `{cam}` | {info['samples']} | {info['seconds']:.0f} |")
    lines += ["", "Lights (`lib/lighting.py` units):", ""]
    for ld in record["lights"]:
        if ld["kind"] == "point":
            lines.append(f"- `{ld['name']}`: point, {ld['kelvin']:.0f} K, {ld['lumens']:.0f} lm ({ld['watts']} W), globe radius {ld['radius']} m")
        elif ld["kind"] == "sun":
            lines.append(f"- `{ld['name']}`: sun, {ld['kelvin']:.0f} K, {ld['lux']:.0f} lx ({ld['strength']} W/m²)")
        elif ld["kind"] == "area":
            lines.append(f"- `{ld['name']}`: area, {ld['kelvin']:.0f} K, {ld['lux']:.0f} lx at the window ({ld['watts']} W)")
        else:
            lines.append(f"- `{ld['kind']}` {ld['kelvin']:.0f} K: {ld['note']}")
    loaded = ", ".join(f"`{p['prop']}`" for p in record["assembly"]["loaded"]) or "none"
    standins = ", ".join(f"`{p['prop']}`" for p in record["assembly"]["standins"]) or "none"
    lines += ["", f"Loaded GLBs: {loaded}. Brush stand-ins: {standins}. Uncovered brushes drawn as boxes:",
              f"{record['assembly']['uncovered']}.", ""]
    path = stills_dir / "README.md"
    path.write_text("\n".join(lines))
    # `npm run format:check` covers docs/: let Prettier settle the table padding.
    try:
        subprocess.run(["npx", "--no-install", "prettier", "--write", str(path)], cwd=ROOT, check=False,
                       capture_output=True, text=True, timeout=120)
    except (OSError, subprocess.TimeoutExpired):
        pass


def main() -> None:
    args = _args()
    t0 = time.time()
    prop.reset_scene()
    scene = bpy.context.scene
    mapdef = brushes.load_mapdef(args.mapdef)
    assembly = assemble(args, mapdef)
    light_list = lights(mapdef)
    dress_for_cycles()
    detail_record = None
    if not args.no_detail:
        made = detail.add(mapdef)
        detail_record = {"decals": len(made["decals"]), "seconds": made["seconds"],
                         "scatter": {k: len(v["objects"]) for k, v in made["scatter"].items()}}
        if not args.no_detail_export:
            detail.export(made)
    cams = {c["name"]: render.camera_from_pose(c["pose"], name=f"cam:{c['name']}") for c in mapdef["cameras"]}
    if args.look:
        cams["look"] = render.camera_from_pose(look_pose(args.look), name="cam:look")
    lighting.configure_linear(scene, 0.0)
    scene.render.threads_mode = "AUTO"
    assembled = time.time() - t0
    blend = ROOT / args.blend
    blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(blend), compress=True)
    print(f"assembled in {assembled:.1f} s: {len(assembly['loaded'])} GLBs, {len(assembly['standins'])} stand-ins, "
          f"{assembly['uncovered']} uncovered brushes; saved {blend}")

    record = {"generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "assembly": assembly,
              "assembleSeconds": round(assembled, 1), "lights": light_list, "detail": detail_record, "stills": {}}
    if args.no_stills:
        (ROOT / RECORD).write_text(json.dumps(record, indent=2) + "\n")
        return

    width, height = (int(v) for v in args.size.lower().split("x"))
    names = args.cameras.split(",") if args.cameras else list(cams)
    exr_dir = ROOT / ".cache" / "laundry-stills"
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
