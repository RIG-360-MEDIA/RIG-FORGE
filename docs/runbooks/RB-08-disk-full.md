# RB-08 Disk full on t3 or t8

Use this when a data disk is nearly full. On t3 and t8 the WSL disk is not the one that fills: backups and the WSL vhdx live on the Windows drive.

## Trigger (alerts)
- AL-10 disk: above 85 percent warn, above 92 percent page.
- `t3-guards.sh --check` warns at 80 percent. Builds are refused at 85 percent.
- Backups failing with a size check error (AL-16).

## Preconditions
- SSH to the box. Know which drive. Backups: `/mnt/c/forge-backups/` on t3.
- Check `df -h /mnt/c`, NOT `/`. Checking `/` hides the real problem (the t8 lesson).

## Steps
1. Measure.
   ```
   df -h /mnt/c
   bash ~/forge-ops/scripts/ops/t3-guards.sh --check
   du -sh /mnt/c/forge-backups/* 2>/dev/null
   ```
2. You MAY delete, without asking, only these:
   - Local snapshots older than `KEEP_DAYS` (default 7) under `/mnt/c/forge-backups/qdrant/`. Never the newest backup. Never the only copy that has an off-box copy missing.
   - Old release folders of an app already replaced by a newer release (not the current one, not the previous one).
3. You MAY NOT delete without the owner OK (C-11): any collection or snapshot used by a live alias, the previous collection kept for rollback (14 days), database dumps, the newest backup of any kind, evidence, ledger or holdout files, logs needed for an open incident, and anything you are unsure about. Ask in chat. Wait for a yes.
4. Run the normal retention instead of hand deleting when you can: re-run `qdrant-backup.sh` (it prunes beyond `KEEP_DAYS`) and `pg-backup.sh` (`PG_KEEP_DAYS`).
5. If still above 85 percent after step 2: stop new builds (they refuse by themselves). Ask the owner about moving data, compacting the WSL vhdx, or a bigger disk.
6. Do not start a build or a reindex until `t3-guards.sh --preflight` passes.

## Verify
- `df -h /mnt/c` is under 80 percent, or the owner accepted the risk in writing.
- AL-10 clears. The next nightly backup finishes (status.json is fresh).

## Rollback
- Nothing to undo for pruned snapshots; they were beyond retention. If something deleted was needed, see [RB-07](RB-07-restore.md).

## Ledger entry to file
- Disk row: box, drive, percent before and after, exactly what was deleted (paths and sizes), owner OK references.
- Related: [RB-04](RB-04-host-down.md), [backups-and-monitoring.md](backups-and-monitoring.md).
