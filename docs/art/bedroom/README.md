# Kid's Bedroom reference stills (P104, P160)

Cycles, CPU, denoised, rendered by `npm run art:scene -- bedroom` from the six
`KIDS_BEDROOM.cameras` poses at 960 × 540, tonemapped through three.js' ACES filmic at the
map exposure **32.0** (Blender +5.00 stops, Standard view
transform; `docs/ART.md` section 13, Kid's Bedroom). The look target for the art renderer
and the art tour (P107). Props that have not merged are brush stand-ins (listed below).

| Still | Camera | Samples | Seconds |
| ----- | ------ | ------: | ------: |
| ![overview](overview.jpg) | `overview` | 128 | 129 |
| ![bed](bed.jpg) | `bed` | 128 | 118 |
| ![chest](chest.jpg) | `chest` | 128 | 206 |
| ![bookshelf](bookshelf.jpg) | `bookshelf` | 128 | 161 |
| ![desk](desk.jpg) | `desk` | 128 | 115 |
| ![train](train.jpg) | `train` | 128 | 106 |
| ![nightlight](nightlight.jpg) | `nightlight` (extra view) | 128 | 106 |
| ![underbed](underbed.jpg) | `underbed` (extra view) | 128 | 97 |
| ![bars](bars.jpg) | `bars` (extra view) | 128 | 109 |

The three extra views are not `MapDef.cameras`: they frame what the design's light list
asks for and the six cameras do not reach (the night-light's pool at the socket, the crawl
space under the bed, the blind bars on the carpet); `EXTRA_LOOKS` in the scene script.

Lights (`lib/lighting.py` units):

- `Bulb`: point, 2700 K, 1100 lm (1.6105 W), emitter radius 0.1 m
- `Daylight`: sun, 5500 K, 700 lx (1.0249 W/m²), 33.8° up
- `NightLight`: point, 2200 K, 20 lm (0.0293 W), emitter radius 0.012 m
- `LaptopScreen`: point, 6500 K, 40 lm (0.0586 W), emitter radius 0.03 m
- `ambient` 6000 K: grey-box only; the bake carries the indirect light
- `SkyFill`: area, 8000 K, 120 lx at the window (0.1455 W)

Sun footprint (game meters, direction (-0.5064, -0.557, 0.6583), 33.8° up): the
window's corner rays land at (x, y, z) (-46.7, 0.0, -17.5) on the floor; (-70.0, 14.4, 12.8) on the left wall; (-6.7, 0.0, -17.5) on the floor; (-43.1, 0.0, 29.8) on the floor. Corner rays on the bed plateau
(x, z): (-63.1, 3.8). Of a 24 × 24 grid of rays through the opening,
35 % land on the bed plateau and 0 % on the duvet ramp (it falls away from the window and the plateau's foot shades it).
The sun is the map's real-time shadow light (P160): the bake leaves its direct term to the
renderer's `DirectionalLight`, whose shadow camera is fitted to this patch.

Loaded GLBs: `shell`, `bed`, `toy_chest`, `bookshelf`, `desk`, `chair`, `train`, `pads`, `night_light`. Brush stand-ins: `rug`. Uncovered brushes drawn as boxes:
0; jump pads as boxes: 0; train cars at their phase: 0.
