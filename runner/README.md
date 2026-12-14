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
