#!/usr/bin/env bash
# backup-catchup.sh (G-S7.05 R-02): runs a missed nightly backup only when the last success is
# >= 26 h old, never inside the nightly window, one at a time. Fixtures only.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
S="$ROOT/scripts/ops/backup-catchup.sh"
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; fails=$((fails + 1)); }
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export HOME="$T"; mkdir -p "$T/forge-ops"
NOW="$(date -u -d '2026-12-12 09:00:00' +%s)"   # 09:00 UTC, outside the 20-23 window
st() { printf '{"ok":true,"lastSuccess":"%s"}\n' "$(date -u -d "@$((NOW - $1 * 3600))" -Iseconds)" > "$T/st.json"; }
run() { PG_STATUS="$T/st.json" CATCHUP_NOW="${2:-$NOW}" CATCHUP_CMD="echo ran >> $T/ran" bash "$S" pg > "$T/out" 2>&1; }

st 10; rm -f "$T/ran"; run; [ ! -f "$T/ran" ] && grep -q "nothing to do" "$T/out" && pass "10 h old -> nothing" || fail "fresh backup re-run"
st 25; rm -f "$T/ran"; run; [ ! -f "$T/ran" ] && pass "25 h old -> nothing (nightly still due)" || fail "25 h"
st 34; rm -f "$T/ran"; run; [ -f "$T/ran" ] && grep -q "running a catch-up" "$T/out" && pass "34 h old (the 11 Dec miss) -> catch-up runs" || fail "34 h catch-up"
rm -f "$T/st.json" "$T/ran"; run; [ -f "$T/ran" ] && grep -q "no recorded success" "$T/out" && pass "no status file -> catch-up runs" || fail "no status"
st 34; rm -f "$T/ran"; run x "$(date -u -d '2026-12-12 21:30:00' +%s)"; [ ! -f "$T/ran" ] && grep -q "nightly window" "$T/out" && pass "inside 20-23 UTC -> left to the nightly job" || fail "window"
st 34; rm -f "$T/ran"; exec 8> "$T/forge-ops/catchup-pg.lock"; flock -n 8; run; [ ! -f "$T/ran" ] && grep -q "skipped" "$T/out" && pass "lock held -> skipped" || fail "lock"; exec 8>&-
st 34; PG_STATUS="$T/st.json" CATCHUP_NOW="$NOW" CATCHUP_CMD="exit 3" bash "$S" pg > /dev/null 2>&1; [ $? = 3 ] && pass "backup failure exit code passed through" || fail "exit code"
bash "$S" bogus > /dev/null 2>&1; [ $? = 64 ] && pass "unknown job refused" || fail "unknown job"
echo
[ "$fails" = 0 ] && { echo "all backup catch-up tests passed"; exit 0; } || { echo "$fails failed"; exit 1; }
