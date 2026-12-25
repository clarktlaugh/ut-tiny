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
