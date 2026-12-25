# Kid's Bedroom reference stills (P104)

Cycles, CPU, denoised, rendered by `npm run art:scene -- bedroom` from the six
`KIDS_BEDROOM.cameras` poses at 960 × 540, tonemapped through three.js' ACES filmic at the
map exposure **32.0** (Blender +5.00 stops, Standard view
transform; `docs/ART.md` section 13, Kid's Bedroom). The look target for the art renderer
and the art tour (P107). Props that have not merged are brush stand-ins (listed below).

| Still | Camera | Samples | Seconds |
| ----- | ------ | ------: | ------: |
| ![overview](overview.jpg) | `overview` | 128 | 100 |
| ![bed](bed.jpg) | `bed` | 128 | 104 |
| ![chest](chest.jpg) | `chest` | 128 | 93 |
| ![bookshelf](bookshelf.jpg) | `bookshelf` | 128 | 95 |
| ![desk](desk.jpg) | `desk` | 128 | 90 |
| ![train](train.jpg) | `train` | 128 | 78 |
| ![nightlight](nightlight.jpg) | `nightlight` (extra view) | 128 | 74 |
| ![underbed](underbed.jpg) | `underbed` (extra view) | 128 | 66 |
| ![bars](bars.jpg) | `bars` (extra view) | 128 | 76 |

The three extra views are not `MapDef.cameras`: they frame what the design's light list
asks for and the six cameras do not reach (the night-light's pool at the socket, the crawl
space under the bed, the blind bars on the carpet); `EXTRA_LOOKS` in the scene script.

Lights (`lib/lighting.py` units):

- `Bulb`: point, 2700 K, 1100 lm (1.6105 W), emitter radius 0.1 m
- `Daylight`: sun, 5500 K, 700 lx (1.0249 W/m²), 37.7° up
- `NightLight`: point, 2200 K, 20 lm (0.0293 W), emitter radius 0.012 m
- `LaptopScreen`: point, 6500 K, 40 lm (0.0586 W), emitter radius 0.03 m
- `ambient` 6000 K: grey-box only; the bake carries the indirect light
- `SkyFill`: area, 8000 K, 120 lx at the window (0.1455 W)

Sun footprint (game meters): the window's corner rays reach the floor at (x, z) (-26.0, -15.0), (-39.3, 35.0), (14.0, -15.0), (0.7, 35.0);
on the bed plateau: (-32.0, 7.5).

Loaded GLBs: `shell`, `bed`, `toy_chest`, `bookshelf`, `desk`, `chair`, `train`, `pads`, `night_light`. Brush stand-ins: `rug`. Uncovered brushes drawn as boxes:
0; jump pads as boxes: 0; train cars at their phase: 0.
