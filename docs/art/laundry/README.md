# Laundry room reference stills (P69)

Cycles, CPU, denoised, rendered by `tools/art/blender/run.sh rooms/laundry_scene.py` from the
six `LAUNDRY_ROOM.cameras` poses at 960 × 540, tonemapped through three.js' ACES filmic at the
map exposure **19.0273** (Blender +4.25 stops, Standard view
transform; `docs/ART.md` section 13). The look target for the art renderer (P72) and the art
tour (P76).

| Still | Camera | Samples | Seconds |
| ----- | ------ | ------: | ------: |
| ![overview](overview.jpg) | `overview` | 128 | 125 |
| ![machines](machines.jpg) | `machines` | 128 | 124 |
| ![shelf](shelf.jpg) | `shelf` | 128 | 127 |
| ![table](table.jpg) | `table` | 128 | 120 |
| ![sink](sink.jpg) | `sink` | 128 | 122 |
| ![hose](hose.jpg) | `hose` | 128 | 77 |

Lights (`lib/lighting.py` units):

- `Bulb`: point, 2700 K, 1600 lm (2.3426 W), globe radius 0.03 m
- `Daylight`: sun, 5500 K, 1500 lx (2.1962 W/m²)
- `ambient` 6500 K: grey-box only; the bake carries the indirect light
- `DrumLamp`: point, 2700 K, 80 lm (0.1171 W), globe radius 0.008 m
- `SkyFill`: area, 6500 K, 700 lx at the window (0.3099 W)

Loaded GLBs: `shell`, `washer`, `dryer`, `shelf`, `table`, `basket`, `ironing_board`, `sink`, `hose`, `clothesline`, `clothes_pile`, `floor_fixtures`. Brush stand-ins: none. Uncovered brushes drawn as boxes:
3.
