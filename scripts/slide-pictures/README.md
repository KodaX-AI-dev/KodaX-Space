# Pictures that come with Space

The sources of `apps/desktop/public/slide-pictures/`. Every picture is drawn by a shader written for
this project; no photographs or other people's assets are used.

- `veil.glsl`, `ridge.glsl`: folds of cloth and the mountain, drawn directly.
- `pt.glsl`: a small path tracer. A `.scene` file gives it shapes, materials, light and camera.
- `render.mjs`: runs a shader in Chromium on the GPU. `node render.mjs pt.glsl:cup.scene out.png 960 540 40 EXPO=.6 ...`
- `all.sh`: every picture with the settings it was made with, then `pack.py` (needs numpy and
  Pillow), which takes out noise and writes the JPEGs. All of it takes about half an hour.

A new picture also needs an entry in `packages/space-ipc-schema/src/slide-pictures.ts`.
