# Isolated WWS test environment (first milestone: local only, offline-tested scripts)

Review, then run later (nothing here has been run against Docker, Supabase or a browser session):

```bash
npm run isolated:rehearse            # prints the plan + hash; runs NOTHING
npm run isolated:rehearse -- --execute --plan-hash=<hash printed above>
```

Offline tests of the scripts only: `npm run isolated:test` (21 tests; no Docker, no database, no hosted project, no production).

| Piece | File |
|---|---|
| Hash originals, neutralized scratch migrations | `prepare-migrations.mjs`, `lib/sql.mjs` |
| Pre-apply gate (prod refs, unexpected outbound) | `check-sql.mjs` |
| Inherited-env + env-file + wrapper guard | `lib/env-guard.mjs`, `vite.config.mjs` |
| Browser guard (second line only) | `lib/net-guard.mjs` |
| Network-level lock + proof | `lib/steps.mjs` (DOCKER-USER rule), `egress-probe.mjs`, `rehearse.mjs` (systemd-run scope) |
| Local-only seed | `seed-local.mjs` |
| Real-editor test | `editor-test.mjs` (UNTESTED against the real editor; run `--discover` first) |
| Pins | `versions.json`, `check-versions.mjs` |
