# WWS import playbook

How to get a recreated site into the WWS canvas looking and acting like it did in a normal browser, and what to do
when the verifier says it doesn't. Run the verifier first; every failure points at a section here.

```bash
node scripts/verify-recreation.mjs --site=<built or static site dir> --wws-dir=<ww-studio checkout> --out=recreation/layout/<client>
```

It writes `verify-report.json` and `verify-report.md`. A recreation is **not** import-ready until every check passes or
each failure is accepted in writing in the client's `RECREATION_REPORT.md`. Whatever it lists under *Approximations* and
*Not verified* is part of the handover.

How it works: the finished site is measured in a real browser at the three WWS device widths (1280 / 768 / 390), the
measured boxes are converted to WWS canvas objects (`scripts/manifest-to-canvas.mjs`), those are rendered by the actual
WWS static renderer, and the result is compared with the real page.

## Reading a failure

### heights
**Symptom:** converted page is taller/shorter than the real page.
**Causes:** an object missing or moved (check *links*, *images*), a section height that no longer matches the content, or
text that wraps differently because the font did not load.
**Fix:** open `native/_screenshots/<page>-<device>.png` beside `render/<page>-<device>.real.png`. Fix the converter if
objects are dropped, or the source if it relies on a construct WWS cannot hold (fixed positioning, 100vh, transforms).

### pixel-diff
**Symptom:** a render is more than the limit different from the real page.
**Causes, most common first:**
1. **Fonts:** the preview falls back unless the font is registered in WWS. Register it, then compare again by eye.
2. **Tablet column:** WWS lays out tablet in a 640px column inside a 768px viewport. Layouts using the full 768px are
   shifted into the column (reported as "content outside the 640px column"). Design the tablet layout inside 640px.
3. **Clipped images:** images cropped by an ancestor's `overflow:hidden` have no clip box in WWS (reported). Crop the
   image file itself instead.
4. **Layered or full-bleed backgrounds:** use an inline-style background on a section or a full-width shape.
Read `diff.png`: red is difference. A thin outline around text is anti-aliasing and is fine.

### links
**Symptom:** "N source links have no click action after conversion".
**Cause:** the link sits on something WWS cannot link. WWS stores links as click actions on buttons and images, as run
links inside text, and as menu items. A plain text block with `href` is not linkable.
**Fix:** make it a button (an `<a>` with its own background), an inline link inside a paragraph, a linked image, or part
of the nav. The converter does this automatically for those shapes; if a link is lost, extend `manifest-to-canvas.mjs`.

### images
**Symptom:** broken images. **Fix:** the file is missing or its path is wrong. Reference images from `/assets/...` files
in the repo, never hotlinks. Images saved as `.jpg` that were really transparent PNG/WebP lose their alpha; re-export them
from the original capture.

### overflow
**Symptom:** a page is wider than the viewport at a device width. **Fix:** remove fixed widths wider than the device,
negative margins and `100vw` elements. This is also a real bug in the source site.

### navigation
**Symptom:** a nav item does not navigate, the dropdown cannot reach children, or the hamburger is missing/cut off.
**Cause:** the nav must be a `<nav>` containing a `<ul>` of links. Dropdowns are `<details><summary>` or a nested `<ul>`.
The converter turns this into the native WWS menu widget (hamburger below the tablet breakpoint). The widget's mobile panel
is anchored with `menuMobilePanelAnchor` and sized with `menuMobilePanelWidth`; the converter measures the source's open
panel and sets both.

### tablet-column (the most common cause of a poor tablet import)
**How WWS lays out devices.** The editor canvas is exactly the *content column* wide: desktop 1024, **tablet 640**, mobile 390.
Objects are stored as positions in that column, and a published page renders them as **percentages of the column stretched to
the viewport** (`left: x/640*100%` inside a wrapper as wide as the viewport, max 1024). So:

- the editor/canvas tablet = the recreation in a browser **640px** wide, exactly;
- a published tablet at 768px is the same layout stretched 1.2x horizontally (fonts do not stretch). That is WWS's own
  behaviour for every site; it is not something a recreation can or should compensate for.

The verifier therefore measures the tablet at **640px** and renders the converted canvas as the 640px column. Design the
recreation so its tablet layout is correct at 640px (use `@media (min-width: 601px) and (max-width: 820px)` for tablet-only rules,
and make mobile `max-width: 600px`).

**Symptom:** clipped, squashed or mis-wrapped content at tablet. **Cause:** a layout built for 1024 (three 260px cards with 80px
gaps, a sidebar beside the article, two forms side by side) does not fit 640px. **Fix:** reflow multi-column layouts at
`max-width: 820px` (stack cards, drop the sidebar below the article, stack forms) and use side gutters that keep content inside
640px, e.g. `--gutter: max(20px, calc((100vw - 640px) / 2))`.

## Working from a live source site

The recreation workflow for a live client site (Weebly / WebWave / anything) now has these reusable steps:

1. `npm run capture -- <url>` : pages, screenshots, assets (resumable; linked files are downloaded as assets, not crawled).
2. `node scripts/outline-live.mjs --url=<page> --out=<dir> --width=1440|1024|390` : exact geometry and style of every element
   of the live page, reading-order text file included. Reveals content hidden until a scroll animation fires. This is the
   ground truth to tune CSS against (compare numbers, not just screenshots).
3. `node scripts/extract-blocks-live.mjs --url=<page> --select=<css> --out=<file>` : the page content as typed blocks
   (heading, paragraph with inline runs, list, images, columns, accordion, panel with background, embed). Templates render
   blocks, so content lives in `content.json` and is CMS-editable instead of hand-copied into HTML.
4. A small per-site adapter (`scripts/prepare-<client>.mjs`) assembles `content.json` from the blocks and rewrites asset URLs.
5. `node scripts/compare-to-source.mjs --site=<dir> --source=recreation/source/pages --out=<dir>` : does the recreation
   match the ORIGINAL (diff % and full-page height at 1440/1024/390)?
6. `npm run verify` : does the recreation survive WWS import (this playbook)? Both gates must pass.

## Known WWS limits (report these, they are not converter bugs)

| Limit | What to tell the client |
|---|---|
| WWS forms ignore source CSS (max 480px wide, WWS styling) | Style the form in WWS form settings |
| Only registered fonts render | Register each font in WWS before launch |
| Hamburger icon and panel use WWS styling | Layout and links match; icon/panel styling is WWS's own |
| Click actions run in editor/preview/published site only | Test links on a disposable WWS site after import |
| Inline SVG has no canvas object | Re-export the SVG as an image |
| Box shadows, gradients, per-run font size/family | Not represented; compare visually |
| Embedded video and third-party embeds (Jotform, TradeHQ, social buttons) appear only on the live site (offline preview blocks them) | Test on a disposable WWS site; social widgets are dropped |
| Typekit / Adobe fonts (e.g. brandon-grotesque) are licensed and are not self-hosted | Add an Adobe Fonts kit in WWS or choose a substitute |
| Hover/animation states | Not reproduced |

## Fixing a new pattern the right way

1. Reproduce it in `verify-recreation.mjs` output (a failing check or a visible diff).
2. Fix it in the **generator** (`scripts/manifest-to-canvas.mjs` or `scripts/measure-layout.mjs`), never in one client's site.
3. Re-run the verifier on every site in `recreation/layout/*` (`npm run verify:all`). Fixes that make one site pass and
   another fail are not fixes.
4. Add the pattern and its resolution to this playbook.
5. If the WWS canvas itself cannot represent it, add it to the limits table and propose a WWS Studio change to Tony
   instead of working around it silently.
