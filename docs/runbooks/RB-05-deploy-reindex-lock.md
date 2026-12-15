# RB-05 Deploy, reindex window and the build lock

Use this before any forward deploy or Render environment change. The lock blocks forward deploys only. Rollbacks ([RB-01](RB-01-flag-rollback.md), [RB-02](RB-02-alias-swap-back.md)) are never blocked.

## Trigger (alerts)
- No alert. This is a planned change. Also used when `deploy-check` refuses, or a lock looks stuck.
- Related: AL-17 box code drift, AL-23 config drift.

## Preconditions
- The PR passed CI (`.github/workflows/ci.yml`) and review.
- Render auto-deploy is OFF (OWN-21). Deploys happen only through the deploy workflow and its hook.
- Production env file for `deploy-check` loaded locally (`DIRECT_URL` or `DATABASE_URL`). Never print it.

## Steps
1. Run the check. It reads `BylawsReindexRun`, `NasReindexRun` and the build lock, read-only.
   ```
   node scripts/deploy-check.mjs --env .env
   ```
   Exit 0 = OK. Exit 1 = a build holds the lock or a reindex is RUNNING with a heartbeat under 10 minutes old. Exit 2 = no database URL.
2. If refused, wait. A deploy restarts the app and kills a running reindex. Do not force it.
3. How a build takes the lock: a bylaws or NAS reindex run is a RUNNING row with a fresh heartbeat; a collection build also holds the build lock (`bash scripts/ops/build-lock-check.sh`, exit 0 free, 1 held). Nightly jobs skip while it is held.
4. Stale lock rule: a RUNNING row whose heartbeat is older than 10 minutes is interrupted, not running. Confirm on t3 that the build process is gone (use its PID file, see [RB-11](RB-11-stop-nightly-job.md)). Then ask the owner to mark the run interrupted. Never delete the lock by hand without the owner.
5. Merge. The deploy workflow runs `deploy-check`, then calls the Render deploy hook only on OK.
6. Render environment changes: run `deploy-check` first. Same rule.
7. Schema first: apply SQL before the code that needs it ([RB-06](RB-06-production-sql.md)).

## Verify
- L4: `GET /api/version` shows the merged commit and `post-deploy.yml` passed.
- L5 and L6 evidence: `GET /api/config-status` (`code_tree_hash`, `config_hash`, alias targets). Not yet built (plan); interim: `/api/version` plus the alias list from RB-02 step 1.
- `/api/health` and `/api/health/search` return OK.

## Rollback
- App: Render dashboard > Deploys > last good deploy > Rollback, then a revert PR. See [deploy-and-rollback.md](deploy-and-rollback.md).
- Flags: RB-01. Aliases: RB-02.

## Ledger entry to file
- Deploy row: commit, deploy time, `deploy-check` output (statuses only), config hashes before and after, post-deploy result.
