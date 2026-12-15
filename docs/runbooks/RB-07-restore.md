# RB-07 Restore from backup

Use this to restore the search index (Qdrant) or the database (Postgres) for real. Rehearse first with the drills. Targets: search restored in 4 hours, full system in 24 hours (RTO proposal D-11). Data loss at most 24 hours (RPO).

## Trigger (alerts)
- AL-16 backup age: last good snapshot or dump older than 26 hours, off-site older than 50 hours (warn).
- A lost disk, a corrupted collection, a bad data change, or a failed drill.

## Preconditions
- Owner OK for any restore into production. Take a fresh dump of the current state first.
- Decryption: every dump and snapshot copy is age-encrypted at rest (`*.dump.age`, `*.snapshot.age`) to the backup public key (`~/forge-backups/backup.pub`). The private key is on t7 only (`~/forgegate/keys/backup.key`) plus the owner's offline copy. Decrypt on t7 or stream through it, never copy the key: set `RESTORE_AGE_DECRYPT='ssh -o BatchMode=yes trijya-7-embed age -d -i forgegate/keys/backup.key'` for the drills, or `ssh trijya-7-embed age -d -i forgegate/keys/backup.key < file.age > file` for a real restore, and check the result against `sha256` in `backup-status.json` / `PLAINTEXT.sha256`. Delete decrypted files after the restore. Env names only: `BACKUP_AGE_RECIPIENT_FILE` (`~/forge-ops/backup.env`), `PG_URL` (in `~/forge-ops/pg.env`).
- Never restore into a live collection or alias. Restore into a new name, check it, then move the alias ([RB-02](RB-02-alias-swap-back.md)).

## Steps
1. Find the newest good backup. Local: `/mnt/c/forge-backups/qdrant/<stamp>/` with `backup-status.json` and `aliases.json`. Off-box: t8 `~/forge-backups/qdrant/`. Database: t8 `~/forge-backups/pg/<stamp>/`. Off-site: R2 (prefixes `daily/`, `weekly/`, `monthly/`).
2. Check hashes: `sha256sum -c` in the backup folder against `backup-status.json` (`sha256Age` for `.age` files; `sha256` is the plaintext after decryption).
3. Rehearse (safe, scratch names only). Run these every time before a real restore if time allows.
   ```
   bash scripts/ops/qdrant-restore-drill.sh trijya_bylaws_e5
   bash scripts/ops/pg-restore-drill.sh
   bash scripts/ops/restore-drill-offsite.sh
   ```
4. Real index restore: follow "Restore the search index from t8" in [backups-and-monitoring.md](backups-and-monitoring.md). Restore each snapshot into a NEW collection name. Never recreate a missing collection empty.
5. Real database restore, into the target only after owner OK:
   ```
   pg_restore --no-owner --no-acl --clean --if-exists -n public -d "$TARGET_URL" forge-public.dump
   ```
6. Re-create aliases from `aliases.json`, one at a time, with `alias-swap.sh`. Fail closed: if a count or hash does not match, stop and ask the owner.

## Verify
- Point counts inside `pointsMin`..`pointsMax` of `backup-status.json` (equal to `points` for older records). Vector size matches.
- A BY-DEV retrieval run on the restored copy is within 1 point of the last live value.
- Table row counts are at least those in `counts.json`.
- `GET /api/health/search` is OK. AL-16 clears.

## Rollback
- The restore went into a new name, so the live state is untouched until the alias moves. Move the alias back (RB-02). For the database, restore the fresh pre-restore dump.

## Ledger entry to file
- Restore row: what, source stamp, target name, timings (start, end, minutes), checks and results, who approved. Link [RB-08](RB-08-disk-full.md) if disk caused it.
