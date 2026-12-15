#!/usr/bin/env bash
# Tests for scripts/ops/t3-guards.sh with fixture readings (plan ST0.11.02 TEST:
# 86% disk -> preflight refuses; p95 2.1 s for 10 minutes -> watchdog stops the
# job; normal -> pass). Run: bash tests/ops/t3-guards.test.sh
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
G="$ROOT/scripts/ops/t3-guards.sh"
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; fails=$((fails + 1)); }

T="$(mktemp -d)"
export FORGE_OPS_DIR="$T/ops"
# Same thresholds as production, but a 10-reading p95 window of 0.05 s each.
sed -e 's/^P95_STOP_S=.*/P95_STOP_S=0.5/' -e 's/^WATCH_INTERVAL_S=.*/WATCH_INTERVAL_S=0.05/' "$ROOT/scripts/ops/t3-guards.conf" > "$T/conf"
export T3_GUARDS_CONF="$T/conf"
export T3G_MEM_CMD="echo 8000 5" T3G_P95_CMD="echo 900" T3G_QDRANT_CMD="echo green"
normal_disks="printf '/ 60\n/mnt/c 70\n'"

T3G_DF_CMD="printf '/ 60\n/mnt/c 86\n'" "$G" --preflight > "$T/o" 2>&1 && fail "86% disk -> preflight refuses" || { grep -q 'REFUSE disk /mnt/c 86%' "$T/o" && pass "86% disk -> preflight refuses"; }
T3G_DF_CMD="printf '/ 60\n/mnt/c 85\n'" "$G" --preflight > /dev/null 2>&1 && fail "85% disk (the limit) -> refuses" || pass "85% disk (the limit) -> refuses"
T3G_DF_CMD="printf '/ 60\n/mnt/c 84\n'" "$G" --preflight > /dev/null 2>&1 && pass "84% disk -> preflight passes (alert only)" || fail "84% disk -> passes"
T3G_DF_CMD="$normal_disks" "$G" --preflight > "$T/o" 2>&1 && grep -q 'preflight: ok' "$T/o" && pass "normal readings -> preflight ok" || fail "normal readings -> ok"
T3G_DF_CMD="$normal_disks" T3G_MEM_CMD="echo 1000 5" "$G" --preflight > /dev/null 2>&1 && fail "low RAM -> refuses" || pass "low RAM -> refuses"
T3G_DF_CMD="$normal_disks" T3G_P95_CMD="echo 2100" "$G" --preflight > /dev/null 2>&1 && fail "p95 2.1 s now -> refuses" || pass "p95 2.1 s now -> refuses"
T3G_DF_CMD="$normal_disks" T3G_QDRANT_CMD="echo red: nas_documents_e5" "$G" --preflight > /dev/null 2>&1 && fail "qdrant not green -> refuses" || pass "qdrant not green -> refuses"
T3G_DF_CMD="printf '/ 60\n/mnt/c -1\n'" "$G" --preflight > /dev/null 2>&1 && fail "unknown disk -> refuses" || pass "unknown disk -> refuses"

# Watchdog: p95 2.1 s for the whole window stops the job.
sleep 30 & job=$!
T3G_DF_CMD="$normal_disks" T3G_P95_CMD="echo 2100" T3G_MAX_READINGS=100 "$G" --watchdog "$job" > "$T/w" 2>&1
rc=$?
sleep 0.2
if [ "$rc" = 2 ] && ! kill -0 "$job" 2>/dev/null && grep -q 'stopping PID' "$T/w"; then pass "p95 2.1 s for the window -> watchdog stops the job"; else fail "p95 2.1 s -> watchdog stops (rc $rc)"; kill "$job" 2>/dev/null; fi
wait "$job" 2>/dev/null

# Watchdog: a brief spike (shorter than the window) does not stop the job.
n="$T/n"; echo 0 > "$n"
spike="c=\$(cat $n); echo \$((c+1)) > $n; if [ \$c -lt 3 ]; then echo 2100; else echo 900; fi"
sleep 2 & job=$!
T3G_DF_CMD="$normal_disks" T3G_P95_CMD="$spike" "$G" --watchdog "$job" > "$T/w" 2>&1
rc=$?
[ "$rc" = 0 ] && grep -q 'finished' "$T/w" && pass "short p95 spike -> job runs to the end" || fail "short spike -> not stopped (rc $rc)"

# Watchdog: disk reaching the limit mid-job stops it.
sleep 30 & job=$!
T3G_DF_CMD="printf '/ 60\n/mnt/c 90\n'" T3G_MAX_READINGS=5 "$G" --watchdog "$job" > "$T/w" 2>&1
rc=$?
[ "$rc" = 2 ] && grep -q 'disk limit' "$T/w" && pass "disk 90% mid-job -> stopped" || { fail "disk 90% mid-job -> stopped (rc $rc)"; kill "$job" 2>/dev/null; }
wait "$job" 2>/dev/null

# --check writes alert files (80% alert, 92% page).
T3G_DF_CMD="printf '/ 60\n/mnt/c 81\n'" "$G" --check > /dev/null 2>&1
grep -q '"ok": false' "$FORGE_OPS_DIR/alerts/AL-10-t3.json" && grep -q '"severity": "warn"' "$FORGE_OPS_DIR/alerts/AL-10-t3.json" && pass "check: 81% -> AL-10 warn" || fail "check: 81% -> AL-10 warn"
T3G_DF_CMD="printf '/ 60\n/mnt/c 92\n'" "$G" --check > /dev/null 2>&1
grep -q '"severity": "crit"' "$FORGE_OPS_DIR/alerts/AL-10-t3.json" && pass "check: 92% -> AL-10 page" || fail "check: 92% -> AL-10 page"
T3G_DF_CMD="$normal_disks" "$G" --check > /dev/null 2>&1
grep -q '"ok": true' "$FORGE_OPS_DIR/alerts/AL-10-t3.json" && [ -f "$FORGE_OPS_DIR/t3-guards.json" ] && pass "check: normal -> AL-10 ok, status file written" || fail "check: normal -> ok"

echo
[ "$fails" = 0 ] && { echo "all t3-guards tests passed"; exit 0; } || { echo "$fails failed"; exit 1; }
