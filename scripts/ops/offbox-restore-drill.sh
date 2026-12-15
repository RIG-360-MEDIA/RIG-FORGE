#!/usr/bin/env bash
# Restore drill for the OFF-BOX copy (gap F1). Runs on t3.
#
# Fetches the newest copy of one collection's snapshot from t8 (not the local
# C: backup), then runs qdrant-restore-drill.sh on it: restore into the
# scratch collection dev_restore_drill, compare the point count with the one
# recorded at backup time, sample passages for text, delete the scratch
# collection. Writes ~/forge-ops/offbox-drill.json. Never touches a live
# collection.
#
# Usage: offbox-restore-drill.sh [collection]   (default trijya_bylaws_e5)
# Encrypted copies (.snapshot.age) need RESTORE_AGE_DECRYPT (see backup-age.sh).
# Cron:  30 21 15 * *   (the 15th, 03:00 IST; the local drill runs on the 1st)
set -uo pipefail

SOURCE="${1:-trijya_bylaws_e5}"
HOST="${OFFBOX_HOST:-trijya-8@100.95.0.11}"
KEY="${OFFBOX_KEY:-$HOME/.ssh/to_trijya8}"
RDIR="${OFFBOX_DIR:-forge-backups/qdrant}"
WORK="${OFFBOX_DRILL_DIR:-/mnt/c/forge-backups/offbox-drill}"
OUT="$HOME/forge-ops/offbox-drill.json"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 -i "$KEY")
HERE="$(cd "$(dirname "$0")" && pwd)"

fail() {
  printf '{"ok":false,"at":"%s","source":"%s","from":"%s","error":"%s"}\n' "$(date -Is)" "$SOURCE" "${HOST#*@}" "$1" > "$OUT"
  rm -rf "$WORK"
  echo "[$(date -Is)] OFFBOX DRILL FAILED: $1" >&2
  exit 1
}

stamp="$("${SSH[@]}" "$HOST" "ls -1d $RDIR/20* 2>/dev/null | sort | tail -1 | xargs -r basename")" || fail "cannot reach $HOST"
[ -n "$stamp" ] || fail "no off-box copies on $HOST"
snap="$("${SSH[@]}" "$HOST" "ls -1 $RDIR/$stamp/ | grep -E '^$SOURCE-.*\.snapshot(\.age)?$' | head -1")"
[ -n "$snap" ] || fail "no $SOURCE snapshot in off-box copy $stamp"

rm -rf "$WORK" && mkdir -p "$WORK/$stamp"
rsync -a --timeout=900 -e "${SSH[*]}" "$HOST:$RDIR/$stamp/$snap" "$WORK/$stamp/" || fail "fetch from $HOST failed"
rsync -a --timeout=120 -e "${SSH[*]}" "$HOST:$RDIR/$stamp/backup-status.json" "$WORK/status.json" || fail "backup-status.json missing in off-box copy"

BACKUP_DIR="$WORK" bash "$HERE/qdrant-restore-drill.sh" "$SOURCE" || true
python3 - "$WORK/drill.json" "$OUT" "${HOST#*@}" "$stamp" <<'PY' || fail "drill wrote no result"
import json, sys
d = json.load(open(sys.argv[1]))
d.update({"from": sys.argv[3], "offboxStamp": sys.argv[4]})
open(sys.argv[2], "w").write(json.dumps(d) + "\n")
PY
rm -rf "$WORK"
cat "$OUT"
grep -q '"ok":true' "$OUT"
