#!/usr/bin/env bash
# One command per WebWave site, in phases, with ONE human checkpoint (the WWS import).
#   site-run.sh <slug> <origin> [phase] [--routes=/,/a,/b] [--cdn=https://x.kxcdn.com]
# phases (default: build):
#   import  print the two browser-tab calls (re-import + post-import from cfg/<slug>.json, then the editor check)
#   build   dump (gentle, sequential) -> generate (scale-up 1.25) -> build in the sandbox -> repo README -> public GitHub repo + push
#   proof   after you imported: render the posted draft snapshot with WWS's exporter, compare, write RECREATION_REPORT.md
#   status  show where this site stands
# Between build and proof (the checkpoint, you):
#   1. WWS (127.0.0.1:5200, signed in): Migrate Website -> Import from GitHub -> the repo URL printed by `build` (public, no token).
#   2. Run runner/tools/wws-post-import.js in that editor tab (set CFG: id from the editor URL, name=<slug>, menu from the printed hint).
#      It applies transparent background + scale-up 1.25 + hamburger, and POSTs the draft to the receiver (127.0.0.1:5299).
# Never publishes, deletes, submits forms, writes the Sheet or types credentials. One site at a time; WebWave pages load
# one after another with pauses (parallel loads get the host blocked).
set -euo pipefail
SLUG=${1:?slug}; ORIGIN=${2:?origin}; PHASE=${3:-build}; shift $(( $# > 3 ? 3 : $# )) || true
ROUTES=""; HAMB=""; CDN=""
for a in "$@"; do case $a in --routes=*) ROUTES=${a#*=};; --hamburger=*) HAMB=${a#*=};; --cdn=*) CDN=${a#*=};; esac; done
R=$(cd "$(dirname "$0")/../.." && pwd); T=$R/runner/tools; WEB=$(dirname "$R")   # site repos are siblings of this checkout
NAME=${REPO_NAME:-$SLUG-recreation-wws}; SITE=$WEB/$NAME; OWNER=zackderlah; PROOF=$R/runner/state/proof/$SLUG-wws
QUEUE=$R/runner/state/site-queue.tsv; ORIGIN=${ORIGIN%/}
mark() { mkdir -p "$(dirname "$QUEUE")"; touch "$QUEUE"; grep -v "^$SLUG	" "$QUEUE" > "$QUEUE.tmp" || true; printf '%s\t%s\t%s\t%s\n' "$SLUG" "$1" "$(date -Is)" "$2" >> "$QUEUE.tmp"; mv "$QUEUE.tmp" "$QUEUE"; echo "[$SLUG] $1 $2"; }
UA="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"  # the WebWave hosts ignore UA-less curl
slug_of() { p=${1#/}; p=${p%/}; p=${p%.html}; p=${p%.php}; if [ -z "$p" ] || [ "$p" = index ]; then echo home; else echo "$p" | tr '/' '-'; fi; }

status() { grep "^$SLUG	" "$QUEUE" 2>/dev/null || echo "$SLUG: not started"; }

build() {
  mkdir -p "$SITE/recreation/dump"; cd "$SITE"; [ -d .git ] || git init -q -b main
  # platform: WebWave has its own capture step (and CDN, and gentle pacing); every other site goes through site-dump.mjs
  HOMEPAGE=$(curl -sL -A "$UA" --retry 3 --max-time 60 "$ORIGIN/" || true)   # in a variable: grep -q on a pipe would fail under pipefail
  DUMP=site-dump.mjs; PLATFORM=dom
  if grep -qE 'kxcdn\.com|class="[^"]*w-object' <<< "$HOMEPAGE"; then PLATFORM=webwave; DUMP=webwave-dump.mjs; fi
  [ -n "$ROUTES" ] || ROUTES=$(node "$T/discover-routes.mjs" "$ORIGIN")
  if [ $PLATFORM = webwave ]; then
    [ -n "$CDN" ] || CDN=$(grep -o 'https://[a-z0-9-]*\.kxcdn\.com' <<< "$HOMEPAGE" | head -1 || true)
    [ -n "$CDN" ] || { echo "WebWave site but no kxcdn.com CDN host found; pass --cdn="; exit 1; }
  else CDN=none; fi
  echo "platform: $PLATFORM"
  echo "routes: $ROUTES"
  mark dumping "cdn=$CDN"
  IFS=, read -ra RS <<< "$ROUTES"
  for r in "${RS[@]}"; do
    s=$(slug_of "$r")
    if [ -f "recreation/dump/$s/dump.json" ]; then echo "have $s"; continue; fi
    node "$T/$DUMP" --url="$ORIGIN$r" --base="$ORIGIN/" --out="recreation/dump/$s" --widths=1440,1024,768,390 --cdn="$CDN" --pause=$([ $PLATFORM = webwave ] && echo 4000 || echo 0)
    [ $PLATFORM = webwave ] && sleep 20 || sleep 2   # pause between pages: WebWave hosts block fast sequential loads
  done
  mark dumped "$ROUTES"
  # what does this site use that WWS has no element for? (state/gaps/<slug>.json; wws-offline-build.mjs refuses to import while something is missing)
  node "$T/wws-gaps.mjs" "$ORIGIN" "$SLUG" --pages=$(( ${#RS[@]} + 1 )) --tabs=$([ $PLATFORM = webwave ] && echo 1 || echo 4) || echo "[$SLUG] gap check: see above"
  # generate: scaffold writes src/ (+ package files), SCALE puts the desktop at 1/1.25 for WWS's scale-up
  SCALE=1.25 bash "$T/astro-template/scaffold.sh" "$SITE" "$ORIGIN" "$NAME"
  # source screenshots (also used to crop embedded-map posters), then regenerate so the posters use them
  node "$T/compare.mjs" --site="$SITE" --origin="$ORIGIN" --out="$PROOF" --cdn="$CDN" --widths=1440,1280,768,390 --sourceOnly=1
  SCALE=1.25 bash "$T/astro-template/scaffold.sh" "$SITE" "$ORIGIN" "$NAME"
  "$T/build-site.sh" "$SITE"
  [ -f dist/index.html ] || { echo "build produced no dist/index.html"; exit 1; }
  mark built ""
  [ -f README.md ] || cat > README.md <<E
# $SLUG — WWS recreation

Static Astro recreation of $ORIGIN for import into Working Websites Studio (New Website -> Import from GitHub).

- Routes: $ROUTES (one page file per URL in \`src/pages\`).
- Editable copy, links, image paths, menu and form labels: \`src/cms/content.json\` (route-keyed \`pageContent\`).
- Layout: \`src/styles/layout.css\`, generated from the live site's measured geometry at 1440 / 1024 / 768 / 390 px.
- Images and icons: \`public/assets/\` (no hotlinks). Forms do not submit (no endpoint wired).

Build: Node >= 22.23.4, \`npm ci && npm run build\`.
E
  [ -f RECREATION_REPORT.md ] || printf '# Recreation report — %s\n\nSource: %s\n\nWWS import proof pending.\n' "$SLUG" "$ORIGIN" > RECREATION_REPORT.md
  git add -A; git -c user.name=Zack -c user.email=noreply@users.noreply.github.com commit -qm "Recreate $ORIGIN for WWS import

Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>" || true
  if ! git remote get-url origin >/dev/null 2>&1; then gh repo create "$OWNER/$NAME" --public --source=. --push --description "WWS recreation of $ORIGIN"; else git push -q origin HEAD; fi
  [ "$(gh repo view "$OWNER/$NAME" --json visibility -q .visibility)" = PUBLIC ] || { echo "repo is not public"; exit 1; }
  mark pushed "https://github.com/$OWNER/$NAME"
  node "$T/make-cfg.mjs" "$SITE" "$SLUG" "https://github.com/$OWNER/$NAME"   # cfg/<slug>.json for the import phase
  # hamburger hint from the dump (menu.mobile at 1440 / 768 / 390)
  node -e "
    const fs=require('fs');const d=JSON.parse(fs.readFileSync('recreation/dump/$(slug_of "${RS[0]}")/dump.json','utf8'));
    const m=bp=>(d[bp].objects.find(o=>o.menu)||{}).menu; const f=bp=>!!(m(bp)&&m(bp).mobile);
    console.log('menu hint for wws-post-import.js CFG: menu: { desktop: '+f('1440')+', tablet: '+f('768')+', mobile: '+f('390')+' }');
    const vert=[]; for(const o of d['1440'].objects){const it=o.menu&&o.menu.items.filter(i=>i.level===0&&i.vis); if(it&&it.length>1&&it[1].box[1]>=it[0].box[1]+it[0].box[3]-2&&Math.abs(it[1].box[0]-it[0].box[0])<4) vert.push(it[0].label);}
    if(vert.length) console.log('vertical menus: verticalMenus: '+JSON.stringify(vert));
    const seen=new Set(), hv=[]; for(const sl of fs.readdirSync('recreation/dump')){ const dd=JSON.parse(fs.readFileSync('recreation/dump/'+sl+'/dump.json','utf8')); for(const h of dd.hovers||[]){ const k=h.before.text+'|'+h.after.text+'|'+h.after.bg; if(seen.has(k)) continue; seen.add(k); hv.push({text:h.before.text, rect:h.rect, href:h.after.href, sameText:h.before.text===h.after.text, after:{text:h.after.text,bg:h.after.bg,color:h.after.color}}); } }
    if(hv.length) console.log('hover states: hovers: '+JSON.stringify(hv));"
  cat <<E

CHECKPOINT (you): import https://github.com/$OWNER/$NAME in WWS (127.0.0.1:5200), then run wws-post-import.js with name='$SLUG'.
Then:  "$T/site-run.sh" $SLUG $ORIGIN proof
E
  # receiver for the draft snapshot
  curl -s -o /dev/null --max-time 2 http://127.0.0.1:5299/ || { nohup node "$T/receiver.mjs" "$R/runner/state/wws-drafts" >/dev/null 2>&1 & sleep 1; echo "receiver started on 127.0.0.1:5299"; }
  mark awaiting-import ""
}

proof() {
  [ -f "$R/runner/state/wws-drafts/$SLUG.json" ] || { echo "no draft snapshot at runner/state/wws-drafts/$SLUG.json: do the checkpoint first"; exit 1; }
    "$T/wws-proof.sh" "$SLUG" "$SITE" "$ORIGIN" 1440,1280,768,390
  # beyond pixels: interaction/cursor, links, content and hover on the export (editor results come from the import phase)
  node "$T/site-check.mjs" "$SITE" "$R/runner/state/wws-drafts/$SLUG-site" "$PROOF" || echo "[$SLUG] checks FAILED: see $PROOF/checks.json"
  [ -f "$R/runner/state/wws-drafts/$SLUG-editor.json" ] || echo "[$SLUG] no editor check yet: run editor-check.js in the editor (import phase step 2)"
  node "$T/write-report.mjs" "$SITE" "$ORIGIN" "$PROOF" "$SLUG"
  cd "$SITE"; git add -A; git -c user.name=Zack -c user.email=noreply@users.noreply.github.com commit -qm "Record WWS import proof

Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>" || true; git push -q origin HEAD
  mark proof-ready "images in $PROOF (show them to the user before calling the site done)"
}

import_hint() {   # the import runs in the signed-in WWS browser tab (nothing here can sign in): two calls, both read cfg/<slug>.json
  curl -s -o /dev/null --max-time 2 http://127.0.0.1:5302/ || echo "start the tools server first: python3 $T/serve-tools.py &"
  curl -s -o /dev/null --max-time 2 http://127.0.0.1:5299/ || { nohup node "$T/receiver.mjs" "$R/runner/state/wws-drafts" >/dev/null 2>&1 & sleep 1; }
  cat <<E
1. On 127.0.0.1:5200/websites (no editor open):
   window.SLUG='$SLUG'; (0,eval)(await (await fetch('http://127.0.0.1:5302/wws-import-site.js?'+Date.now())).text())
   (returns { needsWizard } for a first import: use Migrate Website -> Import from GitHub with that URL, then run it again)
2. Open the returned editor URL, then:
   window.SLUG='$SLUG'; (0,eval)(await (await fetch('http://127.0.0.1:5302/editor-check.js?'+Date.now())).text())
Then: "$T/site-run.sh" $SLUG $ORIGIN proof
E
  mark awaiting-import ""
}

case $PHASE in build) build;; import) import_hint;; proof) proof;; status) status;; *) echo "phase: build|import|proof|status"; exit 2;; esac
