# Laptop guide: pick up the WebWave → WWS migration

Written 2026-12-22 for working away from the desktop. Everything committed on the desktop is on GitHub. Follow the steps in order.

## 0. What you need first
- `git`, `node` (20+), `npm`, `python3`, `gh` (GitHub CLI, signed in: `gh auth login`)
- Linux or macOS. The sandboxed site build (`build-site.sh`) uses `bwrap` (Linux only); everything else works anywhere.
- Access to the private repo `working-websites/ww-studio` (sign in with the GitHub account that has it).
- **By hand from the desktop** (never in git): WWS `project/.env.local`. Put it on a USB stick or in your password manager.

## 1. Pull everything (one folder, side by side)

```bash
mkdir -p ~/Documents/web && cd ~/Documents/web
git clone -b feature/migration-runner https://github.com/zackderlah/wws-recreate-pipeline.git wws-migration-runner
git clone -b prototype/measured-layout-manifest https://github.com/zackderlah/wws-recreate-pipeline.git wws-recreation-pipeline
for s in mregroup mobileroadworthy windscreenworks academy-basketball airlec beyondbooks integratedbc; do
  git clone https://github.com/zackderlah/$s-recreation-wws.git
done
```

The scripts find each other by relative path, so keep these folder names and keep them in the same parent folder.

Install the pipeline's dependencies (the runner uses its Playwright and image libraries):

```bash
cd ~/Documents/web/wws-recreation-pipeline && npm ci && npx playwright install chromium
```

## 2. WWS (Working Websites Studio)

```bash
git clone -b local/preview-combined https://github.com/working-websites/ww-studio.git ~/wws-combined
cd ~/wws-combined/project && npm ci
cp /path/from/usb/.env.local .env.local          # keys: copy by hand, never commit
(cd packages/exporter && npm ci && npm run build)   # needed for proofs (renders what Publish builds)
npm run dev -- --port 5200                          # http://127.0.0.1:5200, then sign in yourself
export WWS_DIR=~/wws-combined                       # tells proof script where WWS is
```

`local/preview-combined` carries the button-cursor fix (commit `3b0b7bfb`) on top of the measured-import work.

## 3. Helpers (each in its own terminal)

```bash
python3 ~/Documents/web/wws-migration-runner/runner/tools/serve-tools.py      # :5302, serves the browser scripts + cfg/
node ~/Documents/web/wws-migration-runner/runner/tools/receiver.mjs ~/Documents/web/wws-migration-runner/runner/state/wws-drafts   # :5299
```

Node 22.23.4 for the sandboxed site builds:

```bash
npm i --prefix ~/Documents/web/wws-migration-runner/runner/state/tools/node22 node@22.23.4
```

## 4. Doing a site

```bash
T=~/Documents/web/wws-migration-runner/runner/tools
$T/site-run.sh <slug> <https://origin> build     # dump, generate, build, create public repo, writes cfg/<slug>.json
$T/site-run.sh <slug> <https://origin> import    # prints two calls to paste in the signed-in WWS tab
$T/site-run.sh <slug> <https://origin> proof     # exporter render, pixel compare, link/hover/content checks, report
```

- **Import** (pasted in the browser tab at `127.0.0.1:5200`): the first call re-imports from GitHub and applies the saved settings from the websites **list page** (never with that site's editor open, because autosave would overwrite it). The second call runs the editor check inside the site's editor.
- A site not yet imported on this machine returns `needsWizard`: use *Migrate Website → Import from GitHub* with the repo URL, then run the first call again.
- Show the side-by-side images in `runner/state/proof/<slug>-wws/` before calling a site done.
- The WWS drafts live in the WWS **database**, not in git. On a new machine, every site is imported fresh from its GitHub repo, so the saved draft from the desktop isn't carried over. That's expected: the import + post-import reproduces it.

## 5. State of the work (as of 2026-12-22)

| Site | Pixel difference vs original | Open findings from the new checks |
|---|---|---|
| mobileroadworthy | 0.4–4.6% | phone icon not linked at 390 px; footer text boxes wider than the page (hidden in editor) |
| mregroup | 0.9–9.4% (About Us at 768 px 28%: original was mid-fade) | header phone number not linked on inner pages; hidden images and out-of-bounds objects on mobile in the editor |
| windscreenworks | 1.6–6.3% | Facebook link missing; footer link "Windscreen Replacement" not clickable in the line gap; 16 hidden / 18 out of bounds in the editor (page-heading boxes, mobile contact form) |

Each site repo's `RECREATION_REPORT.md` has the detail. `runner/docs/site-queue.tsv` is a copy of the desktop's queue.

**Next steps agreed:** fix those findings, then make the WWS changes that replace the post-import workarounds (an import settings file in the repo, a Button border, editor layering), then continue with the next sites on the WebWave list.

## 6. Work that was uncommitted on the desktop

Saved on `wip/desktop-2026-12-22/<branch>` branches in the same repos:

| Repo | Branch to look at |
|---|---|
| ww-studio | `wip/desktop-2026-12-22/codex/wws-status`, `.../codex/layout-adjust`, `.../codex/ai-add-remove` |
| riccis-site (private) | `wip/desktop-2026-12-22/main` (Stripe replacing Square, 18 files) |
| venaversefinal, airlec, integratedbc, beyondbooks | `wip/desktop-2026-12-22/main` (beyondbooks: `.../codex/wws-ingestion-acceptance`) |

To continue one: `git fetch && git switch -c wip-continue origin/wip/desktop-2026-12-22/<branch>`.

## 7. Claude on the laptop

Start Claude Code in `~/Documents/web/wws-migration-runner` and tell it to read this file and `runner/docs/claude-memory/` first. Those notes hold the importer quirks, the pipeline state and the standing rules: **no publishing, no deleting, no Sheet writes, no form submissions, no DNS changes, never type passwords or tokens (you sign in), don't change WWS unless you say so.**

## 8. Quick checks that everything works

```bash
cd ~/Documents/web/wws-migration-runner/runner/tools && bash -n site-run.sh && node --check site-check.mjs && echo syntax ok
curl -s -o /dev/null -w "tools %{http_code}\n" http://127.0.0.1:5302/wws-import-site.js
curl -s -o /dev/null -w "WWS %{http_code}\n" http://127.0.0.1:5200/
```

## 9. Back on the desktop

Before leaving the laptop: commit and push the runner (`git push`), then on the desktop `git pull`. Don't edit the same branch in both places at once.
