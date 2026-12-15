#!/usr/bin/env bash
# Tests for nightly-eval.sh, ci-busy-guard.sh and build-lock-check.sh
# (plan ST0.11.01 TEST "test_nightly_guard.sh"; T7-T1, T7-C1, T7-C2).
# Fixtures only: no real CI runner, database or harness. Run: bash tests/ops/nightly-guard.test.sh
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OPS_SRC="$ROOT/scripts/ops"
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; fails=$((fails + 1)); }

setup() {
  T="$(mktemp -d)"
  export FORGE_OPS_DIR="$T/ops" NIGHTLY_DIR="$T/ops/nightly" NIGHTLY_DATE=2026-12-16 FORGE_LOCK_DIR="$T/ops/locks"
  export CI_GUARD_PS_CMD="echo /usr/bin/Runner.Listener" BUILD_LOCK_PS_CMD="echo bash" NIGHTLY_SKIP_T3_GUARDS=1
  export NIGHTLY_RUN_CMD="echo ran > $T/ran" NIGHTLY_RECHECK_S=1
  unset CI_GUARD_REPOS FORGE_BUILD_LOCK_READ_URL
  mkdir -p "$FORGE_LOCK_DIR"
}
out_dir() { echo "$NIGHTLY_DIR/$NIGHTLY_DATE"; }

# --- ci-busy-guard -----------------------------------------------------------
setup
CI_GUARD_PS_CMD="printf '/x/Runner.Listener\n/x/Runner.Worker spawnclient 1 2\n'" "$OPS_SRC/ci-busy-guard.sh" > "$T/o" && fail "guard: Runner.Worker = busy" || { grep -q 'busy' "$T/o" && pass "guard: Runner.Worker = busy"; }
CI_GUARD_PS_CMD="echo /x/Runner.Listener" "$OPS_SRC/ci-busy-guard.sh" > /dev/null && pass "guard: listener only = idle" || fail "guard: listener only = idle"
CI_GUARD_PS_CMD="exit 3" "$OPS_SRC/ci-busy-guard.sh" > /dev/null && fail "guard: ps failure = busy (unknown)" || pass "guard: ps failure = busy (unknown)"
CI_GUARD_REPOS="o/r" CI_GUARD_GH_CMD="false" "$OPS_SRC/ci-busy-guard.sh" > /dev/null && fail "guard: API failure = busy" || pass "guard: API failure = busy"
printf '#!/bin/sh\necho 0\n' > "$T/gh0"; chmod +x "$T/gh0"
printf '#!/bin/sh\necho 1\n' > "$T/gh1"; chmod +x "$T/gh1"
CI_GUARD_REPOS="o/r" CI_GUARD_GH_CMD="$T/gh0" "$OPS_SRC/ci-busy-guard.sh" > /dev/null && pass "guard: 0 busy runners = idle" || fail "guard: 0 busy runners = idle"
CI_GUARD_REPOS="o/r" CI_GUARD_GH_CMD="$T/gh1" "$OPS_SRC/ci-busy-guard.sh" > /dev/null && fail "guard: 1 busy runner = busy" || pass "guard: 1 busy runner = busy"

# --- build-lock-check --------------------------------------------------------
sleep 30 & live=$!
echo "$live x" > "$FORGE_LOCK_DIR/s1.02.build.lock"
"$OPS_SRC/build-lock-check.sh" > "$T/o" 2>/dev/null && fail "lock: live PID lock = held" || pass "lock: live PID lock = held"
kill "$live" 2>/dev/null; wait "$live" 2>/dev/null
"$OPS_SRC/build-lock-check.sh" > "$T/o" 2>"$T/e" && grep -q stale "$T/e" && pass "lock: dead PID = stale, ignored, not deleted" || fail "lock: dead PID = stale, ignored"
[ -f "$FORGE_LOCK_DIR/s1.02.build.lock" ] && pass "lock: checker never deletes a lock file" || fail "lock: checker never deletes a lock file"
rm -f "$FORGE_LOCK_DIR"/*.lock
BUILD_LOCK_PS_CMD="echo python3 -m rag_core.collection_build --alias bylaws_live" "$OPS_SRC/build-lock-check.sh" > /dev/null && fail "lock: reindex process = held" || pass "lock: reindex process = held"
FORGE_BUILD_LOCK_READ_URL="postgresql://ro@h/db" BUILD_LOCK_PSQL=false "$OPS_SRC/build-lock-check.sh" > /dev/null && fail "lock: table unreadable = held" || pass "lock: table unreadable = held"
printf '#!/bin/sh\necho 2\n' > "$T/psql2"; chmod +x "$T/psql2"
FORGE_BUILD_LOCK_READ_URL="postgresql://ro@h/db" BUILD_LOCK_PSQL="$T/psql2" "$OPS_SRC/build-lock-check.sh" > /dev/null && fail "lock: active rows = held" || pass "lock: active rows = held"

# --- nightly-eval.sh ---------------------------------------------------------
setup
CI_GUARD_PS_CMD="echo /x/Runner.Worker" "$OPS_SRC/nightly-eval.sh"
[ ! -f "$T/ran" ] && [ "$(cat "$(out_dir)/state")" = SKIPPED ] && grep -q 'SKIPPED: CI busy' "$(out_dir)/guard.log" \
  && pass "nightly: CI busy -> skipped and logged, runner not started" || fail "nightly: CI busy -> skip and log"
grep -q '2026-12-16,first' "$NIGHTLY_DIR/skips.csv" && pass "nightly: skipped night counted in skips.csv" || fail "nightly: skipped night counted"
[ ! -f "$FORGE_OPS_DIR/alerts/AL-12.json" ] && pass "nightly: first skip raises no alert" || fail "nightly: first skip raises no alert"

CI_GUARD_PS_CMD="echo /x/Runner.Worker" "$OPS_SRC/nightly-eval.sh" --second-try
grep -q '"ok": false' "$FORGE_OPS_DIR/alerts/AL-12.json" 2>/dev/null && pass "nightly: skipped twice -> AL-12" || fail "nightly: skipped twice -> AL-12"

setup
"$OPS_SRC/nightly-eval.sh" --second-try
[ ! -f "$T/ran" ] && grep -q 'second try not needed' "$(out_dir)/guard.log" && pass "nightly: second try runs only after a skip" || fail "nightly: second try runs only after a skip"
"$OPS_SRC/nightly-eval.sh"
[ -f "$T/ran" ] && [ "$(cat "$(out_dir)/state")" = OK ] && pass "nightly: idle host -> runs, state OK" || fail "nightly: idle host -> runs"
[ ! -f "$FORGE_LOCK_DIR/nightly.lock" ] && pass "nightly: PID file removed on exit" || fail "nightly: PID file removed on exit"

setup
( exec 9>"$FORGE_LOCK_DIR/nightly.lock.flock"; flock 9; sleep 4 ) & holder=$!
sleep 1
"$OPS_SRC/nightly-eval.sh"
[ ! -f "$T/ran" ] && grep -q 'another nightly instance' "$(out_dir)/guard.log" && pass "nightly: lock held -> second instance exits" || fail "nightly: lock held -> exit"
kill "$holder" 2>/dev/null; wait "$holder" 2>/dev/null

setup
BUILD_LOCK_PS_CMD="echo python3 scripts/ops/build-hybrid-collection.py" "$OPS_SRC/nightly-eval.sh"
[ ! -f "$T/ran" ] && grep -q 'SKIPPED: build lock' "$(out_dir)/guard.log" && pass "nightly: reindex running -> skipped" || fail "nightly: reindex running -> skip"

setup
flag="$T/busy"
export CI_GUARD_PS_CMD="if [ -f $flag ]; then echo /x/Runner.Worker; else echo idle; fi"
export NIGHTLY_RUN_CMD="sleep 20; echo ran > $T/ran"
( sleep 2; touch "$flag" ) &
"$OPS_SRC/nightly-eval.sh"
[ ! -f "$T/ran" ] && [ "$(cat "$(out_dir)/state")" = SKIPPED ] && grep -q 'stopping runner' "$(out_dir)/guard.log" \
  && pass "nightly: CI job starts mid-run -> runner stopped, SKIPPED" || fail "nightly: CI job mid-run -> stop"

echo
[ "$fails" = 0 ] && { echo "all nightly guard tests passed"; exit 0; } || { echo "$fails failed"; exit 1; }
