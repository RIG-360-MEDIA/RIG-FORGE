# RB-10 Quality drift, holdout leak, ledger anchor break, gold-set update

Four cases in one runbook. Find your case and follow only that part.

## Trigger (alerts)
- Case A: AL-11 quality drift (warn). Case B: AL-13 holdout leak (page, owner only).
- Case C: AL-27 ledger anchor (page). Case D: a planned gold-set change.

## Preconditions
- Ledger: `docs/quality/CLAIMS-LEDGER.md`. Nightly series from the nightly run. Anchors: `forge-holdout/ANCHORS.md` (repo not yet built, plan ST7.02.06; interim: the owner keeps a dated copy of the ledger head hash).
- Case B and the key steps are owner only. See [RB-12](RB-12-holdout-and-eval-keys.md).

## Steps
Case A, drift (M-CTX-01 down more than 2 points):
1. Open the nightly report. Is the drop in BY-DEV, BY-VAL or NAS-DEV? Is n at least 100?
2. EXPLAIN rule: every drop gets an entry that names a cause (a merge, an index change, a data change) with a link. Status OPEN, then EXPLAINED (CL-id), then RESOLVED. An unexplained drop is an open BLOCK.
3. Look for an alias move ([RB-02](RB-02-alias-swap-back.md)) or a flag change ([RB-01](RB-01-flag-rollback.md)) in the last 24 hours. Roll back if one matches.

Case B, canary hit or suspected leak (owner only):
1. Stop. Do not run the holdout again. Tell the owner.
2. The owner declares the tranche spent (Q-04). The next gate uses the next reserve tranche.
3. Rotate keys through RB-12. File a BLOCK row. Do not delete the evidence.

Case C, anchor break (AL-27):
1. Stop every status report that cites the affected ledger rows.
2. Compare the repo history of the ledger with `ANCHORS.md`: find the first row where the head hash differs. Do not rewrite history to fix it.
3. File a BLOCK row naming the first bad row. The owner explains it before the next gate.

Case D, gold-set update:
1. Two independent labellers label the new items against the written guideline. Neither sees system output.
2. The adjudicator settles disagreements by the guideline and records agreement statistics.
3. The architect reviews. Bump the manifest version and hash. Q-01 and Q-05 apply.
4. Re-run the baseline on the new set before comparing any numbers.

## Verify
- Case A: next nightly drop is EXPLAINED or recovered. B: a new tranche is named in the ledger. C: the next daily anchor run passes and the chain has no break. D: manifest hash matches the files.

## Rollback
- Case D: revert the manifest PR. Cases A to C leave no change to undo.

## Ledger entry to file
- A: drift row with status. B and C: BLOCK row with times and first bad row. D: gold-update row with manifest version, labellers' agreement, architect sign-off.
