#!/usr/bin/env bash
# usage: scaffold.sh <site dir> <origin> <package name>
set -e; T=$(cd "$(dirname "$0")" && pwd); SITE=$1; ORIGIN=$2; NAME=$3
mkdir -p "$SITE"/src/{pages,cms,styles} "$SITE/public/assets"; cp -r "$T"/src/layouts "$T"/src/components "$SITE/src/"
node "$T/../webwave-to-astro.mjs" --site="$SITE" --origin="$ORIGIN" ${SCALE:+--scale-desktop=$SCALE}
for r in $(node -e "console.log(Object.keys(require('$SITE/src/cms/content.json').pageContent).join(' '))"); do f=$([ "$r" = "/" ] && echo index || echo ${r#/}); sed "s#__ROUTE__#$r#g" "$T/page.astro.tpl" > "$SITE/src/pages/$f.astro"; done
sed "s/academy-basketball-recreation-wws/$NAME/" "$T/package.json.tpl" > "$SITE/package.json"; sed "s/academy-basketball-recreation-wws/$NAME/g" "$T/package-lock.json.tpl" > "$SITE/package-lock.json"
printf 'node_modules\ndist\n.astro\nrecreation/\n.env*\ncapture.log\n' > "$SITE/.gitignore"
printf "import { defineConfig } from 'astro/config';\nexport default defineConfig({ site: '%s' });\n" "$ORIGIN" > "$SITE/astro.config.mjs"
