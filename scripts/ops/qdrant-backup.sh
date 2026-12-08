#!/usr/bin/env bash
# Nightly Qdrant snapshots for RIG Forge (gap F1). Runs on the office box (t3).
#
# For each collection: ask Qdrant for a snapshot, copy it to BACKUP_DIR (the
# Windows C: drive, outside the WSL disk Qdrant lives on), check the copy's
# SHA-256 against the one Qdrant reports, keep KEEP_DAYS days, then remove the
# snapshot from Qdrant's own folder. Writes status.json for the health check
# and monitoring: last success time, sizes, and any error.
#
# Usage: qdrant-backup.sh            (cron: 15 2 * * *)
# Env:   QDRANT_LOCAL_URL (default http://127.0.0.1:6333)
#        QDRANT_API_KEY_FILE (default ~/qdrant/api-key)
#        BACKUP_DIR (default /mnt/c/forge-backups/qdrant)
#        COLLECTIONS (default "nas_documents_e5 trijya_bylaws_e5")
#        KEEP_DAYS (default 7)
set -euo pipefail

QDRANT="${QDRANT_LOCAL_URL:-http://127.0.0.1:6333}"
KEY_FILE="${QDRANT_API_KEY_FILE:-$HOME/qdrant/api-key}"
BACKUP_DIR="${BACKUP_DIR:-/mnt/c/forge-backups/qdrant}"
COLLECTIONS="${COLLECTIONS:-nas_documents_e5 trijya_bylaws_e5}"
KEEP_DAYS="${KEEP_DAYS:-7}"
SNAP_DIR="${QDRANT_SNAPSHOTS_DIR:-$HOME/qdrant/snapshots}"
STAMP="$(date +%Y%m%d-%H%M%S)"
DEST="$BACKUP_DIR/$STAMP"
STATUS="$BACKUP_DIR/status.json"

KEY=""
[ -f "$KEY_FILE" ] && KEY="$(tr -d '\r\n' < "$KEY_FILE")"
hdr=(-H "Content-Type: application/json")
[ -n "$KEY" ] && hdr+=(-H "api-key: $KEY")

mkdir -p "$DEST"
results=()
fail=""

for c in $COLLECTIONS; do
  echo "[$(date -Is)] snapshot $c"
  resp="$(curl -sS --max-time 1800 -X POST "${hdr[@]}" "$QDRANT/collections/$c/snapshots?wait=true")" || { fail="$c: snapshot request failed"; break; }
  name="$(printf '%s' "$resp" | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"]["name"])' 2>/dev/null)" || { fail="$c: no snapshot name in reply"; break; }
  want="$(printf '%s' "$resp" | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"].get("checksum") or "")' 2>/dev/null)"
  src="$SNAP_DIR/$c/$name"
  [ -f "$src" ] || { fail="$c: snapshot file missing at $src"; break; }
  cp "$src" "$DEST/$name"
  got="$(sha256sum "$DEST/$name" | cut -d' ' -f1)"
  if [ -n "$want" ] && [ "$want" != "$got" ]; then fail="$c: checksum mismatch after copy"; break; fi
  size="$(stat -c %s "$DEST/$name")"
  points="$(curl -sS --max-time 60 "${hdr[@]}" "$QDRANT/collections/$c" | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"]["points_count"])' 2>/dev/null || echo null)"
  results+=("{\"collection\":\"$c\",\"file\":\"$STAMP/$name\",\"bytes\":$size,\"sha256\":\"$got\",\"points\":$points}")
  # Qdrant's own copy is no longer needed once the checked copy exists.
  curl -sS --max-time 120 -X DELETE "${hdr[@]}" "$QDRANT/collections/$c/snapshots/$name" > /dev/null || true
  echo "[$(date -Is)] ok $c $size bytes, $points points"
done

# Alias list: needed to restore which collection version is live (P3 aliases).
curl -sS --max-time 60 "${hdr[@]}" "$QDRANT/aliases" > "$DEST/aliases.json" 2>/dev/null || true

joined="$(IFS=,; echo "${results[*]:-}")"
if [ -n "$fail" ]; then
  echo "[$(date -Is)] FAILED: $fail" >&2
  prev_ok="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("lastSuccess") or "")' "$STATUS" 2>/dev/null || echo "")"
  printf '{"ok":false,"at":"%s","error":"%s","lastSuccess":"%s","snapshots":[%s]}\n' "$(date -Is)" "$fail" "$prev_ok" "$joined" > "$STATUS"
  exit 1
fi
printf '{"ok":true,"at":"%s","lastSuccess":"%s","snapshots":[%s]}\n' "$(date -Is)" "$(date -Is)" "$joined" > "$STATUS"

# Keep KEEP_DAYS days of backups (never the one just written).
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime "+$KEEP_DAYS" ! -name "$STAMP" -exec rm -rf {} + 2>/dev/null || true
echo "[$(date -Is)] backup complete: $DEST"
