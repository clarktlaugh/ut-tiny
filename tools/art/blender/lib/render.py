"""Cycles stills of a prop (or its grey box) from a ``MapDef`` camera, for docs and checks.

``still(mapdef, "machines", "out.png", origin=placement)`` puts the camera where
the game's ``machines`` camera is, relative to the prop origin, with the same
75-degree vertical field of view the scene view uses, so a Cycles still and a
game screenshot of the same camera line up.
"""

from __future__ import annotations

import math
from pathlib import Path

import bpy
from mathutils import Vector

from . import brushes, materials, mesh, units

FOV_DEG = 75.0


def camera_from_pose(pose: dict, origin=(0.0, 0.0, 0.0), name: str = "StillCamera") -> bpy.types.Object:
    """A camera object at a ``MapDef`` pose (game meters, relative to ``origin``), 75° vertical FOV."""
    pos = pose["position"]
    yaw, pitch = float(pose["yaw"]), float(pose["pitch"])
    # Game forward at yaw 0 is -Z; positive pitch looks up.
    fwd_game = (-math.sin(yaw) * math.cos(pitch), math.sin(pitch), -math.cos(yaw) * math.cos(pitch))
    fwd = Vector((fwd_game[0], -fwd_game[2], fwd_game[1]))
    cam = bpy.data.cameras.new(name)
    cam.sensor_fit = "VERTICAL"
    cam.angle_y = math.radians(FOV_DEG)
    cam.clip_start = 0.001
    cam.clip_end = 100.0
    obj = bpy.data.objects.new(name, cam)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = units.blender_from_game((pos["x"] - origin[0], pos["y"] - origin[1], pos["z"] - origin[2]))
    obj.rotation_euler = fwd.to_track_quat("-Z", "Y").to_euler()
    return obj


def studio(col=None, floor: bool = True, size: float = 6.0, floor_z: float = 0.0) -> None:
    """A neutral world, a warm key light, a cool fill and an optional concrete floor plane.

    ``floor_z`` (real meters, relative to the prop origin) lowers the floor for a prop whose
    origin is not on the floor, such as a wall fixture.
    """
    scene = bpy.context.scene
    world = scene.world or bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.35, 0.36, 0.38, 1.0)
    bg.inputs["Strength"].default_value = 0.6
    col = col or mesh.collection("Studio")
    key = bpy.data.lights.new("Key", "AREA")
    key.energy = 400.0
    key.size = 1.5
    key.color = (1.0, 0.86, 0.7)
    k = bpy.data.objects.new("Key", key)
    col.objects.link(k)
    k.location = (-1.5, -2.5, 3.0)
    k.rotation_euler = (Vector(k.location) * -1).to_track_quat("-Z", "Y").to_euler()
    fill = bpy.data.lights.new("Fill", "SUN")
    fill.energy = 1.5
    fill.color = (0.75, 0.85, 1.0)
    f = bpy.data.objects.new("Fill", fill)
    col.objects.link(f)
    f.rotation_euler = Vector((0.4, 0.6, -1.0)).to_track_quat("-Z", "Y").to_euler()
    if floor:
        plane = mesh.plate("StudioFloor", mesh.rounded_rect(size, size, 0.0, 1), floor_z, col)
        materials.assign(plane, "floor-concrete")


def prop_pose(origin, height: float = 0.85) -> dict:
    """A three-quarter view of a prop standing at ``origin`` (game space), front-left and above."""
    s = units.SCALE
    eye = (origin[0] - 0.8 * s, origin[1] + 1.05 * height * s, origin[2] + 1.05 * s)
    target = (origin[0], origin[1] + 0.5 * height * s, origin[2])
    dx, dy, dz = (target[i] - eye[i] for i in range(3))
    return {"position": {"x": eye[0], "y": eye[1], "z": eye[2]},
            "yaw": math.atan2(-dx, -dz), "pitch": math.atan2(dy, math.hypot(dx, dz))}


#: Default direction from a prop toward the ``fit`` camera (game axes): front-left and above.
FIT_VIEW = (-0.55, 0.5, 0.7)


def fit_pose(lo, hi, view=FIT_VIEW, margin: float = 1.35) -> dict:
    """A pose (game meters) that frames the game-space box ``lo``..``hi`` from direction ``view``.

    The ``prop`` view is sized for a 0.85 m appliance; ``fit`` frames anything from the
    night-light to the train loop, so every prop gets a readable still.
    """
    center = [(lo[i] + hi[i]) / 2 for i in range(3)]
    radius = 0.5 * math.dist(lo, hi) * margin
    d = Vector(view).normalized()
    dist = radius / math.tan(math.radians(FOV_DEG) / 2) * (16 / 9) ** -0.25
    eye = [center[i] + d[i] * dist for i in range(3)]
    dx, dy, dz = (center[i] - eye[i] for i in range(3))
    return {"position": {"x": eye[0], "y": eye[1], "z": eye[2]},
            "yaw": math.atan2(-dx, -dz), "pitch": math.atan2(dy, math.hypot(dx, dz))}


def still(mapdef: dict, camera: str, out, origin=(0.0, 0.0, 0.0), width: int = 960, height: int = 540,
          samples: int = 48, pose: dict | None = None) -> Path:
    """Render the current scene from ``MapDef.cameras[camera]`` (or the built-in ``prop`` view) to ``out``.

    ``pose`` (game meters) overrides the camera, as ``prop.run`` does for ``--still fit``.
    JPEG for a ``.jpg`` path (the docs renders stay small in git), PNG otherwise.
    """
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    if pose is None:
        pose = prop_pose(origin) if camera == "prop" else brushes.camera(mapdef, camera)["pose"]
    scene.camera = camera_from_pose(pose, origin)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "JPEG" if out.suffix.lower() in (".jpg", ".jpeg") else "PNG"
    scene.render.image_settings.quality = 88
    scene.render.filepath = str(out)
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    bpy.ops.render.render(write_still=True)
    print(f"wrote {out}")
    return out
