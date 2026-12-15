#!/usr/bin/env bash
# Encryption at rest for the database dump (plan ST7.05.02, T7-S4; G-S7.05 "unencrypted copy
# off the box" must not occur). pg-backup.sh runs against fake psql / pg_dump / pg_restore and
# the REAL age binary with a throwaway key made here. Nothing reaches a database or a box.
# Run: bash tests/ops/backup-encryption.test.sh   (needs age and age-keygen on PATH)
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
S="$ROOT/scripts/ops/pg-backup.sh"
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; fails=$((fails + 1)); }
command -v age > /dev/null && command -v age-keygen > /dev/null || { echo "FAIL - age / age-keygen not installed"; exit 1; }

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
age-keygen -o "$T/id.key" 2> /dev/null
age-keygen -y "$T/id.key" > "$T/backup.pub"
mkdir -p "$T/bin" "$T/home/forge-ops"
# Fake Postgres tools. pg_dump writes a custom-format-looking body (PGDMP magic) to -f or stdout;
# FAKE_DUMP_BAD=1 makes it write garbage that pg_restore -l rejects.
cat > "$T/bin/psql" <<'F'
#!/bin/sh
echo '{"users":3,"chats":0}'
F
cat > "$T/bin/pg_dump" <<'F'
#!/bin/sh
out=""
while [ $# -gt 0 ]; do case "$1" in -f) out="$2"; shift 2;; *) shift;; esac; done
body() { if [ -n "${FAKE_DUMP_BAD:-}" ]; then printf 'not a dump\n'; else printf 'PGDMP'; cat "$FAKE_DUMP_BODY"; fi; }
if [ -n "$out" ]; then body > "$out"; else body; fi
F
cat > "$T/bin/pg_restore" <<'F'
#!/bin/sh
f=""
for a in "$@"; do case "$a" in -*) ;; *) f="$a";; esac; done
if [ -n "$f" ]; then m="$(head -c 5 "$f")"; else m="$(head -c 5)"; fi
[ "$m" = PGDMP ]
F
chmod +x "$T/bin"/*
head -c 300000 /dev/urandom > "$T/body"
{ printf 'PGDMP'; cat "$T/body"; } > "$T/expected.dump"
printf 'PG_URL=postgresql://fixture@127.0.0.1:1/postgres\n' > "$T/pg.env"
chmod 600 "$T/pg.env"
export HOME="$T/home" PG_ENV_FILE="$T/pg.env" PGBIN="$T/bin" FAKE_DUMP_BODY="$T/body" BACKUP_ENV_FILE="$T/none.env"
STATUS="$HOME/forge-ops/pg-status.json"
newest() { ls -1d "$1"/20* 2> /dev/null | sort | tail -1; }

# 1. Recipient set: only ciphertext is written, and it decrypts to the exact dump.
PG_BACKUP_DIR="$T/b1" BACKUP_AGE_RECIPIENT_FILE="$T/backup.pub" "$S" > "$T/out" 2>&1 && pass "encrypted dump runs" || { fail "encrypted dump runs"; cat "$T/out"; }
d="$(newest "$T/b1")"
[ -f "$d/forge-public.dump.age" ] && pass "dump written as forge-public.dump.age" || fail "dump .age missing"
[ -z "$(find "$T/b1" -name '*.dump' -type f)" ] && pass "no plaintext dump anywhere in the backup folder" || fail "plaintext dump written"
[ "$(head -c 21 "$d/forge-public.dump.age")" = "age-encryption.org/v1" ] && pass "file starts with the age header" || fail "age header"
(cd "$d" && sha256sum -c --quiet SHA256SUMS) && grep -q 'forge-public.dump.age' "$d/SHA256SUMS" && pass "SHA256SUMS checks the ciphertext" || fail "SHA256SUMS"
age -d -i "$T/id.key" "$d/forge-public.dump.age" | cmp -s - "$T/expected.dump" && pass "ciphertext decrypts to the exact dump" || fail "decrypt mismatch"
python3 - "$STATUS" "$T/expected.dump" "$d/forge-public.dump.age" <<'PY' && pass "status: ok, encrypted, plaintext and ciphertext SHA-256 recorded" || fail "status fields"
import hashlib, json, sys
s = json.load(open(sys.argv[1]))
assert s["ok"] and s["encrypted"] is True, s
assert s["sha256"] == hashlib.sha256(open(sys.argv[2], "rb").read()).hexdigest(), "plaintext sha"
assert s["sha256Age"] == hashlib.sha256(open(sys.argv[3], "rb").read()).hexdigest(), "cipher sha"
assert s["file"].endswith("forge-public.dump.age"), s["file"]
PY
grep -q "$(sha256sum "$T/expected.dump" | cut -d' ' -f1)  forge-public.dump" "$d/PLAINTEXT.sha256" && pass "plaintext SHA-256 kept beside the dump for the restore check" || fail "PLAINTEXT.sha256"

# 2. Box default: the setting comes from ~/forge-ops/backup.env when the variable is not set.
printf 'BACKUP_AGE_RECIPIENT_FILE=%s\n' "$T/backup.pub" > "$HOME/forge-ops/backup.env"
PG_BACKUP_DIR="$T/b2" BACKUP_ENV_FILE="$HOME/forge-ops/backup.env" "$S" > "$T/out" 2>&1 && [ -f "$(newest "$T/b2")/forge-public.dump.age" ] \
  && pass "box env file turns encryption on" || { fail "box env file"; cat "$T/out"; }

# 3. Fail closed: recipient file set but missing / not an age key -> no dump at all.
PG_BACKUP_DIR="$T/b3" BACKUP_AGE_RECIPIENT_FILE="$T/missing.pub" "$S" > "$T/out" 2>&1 && fail "missing recipient file refused" || pass "missing recipient file -> refused"
[ -z "$(find "$T/b3" -type f 2> /dev/null)" ] && pass "refused run leaves no file" || fail "refused run left files"
grep -q '"ok":false' "$STATUS" && pass "refusal recorded in status (AL-16 path)" || fail "refusal status"
echo "not-a-key" > "$T/bad.pub"
PG_BACKUP_DIR="$T/b4" BACKUP_AGE_RECIPIENT_FILE="$T/bad.pub" "$S" > /dev/null 2>&1 && fail "non-age recipient refused" || pass "recipient file without an age1 key -> refused"
PG_BACKUP_DIR="$T/b5" BACKUP_AGE_RECIPIENT_FILE="$T/backup.pub" BACKUP_AGE_BIN="$T/no-age" "$S" > /dev/null 2>&1 && fail "no age binary refused" || pass "age binary missing -> refused (no plaintext fallback)"
[ -z "$(find "$T/b4" "$T/b5" -type f 2> /dev/null)" ] && pass "no plaintext fallback written" || fail "fallback wrote files"

# 4. Unreadable dump is caught in the stream (pg_restore -l on the same bytes), nothing kept.
PG_BACKUP_DIR="$T/b6" BACKUP_AGE_RECIPIENT_FILE="$T/backup.pub" FAKE_DUMP_BAD=1 "$S" > "$T/out" 2>&1 && fail "unreadable dump refused" || pass "unreadable dump -> failed"
grep -q 'unreadable' "$STATUS" && pass "status names the unreadable dump" || fail "unreadable status"
[ -z "$(find "$T/b6" -type f 2> /dev/null)" ] && pass "failed run keeps no ciphertext" || fail "failed run left files"

# 5. Not set (CI, laptop): behaviour unchanged, plaintext dump as before.
PG_BACKUP_DIR="$T/b7" "$S" > /dev/null 2>&1 && [ -f "$(newest "$T/b7")/forge-public.dump" ] && pass "unset -> previous plaintext behaviour" || fail "unset behaviour"

# 6. Secrets never in output.
! grep -rq 'postgresql://fixture' "$T/out" "$STATUS" && pass "connection string never printed" || fail "connection string printed"

echo
[ "$fails" = 0 ] && { echo "all backup encryption tests passed"; exit 0; } || { echo "$fails failed"; exit 1; }
