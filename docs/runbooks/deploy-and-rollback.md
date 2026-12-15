# Deploy and roll back

## The pipeline

1. Work on a branch; open a PR to main.
2. CI (`.github/workflows/ci.yml`) must pass: types, unit tests, offline RAG
   regressions, connector tests, production build, SQL migrations on a fresh
   Postgres (twice), secret scan, critical dependency advisories. Branch
   protection on main requires all of them and an up-to-date branch.
3. Before merging, run `pnpm run deploy:check`: it refuses while a bylaws or
   NAS reindex is running (a deploy restarts the app and kills it).
4. Schema first: apply any new `prisma/manual/*.sql` to the sandbox, then to
   production BEFORE merging code that needs it:
   `node scripts/ops/apply-manual-sql.mjs --url-env DIRECT_URL --only <file> --confirm-production`
   (with the production env loaded). Files marked `!` in ORDER.txt change
   data and need the owner's explicit OK and `--include-data-changes`.
5. Merge. Render deploys main automatically.
6. `.github/workflows/post-deploy.yml` waits for production to report the new
   commit on `/api/version`, then checks `/api/health`, `/`, `/login` and
   `/api/health/search`. A failure e-mails the owner.
7. Hourly, `search-monitor.yml` repeats the search check.

## Office box (t3)

Connector and indexer: `bash scripts/ops/connector-deploy.sh <git-ref>`
(tests on the box first, backups `*.bak-<stamp>`, refuses during a reindex,
nightly drift check against the deployed commit). Never edit code on the box.

## Roll back

Order (RB-01): kill-switch first, rollback-class deploy second.

- Kill-switch (no deploy, works with a build lock held or CI red; plan
  ST0.02.06): as an admin, `POST /api/admin/flags/override` with
  `{ "preset": "B0", "reason": "..." }` (every quality flag off; always
  allowed) or `{ "set": { "<FLAG>": "<value>" }, "reason": "..." }` (allowed
  only if the resulting configuration is a judged pair in
  `config/judged-hashes.json` for the running code). Takes effect in every
  server process within 60 s; audited and alerted. Needs
  `FORGE_KILL_SWITCH=1` and `prisma/manual/2026-12-15-flag-override.sql`.
  Turning a flag back on goes through the normal flags-file PR.
- App: Render dashboard > the service > Deploys > the last good deploy >
  Rollback. Then revert the merge on main with a PR so main matches.
- Schema: manual SQL is additive; leave new tables in place (old code ignores
  them). Revert files (`prisma/manual/revert/`, `down/`) exist for the
  2026-12-15 SQL; they are owner-only and never needed to roll back code.
  Order of SQL and merges: docs/quality/MERGE-ORDER.md. A data-changing file cannot be undone except from a database backup.
- Connector: on t3, `cp <file>.bak-<stamp> <file>` for each file, then restart
  as connector-deploy.sh does; or redeploy the previous commit with the script.
- Search index: restore the last snapshot (`C:\forge-backups\qdrant`, drilled
  monthly by `qdrant-restore-drill.sh`).
- rag-core and the ops box when the database is down (red team RT-B-18):
  `services/rag-core/deploy.sh` and `scripts/ops/ops-box-deploy.sh` run
  `scripts/deploy-check.mjs` first and refuse while a reindex or build runs
  **or the database is unreadable**. In an incident where the rollback itself
  is needed because the database is down, run them with `FORCE=1` (for
  example `FORCE=1 bash services/rag-core/deploy.sh <good-ref>`) and say so in
  the deploy note. Check first that no build is writing (the lock is in the
  database you cannot read: look at the box's running processes). Drill this
  once on a sandbox before relying on it.
