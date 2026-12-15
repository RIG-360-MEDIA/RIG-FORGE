# RB-14 Shelf wrong-serve or not measured; rules replay change

Use this when the live answer shelf (approved answers served for near-matching questions) may serve a wrong answer, or when the nightly check could not measure it. The same pattern covers rules replay changes (AL-28).

## Trigger (alerts)
- AL-24 live shelf wrong-serve: the nightly SHELF-PROBE replay found at least 1 wrong-serve, or fewer than 300 near-misses ("not measured") (page).
- AL-28 rules replay: any outcome change without a linked reviewed rule-approval row, or the replay failed to run (page).

## Preconditions
- Admin access. Env `APP_URL`. The nightly outputs on t8 under `~/forge-ops/`.
- Not yet built (plan): the review page `app/(admin)/rag-review`. Interim: withdraw the entry in the existing admin approvals screen, or ask the owner to remove it in the database through [RB-06](RB-06-production-sql.md).

## Steps
1. Read the replay output. Which entries were wrong-served, for which near-miss question?
   ```
   npx tsx scripts/ops/shelf-replay.ts
   ```
   For AL-28: `npx tsx scripts/ops/rules-replay.ts` lists each changed outcome.
2. Withdraw each affected entry in the review page. A withdrawn entry stops serving at once.
3. More than one entry affected, or fewer than 300 near-misses: turn the shelf flag off with the kill-switch in [RB-01](RB-01-flag-rollback.md). For a wrong figure from rules: turn `RULES_FIRST` off the same way.
4. The architect reviews every matched entry (or changed rule) and decides: fix, re-approve with a note, or keep withdrawn.
5. Add near-misses for the failing pattern. Generate more with:
   ```
   npx tsx scripts/ops/shelf-probe-gen.ts
   ```
   Check the count is at least 300 before the next run.
6. Re-run SHELF-PROBE (`shelf-replay.ts`). Wrong-serve must be 0 and the near-miss count at least 300.
7. For AL-28: withdraw or re-review the rule, then re-run `rules-replay.ts` until no unexplained outcome change remains. Registry replay: `npx tsx scripts/ops/registry-replay.ts`.
8. Turn the shelf flag back ON only by the normal PR path.

## Verify
- Re-run shows 0 wrong-serves over at least 300 near-misses. AL-24 clears the next night.
- The question that caused the alert no longer returns the withdrawn answer.

## Rollback
- Re-approve a withdrawn entry through the review page after the architect agrees. A flag turned off stays off until its PR.

## Ledger entry to file
- Row: entries withdrawn (ids), near-miss count before and after, flag changes, architect decision, replay result.
- Links: [RB-03](RB-03-provider-outage.md) if answers failed instead.
