"""Material slots named by ``MaterialId`` (docs/ART.md section 4).

The GLB carries no textures: the TypeScript material library resolves a slot
name like ``enamel-washer`` to a texture set and a physical model. Here each id
gets a flat Principled BSDF in the grey-box placeholder color so Cycles stills
read, and the family is checked against the closed list in
``src/render/art/manifest.ts`` (``MATERIAL_FAMILIES``); the vitest test is the
enforcement, this check only fails faster.
"""

from __future__ import annotations

import re

import bpy

#: Same list and order as ``MATERIAL_FAMILIES``; adding one is a contracts change.
FAMILIES = (
    "floor", "tile", "concrete", "wall", "drywall", "ceiling", "enamel", "metal", "chrome",
    "steel", "wood", "plastic", "fabric", "cardboard", "rubber", "glass", "water",
    "porcelain", "paper", "decal",
    # M6, P95: the seven new rooms' families.
    "carpet", "leather", "foam", "felt", "stone", "laminate", "emissive", "mirror", "food",
)

#: Placeholder sRGB colors by family (``PLACEHOLDER_COLORS`` in src/render/scene/materials.ts).
COLORS = {
    "floor": 0x8A8378, "tile": 0x9C968C, "concrete": 0x7D7D7A, "wall": 0xB9B2A4,
    "drywall": 0xC4BDB0, "ceiling": 0xD6D2C8, "enamel": 0xE8E8E2, "metal": 0x8F959C,
    "chrome": 0xB8BEC4, "steel": 0x7F868D, "wood": 0x8B6A47, "plastic": 0x4F7FA8,
    "fabric": 0x9A6F8E, "cardboard": 0xA88A5F, "rubber": 0x2F3236, "glass": 0x9FC4CC,
    "water": 0x3F6F8F, "porcelain": 0xF0EEE8, "paper": 0xE2DCCD, "decal": 0xB7A58C,
    "carpet": 0x9C8468, "leather": 0x5E3B2B, "foam": 0xD9C98A, "felt": 0x2F7A4F,
    "stone": 0x9B9388, "laminate": 0xB08A5C, "emissive": 0xF2F7FF, "mirror": 0xD4DDE3,
    "food": 0xD8923A,
}

_ID = re.compile(r"^([a-z]+)(-[a-z0-9]+)+$")


def family_of(material_id: str) -> str:
    """``enamel`` for ``enamel-washer``; raises for a malformed or unknown id."""
    m = _ID.match(material_id)
    if not m or m.group(1) not in FAMILIES:
        raise ValueError(f"not a MaterialId with a known family: {material_id!r}")
    return m.group(1)


def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def get(material_id: str) -> bpy.types.Material:
    """The Blender material for an id, created on first use (flat placeholder color)."""
    fam = family_of(material_id)
    mat = bpy.data.materials.get(material_id)
    if mat is not None:
        return mat
    mat = bpy.data.materials.new(material_id)
    mat.use_nodes = True
    mat.use_backface_culling = True  # exported single-sided; props are closed solids
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    hexv = COLORS[fam]
    rgb = [_srgb_to_linear(((hexv >> s) & 0xFF) / 255) for s in (16, 8, 0)]
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    if fam in ("metal", "chrome", "steel", "mirror"):
        bsdf.inputs["Metallic"].default_value = 1.0
        # Mid-range of P65's FAMILY_PHYSICS roughness, so stills and the game's metals agree.
        bsdf.inputs["Roughness"].default_value = {
            "chrome": 0.15, "steel": 0.45, "metal": 0.5, "mirror": 0.03,
        }[fam]
    elif fam == "emissive":
        # Unlit and self-illuminated (P95): the slot glows its placeholder colour in stills.
        bsdf.inputs["Roughness"].default_value = 0.2
        bsdf.inputs["Emission Color"].default_value = (*rgb, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 2.0
    elif fam in ("enamel", "porcelain"):
        bsdf.inputs["Roughness"].default_value = 0.25
        bsdf.inputs["Coat Weight"].default_value = 1.0
    elif fam in ("glass", "water"):
        bsdf.inputs["Roughness"].default_value = 0.05
        bsdf.inputs["Transmission Weight"].default_value = 1.0
    elif fam in ("fabric", "carpet", "felt"):
        bsdf.inputs["Roughness"].default_value = 0.9
        bsdf.inputs["Sheen Weight"].default_value = 0.6
    elif fam in ("laminate", "leather"):
        bsdf.inputs["Roughness"].default_value = 0.4
        bsdf.inputs["Coat Weight"].default_value = 0.3
    elif fam == "rubber":
        bsdf.inputs["Roughness"].default_value = 0.8
    elif fam == "decal":
        # Alpha-blended projected quads (P81); ``detail/decals.py`` wires the PNG and its
        # alpha into this material's tree, so stills show the texture over the placeholder.
        bsdf.inputs["Roughness"].default_value = 0.5
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
        else:  # Blender < 4.2
            mat.blend_method = "BLEND"
    else:
        bsdf.inputs["Roughness"].default_value = 0.6
    return mat


def assign(obj: bpy.types.Object, material_id: str) -> None:
    """Give every face of ``obj`` one slot named ``material_id``."""
    mat = get(material_id)
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.material_index = 0


def assign_where(obj: bpy.types.Object, material_id: str, predicate) -> int:
    """Add a slot for ``material_id`` and give it to the faces whose center satisfies ``predicate``.

    ``predicate(center: Vector, normal: Vector) -> bool`` in object space. Returns the face count.
    """
    mat = get(material_id)
    slots = [m.name for m in obj.data.materials]
    if material_id not in slots:
        obj.data.materials.append(mat)
        slots.append(material_id)
    index = slots.index(material_id)
    n = 0
    for poly in obj.data.polygons:
        if predicate(poly.center, poly.normal):
            poly.material_index = index
            n += 1
    return n


def slot_names(obj: bpy.types.Object) -> list[str]:
    """Material ids used by ``obj``'s slots, in slot order."""
    return [m.name for m in obj.data.materials if m is not None]
