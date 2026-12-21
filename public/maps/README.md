# public/maps

Per-map art bundles (`<map>/`: `scene.glb`, `props/`, `lightmaps/`, `probes.bin`, `env.ktx2`,
`art.json`) and the texture sets they share (`shared/textures/<set>/`), served from the site
root as `/maps/...` by Vite in dev and preview and by Netlify in production. Everything here is
a render-only layer over the grey box: collision and the navmesh stay on the `MapDef` brushes.
Bakes are committed directly, within 40 MB per map and 8 MB for `shared/`, never through Git
LFS. The conventions (units, `MaterialId` naming, the `art.json` schema, budgets) and the
pipeline that writes these files are in [`docs/ART.md`](../../docs/ART.md).
