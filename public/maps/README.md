# public/maps

Per-map art bundles (`<map>/`: `scene.glb`, `props/`, `lightmaps/`, `probes.bin`, `env.ktx2`,
`art.json`) and the texture sets they share (`shared/textures/<set>/`), served from the site
root as `/maps/...` by Vite in dev and preview and by Netlify in production. Everything here is
a render-only layer over the grey box: collision and the navmesh stay on the `MapDef` brushes.
Bakes are committed directly, within 40 MB per map and 24 MB for `shared/` (8 MB through M5,
raised by P95 for M6), never through Git LFS. The conventions (units, `MaterialId` naming, the
`art.json` schema, budgets) and the pipeline that writes these files are in
[`docs/ART.md`](../../docs/ART.md).

Directories (`docs/ART.md` section 5), one per map key, in build order:

| Directory   | Map key (`MapDef.name`) | Milestone |
| ----------- | ----------------------- | --------- |
| `laundry/`  | `laundry-room`          | M5        |
| `bedroom/`  | `kids-bedroom`          | M6        |
| `kitchen/`  | `kitchen`               | M6        |
| `theater/`  | `home-theater`          | M6        |
| `bathroom/` | `bathroom`              | M6        |
| `master/`   | `master-bedroom`        | M6        |
| `gameroom/` | `game-room`             | M6        |
| `basement/` | `basement`              | M6        |

An M6 directory appears with its map's integration packet; until then the map plays grey.
