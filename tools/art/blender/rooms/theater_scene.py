"""Assemble the Home Theater scene and light it (issue #234, docs/ART.md "The room pattern").

From the MapDef JSON (``npm run art:mapdef``, kept fresh by ``run.sh``) and the committed GLBs
this script builds the whole room in one Blender scene, in real meters:

- the shell from ``public/maps/theater/room/shell.glb`` and every prop GLB under
  ``public/maps/theater/props/`` (P119, P120, P171), each placed at its sidecar's ``placement``
  and scaled back from game to real meters (``lib/glb-decode.ts`` first writes meshopt-free
  copies under ``.cache/glb-plain/theater/``);
- a prop whose GLB is missing (its packet has not merged) is stood in by its brush boxes, and
  so is every brush no prop covers, so the scene is always complete and never fails on a
  missing file; the jump pads sit on brushes props model (the remote's buttons, the subs' tops);
- the lights of ``MapDef.lights`` in real units (``lib/lighting.py``), a dim room lit by its
  screen (DESIGN section 7.2): the screen as a 6500 K point of ``SCREEN_LUMENS`` with a 0.2 m
  emitter radius **at the MapDef position** (so the bake's by-place rule, docs/ART.md section 8,
  finds it and leaves its direct term to the real-time light), the two sconces as dimmed
  2700 K points of ``SCONCE_LUMENS`` inside the shell's globes, the receiver's display as a
  5000 K point of ``DISPLAY_LUMENS``, and one practical the MapDef does not list, the tealight's
  flame (``TEALIGHT``, static, baked whole); no sun and no sky: the room has no window; the
  world near black; the grey box's ambient entry is not a light here;
- scene-only dressing for Cycles (``dress_for_cycles``): the sconce globes glow for the camera
  only, glass casts no shadow, every ``emissive-*`` slot draws its glow for camera rays and is
  plain dark glass for bounce rays, so the Cycles lights alone carry the light; the screen's
  glass shows the loop's **mean colour** (the MapDef's 6500 K) at SMPTE dark-room reference
  white (48 cd/m², ``SCREEN_NITS``) with a soft centre-weighted picture, so it reads with tone
  at the map exposure instead of clipping to a card;
- cameras for the six ``MapDef.cameras``, three documented extra views (``EXTRA_LOOKS``: the
  right trench at pawn height, the left sconce, the dark side by the door) and ``--look
  EYE:TARGET`` for one more;
- the signature detail (P122, ``detail/``): the decals of ``public/maps/theater/decals/index.json``
  (``tools/art/decals/theater.ts``: rubbed leather on the armrests and the seat fronts, ring
  stains on the table, finger smudges on the screen's border, the receiver's faceplate and
  display legends, the remote's printed top) projected onto the assembled parts, and the seeded,
  instanced scatter of ``detail/theater_scatter.py`` (popcorn, unpopped kernels, crumbs),
  exported as ``decals.glb``, ``scatter.glb`` and ``detail.json`` next to the index
  (``--no-detail`` skips it, ``--no-detail-export`` keeps it in the scene only).

Then it saves ``.cache/theater-scene.blend`` for the bake (P123), renders each camera to a linear
EXR, meters the exposure by the ``auto_stops`` rule on the room cameras (the stops that put the
pooled median at middle grey) and **opens it down ``DIM_STOPS``** so the room prints as the dim
room the design asks for (``--dim-stops`` and ``--exposure`` override), checks the dark side
still reads (exposed luminance percentiles per still, recorded), tonemaps the EXRs through
three.js' ACES filmic at that exposure to the JPEG reference stills under ``docs/art/theater/``,
and records lights, exposure and timings in ``.cache/theater-scene.json`` and
``docs/art/theater/README.md``.

    npm run art:scene -- theater                                   # everything, 128 spp
    npm run art:scene -- theater --no-stills                       # assemble and save only
    npm run art:scene -- theater --cameras couch --samples 16 --size 480x270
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

from lib import brushes, export, lighting, materials, mesh, prop, render, units  # noqa: E402

import detail  # noqa: E402
from detail import theater_scatter  # noqa: E402

ROOT = export.ROOT
MAP_DIR = Path("public/maps/theater")
PROPS_DIR = MAP_DIR / "props"
SHELL_GLB = MAP_DIR / "room" / "shell.glb"
STILLS_DIR = Path("docs/art/theater")
BLEND = Path(".cache/theater-scene.blend")
RECORD = Path(".cache/theater-scene.json")
PLAIN_DIR = Path(".cache/glb-plain/theater")
DECODER = Path("tools/art/blender/lib/glb-decode.ts")

#: Photometric choices (docs/ART.md section 13, Home Theater). A dim room lit by its screen:
#: an 88-inch panel at a sensible night setting (about 250 cd/m² over 1.5 m² of glass is
#: 1200 lm), the two sconces dimmed to a glow (a 40 W-equivalent candelabra at a seventh), the
#: receiver's display and the tealight as the only other practicals. The screen's light is a
#: **180° spot at the MapDef position** facing the room (``lighting.panel_light``), not an area
#: light on the glass: docs/ART.md section 8 has the bake find the real-time light by place (a
#: point or spot within 1 cm of the MapDef position), and the screen is the map's first
#: ``castShadow`` light, so the atlas and the probes leave its direct term to the renderer. A
#: point there would throw half its light back at the panel and the wall round it; the spot's
#: smoothstep(cos θ) lobe is a panel's. Its 0.2 m radius (the sphere stops 2.5 cm short of the
#: glass) softens the shadows the way a panel's light is soft.
SCREEN_LUMENS = 1200.0
SCREEN_RADIUS = 0.2
SCREEN_FACING = (0.0, -1.0, 0.0)  # Blender -y: game +z, into the room
SCONCE_LUMENS = 60.0
SCONCE_RADIUS = 0.02  # the shell's 4 cm globe
DISPLAY_LUMENS = 6.0  # the receiver's VFD, 5000 K by the MapDef
DISPLAY_RADIUS = 0.01
#: The tealight on the bench's left end (game meters): a real flame is about 12 lm at 1850 K.
#: Not in ``MapDef.lights`` (the kill volume is); static, so the bake carries it whole. Placed
#: at the console sidecar's ``flame`` part when the GLB is there, else over the candle brush.
TEALIGHT = {"lumens": 12.0, "kelvin": 1850.0, "radius": 0.004, "over_candle": 1.0}
#: The screen glass for the camera: the loop's mean colour (the MapDef's temperature) at SMPTE
#: dark-room reference white, 48 cd/m² (the projection standard; a TV at night is calibrated
#: near it), so the picture reads with tone at the metered exposure. In W/m²/sr for Cycles.
SCREEN_NITS = 48.0
SCREEN_VIGNETTE = 0.45  # that fraction of the glow falls off from the centre to the edges
#: Camera-ray radiance (W/m²/sr) of the other emissive slots; none of them lights the room.
EMISSIVE_RADIANCE = {"emissive-display": 0.08, "emissive-led": 0.3, "emissive-cablebox": 0.05,
                     "emissive-flame": 2.0, "emissive-standby": 0.02}
#: The sconce globes' camera glow (W/m²/sr): 150 lm out of a 4 cm globe.
GLOBE_RADIANCE = 14.0
#: The exposure: ``auto_stops`` meters the room cameras to middle grey, then the room opens
#: down this much, so the median lands near 9 % grey: the dim room of the design, where the
#: screen's wash over the couch is the bright part of the frame and the carpet behind the
#: couch is dark but not black (``luminance_percentiles`` in the record say how dark).
DIM_STOPS = -1.5

SHELL_MATERIALS = ("carpet-floor", "ceiling-drywall", "wall-paint", "wood-door", "metal-sconce")


def _couch_throw(b):
    # Mirrors props/theater/couch.py: the bench's fleece blanket (z < -30) is P171's, not the couch's.
    return b.material != "fabric-throw" or b.position[2] > -30


def _bench_throw(b):
    return b.material == "fabric-throw" and not _couch_throw(b)


def _soft_floor(b):
    # Mirrors P171's soft_floor.py: the bench's blanket, the bean bag and the two floor cushions.
    return b.material != "fabric-throw" or _bench_throw(b)


#: Prop name -> (brush materials, filter), the selections the P119 and P120 scripts make. P171
#: (#318) models the bench blanket, the bean bag and the floor cushions in one GLB,
#: ``soft_floor`` (a ``COMBINED`` prop: loaded when it exists, never a stand-in itself); the
#: three single-name pseudo-props stand in for its pieces until it, or a GLB of their own, lands.
PROPS = {
    "couch": (("leather-couch", "leather-cushion", "fabric-pillow", "plastic-remote", "fabric-throw"), _couch_throw),
    "coffee_table": (("wood-table", "porcelain-bowl", "food-popcorn", "plastic-chipbag", "glass-cup", "food-soda"), None),
    "screen": (("plastic-bezel", "emissive-screen", "plastic-cable"), None),
    "speakers": (("wood-speaker", "wood-subwoofer", "fabric-grille"), None),
    "console": (("wood-console", "metal-receiver", "emissive-display", "plastic-cablebox", "fabric-speaker",
                 "glass-candle"), None),
    "soft_floor": (("fabric-throw", "fabric-beanbag", "fabric-floorcushion"), _soft_floor),
    "bench_blanket": (("fabric-throw",), _bench_throw),
    "bean_bag": (("fabric-beanbag",), None),
    "floor_cushions": (("fabric-floorcushion",), None),
}
#: Pseudo-props another prop's GLB may model: no stand-in once any of those GLBs exists.
FOLDED_INTO = {"bench_blanket": ("soft_floor",), "bean_bag": ("soft_floor",), "floor_cushions": ("soft_floor",)}
#: Props whose brushes the pseudo-props above stand in for: skipped while their GLB is missing.
COMBINED = {"soft_floor"}
#: The exposure is metered on the room cameras; ``bezel`` is a close view of the ledge at the ceiling.
ROOM_CAMERAS = ("overview", "screen", "couch", "table", "sub")
#: Views the six MapDef cameras do not give but the design's light list asks for (game meters,
#: ``EYE:TARGET``): rendered after the cameras in a full run and listed in the README as extras.
EXTRA_LOOKS = {
    "trench": "12.25,18.5,24:12.25,16.8,6",  # pawn height in the right trench, down its length to the remote
    "sconce": "-56,30,22:-88,68,-10",  # the left sconce from the couch's left arm: the warm glow on the wall
    "door": "20,40,-30:88,36,50",  # over the table's right end, past the couch arm to the door: the dark side of the room
}


def _args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="run.sh rooms/theater_scene.py")
    p.add_argument("--map", default=None, help="map key or art directory (ignored: this script is the theater's)")
    p.add_argument("--mapdef", default=None, help="MapDef JSON (default .cache/home-theater.mapdef.json)")
    p.add_argument("--props", default=str(PROPS_DIR), help="prop GLB directory (repo-relative)")
    p.add_argument("--shell", default=str(SHELL_GLB), help="shell GLB (repo-relative)")
    p.add_argument("--blend", default=str(BLEND), help="where to save the .blend")
    p.add_argument("--stills", default=str(STILLS_DIR), help="reference stills directory")
    p.add_argument("--no-stills", action="store_true", help="assemble and save only")
    p.add_argument("--cameras", default=None, help="comma list of MapDef cameras or EXTRA_LOOKS names (default all)")
    p.add_argument("--samples", type=int, default=128)
    p.add_argument("--size", default="960x540")
    p.add_argument("--exposure", type=float, default=None, help="manifest exposure (linear gain) instead of auto")
    p.add_argument("--dim-stops", type=float, default=DIM_STOPS,
                   help=f"stops opened down from the metered middle-grey exposure (default {DIM_STOPS})")
    p.add_argument("--no-denoise", action="store_true")
    p.add_argument("--look", default=None, metavar="EYE:TARGET",
                   help="an extra camera `look` from game EYE to TARGET; write --look=-40,6,40:-70,12,30 (a leading minus)")
    p.add_argument("--look-name", default="look", help="name of the --look still (default look)")
    p.add_argument("--no-detail", action="store_true", help="skip the decals and scatter (P122)")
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
            if not group or folded or name in COMBINED:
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


def dress_for_cycles(screen_kelvin: float) -> dict:
    """Scene-only tweaks; returns what was dressed."""
    glow = lighting.emission_material("bulb-glow", lighting.kelvin_rgb(2700.0), GLOBE_RADIANCE)
    dressed = {"glowBulbs": 0, "shadowlessGlass": 0, "emissive": []}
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
    screen_radiance = SCREEN_NITS / lighting.LUMENS_PER_WATT
    for mat in bpy.data.materials:
        if not mat.name.startswith("emissive-"):
            continue
        if mat.name == "emissive-screen":
            # Black glass for every ray but the camera's: the loop's mean colour, centre-weighted.
            lighting.camera_glow_nodes(mat, lighting.kelvin_rgb(screen_kelvin), screen_radiance, (0.02, 0.02, 0.022),
                                       vignette=SCREEN_VIGNETTE)
            dressed["emissive"].append({"id": mat.name, "radiance": round(screen_radiance, 4), "nits": SCREEN_NITS,
                                        "vignette": SCREEN_VIGNETTE})
            continue
        radiance = EMISSIVE_RADIANCE.get(mat.name, 0.05)
        if mat.name == "emissive-flame":
            lighting.camera_glow_nodes(mat, lighting.kelvin_rgb(TEALIGHT["kelvin"]), radiance, (0.9, 0.7, 0.4))
        elif mat.name == "emissive-display":
            lighting.camera_glow_nodes(mat, lighting.kelvin_rgb(5000.0), radiance, (0.05, 0.05, 0.06))
        else:
            rgb = materials.COLORS["emissive"]
            base = tuple(materials._srgb_to_linear(((rgb >> s) & 0xFF) / 255) for s in (16, 8, 0))
            lighting.camera_glow_nodes(mat, base, radiance, (0.1, 0.11, 0.13))
        dressed["emissive"].append({"id": mat.name, "radiance": radiance})
    return dressed


# ---------------------------------------------------------------------------
# Lights
# ---------------------------------------------------------------------------


def light_role(ld: dict) -> str:
    """Which practical a MapDef point light is: the screen (the coolest and highest, the one
    in front of the panel), a sconce (2700 K on a side wall) or the receiver's display."""
    k = float(ld["temperatureK"])
    pos = ld.get("position") or {}
    if k >= 6000:
        return "screen"
    if k <= 3000 and abs(float(pos.get("x", 0))) > 60:
        return "sconce"
    return "display"


def flame_position(mapdef, props_dir: Path):
    """Where the tealight's flame is (Blender): the console sidecar's ``flame`` part centre when
    the GLB is there, else ``TEALIGHT.over_candle`` game meters over the candle brush's top."""
    side = props_dir / "console.bounds.json"
    if side.exists():
        part = (json.loads(side.read_text()).get("parts") or {}).get("flame")
        if part:
            c = {k: (part["min"][k] + part["max"][k]) / 2 for k in "xyz"}
            return units.blender_from_game(c), "console.glb flame part"
    candle = brushes.by_material(mapdef, "glass-candle")
    if not candle:
        return None, "no glass-candle brush"
    lo, hi = brushes.group_bounds(candle)
    g = ((lo[0] + hi[0]) / 2, hi[1] + TEALIGHT["over_candle"], (lo[2] + hi[2]) / 2)
    return units.blender_from_game(g), "over the glass-candle brush"


def lights(mapdef, props_dir: Path) -> tuple[list[dict], float]:
    """The MapDef's fixtures as Cycles lights in real units, plus the tealight."""
    col = mesh.collection("lights")
    out = []
    screen_kelvin = 6500.0
    sconce_n = 0
    for ld in mapdef.get("lights", []):
        k = float(ld["temperatureK"])
        if ld["kind"] == "point":
            role = light_role(ld)
            pos = units.blender_from_game(ld["position"])
            if role == "screen":
                screen_kelvin = k
                obj = lighting.panel_light("Screen", pos, SCREEN_FACING, k, SCREEN_LUMENS, SCREEN_RADIUS, col,
                                           cast_shadow=bool(ld.get("castShadow", True)))
                out.append({"name": obj.name, "kind": "panel", "role": role, "kelvin": k, "lumens": SCREEN_LUMENS,
                            "watts": round(obj.data.energy, 4), "radius": SCREEN_RADIUS,
                            "castShadow": bool(ld.get("castShadow")), "position": [round(c, 4) for c in pos],
                            "facing": list(SCREEN_FACING)})
                continue
            if role == "sconce":
                sconce_n += 1
                name, lumens, radius = f"Sconce{'Left' if pos.x < 0 else 'Right'}", SCONCE_LUMENS, SCONCE_RADIUS
            else:
                name, lumens, radius = "ReceiverDisplay", DISPLAY_LUMENS, DISPLAY_RADIUS
            obj = lighting.point_light(name, pos, k, lumens, radius, col, cast_shadow=bool(ld.get("castShadow", True)))
            out.append({"name": obj.name, "kind": "point", "role": role, "kelvin": k, "lumens": lumens,
                        "watts": round(obj.data.energy, 4), "radius": radius, "castShadow": bool(ld.get("castShadow")),
                        "position": [round(c, 4) for c in pos]})
        elif ld["kind"] == "directional":
            raise SystemExit("theater_scene: the Home Theater has no window; a directional light needs a shell change")
        else:
            out.append({"kind": ld["kind"], "kelvin": k, "note": "grey-box only; the bake carries the indirect light"})
    pos, where = flame_position(mapdef, props_dir)
    if pos is not None:
        flame = lighting.point_light("Tealight", pos, TEALIGHT["kelvin"], TEALIGHT["lumens"], TEALIGHT["radius"], col)
        out.append({"name": flame.name, "kind": "point", "role": "tealight", "kelvin": TEALIGHT["kelvin"],
                    "lumens": TEALIGHT["lumens"], "watts": round(flame.data.energy, 4), "radius": TEALIGHT["radius"],
                    "position": [round(c, 4) for c in pos], "note": f"tealight flame ({where}), not in MapDef.lights"})
    lighting.dark_world(bpy.context.scene)
    return out, screen_kelvin


# ---------------------------------------------------------------------------
# Stills
# ---------------------------------------------------------------------------


def add_detail(args, mapdef) -> dict | None:
    """P122's decals and scatter into the scene, and (unless told not to) their GLBs."""
    if args.no_detail:
        return None
    made = detail.add(mapdef, map_dir="theater", layout=theater_scatter)
    if not args.no_detail_export:
        detail.export(made, map_dir="theater", map_name=mapdef.get("name", "home-theater"),
                      generator="rooms/theater_scene.py")
    return {"decals": len(made["decals"]), "seconds": made["seconds"],
            "scatter": {k: len(v["objects"]) for k, v in made["scatter"].items()}}


def readme(stills_dir: Path, record: dict) -> None:
    """A Prettier-shaped index of the stills for the reviewer and the renderer packet."""
    lines = [
        "# Home Theater reference stills (P121)",
        "",
        "Cycles, CPU, denoised, rendered by `npm run art:scene -- theater` from the six",
        "`HOME_THEATER.cameras` poses at 960 × 540, tonemapped through three.js' ACES filmic at the",
        f"map exposure **{record['exposure']}** (Blender {record['stops']:+.2f} stops: metered",
        f"{record['meteredStops']:+.2f} by the middle-grey rule, opened down {record['dimStops']:+.2f} for the",
        "dim room; Standard view transform; `docs/ART.md` section 13, Home Theater). The look target",
        "for the art renderer and the art tour (P124). Props that have not merged are brush stand-ins",
        "(listed below).",
        "",
        "| Still | Camera | Samples | Seconds | Exposed luminance p5 / p50 / p95 |",
        "| ----- | ------ | ------: | ------: | -------------------------------- |",
    ]
    for cam, info in record["stills"].items():
        extra = " (extra view)" if cam in EXTRA_LOOKS else ""
        pct = info.get("exposedLuminance") or {}
        p = f"{pct.get('p5', 0):.3f} / {pct.get('p50', 0):.3f} / {pct.get('p95', 0):.2f}"
        lines.append(f"| ![{cam}]({cam}.jpg) | `{cam}`{extra} | {info['samples']} | {info['seconds']:.0f} | {p} |")
    lines += ["", "The three extra views are not `MapDef.cameras`: they frame what the design's light list",
              "asks for and the six cameras do not reach (the right trench at pawn height, lit by bounce",
              "off the cushions; the left sconce's warm glow on the wall; the dark side of the room from the",
              "bench back to the door, which must still read); `EXTRA_LOOKS` in the scene script. The",
              "exposed luminance columns are the frame's linear luminance × exposure before the tonemap:",
              "0.18 is middle grey, 1 is ACES' knee, and a p5 over 0.01 means the shadows keep tone."]
    lines += ["", "Lights (`lib/lighting.py` units):", ""]
    for ld in record["lights"]:
        if ld["kind"] in ("point", "panel"):
            rt = " (the real-time shadow light: its direct term is not baked)" if ld.get("castShadow") else ""
            what = "180° spot facing the room, smoothstep(cos θ) lobe" if ld["kind"] == "panel" else "point"
            lines.append(f"- `{ld['name']}`: {what}, {ld['kelvin']:.0f} K, {ld['lumens']:.0f} lm ({ld['watts']} W), emitter radius {ld['radius']} m{rt}")
        else:
            lines.append(f"- `{ld['kind']}` {ld['kelvin']:.0f} K: {ld['note']}")
    scr = next((e for e in record["dressed"]["emissive"] if e["id"] == "emissive-screen"), None)
    if scr:
        lines += ["", f"The screen glass draws the loop's mean colour for the camera only at {scr['nits']:.0f} cd/m²",
                  f"({scr['radiance']} W/m²/sr, {int(scr['vignette'] * 100)} % of it centre-weighted); the `Screen`",
                  "point light carries the light it throws."]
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
    mapdef = brushes.load_mapdef(args.mapdef, "theater")
    assembly = assemble(args, mapdef)
    light_list, screen_kelvin = lights(mapdef, ROOT / args.props)
    dressed = dress_for_cycles(screen_kelvin)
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
              "detail": detail_record, "stills": {}}
    if args.no_stills:
        (ROOT / RECORD).write_text(json.dumps(record, indent=2) + "\n")
        return

    width, height = (int(v) for v in args.size.lower().split("x"))
    names = args.cameras.split(",") if args.cameras else list(cams)
    exr_dir = ROOT / ".cache" / "theater-stills"
    frames = {}
    for name in names:
        t1 = time.time()
        exr = lighting.render_linear(scene, cams[name], exr_dir / f"{name}.exr", width, height, args.samples,
                                     denoise=not args.no_denoise)
        frames[name] = lighting.load_linear(exr)
        record["stills"][name] = {"samples": args.samples, "seconds": round(time.time() - t1, 1),
                                  "size": [width, height]}
        print(f"rendered {name} in {record['stills'][name]['seconds']} s")

    metered = [frames[n] for n in ROOM_CAMERAS if n in frames] or list(frames.values())
    metered_stops = lighting.auto_stops(metered)
    if args.exposure is not None:
        stops = lighting.stops_for(args.exposure)
    else:
        stops = metered_stops + args.dim_stops
    exposure = round(lighting.exposure_multiplier(stops), 4)
    record["meteredStops"] = metered_stops
    record["dimStops"] = args.dim_stops if args.exposure is None else round(stops - metered_stops, 4)
    record["stops"] = stops
    record["exposure"] = exposure
    stills_dir = ROOT / args.stills
    for name, rgb in frames.items():
        out = lighting.write_jpeg(lighting.aces_tonemap(rgb, exposure), stills_dir / f"{name}.jpg")
        record["stills"][name]["bytes"] = out.stat().st_size
        record["stills"][name]["exposedLuminance"] = lighting.luminance_percentiles(rgb, exposure)
        print(f"wrote {out} ({record['stills'][name]['bytes']} bytes) {record['stills'][name]['exposedLuminance']}")
    record["totalSeconds"] = round(time.time() - t0, 1)
    (ROOT / RECORD).write_text(json.dumps(record, indent=2) + "\n")
    if not args.cameras:  # a full run documents itself
        readme(stills_dir, record)
    print(f"exposure {exposure} ({stops:+.2f} stops: metered {metered_stops:+.2f}, dim {record['dimStops']:+.2f}); "
          f"total {record['totalSeconds']} s")


if __name__ == "__main__":
    main()
