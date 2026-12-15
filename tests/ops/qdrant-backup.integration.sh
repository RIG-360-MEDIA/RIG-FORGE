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

# --- Encryption at rest (T7-S4) and finding F-1 of the 15 Dec drill: the live point count
# changes while the backup runs. The record must describe the SNAPSHOT, so the restore drill
# from the (encrypted) copy passes even though the live collection grew meanwhile.
if command -v age > /dev/null && command -v age-keygen > /dev/null; then
  age-keygen -o "$T/id.key" 2> /dev/null
  age-keygen -y "$T/id.key" > "$T/backup.pub"
  j -X DELETE "$Q/collections/itest_grow" > /dev/null 2>&1
  j -X PUT "$Q/collections/itest_grow" -d '{"vectors":{"size":4,"distance":"Cosine"}}' > /dev/null
  j -X PUT "$Q/collections/itest_grow/points?wait=true" -d '{"points":[{"id":1,"vector":[0.1,0.2,0.3,0.4],"payload":{"text":"a"}},{"id":2,"vector":[0.4,0.3,0.2,0.1],"payload":{"text":"b"}}]}' > /dev/null
  # Writer: adds point 3 after Qdrant has taken the snapshot, while the backup is still running.
  hook="curl -sS --fail -X PUT -H 'Content-Type: application/json' '$Q/collections/itest_grow/points?wait=true' -d '{\"points\":[{\"id\":3,\"vector\":[0.2,0.2,0.2,0.2],\"payload\":{\"text\":\"c\"}}]}' > /dev/null"
  BACKUP_DIR="$T/e" COLLECTIONS="itest_grow" SNAPSHOT_FETCH=http BACKUP_AGE_RECIPIENT_FILE="$T/backup.pub" \
    QDRANT_BACKUP_TEST_HOOK="$hook" "$ROOT/scripts/ops/qdrant-backup.sh" > "$T/out" 2>&1 \
    && pass "encrypted backup runs" || { fail "encrypted backup runs"; cat "$T/out"; }
  d="$(ls -1d "$T/e"/20* 2> /dev/null | tail -1)"
  [ -n "$d" ] && [ -z "$(find "$T/e" -name '*.snapshot' -type f)" ] && pass "no plaintext snapshot written" || fail "plaintext snapshot written"
  ls "$d"/itest_grow-*.snapshot.age > /dev/null 2>&1 && [ "$(head -c 21 "$d"/itest_grow-*.snapshot.age)" = "age-encryption.org/v1" ] \
    && pass "snapshot copy is age-encrypted" || fail "snapshot .age"
  python3 - "$T/e/status.json" "$T/id.key" <<'PY2' && pass "status: encrypted, ciphertext SHA-256 matches, decrypts to the recorded plaintext SHA-256" || fail "encrypted status / decrypt"
import hashlib, json, subprocess, sys
s = json.load(open(sys.argv[1]))
x = s["snapshots"][0]
assert s["ok"] and x["encrypted"] is True and x["file"].endswith(".snapshot.age"), x
path = sys.argv[1].rsplit("/", 1)[0] + "/" + x["file"]
assert hashlib.sha256(open(path, "rb").read()).hexdigest() == x["sha256Age"], "cipher sha"
plain = subprocess.run(["age", "-d", "-i", sys.argv[2], path], capture_output=True, check=True).stdout
assert hashlib.sha256(plain).hexdigest() == x["sha256"], "plaintext sha"
PY2
  live="$(j -X POST "$Q/collections/itest_grow/points/count" -d '{"exact":true}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["count"])')"
  [ "$live" = 3 ] && pass "live count changed during the backup (2 -> 3)" || fail "writer hook did not run (live=$live)"
  BACKUP_DIR="$T/e" RESTORE_UPLOAD=1 RESTORE_AGE_DECRYPT="age -d -i $T/id.key" QDRANT_SNAPSHOTS_DIR="$T/snaps" \
    "$ROOT/scripts/ops/qdrant-restore-drill.sh" itest_grow > "$T/out" 2>&1 \
    && pass "drill from the encrypted copy passes although the live count changed (F-1)" || { fail "drill with changed live count"; cat "$T/out"; cat "$T/e/drill.json" 2> /dev/null; }
  grep -q '"points":2' "$T/e/drill.json" 2> /dev/null && pass "drill restored the 2 points the snapshot holds" || fail "drill points"
  [ -z "$(find "$T/snaps" -type f 2> /dev/null)" ] && pass "drill leaves no decrypted snapshot behind" || fail "plaintext left by drill"
  BACKUP_DIR="$T/e" RESTORE_UPLOAD=1 QDRANT_SNAPSHOTS_DIR="$T/snaps" "$ROOT/scripts/ops/qdrant-restore-drill.sh" itest_grow > /dev/null 2>&1 \
    && fail "encrypted snapshot without a decrypt command refused" \
    || { grep -q 'RESTORE_AGE_DECRYPT' "$T/e/drill.json" && pass "encrypted snapshot without RESTORE_AGE_DECRYPT -> drill fails closed" || fail "no-decrypt failure reason"; }
  f="$(ls "$d"/itest_grow-*.snapshot.age)"; cp "$f" "$T/good.age"; printf 'X' | dd of="$f" bs=1 seek=200 conv=notrunc 2> /dev/null
  BACKUP_DIR="$T/e" RESTORE_UPLOAD=1 RESTORE_AGE_DECRYPT="age -d -i $T/id.key" QDRANT_SNAPSHOTS_DIR="$T/snaps" \
    "$ROOT/scripts/ops/qdrant-restore-drill.sh" itest_grow > /dev/null 2>&1 && fail "tampered ciphertext detected" \
    || { grep -q 'cannot decrypt' "$T/e/drill.json" && pass "tampered ciphertext -> drill fails at decryption" || fail "tamper failure reason"; }
  cp "$T/good.age" "$f"
  j "$Q/collections/dev_restore_drill" > /dev/null 2>&1 && fail "scratch collection removed after the drill" || pass "scratch collection removed after the drill"
  BACKUP_DIR="$T/m" COLLECTIONS="itest_grow" SNAPSHOT_FETCH=http BACKUP_AGE_RECIPIENT_FILE="$T/missing.pub" \
    "$ROOT/scripts/ops/qdrant-backup.sh" > /dev/null 2>&1 && fail "missing recipient file refused" || pass "recipient file missing -> backup refused"
  [ -z "$(find "$T/m" -name '*.snapshot*' 2> /dev/null)" ] && pass "refused backup wrote no snapshot (no plaintext fallback)" || fail "refused backup wrote a snapshot"
  j -X DELETE "$Q/collections/itest_grow" > /dev/null 2>&1
else
  fail "age / age-keygen not installed (encryption tests)"
fi
echo
[ "$fails" = 0 ] && { echo "all qdrant backup integration tests passed"; exit 0; } || { echo "$fails failed"; exit 1; }
