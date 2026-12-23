# When a site needs something WWS does not have

Standing instruction from the user (23 Dec 2026): when a site being migrated needs an element or feature WWS lacks, build it in WWS as part of
the migration. Do not wait to be asked, and never put it in another element because that one happens to draw it (embeds once went
into Video: wrong name, wrong settings, and the published form ignored every click).

`wws-gaps.mjs` finds the gaps, `site-run.sh` runs it on every site, and `wws-offline-build.mjs` refuses to import while a `build` item is open.
The script finds and blocks; writing the element is the job of the agent running the migration.

1. **Look before building.** The report names unmerged ww-studio branches that may already have it. Also run
   `git -C $WWS_DIR branch -r --no-merged HEAD` and read the branch's doc. Bring that work over rather than writing a second version.
2. **Branch.** `codex/<name>` in `$WWS_DIR`, from the branch it is on. Never `develop` or `main`.
3. **Build it as a general WWS element**, not for the one site. Every place an element type is registered:

   | File in `project/` | What |
   |---|---|
   | `src/data/elementType.ts` | type, list, label, visual set; remove any alias that turned it into something else |
   | `src/data/canvasObjects.ts`, `src/types/wws.ts` | its fields |
   | `src/components/editor/canvas/CanvasObjectRenderer.tsx` | drawing: edit canvas, empty state, live |
   | `src/components/editor/properties/sections/`, `PropertiesPanel.tsx` | settings |
   | `src/components/editor/EditorLeftSidebar.tsx`, `src/data/editorData.ts` | Add panel; remove the greyed-out placeholder |
   | `src/components/editor/DockManager.tsx` | Layers icon |
   | `src/store/editorReducer.ts`, `src/utils/multiEdit.ts` | content is one value for every device, and is not copied across a multi-selection |
   | `src/utils/htmlToCanvas.ts`, `src/utils/wwsImporter.ts`, `scripts/check-compatibility.mjs` | import |
   | `src/lib/exportSite/renderPage.tsx` | the published page: anything a visitor uses needs `enableRealHover` |
   | `src/utils/exporterSupport.ts` | warn before publishing until a released exporter has it |

4. **Test in WWS:** `npx tsc --noEmit`, eslint on changed files, `npx vitest run`, `npm run test:golden` in `packages/exporter`, and a test of the published
   HTML. Then add it in the editor on localhost and use it.
5. **Tell the Runner:** `SUPPORT` and `ELEMENT` in `widgets.mjs`, the conversion in `transform.js`, `wws-check.mjs`'s widget list, a test in `test/gaps.test.mjs`.
6. **Prove it on the site:** `wws-gaps.mjs … --recheck`, `wws-offline-build.mjs … --again`, `wws-check.mjs`. Use it as a visitor would; seeing it is not enough.
7. **Report** what was built, on which branch, and what is still needed before it can go live.

Ask first: anything on the `decide` list (shop, login area), a new outside service or paid product, database changes, function deploys, exporter
releases, merges to `develop` or `main`, publishing. An element built here shows on localhost only until those happen.
