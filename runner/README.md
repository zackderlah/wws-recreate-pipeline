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

## Site platforms (`tools/site-run.sh`)

`site-run.sh` detects the platform. WebWave uses `webwave-dump.mjs`; every other site (Weebly, WordPress, hand-built) uses
`site-dump.mjs`, with page discovery in `discover-routes.mjs`. After the WWS import, if it reports pages it could not rebuild
(its 90 s budget), run `wws-rebuild-missed.js` from the Websites list with `window.SLUG` set.

Not captured by `site-dump.mjs`: accordion/tab/slider hidden content, hover states, dropdown sub-menus, working forms inside
third-party embeds (kept as pictures), pages behind a login.
