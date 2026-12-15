# Merge order and SQL rule for the RIG Forge build PRs

Red team 1 (15 Dec 2026, `builds-redteam-1.md`): RT-B-01, RT-B-02, RT-B-10, RT-B-11.
Checked on 15 Dec 2026 by merging every PR head in the order below, in memory
(`git merge-tree`, no refs changed): every step merges cleanly except #37 (see
step 10) and #56 (step 7). The merged schema passes `prisma validate`; the merged tree passes
`tests/unit/merge-guards.test.ts`.

## The rule: expand, then deploy

Render deploys `main` at once; SQL in `prisma/manual` reaches production only
when the owner applies it (OWN-08, `scripts/ops/apply-manual-sql.mjs
--confirm-production`, after a dump). Prisma reads (and on create, writes)
every column of a model, so code whose `schema.prisma` names a column the
database does not have fails at once.

1. **Apply the PR's SQL to production (OWN-08) before the PR merges.** Sandbox
   first. Files marked `!` change existing data: separate owner OK.
2. **Guard (second line of defence).** Code that needs new columns checks for
   them (`lib/schema-features.ts`: one cached `information_schema` query per
   table, a missing column re-checked every 60 s) and keeps today's behaviour
   until they exist:
   - `RagQueryLog` (#42): v1 rows are written with a v1-column insert; eval
     rows are refused and logged; the trace sink waits for `RagTrace`; the
     feedback lookup (#44) does not select `isEval`.
   - `RagDocument` (#36): a Prisma query extension
     (`lib/registry/expand-guard.ts`) gives row-returning calls without a
     `select` the v1 columns; ingest writes a new registry row with a v1 insert.
   - Proved against a v1 copy of each table in CI
     (`tests/integration/*-v1-pg.test.ts`).
   Failed query-log writes are logged (`console.error`), not only counted.
3. Code that **selects** a new column explicitly (the registry stack's v2
   readers) is behind its default-off flag; never switch the flag on before
   the SQL is applied.
4. Revert SQL (owner only, never needed to roll back code) is in
   `prisma/manual/revert/` (`down/` for #29).
5. **Deploy-check before every merge (interim, until OWN-21 makes it a
   required CI step).** Every merge to `main` deploys production. Right
   before each merge run `node scripts/deploy-check.mjs` (on `main`; #29's
   version once #29 is merged) and merge only on PASS (`deploy-check: OK`).
   Record the result (PASS, or "not runnable: <reason>") in a PR comment
   before merging (`decisions/2026-12-15-defaults-applied.md`, OWN-21).

## SQL per PR (apply before merge)

| PR | SQL file(s) (ORDER.txt) | Revert | Before merge |
|---|---|---|---|
| #29 | `2026-12-15-forge-build-lock.sql` | `down/2026-12-15-forge-build-lock.down.sql` | apply SQL (OWN-08) |
| #42 | `2026-12-15-rag-query-log-eval.sql`, `2026-12-15-rag-trace.sql`, `2026-12-15-eval-traffic.sql` | `revert/2026-12-15-rag-trace-eval.revert.sql` | apply SQL (OWN-08) |
| #44 | `2026-12-15-rag-feedback-reasons.sql` | `revert/2026-12-15-rag-feedback-reasons.revert.sql` | apply SQL (OWN-08) |
| #36 | `2026-12-15-rag-registry-v2.sql`, `!2026-12-15-rag-registry-v2-backfill.sql` | `revert/2026-12-15-rag-registry-v2*.revert.sql` | apply SQL (OWN-08); `!` = owner OK |
| #49 | `!2026-12-15-rag-approved-reset.sql` | `revert/2026-12-15-rag-approved-reset.revert.sql` | apply SQL (OWN-08); `!` = owner OK |
| #39 | `2026-12-15-page-quality.sql` (the one owner of `page_quality`) | drop the table | apply SQL (OWN-08) |
| #32 | `2026-12-10-rules-extracted.sql` | - | apply SQL (OWN-08) |
| #55 | `2026-12-15-flag-override.sql` | - | apply SQL (OWN-08) |
| all others | none | - | - |

## Merge order

0. This PR (guards + this file + `.gitattributes`).
1. **#28 -> #34**, and **#28 -> #53** (eval tooling and harnesses; no runtime effect).
   Then **#38 only after G-S0.05 PASS** (10-P0 S0.03: the scorer merges only
   after G-S0.05 has locked BY-VAL and N1), then **#46 -> #60** (#46's base
   is #38; #60's base is #46, so both wait for #38). Retarget each stacked PR
   to `main` once its parent is merged; never merge into the parent branch.
2. **#30 -> #31 -> #55** (config-status with `flagGrammar`; kill-switch, SQL above).
3. **#29** (deploy gate), then **#54 -> #57** (nightly runner, P7 ops). Rollback with the DB down: `FORCE=1`, see
   `docs/runbooks/deploy-and-rollback.md`.
4. **#33 -> #42 -> #44** (trace, eval traffic, feedback reasons).
5. **#35** (hybrid collection builder).
6. **#47 -> #45 -> #52** (retrieval v2, answer v2, P5 UI). #45's base is #47.
   One precedence for their hooks: `lib/rag/answer-precedence.ts` (tested
   with every flag on). After #33 and #45 are both in, add the #33
   `trace('answer.final', ...)` event to the P5 branch of `finalBylawsAnswer`
   (it sits on the v1 branch only).
7. **#36 -> #41 -> #43 -> #56 -> #49 -> #50 -> #51** (registry v2 stack; actual
   bases: #41, #49, #51 on #36; #43 on #41; #56 on #43; #50 on #49). #56 needs
   a hand merge in `lib/rag/qdrant.ts` once #35 and #47 are in (each pair alone
   merges cleanly; the three together touch the same search code).
8. **#39 -> #48** (OCR re-read, NAS structure). #39 and #43 carry the same
   `services/ingest/forge_ingest/near_dup.py` (identical file: no conflict).
9. **#32** (rules-first). **#18 is the same diff: close it, never merge it.**
10. **#37** (provider router) after #31: it conflicts with #31 in
    `config/flags.json` and `lib/config/flags.ts`. Rebase it on #31 and read
    the nested `flags` map through the one grammar (RT-B-09, #37 side).
11. **#40** (brain host).
12. **B2 answer-path PRs** (no SQL; judged PASS for merge with conditions in
    `judge-groupB-B2`, see the claims ledger): **#74 -> #75**, both **before the B1
    freeze** (they change answer-closure files: #74 LLM egress and router config,
    #75 `lib/rag/crosscheck-provider.ts`); do not merge them once a B1 freeze SHA
    has been taken or a switch window is open. Flags default off. **#76** (brain
    deploy scripts; `deploy/brain/**` only) any time. Each needs main merged in,
    green CI on the exact head, deploy-check PASS, and `--match-head-commit`.

#58 (`integration/2026-12-15`) is a test integration branch: never merge it.
Older feature PRs (#21, #22, #23, #26, #27) are outside this program.

## Merging parallel PRs by hand

- `prisma/manual/ORDER.txt`: each PR appends only its own lines; keep every
  line of both sides, `!` included (`merge=union` does this in a local
  `git merge`). Final order after the steps above:

  ```
  2026-12-15-page-quality.sql
  2026-12-10-rules-extracted.sql
  !2026-12-08-redact-tool-results.sql
  2026-12-15-flag-override.sql
  2026-12-15-forge-build-lock.sql
  2026-12-15-rag-query-log-eval.sql
  2026-12-15-rag-trace.sql
  2026-12-15-eval-traffic.sql
  2026-12-15-rag-feedback-reasons.sql
  2026-12-15-rag-registry-v2.sql
  !2026-12-15-rag-registry-v2-backfill.sql
  !2026-12-15-rag-approved-reset.sql
  ```
  (`rag-approved-reset` must stay after the registry v2 files.)
- `lib/db.ts` `TENANT_MODELS`: #36, #39 and #42 each add their models on a
  line of their own; keep all.
- `prisma/schema.prisma`: new models sit at different places (#29 at the end,
  #39 before `RateLimitCounter`, #55 after `NasFolderPolicy`) so they merge.
- CI catches a bad resolution (`tests/unit/merge-guards.test.ts`): ORDER.txt
  lists every file once, a data-changing file keeps its `!`, each table is
  created by one file, every model with `organizationId` is in
  `TENANT_MODELS`.
