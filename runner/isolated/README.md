# Isolated WWS test environment (offline-tested scripts; nothing here has been run against a VM, Docker, Supabase or production)

Preferred target: **disposable VM** (QEMU user-mode network with `restrict=on`). No sudo, no host firewall change, no host Docker.

```bash
npm run isolated:rehearse            # prints the plan + hash; runs NOTHING
npm run isolated:rehearse -- --execute --plan-hash=<hash>
npm run isolated:test                # 26 offline tests, no VM/Docker/DB/production
```

Why this is "isolated before start": the VM launcher builds its own qemu argv, asserts it (one NIC, `restrict=on`, loopback-only
ssh + API forwards, `-nodefaults`, snapshot disk) and refuses to exec otherwise. Docker and the database live inside that guest,
so there is no normal Docker network to fall back to. Host-side Vite/Chromium run unprivileged in bubblewrap with no network
device; their only path out is one unix-socket relay to the forwarded API port. Chromium's own sandbox stays ON (proved at run time).

`--target=host-docker` is BLOCKED (needs a host firewall rule; the CLI's network reuse is unproven). Its tagged rule and the
tag-only undo (`undo-netlock.mjs`, show-only unless `--apply`) are drafted for review, never applied.

Prerequisites that need your approval (none done): install qemu; bake the guest image (docker + supabase CLI 2.122.1 + images,
project_id `wws`) in a separate online phase; pin its sha256 in `isolated.config.json`.
