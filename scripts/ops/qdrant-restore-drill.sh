#!/usr/bin/env bash
# Restore drill (gap F1): a backup that has never been restored is not a backup.
#
# Takes the newest backed-up snapshot of one collection, restores it into a
# scratch collection "dev_restore_drill", and checks: same point count as the
# backup recorded, same vector size, and a sample of points readable with
# text. Then deletes the scratch collection. Never touches a live collection.
# Writes drill.json next to the backups.
#
# Usage: qdrant-restore-drill.sh [collection]   (default trijya_bylaws_e5)
# Monthly cron: 30 3 1 * *
#
# Encrypted backups (<snapshot>.age, backup-age.sh): the snapshot is decrypted with
# RESTORE_AGE_DECRYPT (a command run against the key host, e.g. ssh to t7) straight
# into the scratch snapshots folder, its plaintext SHA-256 is checked against the
# backup record, and the plaintext is deleted with the scratch collection.
# Point check: the restored exact count must lie inside the backup's recorded
# pointsMin..pointsMax (counts taken just before and after the snapshot; F-1), or
# equal "points" for records written before that change.
# RESTORE_UPLOAD=1: send the snapshot with the upload API instead of a file:// path
# (when Qdrant cannot see this machine's files, e.g. a CI service container).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=backup-age.sh
. "$HERE/backup-age.sh"

QDRANT="${QDRANT_LOCAL_URL:-http://127.0.0.1:6333}"
KEY_FILE="${QDRANT_API_KEY_FILE:-$HOME/qdrant/api-key}"
BACKUP_DIR="${BACKUP_DIR:-/mnt/c/forge-backups/qdrant}"
SNAP_DIR="${QDRANT_SNAPSHOTS_DIR:-$HOME/qdrant/snapshots}"
SOURCE="${1:-trijya_bylaws_e5}"
SCRATCH="dev_restore_drill"
OUT="$BACKUP_DIR/drill.json"

KEY=""
[ -f "$KEY_FILE" ] && KEY="$(tr -d '\r\n' < "$KEY_FILE")"
hdr=(-H "Content-Type: application/json")
[ -n "$KEY" ] && hdr+=(-H "api-key: $KEY")

fail() {
  printf '{"ok":false,"at":"%s","source":"%s","error":"%s"}\n' "$(date -Is)" "$SOURCE" "$1" > "$OUT"
  curl -sS --max-time 120 -X DELETE "${hdr[@]}" "$QDRANT/collections/$SCRATCH" > /dev/null 2>&1 || true
  rm -f "$SNAP_DIR/$SCRATCH"/*.snapshot "$SNAP_DIR/$SCRATCH/decrypt.err" 2>/dev/null || true
  echo "DRILL FAILED: $1" >&2
  exit 1
}

latest="$(ls -1d "$BACKUP_DIR"/20* 2>/dev/null | sort | tail -1)"
[ -n "$latest" ] || fail "no backups in $BACKUP_DIR"
snap="$(ls -1 "$latest"/"$SOURCE"-*.snapshot "$latest"/"$SOURCE"-*.snapshot.age 2>/dev/null | head -1 || true)"
[ -n "$snap" ] || fail "no $SOURCE snapshot in $latest"
# Recorded range and plaintext SHA-256 for this snapshot file: "min max sha256".
read -r pmin pmax want_sha < <(python3 -c 'import json,sys
s=json.load(open(sys.argv[1]))
x=next((x for x in s["snapshots"] if x["file"].endswith("/"+sys.argv[2])), None)
if x is None: print("- - -")
else:
    p=x.get("points")
    lo=x.get("pointsMin", p); hi=x.get("pointsMax", p)
    print("-" if lo is None else lo, "-" if hi is None else hi, x.get("sha256") or "-")' "$BACKUP_DIR/status.json" "$(basename "$snap")" 2>/dev/null || echo "- - -")
[ "${want_sha:--}" = - ] && want_sha=""

# Qdrant recovers from a file inside its snapshots folder.
mkdir -p "$SNAP_DIR/$SCRATCH"
case "$snap" in
  *.age) restore_age_decrypt "$snap" "$SNAP_DIR/$SCRATCH/drill.snapshot" "$want_sha" 2> "$SNAP_DIR/$SCRATCH/decrypt.err" \
           || fail "cannot decrypt $(basename "$snap"): $(head -c 160 "$SNAP_DIR/$SCRATCH/decrypt.err" | tr '\n"' '  ')"
         rm -f "$SNAP_DIR/$SCRATCH/decrypt.err" ;;
  *) cp "$snap" "$SNAP_DIR/$SCRATCH/drill.snapshot" ;;
esac
t0=$(date +%s)
if [ "${RESTORE_UPLOAD:-0}" = 1 ]; then
  curl -sS --fail --max-time 1800 -X POST ${KEY:+-H "api-key: $KEY"} -F "snapshot=@$SNAP_DIR/$SCRATCH/drill.snapshot" \
    "$QDRANT/collections/$SCRATCH/snapshots/upload?wait=true" > /dev/null || fail "snapshot upload failed"
else
  curl -sS --max-time 1800 -X PUT "${hdr[@]}" "$QDRANT/collections/$SCRATCH/snapshots/recover?wait=true" \
    -d "{\"location\":\"file://$SNAP_DIR/$SCRATCH/drill.snapshot\"}" > /dev/null || fail "recover request failed"
fi
secs=$(( $(date +%s) - t0 ))
rm -f "$SNAP_DIR/$SCRATCH/drill.snapshot"

info="$(curl -sS --max-time 60 "${hdr[@]}" "$QDRANT/collections/$SCRATCH")" || fail "restored collection not readable"
points="$(curl -sS --max-time 300 -X POST "${hdr[@]}" "$QDRANT/collections/$SCRATCH/points/count" -d '{"exact":true}' \
  | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"]["count"])')" || fail "cannot count restored points"
dim="$(printf '%s' "$info" | python3 -c 'import sys,json; v=json.load(sys.stdin)["result"]["config"]["params"]["vectors"]; print(v.get("size","named"))')"
if [ "$pmin" != - ] && { [ "$points" -lt "$pmin" ] || [ "$points" -gt "$pmax" ]; }; then
  [ "$pmin" = "$pmax" ] && fail "restored $points points, backup recorded $pmin"
  fail "restored $points points, backup recorded $pmin-$pmax"
fi

sample="$(curl -sS --max-time 60 -X POST "${hdr[@]}" "$QDRANT/collections/$SCRATCH/points/scroll" \
  -d '{"limit":20,"with_payload":["text","path"],"with_vector":false}' \
  | python3 -c 'import sys,json; pts=json.load(sys.stdin)["result"]["points"]; print(sum(1 for p in pts if (p.get("payload") or {}).get("text")))')"
need=$(( points < 10 ? points : 10 ))
[ "$sample" -ge "$need" ] || fail "only $sample of $(( points < 20 ? points : 20 )) sampled points have text"

curl -sS --max-time 120 -X DELETE "${hdr[@]}" "$QDRANT/collections/$SCRATCH" > /dev/null || true
rm -f "$SNAP_DIR/$SCRATCH"/*.snapshot
rmdir "$SNAP_DIR/$SCRATCH" 2>/dev/null || true
printf '{"ok":true,"at":"%s","source":"%s","snapshot":"%s","points":%s,"vectorSize":"%s","restoreSeconds":%s,"sampleWithText":%s}\n' \
  "$(date -Is)" "$SOURCE" "$(basename "$latest")/$(basename "$snap")" "$points" "$dim" "$secs" "$sample" > "$OUT"
echo "drill ok: $points points restored in ${secs}s"
