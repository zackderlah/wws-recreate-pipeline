# Local migration runner (first pass: dry run only)

```bash
npm run runner:dry-run     # plan only: claims in an in-memory DB, builds commands, runs nothing
npm run runner:test        # locking, lease fencing, provider policy, remote verification
npm run runner:qa -- --site=<dist> --source=<recreation/source dir> --pipeline=<pipeline checkout> --out=<dir>
```

- State: `runner/state/` (git-ignored). SQLite per canonical site, one workspace per attempt, artifacts keyed by input hash.
- Reuses the pipeline's `src/capture.ts`, static server, route helpers and pixelmatch comparison from `--pipeline`.
- Sheet is read through a read-only snapshot (`fixtures/sheet-snapshot.json`); the runner holds no Sheets or GitHub credentials.
- Providers are disabled unless they can prove the policy; see `config/policy.json` attestations.

## Migrating a site (WordPress, Wix, Weebly, Squarespace, Duda, hand-built, WebWave)

```bash
node tools/site-audit.mjs https://client.com.au                       # 1. can it move, and what would be lost?
tools/site-run.sh <slug> <origin> build                               # 2. capture, build, public repo (creates it), cfg/<slug>.json
node tools/wws-gaps.mjs <origin> <slug>                               #    (run by step 2) what WWS has no element for: build that first
node tools/wws-offline-build.mjs <site repo> <slug>                   # 3. WWS's own import, offline; --again after changing transform.js
WWS_DIR=<ww-studio> node tools/wws-check.mjs <site repo> <slug> <origin>   # 4. proof images, checks and a score out of 100
```

5. First time only: WWS, Migrate Website -> Import from GitHub, with the repo URL. Then, on the Websites list (never with the editor open):
`window.SLUG='<slug>'; (0,eval)(await (await fetch('http://127.0.0.1:5302/wws-apply-pages.js')).text())` (needs `serve-tools.py`). It replaces the
draft's pages and never publishes.

| File | What it does |
|---|---|
| `widgets.mjs` | finds accordions, tabs, sliders and what else a page uses; `SUPPORT` says what WWS and the runner do with each |
| `site-dump.mjs` | captures any site except WebWave (`webwave-dump.mjs`), widgets included |
| `wws-gaps.mjs` | compares what the site uses with the elements in WWS's own code; blocks the import until missing ones are built: [docs/ADD-WWS-ELEMENT.md](docs/ADD-WWS-ELEMENT.md) |
| `transform.js` | everything done to imported pages: real widgets, drop-down menus, form hints and room, links on pictures, layering |
| `site-audit.mjs` | one site: a report; `--list=sites.txt --out=dir`: `SURVEY.md`, features ranked for WWS |

WWS behaviour the runner works around (worth fixing in WWS):
- A published Video ignores clicks: its iframe is drawn as on the edit canvas (`pointer-events: none`). Embed is fixed; Video is not.
- Published images cannot be links (only Buttons can): a clear Button is laid over them.
- Boxes that stretch with the window are drawn above the column's text and block clicks.
- The import can measure a page before its styles are in, and keep the wrong layout without a warning; and it has 90 s for a whole site.
- The phone snapshot crashes when hidden text follows anything but text.
- An empty attribute before `style` (`target=`) makes the importer drop the style.

Not captured: hover effects, sticky headers, scroll animations, script-drawn maps, pages behind a login.
