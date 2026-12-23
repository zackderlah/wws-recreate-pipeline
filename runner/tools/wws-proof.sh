#!/usr/bin/env bash
# Render a WWS draft snapshot with WWS's own exporter (exactly what Publish would build) and compare it to the original.
# usage: wws-proof.sh <name> <site repo> <origin> [widths]
set -e; R=$(cd "$(dirname "$0")/../.." && pwd); E=${WWS_DIR:-/home/johnny/.codex/worktrees/wws-measured-optimizer/combined}/project/packages/exporter/dist/cli.js   # WWS_DIR: the ww-studio checkout (branch local/preview-combined)
N=$1; SITE=$2; ORIGIN=$3; W=${4:-1440,1280,768,390}; O=$R/runner/state/wws-drafts/$N-site
rm -rf "$O"; node "$E" build --snapshot "$R/runner/state/wws-drafts/$N.json" --out "$O" > "$R/runner/state/wws-drafts/$N-build.log" 2>&1
node "$R/runner/tools/compare.mjs" --site="$SITE" --origin="$ORIGIN" --targetDir="$O" --out="$R/runner/state/proof/$N-wws" --widths="$W" 2>&1 | grep -E "^│" | tr -s ' '
