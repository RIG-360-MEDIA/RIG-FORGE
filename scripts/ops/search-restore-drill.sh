#!/usr/bin/env bash
# Restore drill for the old search, on t8 (gap F1). Replaces the two drills that
# restored into the live Qdrant on t3 and were stopped on 15 Dec 2026 because t3
# is nearly full.
#
# Takes the newest off-box copy, starts a throwaway Qdrant with its own folder and
# port, and lets qdrant-restore-drill.sh restore every collection of that copy:
# decrypt, checksum, restore, count against the number written at backup time,
# sample passages for text. Then the throwaway Qdrant and its folder go away.
# Writes ~/forge-ops/restore-drill.json, read by forge_monitor.py.
#
# Usage: search-restore-drill.sh [folder with a copy]     (default: the newest nightly one)
# Needs: ~/forge-ops/bin/qdrant (same version as t3), the decrypt key (backup-age.sh).
# Cron:  0 1 2 * *     (the 2nd of the month, 06:30 IST)
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OPS="$HOME/forge-ops"
OUT="$OPS/restore-drill.json"
BIN="${DRILL_QDRANT_BIN:-$OPS/bin/qdrant}"
PORT="${DRILL_PORT:-56333}"
NEED_GB="${DRILL_MIN_FREE_GB:-25}"
W="$(mktemp -d "$HOME/forge-ops/drill.XXXXXX")"
Q=""
finish() { [ -n "$Q" ] && kill "$Q" 2>/dev/null && wait "$Q" 2>/dev/null; rm -rf "$W"; }
trap finish EXIT
fail() {
  printf '{"ok":false,"at":"%s","error":"%s"}\n' "$(date -Is)" "$1" > "$OUT"
  echo "[$(date -Is)] RESTORE DRILL FAILED: $1" >&2
  exit 1
}

copy="${1:-$(ls -1d "$HOME"/forge-backups/qdrant/20* 2>/dev/null | sort | tail -1)}"
[ -d "$copy" ] || fail "no off-box copy found"
[ -x "$BIN" ] || fail "no qdrant program for the drill"
free="$(df -BG --output=avail "$W" | tail -1 | tr -dc 0-9)"
[ "$free" -ge "$NEED_GB" ] || fail "only $free GB free, $NEED_GB wanted"
stamp="$(basename "$copy")"
status="$copy/backup-status.json"; [ -f "$status" ] || status="$copy/status.json"
[ -f "$status" ] || fail "no status file in copy $stamp"

mkdir -p "$W/view" "$W/storage" "$W/snapshots"
ln -s "$copy" "$W/view/$stamp"
cp "$status" "$W/view/status.json"
(cd "$W" && QDRANT__SERVICE__HOST=127.0.0.1 QDRANT__SERVICE__HTTP_PORT="$PORT" QDRANT__SERVICE__GRPC_PORT="$((PORT + 1))" \
  QDRANT__STORAGE__STORAGE_PATH="$W/storage" QDRANT__STORAGE__SNAPSHOTS_PATH="$W/snapshots" QDRANT__TELEMETRY_DISABLED=true \
  exec nice -n 10 "$BIN" > "$W/qdrant.log" 2>&1) &
Q=$!
for _ in $(seq 60); do curl -sf --max-time 3 "http://127.0.0.1:$PORT/readyz" > /dev/null && break; sleep 1; done
curl -sf --max-time 3 "http://127.0.0.1:$PORT/readyz" > /dev/null || fail "the throwaway Qdrant did not start"

mapfile -t names < <(python3 -c 'import json,sys
for s in json.load(open(sys.argv[1]))["snapshots"]: print(s["collection"])' "$status")
[ "${#names[@]}" -gt 0 ] || fail "the copy names no collection"
: > "$W/results"
for name in "${names[@]}"; do
  QDRANT_LOCAL_URL="http://127.0.0.1:$PORT" QDRANT_API_KEY_FILE=/dev/null BACKUP_DIR="$W/view" QDRANT_SNAPSHOTS_DIR="$W/snapshots" \
    bash "$HERE/qdrant-restore-drill.sh" "$name" || true
  [ -f "$W/view/drill.json" ] || fail "no result for $name"
  cat "$W/view/drill.json" >> "$W/results"; rm -f "$W/view/drill.json"
done
python3 - "$W/results" "$OUT" "$stamp" "$(date -Is)" <<'PY'
import json, sys
each = [json.loads(line) for line in open(sys.argv[1])]
bad = [f"{r['source']}: {r.get('error')}" for r in each if not r.get("ok")]
result = {"ok": not bad, "at": sys.argv[4], "copy": sys.argv[3], "error": "; ".join(bad) or None,
          "collections": [{k: r.get(k) for k in ("source", "ok", "points", "restoreSeconds", "sampleWithText")} for r in each]}
open(sys.argv[2], "w").write(json.dumps(result) + "\n")
print(json.dumps(result))
sys.exit(1 if bad else 0)
PY
