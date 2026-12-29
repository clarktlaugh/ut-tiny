"""Render the reflection environment of a room (issue #143, docs/ART.md "The bake pattern").

One cubemap from the room centre with every light on (the bulb included, as a reflection
should show it), rendered as six 90° Cycles views of ``env_size`` pixels each, denoised,
saved as linear half-float EXRs ``.cache/bake/<map>/env-<face>.exr`` with ``env.json``
beside them. The packer resamples the six faces into the equirectangular half-float KTX2
the renderer feeds to ``PMREMGenerator.fromEquirectangular`` (three.js' ``KTX2Loader``
delivers HDR data only as a 2D texture, so the cube is not shipped as a cube).

Faces are named by the **game-space** axis they look along (``px`` = +x, ``py`` = up,
``pz`` = toward the front wall) with the camera up vector +y (game), except ``py`` / ``ny``
which use −z / +z as up, the usual cubemap convention; ``env.json`` spells each out so the
packer and a reader need no shared constant.

    tools/art/blender/run.sh bake/environment.py laundry --quality preview
    tools/art/blender/run.sh bake/environment.py laundry --center 0,48,0 --size 128
"""

from __future__ import annotations

import math
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

from bake import common  # noqa: E402
from lib import lighting, units  # noqa: E402

#: Cubemap faces in game axes: name -> (forward, up).
FACES = {
    "px": ((1, 0, 0), (0, 1, 0)),
    "nx": ((-1, 0, 0), (0, 1, 0)),
    "py": ((0, 1, 0), (0, 0, -1)),
    "ny": ((0, -1, 0), (0, 0, 1)),
    "pz": ((0, 0, 1), (0, 1, 0)),
    "nz": ((0, 0, -1), (0, 1, 0)),
}


def _extra(p):
    p.add_argument("--center", default=None, help="capture point in game meters x,y,z (default: common.ENVIRONMENT_CENTER for the map, else the room centre)")
    p.add_argument("--size", type=int, default=None, help="face edge in pixels (preset: 256)")


def game_dir_to_blender(v) -> Vector:
    """A game-space direction (Y up) in Blender axes (Z up)."""
    return Vector((v[0], -v[2], v[1]))


def face_camera(name: str, center_b: Vector, forward_g, up_g) -> bpy.types.Object:
    cam = bpy.data.cameras.new(f"env:{name}")
    cam.type = "PERSP"
    cam.sensor_fit = "VERTICAL"
    cam.angle_y = math.radians(90.0)
    cam.clip_start = 0.001
    cam.clip_end = 100.0
    obj = bpy.data.objects.new(f"env:{name}", cam)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = center_b
    fwd = game_dir_to_blender(forward_g).normalized()
    up = game_dir_to_blender(up_g).normalized()
    right = fwd.cross(up).normalized()
    # A camera looks along its local -Z with local +Y up: columns are the local axes.
    rot = Matrix((right, up, -fwd)).transposed()
    obj.rotation_euler = rot.to_euler()
    return obj


def main() -> None:
    args = common.parse_args("environment.py", _extra)
    timer = common.Timer()
    scene = common.open_scene(args)
    mapdef = common.load_mapdef(args)
    size = args.size or args.preset["env_size"]
    samples = args.preset["env_samples"]
    if args.center:
        center_g = tuple(float(v) for v in args.center.split(","))
    elif args.map_info.get("environment_center"):
        center_g = tuple(float(v) for v in args.map_info["environment_center"])
    else:
        lo, hi = common.room_interior(mapdef)
        center_g = tuple((a + b) / 2 for a, b in zip(lo, hi))
    center_b = units.blender_from_game(center_g)
    lighting.configure_linear(scene, 0.0)

    faces = {}
    for name, (fwd, up) in FACES.items():
        cam = face_camera(name, center_b, fwd, up)
        out = args.out_dir / f"env-{name}.exr"
        lighting.render_linear(scene, cam, out, size, size, samples, denoise=not args.no_denoise)
        faces[name] = {"file": out.name, "forward": list(fwd), "up": list(up),
                       "seconds": timer.mark(name)}
        print(f"rendered {name} ({size}², {samples} spp) in {faces[name]['seconds']} s")

    record = {
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "map": args.map, "mapName": args.map_info["name"], "quality": args.quality,
        "center": dict(zip("xyz", center_g)), "size": size, "samples": samples,
        "fov": 90, "axes": "game (Y up); each face looks along `forward` with `up` at the top of the image",
        "rowOrder": "EXR row 0 is the bottom of the image",
        "faces": faces, "totalSeconds": timer.total(),
    }
    common.write_json(args.out_dir / "env.json", record)
    print(f"environment done in {record['totalSeconds']} s")


if __name__ == "__main__":
    main()
