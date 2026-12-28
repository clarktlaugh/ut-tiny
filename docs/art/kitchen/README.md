# Kitchen reference stills (P113)

Cycles, CPU, denoised, rendered by `npm run art:scene -- kitchen` from the six
`KITCHEN.cameras` poses at 960 × 540, tonemapped through three.js' ACES filmic at the
map exposure **38.0546** (Blender +5.25 stops, Standard view
transform; `docs/ART.md` section 13, Kitchen). The look target for the art renderer and
the art tour (P116). Props that have not merged are brush stand-ins (listed below).

| Still | Camera | Samples | Seconds |
| ----- | ------ | ------: | ------: |
| ![overview](overview.jpg) | `overview` | 128 | 53 |
| ![sink](sink.jpg) | `sink` | 128 | 62 |
| ![stove](stove.jpg) | `stove` | 128 | 65 |
| ![fridge](fridge.jpg) | `fridge` | 128 | 64 |
| ![table](table.jpg) | `table` | 128 | 62 |
| ![floor](floor.jpg) | `floor` | 128 | 52 |
| ![strips](strips.jpg) | `strips` (extra view) | 128 | 67 |
| ![fridgeinside](fridgeinside.jpg) | `fridgeinside` (extra view) | 128 | 58 |
| ![burners](burners.jpg) | `burners` (extra view) | 128 | 77 |

The three extra views are not `MapDef.cameras`: they frame what the design's light list
asks for and the six cameras do not reach (the under-cabinet strips on the backsplash at
counter height, the fresh-food room from inside the fridge, the two scheduled coils glowing
behind the pot); `EXTRA_LOOKS` in the scene script.

Lights (`lib/lighting.py` units):

- `Daylight`: sun, 5500 K, 800 lx (1.1713 W/m²), 45.1° up
- `Dome`: point, 3000 K, 2000 lm (2.9283 W), emitter radius 0.05 m
- `LedStrip1`: area strip 1.65 m, 4000 K, 297 lm (0.4348 W)
- `LedStrip2`: area strip 0.4 m, 4000 K, 72 lm (0.1054 W)
- `LedStrip3`: area strip 0.6 m, 4000 K, 108 lm (0.1581 W)
- `FridgeLamp`: point, 6500 K, 250 lm (0.366 W), emitter radius 0.015 m
- `ambient` 5000 K: grey-box only; the bake carries the indirect light
- `SkyFill`: area, 7500 K, 300 lx at the window (0.315 W)

Sun footprint (game meters): the window's corner rays reach the counter top at (x, z) (-42.4, -60.7), (-10.4, -60.7);
the floor at (-13.9, 13.6), (18.1, 13.6).

Loaded GLBs: `shell`, `cabinets`, `sink`, `counter_props`, `stove`, `fridge`. Brush stand-ins: `table`, `chairs`, `dog_bowl`, `kibble_bag`, `spill`, `spoon`, `cookbook`, `broom`. Uncovered brushes drawn as boxes:
0.
