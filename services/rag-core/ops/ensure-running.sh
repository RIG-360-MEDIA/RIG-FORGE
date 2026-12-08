#!/usr/bin/env bash
# Supervisor for rag-core, from cron (@reboot + every minute), like
# ~/nas-connector/ensure-running.sh. Non-destructive: starts it only when
# /v1/health does not answer on 127.0.0.1:8790, and not while a start is
# already in progress (a start can take a while on the first model load).
BASE="$HOME/forge-rag-core"
cd "$BASE" || exit 0
[ -e "$BASE/current" ] || exit 0
[ -f "$BASE/STOPPED" ] && exit 0  # touch ~/forge-rag-core/STOPPED to keep it down on purpose
if ! curl -sf -o /dev/null --max-time 4 http://127.0.0.1:8790/v1/health 2>/dev/null; then
  if pgrep -f "uvicorn rag_core.app:app" > /dev/null; then
    exit 0  # running but not answering yet (starting)
  fi
  echo "$(date -Is) rag-core /v1/health down -> starting" >> "$BASE/watchdog.log"
  setsid bash -c "bash '$BASE/start.sh' >> '$BASE/rag-core.log' 2>&1" < /dev/null > /dev/null 2>&1 &
fi
