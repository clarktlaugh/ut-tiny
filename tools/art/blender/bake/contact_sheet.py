"""The bake's contact sheet (issue #143 acceptance): the lightmap atlas and six test spheres
lit by the probe grid, tonemapped like the game, as one JPEG.

Reads the packed bundle (``public/maps/<map>/art.json``, ``probes.bin``) and the baked atlas
EXR (``.cache/bake/<map>/atlas-0.exr``), so what is shown is what shipped. Each sphere is a
grey (albedo 0.5) ball shaded by trilinear SH9 sampled at a named spot of the room (the
same formula three.js' ``shGetIrradianceAt`` uses) with ACES filmic at the manifest exposure;
the atlas is tonemapped the same way. Writes ``docs/art/<map>/bake/contact-sheet.jpg``.

    tools/art/blender/run.sh bake/contact_sheet.py laundry
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import numpy as np  # noqa: E402

from bake import common  # noqa: E402
from lib import lighting  # noqa: E402

#: Where the test spheres stand (game meters): spots P76's tour will look at.
SPOTS = {
    "laundry": [
        ("floor centre", (0.0, 6.0, 0.0)),
        ("washer top", (24.0, 40.0, -30.0)),
        ("shelf", (14.0, 78.0, -42.0)),
        ("dryer drum", (48.0, 20.0, -22.0)),
        ("hose tunnel", (30.0, 8.0, -47.0)),
        ("sink", (-48.0, 40.0, 36.0)),
    ],
    # P106: the Kid's Bedroom's landmarks, a pawn's chest height over each.
    "bedroom": [
        ("rug", (2.0, 6.0, 2.0)),
        ("bed", (-50.0, 28.0, -10.0)),
        ("under bed", (-60.0, 4.0, -40.0)),
        ("toy chest", (-15.0, 26.0, -52.0)),
        ("desk", (54.0, 36.0, -12.0)),
        ("shelf top", (40.0, 54.0, -54.0)),
    ],
    # P115: the Kitchen's landmarks (KITCHEN_LANDMARKS), a pawn's chest height over each.
    "kitchen": [
        ("floor centre", (-10.0, 6.0, 0.0)),
        ("cutting board", (-16.0, 44.0, -58.0)),
        ("table top", (24.0, 36.0, 24.0)),
        ("in the fridge", (66.0, 7.0, -50.0)),
        ("in the pot", (30.0, 44.0, -52.0)),
        ("hood top", (34.0, 78.0, -65.0)),
    ],
    # P123: the Home Theater's landmarks (HOME_THEATER_LANDMARKS), a pawn's chest height over each.
    "theater": [
        ("carpet centre", (0.0, 6.0, -36.0)),
        ("popcorn bowl", (-16.0, 24.0, -16.0)),
        ("trench", (12.0, 22.0, 22.0)),
        ("back lane", (0.0, 40.0, 32.0)),
        ("bench", (-22.0, 24.0, -54.0)),
        ("tower top", (49.0, 62.0, -45.0)),
    ],
}
SPHERE_PX = 160
ALBEDO = 0.5


def _extra(p):
    p.add_argument("--bundle", default=None, help="bundle directory (default public/maps/<map>)")
    p.add_argument("--sheet", default=None, help="output JPEG (default docs/art/<map>/bake/contact-sheet.jpg)")


def sh_irradiance(coeffs: np.ndarray, n: np.ndarray) -> np.ndarray:
    """three.js ``shGetIrradianceAt`` for coefficients (9, 3) and normals (..., 3)."""
    x, y, z = n[..., 0:1], n[..., 1:2], n[..., 2:3]
    c = coeffs
    out = 0.886227 * c[0]
    out = out + 2.0 * 0.511664 * (c[1] * y + c[2] * z + c[3] * x)
    out = out + 2.0 * 0.429043 * (c[4] * x * y + c[5] * y * z + c[7] * x * z)
    out = out + 0.743125 * c[6] * z * z - 0.247708 * c[6]
    out = out + 0.429043 * c[8] * (x * x - y * y)
    return out


def sample_probes(probes: np.ndarray, bounds, dims, p) -> np.ndarray:
    """Trilinear SH9 at game position ``p`` (the renderer's lookup)."""
    lo = np.array([bounds["min"][k] for k in "xyz"])
    hi = np.array([bounds["max"][k] for k in "xyz"])
    d = np.array([dims[k] for k in "xyz"])
    f = np.clip((np.array(p) - lo) / np.where(hi > lo, hi - lo, 1.0), 0.0, 1.0) * (d - 1)
    i0 = np.floor(f).astype(int)
    i1 = np.minimum(i0 + 1, d - 1)
    t = f - i0
    out = np.zeros((9, 3))
    for dz, wz in ((0, 1 - t[2]), (1, t[2])):
        for dy, wy in ((0, 1 - t[1]), (1, t[1])):
            for dx, wx in ((0, 1 - t[0]), (1, t[0])):
                ix = i1[0] if dx else i0[0]
                iy = i1[1] if dy else i0[1]
                iz = i1[2] if dz else i0[2]
                out += wx * wy * wz * probes[(iz * d[1] + iy) * d[0] + ix]
    return out


def render_sphere(coeffs: np.ndarray, size: int) -> np.ndarray:
    """Linear radiance of a grey sphere lit by ``coeffs``, seen from +z, lit normals in game axes."""
    ys, xs = np.mgrid[0:size, 0:size]
    u = (xs + 0.5) / size * 2 - 1
    v = 1 - (ys + 0.5) / size * 2
    r2 = u * u + v * v
    inside = r2 <= 1.0
    w = np.sqrt(np.clip(1 - r2, 0, 1))
    n = np.stack([u, v, w], axis=-1)
    e = sh_irradiance(coeffs, n)
    radiance = np.clip(e, 0, None) * (ALBEDO / math.pi)
    radiance[~inside] = 0.0
    return radiance.astype(np.float32)


def main() -> None:
    args = common.parse_args("contact_sheet.py", _extra)
    bundle = common.ROOT / (args.bundle or f"public/maps/{args.map}")
    manifest = json.loads((bundle / "art.json").read_text())
    exposure = float(manifest["exposure"])
    dims = manifest["probes"]["dims"]
    n = dims["x"] * dims["y"] * dims["z"]
    probes = np.frombuffer((bundle / manifest["probes"]["file"]).read_bytes(), dtype="<f4").reshape(n, 9, 3)
    atlas = lighting.load_linear(args.out_dir / "atlas-0.exr")
    atlas_px = 1024
    step = max(1, atlas.shape[0] // atlas_px)
    atlas = atlas[::step, ::step] if step > 1 else atlas
    atlas_img = lighting.aces_tonemap(atlas, exposure)[::-1]  # row 0 at the top for the sheet

    spots = SPOTS.get(args.map, SPOTS["laundry"])
    gap = 16
    strip_h = SPHERE_PX + gap
    width = max(atlas_img.shape[1], len(spots) * (SPHERE_PX + gap) + gap)
    height = atlas_img.shape[0] + strip_h + gap
    sheet = np.full((height, width, 3), 0.12, dtype=np.float32)
    sheet[: atlas_img.shape[0], : atlas_img.shape[1]] = atlas_img
    y0 = atlas_img.shape[0] + gap
    for i, (name, pos) in enumerate(spots):
        coeffs = sample_probes(probes, manifest["probes"]["bounds"], dims, pos)
        ball = lighting.aces_tonemap(render_sphere(coeffs, SPHERE_PX), exposure)
        x0 = gap + i * (SPHERE_PX + gap)
        sheet[y0:y0 + SPHERE_PX, x0:x0 + SPHERE_PX] = np.where(
            (render_sphere(coeffs, SPHERE_PX) > 0).any(axis=-1, keepdims=True), ball, 0.12)
        print(f"sphere {i}: {name} at {pos}: ambient irradiance {0.886227 * coeffs[0].mean():.4f}")
    out = common.ROOT / (args.sheet or f"docs/art/{args.map}/bake/contact-sheet.jpg")
    out.parent.mkdir(parents=True, exist_ok=True)
    lighting.write_jpeg(sheet[::-1], out, quality=82)  # write_jpeg takes row 0 at the bottom
    legend = out.with_name("README.md")
    lines = [f"# {args.map} bake contact sheet", "",
             f"`contact-sheet.jpg`: the lightmap atlas (ACES at exposure {exposure}, irradiance) above six",
             "grey spheres lit only by the probe grid, left to right:", ""]
    lines += [f"{i + 1}. {name} at game ({pos[0]:g}, {pos[1]:g}, {pos[2]:g})" for i, (name, pos) in enumerate(spots)]
    lines += ["", "Rebuilt by `npm run art:bake`; see docs/ART.md section 14.", ""]
    legend.write_text("\n".join(lines))
    print(f"wrote {out} ({out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
