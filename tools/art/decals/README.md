# Decal generators (P74)

SVG drawings in real millimetres (`spec.ts`, helpers in `svg.ts`), rasterised with `sharp`
and packed to KTX2 (ETC1S RGBA, sRGB, mipmaps) by `build.ts`:

```
bash tools/art/decals/run.sh                 # all decals + public/maps/laundry/decals/index.json
bash tools/art/decals/run.sh --only label-bleach
tools/art/blender/run.sh rooms/laundry_scene.py --no-stills   # places them (and the scatter), writes decals.glb, scatter.glb, detail.json
node tools/art/blender/detail/preview.ts --camera machines    # headless three.js check
npx vitest run tests/art/detail.test.ts
```

`index.json` is the interface: per decal the KTX2 file, size in real meters, pixels, the
material slot `decal-<name>`, a roughness hint and placement hints (target `<prop>:<part>`,
face, a game-space point, rotation, scale), which `tools/art/blender/detail/decals.py`
projects onto the assembled props. The PNGs Blender textures the stills with stay in
`.cache/decals/`. Brands are invented. Output is deterministic (seeded marks, one encoder
thread); text uses the first installed of DejaVu Sans, Inter, FreeSans, so regenerate on a
machine with DejaVu to reproduce the committed files byte for byte.

## The Kid's Bedroom (P105)

`bedroom.ts`: crayon drawings at knee height on three walls, die-cut stickers on the bed frame,
the headboard and the laptop's palm rest, worn paint on the toy chest's rim and a stencilled lid,
the hardbacks' spines as two label strips (book edges measured from `bookshelf.glb`, `BOOKS_A`
and `BOOKS_B`), and the train's livery on the three cars.

```
npm run art:decals -- bedroom                              # public/maps/bedroom/decals/*.ktx2 + index.json
npm run art:scene -- bedroom --no-stills                   # places them and detail/bedroom_scatter.py
npx vitest run tests/art/bedroom-detail.test.ts
```

An entry may carry `grid: [across, up]`, the projection grid `decals.py` builds instead of its
default 6 cells per 10 cm (the spine strips use 240 and 300 cells across, so the quads follow
each rounded spine). Decals on a mover (the train cars, which are modelled at their rest pose)
are recorded in `detail.json` with the mover's index, for the renderer to carry them along.

## The Kitchen (P114)

`kitchen.ts`: grout stains on the grout bed in front of the sink, the stove, the fridge and the
dog bowl (projected onto `shell:floor`, 7.5 mm under the tile tops, so they show only in the
grout lines), dried water marks on the granite round the sink and on the sill, the dried juice
round the spill (its halo follows the puddle outline of `floor_props.py`, whose seeded harmonics
are copied into the spec), scorch rings round the two scheduled back burners, greasy
fingerprints on the open fridge door and the freezer door, the cereal box's front panel, the
flour bag's label and the prints of the three novelty magnets.

```
npm run art:decals -- kitchen                              # public/maps/kitchen/decals/*.ktx2 + index.json
npm run art:scene -- kitchen --no-stills                   # places them and detail/kitchen_scatter.py
npx vitest run tests/art/kitchen-detail.test.ts
```

An entry may carry `minHitShare` (default 0.5), the share of its projection rays that must land
on the target: the scorch rings ask for 0.3, because the cooktop is cut out under each drip pan.

## The Home Theater (P122)

`theater.ts`: rubbed, scuffed leather on the two armrests' tops and the outer seat cushions'
fronts, ring stains on the coffee table (a water blush and a sticky soda ring), finger smudges on
the screen's gloss-black border (the chin by the standby LED and the right edge, kept off the
glass), the AV receiver's faceplate legends (2048 px over its 450 mm) and the indicator legends
printed on its display window, and the remote's printed top (legend rings round its three
button pads, which are geometry on top).

```
npm run art:decals -- theater                              # public/maps/theater/decals/*.ktx2 + index.json
npm run art:scene -- theater --no-stills                   # places them and detail/theater_scatter.py
npx vitest run tests/art/theater-detail.test.ts
```

The scatter (`detail/theater_scatter.py`) keeps floor items 2.5 game m clear of markers, not 4:
the trenches carry three vials, the rocket launcher, the remote's pads and a vial along 24 m, and
the trenches are where spilled popcorn goes.
