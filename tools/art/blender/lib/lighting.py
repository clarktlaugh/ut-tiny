"""Light units and the exposure contract for the Cycles rig (docs/ART.md, "The room pattern").

Everything the game and the bake share about light lives here:

- ``kelvin_rgb`` is the ``kelvinToRgb`` fit from ``src/render/scene/materials.ts`` made
  linear, so a 2700 K bulb has the same hue in Blender and in three.js. ``normalize``
  scales the colour to luminance 1, so the lumen figures below stay lumens whatever the
  temperature.
- Photometric to Cycles: Cycles' white is 683 lm per radiant watt (the luminous efficacy
  at 555 nm), so a point light of ``lumens / 683`` W emits those lumens, a sun of
  ``lux / 683`` W/m² delivers that illuminance, and an area light of ``lux / 683 × area``
  W puts that illuminance on its own face.
- Exposure: the game renders in Standard (linear) and applies three.js' ACES filmic with
  the manifest's ``exposure``, a linear multiplier. Blender's exposure is in stops, so
  ``2 ** stops`` is what the manifest records. ``auto_stops`` picks the stops that put a
  render's median luminance at middle grey; ``aces_tonemap`` is three.js'
  ``ACESFilmicToneMapping`` (the same input/output matrices and RRT+ODT fit), so a still
  made from the linear EXR through it is what the game will show.
"""

from __future__ import annotations

import math
from pathlib import Path

#: Luminous efficacy Cycles assumes for a (1, 1, 1) light: lm per W.
LUMENS_PER_WATT = 683.0

#: Middle grey, the target for the median of a well exposed frame.
MIDDLE_GREY = 0.18

# Rec. 709 luminance weights (linear).
_LUMA = (0.2126, 0.7152, 0.0722)


def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _linear_to_srgb(c: float) -> float:
    return c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def kelvin_srgb(kelvin: float) -> tuple[float, float, float]:
    """Display-referred (sRGB-encoded) colour of a black body, exactly ``kelvinToRgb``."""
    t = min(40000.0, max(1000.0, float(kelvin))) / 100.0
    if t <= 66:
        r = 255.0
        g = 99.4708025861 * math.log(t) - 161.1195681661
    else:
        r = 329.698727446 * (t - 60) ** -0.1332047592
        g = 288.1221695283 * (t - 60) ** -0.0755148492
    if t >= 66:
        b = 255.0
    elif t <= 19:
        b = 0.0
    else:
        b = 138.5177312231 * math.log(t - 10) - 305.0447927307
    clamp = lambda v: min(255.0, max(0.0, v)) / 255.0  # noqa: E731
    return clamp(r), clamp(g), clamp(b)


def luminance(rgb) -> float:
    """Rec. 709 luminance of a linear colour."""
    return sum(w * c for w, c in zip(_LUMA, rgb))


def kelvin_rgb(kelvin: float, normalize: bool = True) -> tuple[float, float, float]:
    """Linear light colour for a colour temperature; luminance 1 when ``normalize``."""
    lin = tuple(_srgb_to_linear(c) for c in kelvin_srgb(kelvin))
    if not normalize:
        return lin
    y = luminance(lin)
    return tuple(c / y for c in lin)


def point_watts(lumens: float) -> float:
    """Cycles point (or spot) light power for a bulb's luminous flux."""
    return lumens / LUMENS_PER_WATT


def sun_strength(lux: float) -> float:
    """Cycles sun strength (W/m²) for an illuminance at normal incidence."""
    return lux / LUMENS_PER_WATT


def area_watts(lux: float, area_m2: float) -> float:
    """Cycles area light power that puts ``lux`` on a surface flush against its face."""
    return lux / LUMENS_PER_WATT * area_m2


def exposure_multiplier(stops: float) -> float:
    """The manifest's ``exposure`` (a linear gain) for Blender's exposure in stops."""
    return 2.0 ** stops


def stops_for(multiplier: float) -> float:
    """Blender exposure stops for a linear gain."""
    return math.log2(multiplier)


# ---------------------------------------------------------------------------
# Scene helpers (Blender only)
# ---------------------------------------------------------------------------


def configure_linear(scene, stops: float = 0.0) -> None:
    """Standard view transform, no look, sRGB display, exposure in stops: what the game sees
    before its own ACES. Filmic and AgX stay off so a still's values are the bake's values."""
    vs = scene.view_settings
    vs.view_transform = "Standard"
    vs.look = "None"
    vs.exposure = float(stops)
    vs.gamma = 1.0
    scene.display_settings.display_device = "sRGB"


def point_light(name: str, location, kelvin: float, lumens: float, radius: float, col=None,
                cast_shadow: bool = True):
    """A Cycles point light of real lumens with a physical emitter radius (soft shadow edge)."""
    import bpy

    data = bpy.data.lights.new(name, "POINT")
    data.color = kelvin_rgb(kelvin)
    data.energy = point_watts(lumens)
    data.shadow_soft_size = float(radius)
    data.use_shadow = cast_shadow
    obj = bpy.data.objects.new(name, data)
    (col or bpy.context.scene.collection).objects.link(obj)
    obj.location = location
    obj["kelvin"] = float(kelvin)
    obj["lumens"] = float(lumens)
    return obj


def panel_light(name: str, location, direction, kelvin: float, lumens: float, radius: float, col=None,
                cast_shadow: bool = True):
    """A Cycles spot standing for a lit panel (a screen) at a point: a 180° cone facing
    ``direction`` with full blend, so the mask is ``smoothstep(cos θ)``, a near-Lambertian
    forward lobe (P121 measured Cycles 4.5: a 180° spot at blend 0 is a point light, at blend 1
    the mask is 0.79 at 45° and 0.5 at 60°; no cosine of its own). That mask integrates to π sr,
    a point's to 4π, so the power is four times ``point_watts`` for ``lumens`` to leave the panel.
    A spot is matched by place like a point by the bake's real-time-light rule (docs/ART.md
    section 8), which an area light on the glass would not be."""
    import bpy
    from mathutils import Vector

    data = bpy.data.lights.new(name, "SPOT")
    data.color = kelvin_rgb(kelvin)
    data.energy = 4.0 * point_watts(lumens)
    data.spot_size = math.pi
    data.spot_blend = 1.0
    data.shadow_soft_size = float(radius)
    data.use_shadow = cast_shadow
    obj = bpy.data.objects.new(name, data)
    (col or bpy.context.scene.collection).objects.link(obj)
    obj.location = location
    obj.rotation_euler = Vector(direction).normalized().to_track_quat("-Z", "Y").to_euler()
    obj["kelvin"] = float(kelvin)
    obj["lumens"] = float(lumens)
    return obj


def sun_light(name: str, direction, kelvin: float, lux: float, angle_deg: float = 0.53, col=None):
    """A Cycles sun travelling along ``direction`` (Blender axes) with the real solar disc."""
    import bpy
    from mathutils import Vector

    data = bpy.data.lights.new(name, "SUN")
    data.color = kelvin_rgb(kelvin)
    data.energy = sun_strength(lux)
    data.angle = math.radians(angle_deg)
    obj = bpy.data.objects.new(name, data)
    (col or bpy.context.scene.collection).objects.link(obj)
    obj.rotation_euler = Vector(direction).normalized().to_track_quat("-Z", "Y").to_euler()
    obj["kelvin"] = float(kelvin)
    obj["lux"] = float(lux)
    return obj


def area_light(name: str, location, direction, size, kelvin: float, lux: float, col=None):
    """A rectangular Cycles area light (``size`` = (width, height) m) facing ``direction``,
    delivering ``lux`` on a surface against its face (a window's sky fill)."""
    import bpy
    from mathutils import Vector

    data = bpy.data.lights.new(name, "AREA")
    data.shape = "RECTANGLE"
    data.size, data.size_y = float(size[0]), float(size[1])
    data.color = kelvin_rgb(kelvin)
    data.energy = area_watts(lux, size[0] * size[1])
    obj = bpy.data.objects.new(name, data)
    (col or bpy.context.scene.collection).objects.link(obj)
    obj.location = location
    obj.rotation_euler = Vector(direction).normalized().to_track_quat("-Z", "Y").to_euler()
    obj["kelvin"] = float(kelvin)
    obj["lux"] = float(lux)
    return obj


def dark_world(scene, rgb=(0.004, 0.005, 0.007), strength: float = 1.0) -> None:
    """A near-black world: the room is lit by its fixtures and the window, nothing else."""
    import bpy

    world = scene.world or bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (*rgb, 1.0)
    bg.inputs["Strength"].default_value = strength


def emission_material(name: str, rgb, strength: float):
    """A flat emitter (the sky card outside the window); never exported."""
    import bpy

    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        for n in list(nodes):
            nodes.remove(n)
        out = nodes.new("ShaderNodeOutputMaterial")
        emit = nodes.new("ShaderNodeEmission")
        mat.node_tree.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    emit = mat.node_tree.nodes["Emission"]
    emit.inputs["Color"].default_value = (*rgb, 1.0)
    emit.inputs["Strength"].default_value = float(strength)
    return mat


# ---------------------------------------------------------------------------
# Linear renders, auto exposure and the game's tonemap
# ---------------------------------------------------------------------------


def render_linear(scene, camera_obj, out_exr, width: int, height: int, samples: int,
                  denoise: bool = True) -> Path:
    """Render the scene from ``camera_obj`` to a half-float linear EXR (no view transform)."""
    import bpy

    out_exr = Path(out_exr)
    out_exr.parent.mkdir(parents=True, exist_ok=True)
    scene.camera = camera_obj
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = int(samples)
    # Converge where it matters: adaptive sampling stops clean pixels early, the light tree
    # picks the bulb or the slit by contribution, caustics off (no glass refracts light here
    # that the game would show), filter glossy tames the enamel fireflies.
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.use_light_tree = True
    scene.cycles.caustics_reflective = False
    scene.cycles.caustics_refractive = False
    scene.cycles.blur_glossy = 1.0
    scene.cycles.max_bounces = 8
    scene.cycles.use_denoising = denoise
    if denoise:
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
        scene.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    img = scene.render.image_settings
    img.file_format = "OPEN_EXR"
    img.color_mode = "RGB"
    img.color_depth = "16"
    img.exr_codec = "ZIP"
    scene.render.filepath = str(out_exr)
    bpy.ops.render.render(write_still=True)
    return out_exr


def load_linear(exr_path):
    """Linear RGB float32 array ``(height, width, 3)`` of an EXR written by ``render_linear``."""
    import bpy
    import numpy as np

    img = bpy.data.images.load(str(exr_path), check_existing=False)
    try:
        w, h = img.size
        buf = np.empty(w * h * img.channels, dtype=np.float32)
        img.pixels.foreach_get(buf)
        rgb = buf.reshape(h, w, img.channels)[:, :, :3].copy()
    finally:
        bpy.data.images.remove(img)
    return rgb


def auto_stops(rgb, target: float = MIDDLE_GREY, percentile: float = 50.0,
               quantum: float = 0.25) -> float:
    """Exposure stops that bring the ``percentile`` luminance of linear ``rgb`` to ``target``,
    rounded to ``quantum`` stops. ``rgb`` may be one frame or a list of frames."""
    import numpy as np

    frames = rgb if isinstance(rgb, (list, tuple)) else [rgb]
    luma = np.concatenate([
        (f[..., 0] * _LUMA[0] + f[..., 1] * _LUMA[1] + f[..., 2] * _LUMA[2]).ravel() for f in frames
    ])
    luma = luma[np.isfinite(luma)]
    luma = luma[luma > 1e-7]
    if luma.size == 0:
        return 0.0
    mid = float(np.percentile(luma, percentile))
    stops = math.log2(target / mid)
    return round(stops / quantum) * quantum


# three.js ACESFilmicToneMapping (Stephen Hill's fit), as in WebGLRenderer's tonemapping chunk.
_ACES_IN = (
    (0.59719, 0.35458, 0.04823),
    (0.07600, 0.90834, 0.01566),
    (0.02840, 0.13383, 0.83777),
)
_ACES_OUT = (
    (1.60475, -0.53108, -0.07367),
    (-0.10208, 1.10813, -0.00605),
    (-0.00327, -0.07276, 1.07602),
)


def aces_tonemap(rgb, exposure: float):
    """three.js' ACES filmic on linear ``rgb`` with the manifest ``exposure``: sRGB-encoded 0..1."""
    import numpy as np

    v = np.asarray(rgb, dtype=np.float32) * (float(exposure) / 0.6)
    v = v @ np.asarray(_ACES_IN, dtype=np.float32).T
    a = v * (v + 0.0245786) - 0.000090537
    b = v * (0.983729 * v + 0.4329510) + 0.238081
    v = a / b
    v = v @ np.asarray(_ACES_OUT, dtype=np.float32).T
    v = np.clip(v, 0.0, 1.0)
    srgb = np.where(v <= 0.0031308, v * 12.92, 1.055 * np.power(v, 1 / 2.4) - 0.055)
    return np.clip(srgb, 0.0, 1.0)


def write_jpeg(srgb, out_path, quality: int = 86) -> Path:
    """Write an sRGB-encoded float array ``(height, width, 3)`` as a JPEG through Blender."""
    import bpy
    import numpy as np

    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    h, w = srgb.shape[:2]
    img = bpy.data.images.new("tonemapped", w, h, alpha=False, float_buffer=False)
    try:
        rgba = np.empty((h, w, 4), dtype=np.float32)
        rgba[..., :3] = srgb
        rgba[..., 3] = 1.0
        img.pixels.foreach_set(rgba.ravel())
        img.file_format = "JPEG"
        img.save(filepath=str(out_path), quality=int(quality))
    finally:
        bpy.data.images.remove(img)
    return out_path


def tonemapped_still(exr_path, jpg_path, exposure: float, quality: int = 86) -> Path:
    """The game's view of a linear EXR: ACES filmic at ``exposure``, written as JPEG."""
    return write_jpeg(aces_tonemap(load_linear(exr_path), exposure), jpg_path, quality)


def camera_glow_nodes(mat, rgb, radiance: float, diffuse_rgb, shadow_transmission=None,
                      vignette: float = 0.0) -> None:
    """Rewire ``mat`` in place as a camera-only emitter (P113's dressing, shared since P121):
    camera rays see an emitter of ``radiance`` W/m²/sr (plus the diffuse surface), every other
    ray sees plain diffuse ``diffuse_rgb`` so the slot lights nothing (the Cycles lights carry
    the light); with ``shadow_transmission`` shadow rays pass through it that much (a diffuser
    over a lamp). ``vignette`` > 0 lets that fraction of the radiance fall off from the object's
    centre to its edges (a screen's picture, brighter in the middle, read from the object's
    generated coordinates), the rest is flat. The material keeps its ``MaterialId`` name."""
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    diffuse = nt.nodes.new("ShaderNodeBsdfDiffuse")
    diffuse.inputs["Color"].default_value = (*diffuse_rgb, 1.0)
    diffuse.inputs["Roughness"].default_value = 0.6
    emit = nt.nodes.new("ShaderNodeEmission")
    emit.inputs["Color"].default_value = (*rgb, 1.0)
    emit.inputs["Strength"].default_value = float(radiance)
    if vignette > 0.0:
        coords = nt.nodes.new("ShaderNodeTexCoord")
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Location"].default_value = (-1.0, -1.0, -1.0)
        mapping.inputs["Scale"].default_value = (2.0, 2.0, 2.0)
        nt.links.new(coords.outputs["Generated"], mapping.inputs["Vector"])
        falloff = nt.nodes.new("ShaderNodeTexGradient")
        falloff.gradient_type = "SPHERICAL"
        nt.links.new(mapping.outputs["Vector"], falloff.inputs["Vector"])
        scale = nt.nodes.new("ShaderNodeMath")
        scale.operation = "MULTIPLY_ADD"
        scale.inputs[1].default_value = float(radiance) * float(vignette)
        scale.inputs[2].default_value = float(radiance) * (1.0 - float(vignette))
        nt.links.new(falloff.outputs["Fac"], scale.inputs[0])
        nt.links.new(scale.outputs["Value"], emit.inputs["Strength"])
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


def luminance_percentiles(rgb, exposure: float, percentiles=(5.0, 50.0, 95.0)) -> dict:
    """Exposed (pre-tonemap) luminance percentiles of a linear frame at ``exposure``: what a
    room author reads to say whether the dark side of a dim room still reads (P121)."""
    import numpy as np

    luma = (rgb[..., 0] * _LUMA[0] + rgb[..., 1] * _LUMA[1] + rgb[..., 2] * _LUMA[2]).ravel() * float(exposure)
    luma = luma[np.isfinite(luma)]
    return {f"p{int(p)}": round(float(np.percentile(luma, p)), 4) for p in percentiles}
