#!/usr/bin/env bash
# Start rag-core in the foreground (ensure-running.sh runs this detached).
# 127.0.0.1 only: the app reaches it through the NAS connector's /rag route.
set -euo pipefail
BASE="$HOME/forge-rag-core"
cd "$BASE/current/services/rag-core"
export RAG_CORE_VERSION="$(cat "$BASE/DEPLOYED_SHA" 2>/dev/null || echo unknown)"
# CPU share for Forge on t3 (01-ARCHITECTURE 1.4): 6 threads.
export OMP_NUM_THREADS=6 MKL_NUM_THREADS=6
export RAG_RERANK_CPU_THREADS="${RAG_RERANK_CPU_THREADS:-6}"
[ -f "$BASE/env" ] && . "$BASE/env"
exec "$BASE/.venv/bin/uvicorn" rag_core.app:app --host 127.0.0.1 --port 8790 --workers 1 --no-access-log
