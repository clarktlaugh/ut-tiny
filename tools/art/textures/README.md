# CC0 texture packer (P64)

`npm run art:textures` (runs `bash tools/art/textures/run.sh`) rebuilds `public/maps/shared/textures/` (KTX2 sets, `detail/`, `index.json`).
Prerequisites, once: `npm run art:setup`, `npm ci --prefix tools/art`, `npm run art:fetch -- --res 1k`.
The script sources `tools/art/env.sh` itself. Re-running reproduces the directory byte for byte
(single-threaded encoders, seeded noise, no timestamps); `--set <id>` repacks one set (no index rewrite).

- Data lives in `tools/art/sources.json`: per set `id`, `source`, `families` (the `docs/ART.md` families it serves),
  `size` (packed edge, default 512), `tileMeters`, optional `detailPattern` (`weave`, `brushed`, `fine-brushed`)
  where the photo has no usable high frequency, optional `detail` (an extra `detail/<name>` pair from the set's own maps,
  for a set a material picks by id rather than by family: `Fabric020` writes `detail/towel`, P90). Swap a source by editing its `id`, then `art:fetch` and `art:textures`.
- Per set: `albedo` (sRGB, ETC1S), `normal` (linear), `orm` (AO, roughness, metalness; ETC1S). Per family: 512 px
  `detail/<family>-normal` and `-rough`, from the high-pass of the set's maps or the procedural pattern.
  `glass-clear` and `water-ripple` are procedural (no photo is useful); their index entries say so.
- Budget decisions (8 MB for `public/maps/shared/` through M5, 24 MB since P95 for the seven M6 maps; the laundry sets use about 7.2 MB): 1 k for floor, tile, concrete, wall, enamel, metal,
  wood and fabric, 512 for the rest; normals are ETC1S (`--normal_mode`), because UASTC with `--zcmp 18` costs about
  1.1 MB per 1 k normal. `ART_NORMAL_UASTC=1 npm run art:textures` switches normals back to UASTC (over budget today).
  Detail maps are 512, not 1 k, for the same reason. 2 k floor and wall do not fit.
