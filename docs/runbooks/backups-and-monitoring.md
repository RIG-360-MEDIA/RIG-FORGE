# Backups, restore and monitoring (gaps F1, F8, F9, G3)

## What runs where (UTC; IST = UTC + 5:30)

| Box | When | Job | Result file |
|---|---|---|---|
| t3 | 20:45 daily | `qdrant-backup.sh`: snapshots of both collections + `aliases.json` to `C:\forge-backups\qdrant` (7 days) | `/mnt/c/forge-backups/qdrant/status.json` |
| t3 | 21:00 daily | `drift-check.sh`: connector files match the deploy | `~/forge-ops/drift.json` |
| t3 | 21:20 daily | `offbox-sync.sh`: newest backup copied to t8, SHA-256 checked on t8 (7 days kept there) | `~/forge-ops/offbox-status.json` |
| laptop | by hand, last 25 Dec 2026 | work files that existed in one place only (table answers, page readings, rulers, reports) locked with the backup keys to t8 `~/forge-backups/work-files`; each unlocked again and its checksum compared. The sealed exam folders are left out | `~/forge-backups/work-files/SHA256` |
| t3 | every 15 min | `box_report.py`: disks, services, brain, ops-script drift; ships all result files to t8 | `~/forge-ops/box.json` |
| t8 | 22:30 daily | `pg-backup.sh`: `pg_dump` of schema `public` + row counts (14 days) | `~/forge-ops/pg-status.json` |
| t8 | 22:50 daily | `media-backup.sh`: second copy of the chat pictures and files, locked with the backup keys; on Sundays it also unlocks 20 of them and compares | `~/forge-ops/media-backup-status.json` |
| t8 | Sun 23:30 | `pg-restore-drill.sh`: restore into a throwaway local Postgres 18, every table's rows checked | `~/forge-ops/pg-drill.json` |
| t8 | 2nd of the month, 01:00 | `search-restore-drill.sh`: decrypt and restore every collection of the newest off-box copy into a throwaway Qdrant on t8, count, sample | `~/forge-ops/restore-drill.json` |
| t7 | always | `box_page.py t7`: one small page on the private network with disks, services and the age of the new library's backup | read by the monitor |
| laptop | once a day | `laptop-daily.ps1`: free disk of C and D, sent to t8 | `t8:~/forge-ops/from-laptop/box.json` |
| t8 | every 15 min (:02) | `forge_monitor.py`: all checks, Telegram alerts | `~/forge-ops/monitor-status.json` |

Deploy the ops scripts only from git: `scripts/ops/ops-box-deploy.sh <ref>` (from this
PC: `T8=trijya-8`, the SSH alias). It never touches the connector or the indexer.

Secrets on t8 (mode 600, never in git): `~/forge-ops/pg.env` (`PG_URL`, the session pooler on
port 5432), `~/forge-ops/monitor.env` (`APP_URL`, `CRON_SECRET`, `MEDIA_BACKUP_SECRET`, the same as Render's).
`MEDIA_BACKUP_SECRET` opens the list of all chat files: at least 24 characters, different from
`CRON_SECRET`, and never given to GitHub.
Alerts use the RIG Telegram bot already on t8: `~/.config/robin-alerts/telegram.env`.

## Chat pictures and files

The originals are in the app's private file store. The second copy is on t8 in
`~/forge-backups/media`: each file locked with the backup keys, under a random name.
`index.json` there says which name is which file (`index.json.age` is its locked copy).

- Every night the app hands t8 a list of the files it still uses; only new ones are fetched.
- A picture deleted in the app is removed from the copy 30 days later.
- If the list is empty, or more than a fifth shorter than last time, nothing is removed and
  the alarm says so. If a big clean-up was real, run once:
  `bash ~/forge-ops/scripts/ops/media-backup.sh --accept-smaller`
- Test the copy now: `bash ~/forge-ops/scripts/ops/media-backup.sh --check`
- Get one file back: find its key in `index.json`, then unlock `files/<name>` where the private
  key is: `ssh -i ~/.ssh/forge_backup_decrypt <t7> decrypt < files/<name> > picture`.
  Putting it back into the file store is done by hand; there is no script for it yet.
- A new feature that stores pictures or files must be added to `lib/storage/media-manifest.ts`,
  or its files get no second copy.

## Alerts

A check alerts when it starts failing, again every 6 h (24 h for warnings) while it keeps
failing, and once when it recovers. Messages start with `[RIG Forge]`. A daily digest at
23:00 UTC (04:30 IST) lists any failing checks; **no digest means the monitor or t8 is down.**

Test the channel: `python3 ~/forge-ops/scripts/ops/forge_monitor.py --test-alert` (on t8).
See everything now without sending: `forge_monitor.py --dry-run --force-app`.

The GitHub workflow `Search monitor` is the backup and the on-demand check (GitHub runs
schedules late or not at all; run it by hand from the Actions tab).

## Restore the search index from t8 (t3's disk lost)

1. On the new or repaired box, start Qdrant, then copy the newest folder back:
   `rsync -a trijya-8@100.95.0.11:forge-backups/qdrant/<stamp>/ ~/qdrant/snapshots/restore/`
2. Check it: `cd ~/qdrant/snapshots/restore && sha256sum -c` against `backup-status.json`.
3. For each collection: `PUT /collections/<name>/snapshots/recover` with
   `{"location":"file:///home/<user>/qdrant/snapshots/restore/<file>.snapshot"}`.
4. Recreate the aliases listed in `aliases.json` (`POST /collections/aliases`).
5. Check point counts against `backup-status.json` and run `/api/health/search`.

## Restore the database from a dump

Dumps: `t8:~/forge-backups/pg/<stamp>/forge-public.dump` (+ `counts.json`, `SHA256SUMS`).
Try it on a scratch database first (`pg-restore-drill.sh` does exactly that). Then into the
target: `pg_restore --no-owner --no-acl --clean --if-exists -n public -d "$TARGET_URL" forge-public.dump`.
Production restores need the owner's OK and a fresh dump of the current state first.
