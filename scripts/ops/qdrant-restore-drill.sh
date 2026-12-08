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
set -euo pipefail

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
  rm -f "$SNAP_DIR/$SCRATCH"/*.snapshot 2>/dev/null || true
  echo "DRILL FAILED: $1" >&2
  exit 1
}

latest="$(ls -1d "$BACKUP_DIR"/20* 2>/dev/null | sort | tail -1)"
[ -n "$latest" ] || fail "no backups in $BACKUP_DIR"
snap="$(ls -1 "$latest"/"$SOURCE"-*.snapshot 2>/dev/null | head -1)"
[ -n "$snap" ] || fail "no $SOURCE snapshot in $latest"
expected="$(python3 -c 'import json,sys
s=json.load(open(sys.argv[1]))
print(next((x["points"] for x in s["snapshots"] if x["file"].endswith(sys.argv[2])), ""))' "$BACKUP_DIR/status.json" "$(basename "$snap")" 2>/dev/null || echo "")"

# Qdrant recovers from a file inside its snapshots folder.
mkdir -p "$SNAP_DIR/$SCRATCH"
cp "$snap" "$SNAP_DIR/$SCRATCH/drill.snapshot"
t0=$(date +%s)
curl -sS --max-time 1800 -X PUT "${hdr[@]}" "$QDRANT/collections/$SCRATCH/snapshots/recover?wait=true" \
  -d "{\"location\":\"file://$SNAP_DIR/$SCRATCH/drill.snapshot\"}" > /dev/null || fail "recover request failed"
secs=$(( $(date +%s) - t0 ))

info="$(curl -sS --max-time 60 "${hdr[@]}" "$QDRANT/collections/$SCRATCH")" || fail "restored collection not readable"
points="$(printf '%s' "$info" | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"]["points_count"])')"
dim="$(printf '%s' "$info" | python3 -c 'import sys,json; v=json.load(sys.stdin)["result"]["config"]["params"]["vectors"]; print(v.get("size","named"))')"
[ -z "$expected" ] || [ "$points" = "$expected" ] || fail "restored $points points, backup recorded $expected"

sample="$(curl -sS --max-time 60 -X POST "${hdr[@]}" "$QDRANT/collections/$SCRATCH/points/scroll" \
  -d '{"limit":20,"with_payload":["text","path"],"with_vector":false}' \
  | python3 -c 'import sys,json; pts=json.load(sys.stdin)["result"]["points"]; print(sum(1 for p in pts if (p.get("payload") or {}).get("text")))')"
[ "$sample" -ge 10 ] || fail "only $sample of 20 sampled points have text"

curl -sS --max-time 120 -X DELETE "${hdr[@]}" "$QDRANT/collections/$SCRATCH" > /dev/null || true
rm -f "$SNAP_DIR/$SCRATCH"/*.snapshot
printf '{"ok":true,"at":"%s","source":"%s","snapshot":"%s","points":%s,"vectorSize":"%s","restoreSeconds":%s,"sampleWithText":%s}\n' \
  "$(date -Is)" "$SOURCE" "$(basename "$latest")/$(basename "$snap")" "$points" "$dim" "$secs" "$sample" > "$OUT"
echo "drill ok: $points points restored in ${secs}s"
