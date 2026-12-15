#!/usr/bin/env bash
# Tests for scripts/ops/offsite-sync.sh with a fake curl and a fake age (plan ST7.05.02:
# retention prefixes, encrypted before leaving the box T7-S4, R2 down T7-X4, credentials
# never on the command line). Run: bash tests/ops/offsite-sync.test.sh
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
S="$ROOT/scripts/ops/offsite-sync.sh"
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; fails=$((fails + 1)); }

[ "$("$S" --prefixes 2026-12-16)" = "daily" ] && pass "weekday -> daily" || fail "weekday -> daily"
[ "$("$S" --prefixes 2026-12-20)" = "daily weekly" ] && pass "Sunday -> daily weekly" || fail "Sunday -> daily weekly"
[ "$("$S" --prefixes 2027-02-01)" = "daily monthly" ] && pass "1st -> daily monthly" || fail "1st -> daily monthly"
[ "$("$S" --prefixes 2026-11-01)" = "daily weekly monthly" ] && pass "Sunday the 1st -> all three" || fail "Sunday 1st"

T="$(mktemp -d)"
export FORGE_OPS_DIR="$T/ops" PG_BACKUP_DIR="$T/pg" OFFBOX_ROOT="$T/q" TMPDIR="$T"
mkdir -p "$FORGE_OPS_DIR" "$T/pg/20261216-000000" "$T/q/20261216-010000"
echo "dumpdata" > "$T/pg/20261216-000000/forge-public.dump"
echo '{"a":1}' > "$T/pg/20261216-000000/counts.json"
echo "snap" > "$T/q/20261216-010000/trijya_bylaws_e5-1.snapshot"
# A throwaway value made at run time: the test checks it never reaches argv or output.
CRED="fixture-$RANDOM-$RANDOM-$RANDOM"
{
  echo "R2_ENDPOINT=https://acct.r2.example"
  echo "R2_BUCKET=forge-backups"
  echo "R2_ACCESS_KEY_ID=fixture-id"
  printf 'R2_%s_ACCESS_KEY=%s\n' SECRET "$CRED"
  echo "AGE_RECIPIENT=age1fixturerecipient"
} > "$FORGE_OPS_DIR/r2.env"
chmod 600 "$FORGE_OPS_DIR/r2.env"
# fake age: writes the age header then the plaintext; fake curl: records argv and the -T body head.
cat > "$T/age" <<'EOF'
#!/bin/sh
out=""; in=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; -r) shift 2;; *) in="$1"; shift;; esac; done
{ printf 'age-encryption.org/v1\n'; cat "$in"; } > "$out"
EOF
cat > "$T/curl" <<'EOF'
#!/bin/sh
echo "ARGV $*" >> "$CURL_LOG"
cat > /dev/null
while [ $# -gt 0 ]; do case "$1" in -T) head -c 21 "$2" >> "$CURL_LOG"; echo >> "$CURL_LOG"; shift 2;; *) shift;; esac; done
[ -n "${CURL_FAIL:-}" ] && exit 22
exit 0
EOF
chmod +x "$T/age" "$T/curl"
export OFFSITE_AGE="$T/age" OFFSITE_CURL="$T/curl" CURL_LOG="$T/curl.log"

"$S" > "$T/out" 2>&1 && pass "sync runs" || { fail "sync runs"; cat "$T/out"; }
grep -q '"ok":true' "$FORGE_OPS_DIR/offsite-status.json" && pass "status ok with lastSuccess" || fail "status ok"
n="$(grep -c '^ARGV' "$CURL_LOG")"
[ "$n" -ge 4 ] && pass "every file and the manifest uploaded ($n puts)" || fail "uploads ($n)"
grep '^ARGV' "$CURL_LOG" | grep -q 'daily/pg/20261216-000000/forge-public.dump.age' && pass "keys: <prefix>/<kind>/<stamp>/<file>.age" || fail "key layout"
! grep '^ARGV' "$CURL_LOG" | grep -vq '\.age' && pass "only .age objects are uploaded" || fail "only .age objects"
[ "$(grep -c '^age-encryption.org/v1' "$CURL_LOG")" = "$n" ] && pass "every uploaded body is age-encrypted (T7-S4)" || fail "encrypted bodies"
! grep -q "$CRED" "$CURL_LOG" && pass "credential never on curl's command line" || fail "credential reached argv"
! grep -q "$CRED" "$T/out" && pass "credential never printed" || fail "credential printed"

: > "$CURL_LOG"
CURL_FAIL=1 "$S" > "$T/out" 2>&1 && fail "R2 down -> failure" || pass "R2 down -> exit 1"
grep -q '"ok":false' "$FORGE_OPS_DIR/offsite-status.json" && grep -q 'lastSuccess":"20' "$FORGE_OPS_DIR/offsite-status.json" \
  && pass "R2 down: status ok:false, previous lastSuccess kept (AL-16 after 50 h)" || fail "R2 down status"
[ -f "$T/pg/20261216-000000/forge-public.dump" ] && pass "R2 down: local copies kept (T7-X4)" || fail "local copies kept"

chmod 644 "$FORGE_OPS_DIR/r2.env"
"$S" > /dev/null 2>&1 && fail "r2.env not mode 600 -> refused" || pass "r2.env not mode 600 -> refused"
chmod 600 "$FORGE_OPS_DIR/r2.env"
sed -i 's/^AGE_RECIPIENT=.*/AGE_RECIPIENT=/' "$FORGE_OPS_DIR/r2.env"
"$S" > /dev/null 2>&1 && fail "no age recipient -> refused (never plaintext off the box)" || pass "no age recipient -> refused"

echo
[ "$fails" = 0 ] && { echo "all offsite-sync tests passed"; exit 0; } || { echo "$fails failed"; exit 1; }
