#!/usr/bin/env bash
# Nightly second copy of the chat pictures and files (media_backup.py). Runs on t8.
# Takes the encryption settings from backup-age.sh, like the other backups, and
# lets only one run work at a time.
#
# Usage: media-backup.sh                    (cron: 50 22 * * *)
#        media-backup.sh --check            unlock a sample of 20 and compare
#        media-backup.sh --accept-smaller   after a real big clean-up, once
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=backup-age.sh
. "$HERE/backup-age.sh"

OPS="${FORGE_OPS_DIR:-$HOME/forge-ops}"
mkdir -p "$OPS"
if command -v flock > /dev/null; then
  exec 9> "$OPS/media-backup.lock"
  flock -n 9 || { echo "[$(date -Is)] media backup: another run is still working"; exit 0; }
fi

backup_age_init || true # media_backup.py reports BACKUP_AGE_ERROR in its status file
export BACKUP_AGE_ERROR BACKUP_AGE_RECIPIENT_FILE="${BACKUP_AGE_RECIPIENT_FILE:-}" \
  BACKUP_AGE_BIN="${BACKUP_AGE_BIN:-}" RESTORE_AGE_DECRYPT="${RESTORE_AGE_DECRYPT:-}"
exec python3 "$HERE/media_backup.py" "$@"
