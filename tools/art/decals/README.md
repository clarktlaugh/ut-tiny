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
