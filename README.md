# ut-tiny

A tiny-scale Unreal Tournament-style arena shooter in the browser: you are a few centimetres
tall, fighting among the washing machines of a laundry room. TypeScript, Vite, Three.js and
Rapier; deterministic simulation, bots, eight weapons, touch controls for phones.

**Play and try the demos:** the demo hub is at `/demos/` on the Netlify site (and under
`npm run dev`).

## Run

Node 22 (see `.nvmrc`).

```
npm install
npm run dev        # dev server, demos at /demos/ (dev:lan to open from a phone)
npm run preview    # production build served locally (preview:lan for a phone)
npm run check      # typecheck, lint, format check, tests, build
```

## Art pipeline

The laundry room's realistic look is baked offline by a Blender-by-script pipeline in
`tools/art/` (`npm run art:setup`, then the `art:*` scripts) and committed as bundles under
`public/maps/`. It is render-only; collision stays on the grey-box brushes. See
[`docs/ART.md`](docs/ART.md).

## Project docs

`docs/DESIGN.md` (design), `docs/BACKLOG.md` (packets), `docs/STATUS.md` (current state),
`docs/AUTOMATION.md` (how the sessions work), `CLAUDE.md` (instructions for Claude Code).
