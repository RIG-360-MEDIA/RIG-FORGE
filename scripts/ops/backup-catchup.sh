#!/usr/bin/env bash
# Catch-up for a missed nightly backup (G-S7.05 R-02: on 11 Dec the t8 box was down at
# 22:30 UTC, the cron never fired, and the newest dump was 48 h old for a day).
#
#   backup-catchup.sh pg        (t8, cron hourly + @reboot)
#   backup-catchup.sh qdrant    (t3, cron hourly + @reboot)
#
# Reads the job's status file and runs the backup ONLY when the last success is older
# than CATCHUP_MAX_AGE_H (default 26 h, the AL-16 line, so the nightly run always wins
# on a normal day) or there has never been one. One run at a time (flock); a run inside
# CATCHUP_QUIET_START..CATCHUP_QUIET_END (UTC hours, default 20..23, the nightly window)
# is left to the nightly job. Logs one line per decision.
# Env: CATCHUP_CMD (test hook: the command to run instead of the backup script),
#      PG_STATUS (default ~/forge-ops/pg-status.json), QDRANT_STATUS (default
#      /mnt/c/forge-backups/qdrant/status.json), CATCHUP_NOW (test hook, epoch seconds).
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
JOB="${1:?usage: backup-catchup.sh pg|qdrant}"
MAX_H="${CATCHUP_MAX_AGE_H:-26}"
QS="${CATCHUP_QUIET_START:-20}"; QE="${CATCHUP_QUIET_END:-23}"
NOW="${CATCHUP_NOW:-$(date +%s)}"
case "$JOB" in
  pg) STATUS="${PG_STATUS:-$HOME/forge-ops/pg-status.json}"; CMD="${CATCHUP_CMD:-bash $HERE/pg-backup.sh}" ;;
  qdrant) STATUS="${QDRANT_STATUS:-/mnt/c/forge-backups/qdrant/status.json}"; CMD="${CATCHUP_CMD:-bash $HERE/qdrant-backup.sh}" ;;
  *) echo "unknown job $JOB" >&2; exit 64 ;;
esac
say() { echo "[$(date -u -d "@$NOW" +%FT%TZ)] catchup $JOB: $*"; }

hour="$(date -u -d "@$NOW" +%H)"; hour=$((10#$hour))
if [ "$hour" -ge "$QS" ] && [ "$hour" -le "$QE" ]; then say "inside the nightly window ($QS-$QE UTC): left to the nightly job"; exit 0; fi

last="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("lastSuccess") or "")' "$STATUS" 2>/dev/null || true)"
if [ -n "$last" ]; then
  last_s="$(date -d "$last" +%s 2>/dev/null || echo 0)"
  age_h=$(( (NOW - last_s) / 3600 ))
  if [ "$last_s" -gt 0 ] && [ "$age_h" -lt "$MAX_H" ]; then say "last success $age_h h ago (< $MAX_H h): nothing to do"; exit 0; fi
  say "last success $age_h h ago (>= $MAX_H h): running a catch-up backup"
else
  say "no recorded success in $STATUS: running a catch-up backup"
fi
exec 9> "${CATCHUP_LOCK:-$HOME/forge-ops/catchup-$JOB.lock}"
flock -n 9 || { say "another catch-up is running: skipped"; exit 0; }
sh -c "$CMD"; rc=$?
say "catch-up backup exit $rc"
exit "$rc"
