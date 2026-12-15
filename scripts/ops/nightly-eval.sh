#!/usr/bin/env bash
# Nightly retrieval-only run with guards (plan ST0.11.01, ST7.01.02; D-05).
# Runs on the measurement host (t3 at night, t8 fallback), from a git checkout.
#
#   nightly-eval.sh                 first try   (cron: 30 20 * * *, 02:00 IST)
#   nightly-eval.sh --second-try    runs only if tonight's first try was SKIPPED
#                                   (cron: 30 21 * * *, 60 minutes later)
#
# Before starting and every NIGHTLY_RECHECK_S (600) seconds while running:
#   1. single instance: flock on ~/forge-ops/locks/nightly.lock.flock; the PID
#      is written to ~/forge-ops/locks/nightly.lock (RB-11 kills by this PID only)
#   2. ci-busy-guard.sh: no CI job on this host (unknown = busy)
#   3. build-lock-check.sh: no index build or reindex
#   4. t3-guards.sh --preflight (disk, RAM, production search p95)
# Any check failing -> the run stops cleanly, state SKIPPED with the reason in
# guard.log and skips.csv; the second try repeats the checks once; a night
# skipped twice raises AL-12. The runner itself runs under nice 19 / ionice idle.
#
# Env: FORGE_OPS_DIR (~/forge-ops), NIGHTLY_DIR ($FORGE_OPS_DIR/nightly),
#      NIGHTLY_GOLD_DIR (manifests), NIGHTLY_RUN_CMD (test hook: replaces the runner).
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OPS="${FORGE_OPS_DIR:-$HOME/forge-ops}"
LOCKS="$OPS/locks"
DATE="${NIGHTLY_DATE:-$(date -u +%F)}"
ROOT="${NIGHTLY_DIR:-$OPS/nightly}"
OUT="$ROOT/$DATE"
LOG="$OUT/guard.log"
RECHECK="${NIGHTLY_RECHECK_S:-600}"
SECOND=0
[ "${1:-}" = "--second-try" ] && SECOND=1
mkdir -p "$OUT" "$LOCKS"
# shellcheck source=/dev/null
. "$HERE/alert-file.sh"

log() { echo "[$(date -u +%FT%TZ)] [$(hostname)] $*" | tee -a "$LOG"; }

if [ "$SECOND" = 1 ]; then
  st="$(cat "$OUT/state" 2>/dev/null || echo none)"
  if [ "$st" != SKIPPED ]; then log "second try not needed (first try state: $st)"; exit 0; fi
fi

exec 9>"$LOCKS/nightly.lock.flock"
if ! flock -n 9; then
  log "another nightly instance holds the lock (PID $(awk '{print $1}' "$LOCKS/nightly.lock" 2>/dev/null)); exiting"
  exit 0
fi
echo "$$ $(date +%s)" > "$LOCKS/nightly.lock"
trap 'rm -f "$LOCKS/nightly.lock"' EXIT

guards() { # prints the reason and returns 1 when the run must not (continue to) run
  local r
  r="$("$HERE/ci-busy-guard.sh")" || { echo "CI busy: $r"; return 1; }
  r="$("$HERE/build-lock-check.sh" 2>/dev/null)" || { echo "build lock: $r"; return 1; }
  if [ "${NIGHTLY_SKIP_T3_GUARDS:-0}" != 1 ]; then
    r="$("$HERE/t3-guards.sh" --preflight 2>&1 | grep -E 'REFUSE' | head -1)"
    [ -n "$r" ] && { echo "ops guard: ${r#*t3-guards: }"; return 1; }
  fi
  return 0
}

skip() {
  log "SKIPPED: $1"
  echo SKIPPED > "$OUT/state"
  echo "$DATE,$([ "$SECOND" = 1 ] && echo second || echo first),\"$1\"" >> "$ROOT/skips.csv"
  if [ "$SECOND" = 1 ]; then
    alert_file AL-12 false warn "nightly run $DATE skipped twice: $1 (RB-11)" 50
  fi
  exit 0
}

reason="$(guards)" || skip "$reason"
log "guards passed ($([ "$SECOND" = 1 ] && echo second || echo first) try); starting"
echo RUNNING > "$OUT/state"

prio=(nice -n 19)
command -v ionice > /dev/null && prio+=(ionice -c3)
if [ -n "${NIGHTLY_RUN_CMD:-}" ]; then
  "${prio[@]}" sh -c "$NIGHTLY_RUN_CMD" >> "$LOG" 2>&1 &
else
  (cd "$REPO" && "${prio[@]}" npx tsx scripts/ops/nightly-eval.ts --date "$DATE" --out "$OUT" --guard-log "$LOG") >> "$LOG" 2>&1 &
fi
pid=$!

stopped=""
while kill -0 "$pid" 2>/dev/null; do
  waited=0
  while [ "$waited" -lt "$RECHECK" ] && kill -0 "$pid" 2>/dev/null; do sleep 1; waited=$((waited + 1)); done
  kill -0 "$pid" 2>/dev/null || break
  if ! reason="$(guards)"; then
    stopped="$reason"
    log "stopping runner PID $pid: $reason"
    pkill -TERM -P "$pid" 2>/dev/null
    kill -TERM "$pid" 2>/dev/null
    break
  fi
done
wait "$pid"
rc=$?

if [ -n "$stopped" ]; then
  skip "stopped mid-run: $stopped"
fi
if [ "$rc" = 0 ]; then echo OK > "$OUT/state"; log "nightly run OK"
else echo FAILED > "$OUT/state"; log "nightly run FAILED (exit $rc)"; fi
exit "$rc"
