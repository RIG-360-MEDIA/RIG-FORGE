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

- App: Render dashboard > the service > Deploys > the last good deploy >
  Rollback. Then revert the merge on main with a PR so main matches.
- Schema: manual SQL is additive; leave new tables in place (old code ignores
  them). A data-changing file cannot be undone except from a database backup.
- Connector: on t3, `cp <file>.bak-<stamp> <file>` for each file, then restart
  as connector-deploy.sh does; or redeploy the previous commit with the script.
- Search index: restore the last snapshot (`C:\forge-backups\qdrant`, drilled
  monthly by `qdrant-restore-drill.sh`).
