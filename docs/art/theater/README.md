# Home Theater reference stills (P121)

Cycles, CPU, denoised, rendered by `npm run art:scene -- theater` from the six
`HOME_THEATER.cameras` poses at 960 × 540, tonemapped through three.js' ACES filmic at the
map exposure **22.6274** (Blender +4.50 stops: metered
+6.00 by the middle-grey rule, opened down -1.50 for the
dim room; Standard view transform; `docs/ART.md` section 13, Home Theater). The look target
for the art renderer and the art tour (P124). Props that have not merged are brush stand-ins
(listed below).

| Still | Camera | Samples | Seconds | Exposed luminance p5 / p50 / p95 |
| ----- | ------ | ------: | ------: | -------------------------------- |
| ![overview](overview.jpg) | `overview` | 128 | 73 | 0.017 / 0.084 / 0.32 |
| ![screen](screen.jpg) | `screen` | 128 | 76 | 0.015 / 0.055 / 0.51 |
| ![couch](couch.jpg) | `couch` | 128 | 70 | 0.013 / 0.065 / 0.28 |
| ![table](table.jpg) | `table` | 128 | 71 | 0.011 / 0.059 / 0.88 |
| ![sub](sub.jpg) | `sub` | 128 | 68 | 0.015 / 0.077 / 0.35 |
| ![bezel](bezel.jpg) | `bezel` | 128 | 68 | 0.025 / 0.065 / 0.88 |
| ![trench](trench.jpg) | `trench` (extra view) | 128 | 62 | 0.002 / 0.014 / 0.88 |
| ![sconce](sconce.jpg) | `sconce` (extra view) | 128 | 66 | 0.039 / 0.160 / 0.22 |
| ![door](door.jpg) | `door` (extra view) | 128 | 64 | 0.036 / 0.129 / 0.25 |

The three extra views are not `MapDef.cameras`: they frame what the design's light list
asks for and the six cameras do not reach (the right trench at pawn height, lit by bounce
off the cushions; the left sconce's warm glow on the wall; the dark side of the room from the
bench back to the door, which must still read); `EXTRA_LOOKS` in the scene script. The
exposed luminance columns are the frame's linear luminance × exposure before the tonemap:
0.18 is middle grey, 1 is ACES' knee, and a p5 over 0.01 means the shadows keep tone.

Lights (`lib/lighting.py` units):

- `Screen`: 180° spot facing the room, smoothstep(cos θ) lobe, 6500 K, 1200 lm (7.0278 W), emitter radius 0.2 m (the real-time shadow light: its direct term is not baked)
- `SconceLeft`: point, 2700 K, 60 lm (0.0878 W), emitter radius 0.02 m
- `SconceRight`: point, 2700 K, 60 lm (0.0878 W), emitter radius 0.02 m
- `ReceiverDisplay`: point, 5000 K, 6 lm (0.0088 W), emitter radius 0.01 m
- `ambient` 6500 K: grey-box only; the bake carries the indirect light
- `Tealight`: point, 1850 K, 12 lm (0.0176 W), emitter radius 0.004 m

The screen glass draws the loop's mean colour for the camera only at 48 cd/m²
(0.0703 W/m²/sr, 45 % of it centre-weighted); the `Screen`
point light carries the light it throws.

Loaded GLBs: `shell`, `couch`, `coffee_table`, `screen`, `speakers`, `console`. Brush stand-ins: `bench_blanket`, `bean_bag`, `floor_cushions`. Uncovered brushes drawn as boxes:
0.
