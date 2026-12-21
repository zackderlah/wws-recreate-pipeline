# Measured layout manifest (prototype)

Problem: the WWS GitHub importer estimates layout from source CSS, so a recreation that is correct in a
browser imports with different spacing, columns, crops and heights.

Prototype: measure the finished recreation in a real browser, then build WWS canvas objects from the
measured boxes. Nothing in WWS executes repository code; the measuring happens here, against the built site.

```bash
npm run layout:measure -- --dist=../client-recreation-wws/dist --out=recreation/layout/client
npm run layout:render  -- --dist=../client-recreation-wws/dist --manifest=recreation/layout/client      # browser rebuild from manifest
npm run layout:canvas  -- --manifest=recreation/layout/client                                           # -> manifest-canvas.json
npm run layout:native  -- --wws-dir=/path/to/ww-studio --canvas=recreation/layout/client/manifest-canvas.json \
                          --assets=../client-recreation-wws/public --out=recreation/layout/client/native
npm run layout:compare -- --real=recreation/layout/client/render --native=recreation/layout/client/native/_screenshots
```

- `measure-layout.mjs` records every visible text block (with inline runs and real line boxes), image, embed,
  form control, decorated box and the navigation structure at 1280 / **640** / 390 (the WWS editor columns: tablet is measured at
  its 640px canvas width), with computed style, z-order and ancestor clip.
- `render-layout-manifest.mjs` rebuilds each page from the manifest alone and pixel-compares it with the real page
  (upper bound on fidelity, no WWS involved).
- `manifest-to-canvas.mjs` maps the manifest to WWS canvas objects (text, image, shape, form, video) with
  tablet/mobile `breakpointOverrides`, and writes a list of what the canvas cannot express.
- `render-canvas-native.mjs` renders that canvas with the actual WWS static renderer.

Everything above is chained, with pass/fail checks and interaction tests, by `npm run verify` (see `docs/import-playbook.md`).
Status: Beyond Books and Airlec Australia both pass every check.

Known limits (reported in `manifest-canvas-report.json`): the 640px tablet column is narrower than the 768px
viewport (content is clamped in); per-run font family/size; inline SVG; ancestor `overflow` clipping; box shadows;
WWS forms ignore source CSS; fonts must be registered in WWS; only one section per page (no shared header/footer
or native menu yet); static preview does not run interactions.
