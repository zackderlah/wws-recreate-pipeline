# Setting up the WebWave → WWS migration on another computer

Everything is on GitHub except secrets and generated output (proof images, draft snapshots and builds under
`runner/state/`, all regenerable).

## 1. Clone, side by side in one folder (the scripts find each other by relative path)

```bash
mkdir -p ~/Documents/web && cd ~/Documents/web
git clone -b feature/migration-runner https://github.com/zackderlah/wws-recreate-pipeline.git wws-migration-runner
git clone -b prototype/measured-layout-manifest https://github.com/zackderlah/wws-recreate-pipeline.git wws-recreation-pipeline
for s in mregroup mobileroadworthy windscreenworks academy-basketball airlec beyondbooks integratedbc; do git clone https://github.com/zackderlah/$s-recreation-wws.git; done
(cd wws-recreation-pipeline && npm ci && npx playwright install chromium)
```

## 2. WWS (Working Websites Studio) — the copy the import and proofs run against

```bash
git clone -b local/preview-combined https://github.com/working-websites/ww-studio.git ~/wws-combined
cd ~/wws-combined/project && npm ci && (cd packages/exporter && npm ci && npm run build)
```

- Copy `project/.env.local` from this desktop **by hand** (USB / password manager). It holds keys and is not in git.
- Run it on the port the scripts expect: `npm run dev -- --port 5200`, then sign in yourself at http://127.0.0.1:5200.
- Tell the proof script where it is: `export WWS_DIR=~/wws-combined` (default is this desktop's path).

## 3. Local helpers (each in its own terminal)

```bash
python3 ~/Documents/web/wws-migration-runner/runner/tools/serve-tools.py                              # :5302, browser scripts + cfg
node ~/Documents/web/wws-migration-runner/runner/tools/receiver.mjs ~/Documents/web/wws-migration-runner/runner/state/wws-drafts   # :5299
```

Building a site needs Node 22.23.4 for the sandboxed build (`build-site.sh`, uses `bwrap`):
`npm i --prefix ~/Documents/web/wws-migration-runner/runner/state/tools/node22 node@22.23.4` (or set `NODE22_DIR`).

## 4. Per site

```bash
T=~/Documents/web/wws-migration-runner/runner/tools
$T/site-run.sh <slug> <origin> build     # dump, generate, build, public repo, cfg/<slug>.json
$T/site-run.sh <slug> <origin> import    # prints the two calls to paste in the signed-in WWS tab
$T/site-run.sh <slug> <origin> proof     # exporter render, pixel compare, site-check, RECREATION_REPORT.md
```

Proof images land in `runner/state/proof/<slug>-wws/`. Status of done sites: `runner/docs/site-queue.tsv`
(copy of `runner/state/site-queue.tsv` on the desktop).

## Notes for Claude on the laptop

`runner/docs/claude-memory/` is a copy of the desktop's Claude memory for this project (pipeline state, importer
quirks, the user's rules). Read it first.
