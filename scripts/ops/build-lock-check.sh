#!/usr/bin/env bash
# Build / reindex lock check for measurement and backup jobs (plan ST0.11.01,
# ST7.01.02 SUB b, ST7.05.01 SUB b). Read-only: it never takes or clears a lock.
#
# Exit 0 = no build or reindex running. Exit 1 = one is (or the state is
# unknown). Prints one line saying why.
#
# Looks at, in order:
#  1. Lock files in $FORGE_LOCK_DIR (default ~/forge-ops/locks) named
#     *.build.lock or reindex.lock, first word = PID. A live PID = held; a dead
#     PID is reported as stale and ignored (never deleted here).
#  2. Running build processes matching BUILD_LOCK_PROC_PATTERN (extended regex
#     over the process list; default: the hybrid collection builder and the
#     NAS full reindex).
#  3. If FORGE_BUILD_LOCK_READ_URL is set: unreleased rows with a heartbeat in
#     the last 30 minutes in public."ForgeBuildLock" (ST0.02.04). A query
#     failure = unknown = held. The URL's password goes to libpq via the URL
#     only, never printed.
#
# Test hooks: BUILD_LOCK_PS_CMD (process list), BUILD_LOCK_PSQL (psql binary).
set -uo pipefail

LOCK_DIR="${FORGE_LOCK_DIR:-$HOME/forge-ops/locks}"
PATTERN="${BUILD_LOCK_PROC_PATTERN:-build_hybrid_collection|build-hybrid-collection|nas-indexer.*--full|rag_core\.collection_build}"

shopt -s nullglob
for f in "$LOCK_DIR"/*.build.lock "$LOCK_DIR"/reindex.lock; do
  [ -e "$f" ] || continue
  pid="$(awk 'NR==1{print $1}' "$f" 2>/dev/null)"
  case "$pid" in ''|*[!0-9]*) echo "held: unreadable lock file $(basename "$f")"; exit 1 ;; esac
  if kill -0 "$pid" 2>/dev/null; then
    echo "held: $(basename "$f") by live PID $pid"
    exit 1
  fi
  echo "note: stale lock $(basename "$f") (PID $pid not running), ignored" >&2
done

ps_cmd="${BUILD_LOCK_PS_CMD:-ps -eo args=}"
if ! procs="$(sh -c "$ps_cmd" 2>/dev/null)"; then
  echo "held: cannot list processes (unknown is treated as held)"
  exit 1
fi
if hit="$(printf '%s\n' "$procs" | grep -E "$PATTERN" | grep -v 'grep -E' | head -1)" && [ -n "$hit" ]; then
  echo "held: build process running: ${hit:0:120}"
  exit 1
fi

if [ -n "${FORGE_BUILD_LOCK_READ_URL:-}" ]; then
  psql_bin="${BUILD_LOCK_PSQL:-psql}"
  n="$($psql_bin "$FORGE_BUILD_LOCK_READ_URL" -XAtq -v ON_ERROR_STOP=1 -c \
    'SELECT count(*) FROM public."ForgeBuildLock" WHERE "releasedAt" IS NULL AND "heartbeatAt" > now() - interval '"'"'30 minutes'"'"'' 2>/dev/null)" || {
    echo "held: build-lock table unreadable (unknown is treated as held)"
    exit 1
  }
  case "$n" in ''|*[!0-9]*) echo "held: build-lock count unreadable"; exit 1 ;; esac
  if [ "$n" -gt 0 ]; then
    echo "held: $n active row(s) in ForgeBuildLock"
    exit 1
  fi
fi

echo "free: no build or reindex running"
exit 0
