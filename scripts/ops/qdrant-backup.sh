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
#
# Alias-aware mode (plan ST7.05.01; off unless set, so the default stays as above):
#        QDRANT_BACKUP_ALIASES  e.g. "bylaws_live nas_live": the collections backed
#                               up are the TARGETS of these aliases, resolved once at
#                               start and recorded (aliases.json + status "resolved")
#                               before any snapshot (T7-C4); an alias that does not
#                               exist yet falls back to COLLECTIONS
#        EXTRA_COLLECTIONS      more collections to back up in that mode
#        BACKUP_LOCK_CHECK=1    skip (and log) while a build holds the reindex lock
#                               (build-lock-check.sh): snapshot a stable collection
#        BACKUP_SPACE_CHECK=1   refuse when free space < 1.2 x the last backup's size
#        SNAPSHOT_FETCH=http    download the snapshot over the API instead of copying
#                               it from QDRANT_SNAPSHOTS_DIR (scratch / CI Qdrant)
#
# Encryption at rest (plan ST7.05.02, T7-S4; see backup-age.sh): with
# BACKUP_AGE_RECIPIENT_FILE set (box default via ~/forge-ops/backup.env) each copy is
# streamed through age into <snapshot>.age; no plaintext copy is written. status.json
# then records "sha256" (plaintext, checked against Qdrant's checksum while streaming)
# and "sha256Age" (the file on disk). A bad setting stops the backup (fail closed).
#
# Point counts (finding F-1 of the 15 Dec drill): the exact count is read right
# before the snapshot request and right after it returns, never after the long copy.
# "pointsMin"/"pointsMax" bracket what the snapshot holds while writers run; the
# restore drill accepts a restored count inside that range ("points" = the count
# before the snapshot, kept for older readers).
# QDRANT_BACKUP_TEST_HOOK: test only (CI), a command run right after each snapshot.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=backup-age.sh
. "$HERE/backup-age.sh"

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
resolved="{}"

prev_success() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("lastSuccess") or "")' "$STATUS" 2>/dev/null || echo ""; }
stop_early() { # reason: status ok:false, keep lastSuccess, exit 1 (AL-16 fires if it lasts > 26 h)
  echo "[$(date -Is)] SKIPPED: $1" >&2
  printf '{"ok":false,"at":"%s","error":"%s","lastSuccess":"%s","snapshots":[]}\n' "$(date -Is)" "$1" "$(prev_success)" > "$STATUS"
  rmdir "$DEST" 2>/dev/null || true
  exit 1
}

backup_age_init || stop_early "$BACKUP_AGE_ERROR"
count_points() { # exact point count of a collection, or empty on error
  curl -sS --max-time 300 -X POST "${hdr[@]}" "$QDRANT/collections/$1/points/count" -d '{"exact":true}' \
    | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"]["count"])' 2>/dev/null || true
}

if [ "${BACKUP_LOCK_CHECK:-0}" = 1 ]; then
  lock="$("$HERE/build-lock-check.sh" 2>/dev/null)" || stop_early "build lock held ($lock); next night retries"
fi

if [ -n "${QDRANT_BACKUP_ALIASES:-}" ]; then
  # Resolve the aliases ONCE, before any snapshot, and keep the map with the backup.
  curl -sS --max-time 60 "${hdr[@]}" "$QDRANT/aliases" > "$DEST/aliases.json" || stop_early "cannot read aliases"
  resolved="$(python3 - "$DEST/aliases.json" "$QDRANT_BACKUP_ALIASES" <<'PY'
import json, sys
want = sys.argv[2].split()
have = {a["alias_name"]: a["collection_name"] for a in json.load(open(sys.argv[1]))["result"]["aliases"]}
print(json.dumps({a: have[a] for a in want if a in have}))
PY
)" || stop_early "alias list unreadable"
  targets="$(python3 -c 'import json,sys; print(" ".join(sorted(set(json.loads(sys.argv[1]).values()))))' "$resolved")"
  missing="$(python3 -c 'import json,sys; r=json.loads(sys.argv[1]); print(" ".join(a for a in sys.argv[2].split() if a not in r))' "$resolved" "$QDRANT_BACKUP_ALIASES")"
  if [ -n "$missing" ]; then
    echo "[$(date -Is)] aliases not present yet ($missing): falling back to COLLECTIONS for them"
    targets="$targets $COLLECTIONS"
  fi
  COLLECTIONS="$(printf '%s\n' $targets ${EXTRA_COLLECTIONS:-} | sort -u | tr '\n' ' ')"
  echo "[$(date -Is)] alias map $resolved -> backing up: $COLLECTIONS"
fi

if [ "${BACKUP_SPACE_CHECK:-0}" = 1 ]; then
  need="$(python3 -c 'import json,sys; print(int(1.2*sum(s.get("bytes",0) for s in json.load(open(sys.argv[1])).get("snapshots") or [])))' "$STATUS" 2>/dev/null || echo 0)"
  free="$(df -PB1 "$BACKUP_DIR" | awk 'NR==2 {print $4}')"
  if [ "${free:-0}" -lt "${need:-0}" ]; then stop_early "not enough free space in $BACKUP_DIR: $free bytes free, about $need needed (RB-08)"; fi
fi

for c in $COLLECTIONS; do
  echo "[$(date -Is)] snapshot $c"
  before="$(count_points "$c")"
  [ -n "$before" ] || { fail="$c: cannot count points before the snapshot"; break; }
  resp="$(curl -sS --max-time 1800 -X POST "${hdr[@]}" "$QDRANT/collections/$c/snapshots?wait=true")" || { fail="$c: snapshot request failed"; break; }
  name="$(printf '%s' "$resp" | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"]["name"])' 2>/dev/null)" || { fail="$c: no snapshot name in reply"; break; }
  want="$(printf '%s' "$resp" | python3 -c 'import sys,json; print(json.load(sys.stdin)["result"].get("checksum") or "")' 2>/dev/null)"
  [ -z "${QDRANT_BACKUP_TEST_HOOK:-}" ] || sh -c "$QDRANT_BACKUP_TEST_HOOK"
  after="$(count_points "$c")"
  [ -n "$after" ] || { fail="$c: cannot count points after the snapshot"; break; }
  pmin=$(( before < after ? before : after )); pmax=$(( before > after ? before : after ))
  [ "$pmin" = "$pmax" ] || echo "[$(date -Is)] $c changed during the snapshot ($before -> $after points); recording the range"
  if [ "$BACKUP_ENCRYPT" = 1 ]; then
    out="$DEST/$name.age"; shaf="$DEST/.$name.sha256"
    if [ "${SNAPSHOT_FETCH:-copy}" = http ]; then
      curl -sS --fail --max-time 1800 "${hdr[@]}" "$QDRANT/collections/$c/snapshots/$name" | backup_age_stream "$out" "$shaf" \
        || { rm -f "$shaf"; fail="$c: snapshot download or encryption failed"; break; }
    else
      src="$SNAP_DIR/$c/$name"
      [ -f "$src" ] || { fail="$c: snapshot file missing at $src"; break; }
      backup_age_stream "$out" "$shaf" < "$src" || { rm -f "$shaf"; fail="$c: encryption failed"; break; }
    fi
    got="$(tr -d '\n' < "$shaf")"; rm -f "$shaf"
    if [ -n "$want" ] && [ "$want" != "$got" ]; then rm -f "$out"; fail="$c: checksum mismatch while encrypting"; break; fi
    size="$(stat -c %s "$out")"
    enc_sha="$(sha256sum "$out" | cut -d' ' -f1)"
    results+=("{\"collection\":\"$c\",\"file\":\"$STAMP/$name.age\",\"bytes\":$size,\"sha256\":\"$got\",\"sha256Age\":\"$enc_sha\",\"encrypted\":true,\"points\":$before,\"pointsMin\":$pmin,\"pointsMax\":$pmax}")
    curl -sS --max-time 120 -X DELETE "${hdr[@]}" "$QDRANT/collections/$c/snapshots/$name" > /dev/null || true
    echo "[$(date -Is)] ok $c $size bytes (age), $pmin-$pmax points"
    continue
  fi
  if [ "${SNAPSHOT_FETCH:-copy}" = http ]; then
    curl -sS --fail --max-time 1800 "${hdr[@]}" -o "$DEST/$name" "$QDRANT/collections/$c/snapshots/$name" || { fail="$c: snapshot download failed"; break; }
  else
    src="$SNAP_DIR/$c/$name"
    [ -f "$src" ] || { fail="$c: snapshot file missing at $src"; break; }
    cp "$src" "$DEST/$name"
  fi
  got="$(sha256sum "$DEST/$name" | cut -d' ' -f1)"
  if [ -n "$want" ] && [ "$want" != "$got" ]; then fail="$c: checksum mismatch after copy"; break; fi
  size="$(stat -c %s "$DEST/$name")"
  results+=("{\"collection\":\"$c\",\"file\":\"$STAMP/$name\",\"bytes\":$size,\"sha256\":\"$got\",\"points\":$before,\"pointsMin\":$pmin,\"pointsMax\":$pmax}")
  # Qdrant's own copy is no longer needed once the checked copy exists.
  curl -sS --max-time 120 -X DELETE "${hdr[@]}" "$QDRANT/collections/$c/snapshots/$name" > /dev/null || true
  echo "[$(date -Is)] ok $c $size bytes, $pmin-$pmax points"
done

# Alias list: needed to restore which collection version is live (P3 aliases).
# In alias-aware mode it was saved before the first snapshot (resolved targets).
[ -s "$DEST/aliases.json" ] || curl -sS --max-time 60 "${hdr[@]}" "$QDRANT/aliases" > "$DEST/aliases.json" 2>/dev/null || true

joined="$(IFS=,; echo "${results[*]:-}")"
if [ -n "$fail" ]; then
  echo "[$(date -Is)] FAILED: $fail" >&2
  prev_ok="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("lastSuccess") or "")' "$STATUS" 2>/dev/null || echo "")"
  printf '{"ok":false,"at":"%s","error":"%s","lastSuccess":"%s","snapshots":[%s]}\n' "$(date -Is)" "$fail" "$prev_ok" "$joined" > "$STATUS"
  exit 1
fi
printf '{"ok":true,"at":"%s","lastSuccess":"%s","resolved":%s,"snapshots":[%s]}\n' "$(date -Is)" "$(date -Is)" "$resolved" "$joined" > "$STATUS"

# Keep KEEP_DAYS days of backups (never the one just written).
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime "+$KEEP_DAYS" ! -name "$STAMP" -exec rm -rf {} + 2>/dev/null || true
echo "[$(date -Is)] backup complete: $DEST"
