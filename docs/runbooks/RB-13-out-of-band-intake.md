# RB-13 Out-of-band bylaw intake build

Use this when new or changed bylaws are waiting too long to be indexed. The build goes into a new collection version. The alias moves only after the checks pass. No switch window is needed.

## Trigger (alerts)
- AL-21 bylaw intake staleness: oldest detected but unindexed change older than 7 days (warn), or at the 14-day limit (page).
- AL-23 will appear after the move. A content-only ledger row stops it from firing.

## Preconditions
- The detected files are listed in the intake queue (cron in `propose` mode). Registry rows are approved ([RB-09](RB-09-registry-review.md)).
- `t3-guards.sh --preflight` passes (disk under 85 percent). No other build holds the lock: `build-lock-check.sh` exits 0.
- Builder files (the S1.02 builder code) are unchanged. This is a content-only move.

## Steps
1. Preflight.
   ```
   bash ~/forge-ops/scripts/ops/t3-guards.sh --preflight
   bash ~/forge-ops/scripts/ops/build-lock-check.sh
   ```
2. Index the waiting detected files through the S1.02 builder into a NEW collection version (never write into a live collection). The builder command is in the S1.02 build notes; not repeated here.
3. Check the builder files' hashes equal the last judged ones (content-only proof).
4. Run the gate on the new version: H-RET on BY-DEV and BY-VAL; TH-28 deterministic HARD checks and M-GEN-08 on BY-VAL version items; projection invariants (0 unstamped points, 0 drift); H-MON paired check (TH-29, block-only).
5. If all pass, move the alias with the script from [RB-02](RB-02-alias-swap-back.md). It prints the previous target. Keep that collection 14 days.
   ```
   bash ~/forge-ops/scripts/ops/alias-swap.sh bylaws_live <NEW_COLLECTION> --dry-run
   bash ~/forge-ops/scripts/ops/alias-swap.sh bylaws_live <NEW_COLLECTION>
   ```
6. If any check fails, do not move the alias. Leave the new collection for inspection, and file a BLOCK.

## Verify
- `forge_probes.py --stream bylaws-search` passes. Registry drift is 0.
- AL-21 clears after the next intake check. M-OPS-08 staleness falls under 7 days.
- AL-23 does not fire, because the content-only row is filed first.

## Rollback
- Alias back to the previous target: RB-02. The previous collection is kept 14 days.

## Ledger entry to file
- A content-only row (for AL-23) before the move: new collection, builder hashes unchanged, metric results. After the move, an EXPLAIN row with from, to, time.
- Deploy rules: [RB-05](RB-05-deploy-reindex-lock.md).
