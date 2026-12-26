# Deploy and roll back

## The pipeline

`main` is where finished work comes together. `live` is what people use. Nobody
pushes to `live`: the workflow **Release** moves it, and only to a commit whose
CI is green.

1. Work on a branch; open a pull request to main.
2. CI (`.github/workflows/ci.yml`) must pass: types, unit tests, connector
   tests, production build, SQL on a fresh Postgres (twice), secret scan, and
   **practice**: the built app runs with two made-up companies on a throwaway
   database, every API test runs and a browser opens every page.
3. Before merging, run `pnpm run deploy:check`: it refuses while a bylaws or
   NAS reindex is running (a deploy restarts the app and kills it).
4. Schema first: apply any new `prisma/manual/*.sql` to the sandbox, then to
   production BEFORE merging code that needs it:
   `node scripts/ops/apply-manual-sql.mjs --url-env DIRECT_URL --only <file> --confirm-production`
   (with the production env loaded). Files marked `!` in ORDER.txt change
   data and need the owner's explicit OK and `--include-data-changes`.
5. Merge. CI runs once more on main. Green: `release.yml` moves `live` forward,
   leaves a tag `release-<time>`, and Render builds `live`. Red: nothing moves.
6. `post-deploy.yml` waits for production to report that commit on
   `/api/version`, then checks `/api/health`, `/`, `/login` and
   `/api/health/search`. A failure e-mails the owner.
7. Hourly, `search-monitor.yml` repeats the search check.

One setting outside the code: in Render, the service must build the branch
`live` (Settings > Build & Deploy > Branch). While it still says `main`, a
merge goes live without waiting for main's own checks.

## Office box (t3)

Connector and indexer: `bash scripts/ops/connector-deploy.sh <git-ref>`
(tests on the box first, backups `*.bak-<stamp>`, refuses during a reindex,
nightly drift check against the deployed commit). Never edit code on the box.

## Roll back

- App: GitHub > Actions > **Way back** > Run workflow. `live` goes to the version
  before, and nothing newer goes live until the cause is mended on main and
  someone starts **Release** by hand with "lift the hold". If GitHub itself is
  down: Render dashboard > the service > Deploys > the last good one > Rollback.
- Schema: manual SQL is additive; leave new tables in place (old code ignores
  them). A data-changing file cannot be undone except from a database backup.
- Connector: on t3, `cp <file>.bak-<stamp> <file>` for each file, then restart
  as connector-deploy.sh does; or redeploy the previous commit with the script.
- Search index: restore the last snapshot (`C:\forge-backups\qdrant`, drilled
  monthly by `qdrant-restore-drill.sh`).
