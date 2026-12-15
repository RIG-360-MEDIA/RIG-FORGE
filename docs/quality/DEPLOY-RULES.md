# Deploy rules (plan ST0.02.04, C-04, 06 LG-3)

What may deploy to production, and when. The code that enforces this is
`scripts/ops/deploy-gate.mjs` (run by `.github/workflows/deploy.yml`),
`scripts/deploy-check.mjs` and `scripts/ops/rollback-verify.mjs`.

## 1. Forward deploys (a push to `main`)

Once the owner has turned Render auto-deploy off and stored the secrets (OWN-21):

1. The Deploy workflow runs only on `main`. Dispatches from any other ref are refused.
2. It waits until every required CI job (`check`, `services`, `build`, `migrations`,
   `security`) is green on that exact commit. Red CI, or no result within 45 minutes,
   means no deploy.
3. If `main` has moved on, this commit is skipped; the newer run deploys `main`.
4. `deploy-check --require-lock-table` runs as the read-only role `forge_deploy_check`.
   It refuses while a bylaws or NAS reindex is RUNNING, while a t3 build holds a
   `ForgeBuildLock` row (a stale row also refuses), when the database cannot be read,
   when the lock table is missing, or when the role cannot see the sentinel row.
5. Only then is the Render deploy hook called for that commit.
6. `post-deploy.yml` waits for `/api/version` to report the commit. A successful run is the
   record that production served it.

The hook secret without the database secret is a configuration error: the job fails and
nothing deploys (fail closed). A refused deploy raises an alert (a GitHub issue, and
Telegram when `DEPLOY_ALERT_TELEGRAM_TOKEN` and `DEPLOY_ALERT_TELEGRAM_CHAT` are set). The
`Deploy drift` workflow fails when production has been behind `main` for over 90 minutes;
re-run the Deploy workflow once the build lock is released.

## 2. Rollback deploys (06 LG-3)

Run the Deploy workflow by hand on `main` with `rollback_sha` = the full 40-character SHA.
It is accepted only if all of these hold:

- a successful `post-deploy.yml` run on `main` exists for that commit (production served
  it), and the commit is on `origin/main`;
- its `code_tree_hash`, recomputed by `scripts/ops/code-tree-hash.mjs` from `origin/main`,
  and the live `config_hash` from `/api/config-status` form a pair recorded in
  `config/judged-hashes.json` as committed on `origin/main`.

Nothing in the dispatching branch, and no `served` or `commit` field in the file, counts.
An accepted rollback skips the CI wait, the build lock and the reindex check. It is always
alerted, and the owner approves it afterwards. Any other rollback request is refused and
alerted.

Until ST0.02.05 lands `code-tree-hash.mjs` and `/api/config-status`, the pair cannot be
verified, so every rollback request is refused. Use the Render dashboard rollback (Deploys,
then the previous deploy, then Rollback) or, once ST0.02.06 lands, the kill-switch.

## 3. Box deploys

`services/rag-core/deploy.sh`, `scripts/ops/connector-deploy.sh` and
`scripts/ops/ops-box-deploy.sh` run `deploy-check` first and refuse while a reindex or
build runs. `FORCE=1` overrides; say so in the deploy note.

## 4. Render environment changes

Runbook line (OWN-21 agreement): **before changing any Render environment variable, run
`node scripts/deploy-check.mjs --require-lock-table` and change nothing unless it prints
OK.** An env change restarts the app just like a deploy.

## 5. Builds take the lock

A t3 build that can change what production serves wraps its work in
`rag_core.build_lock.hold(kind=...)`, with `FORGE_BUILD_LOCK_URL` set on the box. That URL
is for a role that may only insert and update `ForgeBuildLock`. Builds of `dev_`
collections, which are never served, may run without it; they print a warning.
`services/rag-core/scripts/build_hybrid_collection.py` already uses the helper.

## 6. Owner setup (OWN-08, OWN-21), in this order

1. Apply `prisma/manual/2026-12-15-forge-build-lock.sql`, sandbox first. It creates the
   table, the sentinel row, and the NOLOGIN role `forge_deploy_check` with SELECT grants and
   policies.
2. By hand, outside git: `ALTER ROLE forge_deploy_check WITH LOGIN PASSWORD '<new secret>';`.
   Store that URL as `DEPLOY_CHECK_DATABASE_URL`. Check it with
   `node scripts/deploy-check.mjs --env <file> --require-lock-table`, which must print OK.
3. Create the GitHub environment `production`, limit deployment branches to `main`, and
   put `DEPLOY_CHECK_DATABASE_URL` and `RENDER_DEPLOY_HOOK` in it. For the rollback class, also
   put `EVAL_SESSION_TOKEN` (the eval account's `forge-token` cookie, OWN-19): the gate reads
   the live `config_hash` from `/api/config-status` as the eval account; that route refuses a
   shared secret, so without the token every rollback request is refused (fail closed).
4. Turn Render auto-deploy off.

The down script is `prisma/manual/down/2026-12-15-forge-build-lock.down.sql`. Apply it by
hand only; after it, forward deploys are refused.
