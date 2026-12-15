#!/usr/bin/env bash
# Integration test against a real (scratch) Qdrant: plan ST7.05.01 TEST "two collections +
# alias, backup picks the alias target (T7-B4 empty collection)", T7-C4 (alias map recorded
# before the snapshots), and alias-swap.sh (RB-02). Needs QDRANT_LOCAL_URL of a THROWAWAY
# Qdrant (CI service container). Run: QDRANT_LOCAL_URL=http://localhost:6333 bash tests/ops/qdrant-backup.integration.sh
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
Q="${QDRANT_LOCAL_URL:?set QDRANT_LOCAL_URL to a scratch Qdrant}"
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; fails=$((fails + 1)); }
j() { curl -sS --fail -H 'Content-Type: application/json' "$@"; }

T="$(mktemp -d)"
export QDRANT_API_KEY_FILE="$T/none" FORGE_OPS_DIR="$T/ops" FORGE_LOCK_DIR="$T/locks" BUILD_LOCK_PS_CMD="echo idle"
for c in itest_v1 itest_v2 itest_empty; do
  j -X DELETE "$Q/collections/$c" > /dev/null 2>&1
  j -X PUT "$Q/collections/$c" -d '{"vectors":{"size":4,"distance":"Cosine"}}' > /dev/null
done
for c in itest_v1 itest_v2; do
  j -X PUT "$Q/collections/$c/points?wait=true" -d '{"points":[{"id":1,"vector":[0.1,0.2,0.3,0.4],"payload":{"text":"a"}},{"id":2,"vector":[0.4,0.3,0.2,0.1],"payload":{"text":"b"}}]}' > /dev/null
done
j -X POST "$Q/collections/aliases" -d '{"actions":[{"delete_alias":{"alias_name":"itest_live"}}]}' > /dev/null 2>&1
j -X POST "$Q/collections/aliases" -d '{"actions":[{"create_alias":{"collection_name":"itest_v2","alias_name":"itest_live"}}]}' > /dev/null

run_backup() {
  BACKUP_DIR="$T/b" COLLECTIONS="itest_v1" QDRANT_BACKUP_ALIASES="itest_live" EXTRA_COLLECTIONS="itest_empty" \
    SNAPSHOT_FETCH=http BACKUP_LOCK_CHECK=1 BACKUP_SPACE_CHECK=1 "$ROOT/scripts/ops/qdrant-backup.sh" "$@"
}
run_backup > "$T/out" 2>&1 && pass "alias-aware backup runs" || { fail "alias-aware backup runs"; cat "$T/out"; }
st="$T/b/status.json"
python3 - "$st" <<'PY' && pass "backup = alias target itest_v2 + extra empty collection, not the fallback itest_v1" || fail "collections chosen"
import json, sys
s = json.load(open(sys.argv[1]))
cols = sorted(x["collection"] for x in s["snapshots"])
assert s["ok"] and cols == ["itest_empty", "itest_v2"], cols
assert s["resolved"] == {"itest_live": "itest_v2"}, s["resolved"]
assert [x["points"] for x in s["snapshots"] if x["collection"] == "itest_empty"] == [0]
PY
d="$(ls -1d "$T/b"/20* | tail -1)"
grep -q '"itest_live"' "$d/aliases.json" && pass "aliases.json saved with the snapshot set" || fail "aliases.json saved"
( cd "$d" && python3 - "$st" <<'PY' ) && pass "snapshot checksums match status.json" || fail "checksums"
import hashlib, json, sys
for x in json.load(open(sys.argv[1]))["snapshots"]:
    name = x["file"].split("/", 1)[1]
    assert hashlib.sha256(open(name, "rb").read()).hexdigest() == x["sha256"], name
PY

mkdir -p "$FORGE_LOCK_DIR"; sleep 30 & echo "$! x" > "$FORGE_LOCK_DIR/itest.build.lock"
run_backup > "$T/out" 2>&1 && fail "build lock held -> backup skipped" || { grep -q 'build lock held' "$st" && pass "build lock held -> skipped, logged in status (AL-16 path)"; }
grep -q '"lastSuccess":"20' "$st" && pass "skip keeps the last success time" || fail "skip keeps lastSuccess"
kill %1 2>/dev/null; rm -f "$FORGE_LOCK_DIR"/*.lock

S="$ROOT/scripts/ops/alias-swap.sh"
QDRANT_LOCAL_URL="$Q" "$S" itest_live itest_v1 --dry-run | grep -q 'itest_v2 -> itest_v1' && pass "swap dry run prints previous target" || fail "dry run"
QDRANT_LOCAL_URL="$Q" "$S" itest_live itest_v1 > /dev/null && j "$Q/aliases" | grep -q '"alias_name":"itest_live","collection_name":"itest_v1"' && pass "swap moves the alias in one call" || fail "swap"
QDRANT_LOCAL_URL="$Q" "$S" itest_live itest_empty > /dev/null 2>&1 && fail "swap to an empty collection refused" || pass "swap to an empty collection refused"
QDRANT_LOCAL_URL="$Q" "$S" itest_live itest_missing > /dev/null 2>&1 && fail "swap to a missing collection refused" || pass "swap to a missing collection refused"
j "$Q/collections/itest_missing" > /dev/null 2>&1 && fail "missing collection was not created" || pass "missing collection was not created (gap F2)"

for c in itest_v1 itest_v2 itest_empty; do j -X DELETE "$Q/collections/$c" > /dev/null 2>&1; done
echo
[ "$fails" = 0 ] && { echo "all qdrant backup integration tests passed"; exit 0; } || { echo "$fails failed"; exit 1; }
