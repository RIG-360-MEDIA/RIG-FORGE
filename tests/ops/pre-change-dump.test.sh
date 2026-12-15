#!/usr/bin/env bash
# pre-change-dump.sh (plan ST7.05.04; G-S7.05 R-06 (3)): read-only refusal, counts and dump in ONE
# exported snapshot, encryption at rest, restore check. Fake Postgres tools, the REAL age binary
# with a throwaway key made here. Nothing reaches a database or a box.
# Run: bash tests/ops/pre-change-dump.test.sh   (needs age and age-keygen on PATH)
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
S="$ROOT/scripts/ops/pre-change-dump.sh"
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; fails=$((fails + 1)); }
command -v age > /dev/null && command -v age-keygen > /dev/null || { echo "FAIL - age / age-keygen not installed"; exit 1; }

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
age-keygen -o "$T/id.key" 2> /dev/null
age-keygen -y "$T/id.key" > "$T/backup.pub"
mkdir -p "$T/bin" "$T/home/forge-ops"
SNAP_ID="00000003-0000001B-1"
# psql: -c privilege / foreign-key queries; the snapshot session reads SQL on stdin;
# -h <scratch> is the restore check.
cat > "$T/bin/psql" <<'F'
#!/usr/bin/env bash
args="$*"
case "$args" in
  *" -h "*|-h*) echo "${FAKE_RESTORED:-2}"; exit 0 ;;
esac
if [[ "$args" == *" -c "* ]]; then
  case "$args" in
    *has_table_privilege*) echo "${FAKE_WRITE_GRANTS:-0}" ;;
    *pg_constraint*) echo "parent_t" ;;
  esac
  exit 0
fi
[ -n "${FAKE_NO_SNAPSHOT:-}" ] && exit 2
while IFS= read -r line; do
  case "$line" in
    *pg_export_snapshot*) echo "00000003-0000001B-1"; echo "$line" >> "$FAKE_SESSION_LOG" ;;
    *json_object_agg*) echo '{"parent_t":2,"t1":2}'; echo "$line" >> "$FAKE_SESSION_LOG" ;;
    commit*) echo "commit" >> "$FAKE_SESSION_LOG" ;;
  esac
done
F
cat > "$T/bin/pg_dump" <<'F'
#!/bin/sh
echo "$*" >> "$FAKE_DUMP_ARGS"
out=""
while [ $# -gt 0 ]; do case "$1" in -f) out="$2"; shift 2;; *) shift;; esac; done
if [ -n "$out" ]; then { printf 'PGDMP'; cat "$FAKE_DUMP_BODY"; } > "$out"; else printf 'PGDMP'; cat "$FAKE_DUMP_BODY"; fi
F
cat > "$T/bin/pg_restore" <<'F'
#!/bin/sh
f=""
for a in "$@"; do case "$a" in -*) ;; *) f="$a";; esac; done
case " $* " in *" -l "*) if [ -n "$f" ] && [ -f "$f" ]; then m="$(head -c 5 "$f")"; else m="$(head -c 5)"; fi; [ "$m" = PGDMP ]; exit $? ;; esac
[ "$(head -c 5 "$f")" = PGDMP ]
F
printf '#!/bin/sh\nexit 0\n' > "$T/bin/initdb"; cp "$T/bin/initdb" "$T/bin/pg_ctl"
chmod +x "$T/bin"/*
head -c 200000 /dev/urandom > "$T/body"
{ printf 'PGDMP'; cat "$T/body"; } > "$T/expected.dump"
printf 'PG_URL=postgresql://fixture@127.0.0.1:1/postgres\n' > "$T/pg.env"; chmod 600 "$T/pg.env"
export HOME="$T/home" PG_ENV_FILE="$T/pg.env" PGBIN="$T/bin" FAKE_DUMP_BODY="$T/body" BACKUP_ENV_FILE="$T/none.env"
export FAKE_DUMP_ARGS="$T/dump.args" FAKE_SESSION_LOG="$T/session.log"
newest() { ls -1d "$1"/* 2> /dev/null | sort | tail -1; }

# 1. A role that can write is refused before anything is dumped.
PRE_CHANGE_DIR="$T/p1" FAKE_WRITE_GRANTS=1 BACKUP_AGE_RECIPIENT_FILE="$T/backup.pub" "$S" step1 t1 > "$T/out" 2>&1 && fail "writer role refused" || pass "role with a write grant -> refused"
grep -q "not read-only" "$T/out" && [ ! -e "$FAKE_DUMP_ARGS" ] && pass "refusal names the rule, pg_dump never ran" || fail "writer refusal detail"

# 2. Encrypted, one snapshot, restore check passes.
rm -f "$FAKE_DUMP_ARGS" "$FAKE_SESSION_LOG"
PRE_CHANGE_DIR="$T/p2" BACKUP_AGE_RECIPIENT_FILE="$T/backup.pub" RESTORE_AGE_DECRYPT="age -d -i $T/id.key" "$S" step2 t1 > "$T/out" 2>&1 && pass "encrypted pre-change dump runs" || { fail "encrypted run"; cat "$T/out"; }
d="$(newest "$T/p2")"
[ -f "$d/tables.dump.age" ] && [ -z "$(find "$T/p2" -name 'tables.dump' -type f)" ] && pass "only ciphertext kept (tables.dump.age)" || fail "plaintext dump kept"
age -d -i "$T/id.key" "$d/tables.dump.age" | cmp -s - "$T/expected.dump" && pass "ciphertext decrypts to the exact dump" || fail "decrypt mismatch"
grep -q "$(sha256sum "$T/expected.dump" | cut -d' ' -f1)  tables.dump" "$d/PLAINTEXT.sha256" && pass "PLAINTEXT.sha256 recorded" || fail "PLAINTEXT.sha256"
grep -q -- "--snapshot=$SNAP_ID" "$FAKE_DUMP_ARGS" && pass "pg_dump reads the exported snapshot" || fail "pg_dump snapshot arg"
head -1 "$FAKE_SESSION_LOG" | grep -q "repeatable read read only" && sed -n 2p "$FAKE_SESSION_LOG" | grep -q json_object_agg && tail -1 "$FAKE_SESSION_LOG" | grep -q commit \
  && pass "counts run inside the snapshot session, which commits after the dump" || fail "snapshot session order"
grep -q '"t1":2' "$d/counts.json" && grep -q "restore check OK" "$d/restore-check.log" && pass "counts recorded and restore check OK" || fail "counts / restore check"
grep -q "parent_t" "$FAKE_DUMP_ARGS" && pass "foreign-key parent dumped too" || fail "parent table"

# 3. Restored counts differ -> fail.
PRE_CHANGE_DIR="$T/p3" FAKE_RESTORED=1 BACKUP_AGE_RECIPIENT_FILE="$T/backup.pub" RESTORE_AGE_DECRYPT="age -d -i $T/id.key" "$S" step3 t1 > "$T/out" 2>&1 && fail "count mismatch caught" || pass "restored counts differ -> failed"

# 4. No snapshot (transaction-mode pooler / session died) -> fail, nothing dumped.
rm -f "$FAKE_DUMP_ARGS"
PRE_CHANGE_DIR="$T/p4" FAKE_NO_SNAPSHOT=1 BACKUP_AGE_RECIPIENT_FILE="$T/backup.pub" "$S" step4 t1 > "$T/out" 2>&1 && fail "no snapshot refused" || pass "snapshot export fails -> failed"
[ ! -e "$FAKE_DUMP_ARGS" ] && pass "no dump without a snapshot" || fail "dumped without a snapshot"

# 5. Encryption off (CI, laptop): plaintext dump, same snapshot rule.
rm -f "$FAKE_DUMP_ARGS"
PRE_CHANGE_DIR="$T/p5" "$S" step5 t1 > "$T/out" 2>&1 && [ -f "$(newest "$T/p5")/tables.dump" ] && grep -q -- "--snapshot=$SNAP_ID" "$FAKE_DUMP_ARGS" \
  && pass "encryption off -> plaintext dump, still one snapshot" || { fail "unencrypted run"; cat "$T/out"; }

# 6. Bad table name refused; secrets never printed.
PRE_CHANGE_DIR="$T/p6" "$S" step6 'x;drop' > "$T/out" 2>&1 && fail "bad name refused" || pass "bad table name -> refused"
! grep -rq 'postgresql://fixture' "$T/out" "$T"/p*/*/restore-check.log 2>/dev/null && pass "connection string never printed" || fail "connection string printed"

echo
[ "$fails" = 0 ] && { echo "all pre-change dump tests passed"; exit 0; } || { echo "$fails failed"; exit 1; }
