# RB-02 Alias swap back

Use this to point `bylaws_live` or `nas_live` back at the previous collection. One Qdrant alias call. The previous collection is kept 14 days.

## Trigger (alerts)
- AL-09 alias target differs from the ledger (page).
- AL-07 registry drift or unstamped points on the live alias (page).
- AL-23 when the cause is an alias move.
- A bad index build was swapped in and answers got worse.

## Preconditions
- SSH to t3 (Qdrant host). Alias map: `/mnt/c/forge-backups/qdrant/<newest>/aliases.json`.
- Know the previous collection name. It is in the ledger row of the last swap, and `alias-swap.sh` prints it on every run.
- A running build that holds the lock does NOT block this. The lock protects builds, not rollbacks.

## Steps
1. See where the alias points now.
   ```
   curl -s -H "api-key: $(cat ~/qdrant/api-key)" http://127.0.0.1:6333/aliases
   ```
2. Confirm the old collection still exists and is green.
   ```
   curl -s -H "api-key: $(cat ~/qdrant/api-key)" http://127.0.0.1:6333/collections/<PREVIOUS_COLLECTION>
   ```
3. Dry run first. It prints the current and the new target.
   ```
   bash ~/forge-ops/scripts/ops/alias-swap.sh bylaws_live <PREVIOUS_COLLECTION> --dry-run
   ```
4. Do the swap. Note the "previous target" it prints (this is the collection you just left).
   ```
   bash ~/forge-ops/scripts/ops/alias-swap.sh bylaws_live <PREVIOUS_COLLECTION>
   ```
   For NAS use `nas_live`.
5. Do not delete the collection you left. Keep it 14 days for the post-mortem.

## Verify
- `GET /aliases` shows the alias on the previous collection.
- Search probe on t8: `python3 ~/forge-ops/scripts/ops/forge_probes.py --stream bylaws-search` (or `nas-search`).
- Run a BY-DEV mini-run (retrieval only) and check it is not worse than the last judged value.
- AL-09 and AL-07 clear in the next monitor cycle. If the ledger target was out of date, correct it with the EXPLAIN row.

## Rollback
- Swap forward again with the same script, giving the collection you left as the argument.
- The pre-swap backup `aliases.json` is the last resort: see [backups-and-monitoring.md](backups-and-monitoring.md).

## Ledger entry to file
- One EXPLAIN row in `docs/quality/CLAIMS-LEDGER.md`: alias, from, to, time, reason, probe and BY-DEV mini-run results.
- Related: [RB-01](RB-01-flag-rollback.md) for flags, [RB-13](RB-13-out-of-band-intake.md) for content-only moves.
