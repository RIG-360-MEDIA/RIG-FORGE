#!/usr/bin/env bash
# Deploy the NAS connector and indexer to the office box from a git commit
# (gap F8: the box runs what git holds, never hand edits).
#
# Run from the repo root on a machine with SSH to the box:
#   scripts/ops/connector-deploy.sh [git-ref]        (default HEAD)
# Env: BOX (default trijya-3@100.99.155.88), SSH_KEY (default ~/.ssh/trijya7_embed)
#
# Steps: run the Python tests on the box against the new files; back up the
# current files (.bak-<stamp>); install; write DEPLOYED_SHA and MANIFEST.sha256
# (read by drift-check.sh); restart the connector and the indexer; check
# /health. Refuses when a reindex is running on Render (scripts/deploy-check.mjs)
# or when the box indexer is busy, unless FORCE=1.
set -euo pipefail

REF="${1:-HEAD}"
BOX="${BOX:-trijya-3@100.99.155.88}"
KEY="${SSH_KEY:-$HOME/.ssh/trijya7_embed}"
SHA="$(git rev-parse --short=12 "$REF")"
STAMP="$(date +%Y%m%d-%H%M%S)"
FILES="connector.py rag_embed.py nas_indexer.py krutidev.py qdrant_policy.py id_documents.py id_content.py"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 -i "$KEY" "$BOX")

if [ "${FORCE:-0}" != "1" ]; then
  node scripts/deploy-check.mjs || { echo "connector-deploy: refused (reindex running)"; exit 1; }
  idle="$("${SSH[@]}" 'python3 -c "import json;print(json.load(open(\"$HOME/nas-indexer/status.json\")).get(\"idle\"))"' 2>/dev/null || echo unknown)"
  [ "$idle" = "True" ] || { echo "connector-deploy: refused (box indexer idle=$idle); FORCE=1 to override"; exit 1; }
fi

echo "connector-deploy: shipping $SHA"
git -c core.autocrlf=false archive "$REF" scripts/nas-connector | "${SSH[@]}" "rm -rf ~/forge-stage && mkdir -p ~/forge-stage && tar -x -C ~/forge-stage"

"${SSH[@]}" bash -s -- "$SHA" "$STAMP" "$FILES" <<'REMOTE'
set -euo pipefail
SHA="$1"; STAMP="$2"; FILES="$3"
S=~/forge-stage/scripts/nas-connector
cd "$S"
PY=~/nas-connector/.venv/bin/python
$PY test_qdrant_policy.py > /dev/null 2>&1 || { echo "tests failed: qdrant policy"; exit 1; }
$PY test_id_documents.py > /dev/null 2>&1 || { echo "tests failed: id documents"; exit 1; }
$PY test_id_content.py > /dev/null 2>&1 || { echo "tests failed: id content"; exit 1; }
$PY test_chunk_text.py > /dev/null 2>&1 || { echo "tests failed: chunk text"; exit 1; }
$PY test_rag_embed_queue.py > /dev/null 2>&1 || { echo "tests failed: embed queue"; exit 1; }
for f in $FILES; do $PY -c "import ast,sys; ast.parse(open(sys.argv[1]).read())" "$f"; done
cd ~/nas-connector
for f in $FILES; do [ -f "$f" ] && cp -p "$f" "$f.bak-$STAMP"; done
for f in $FILES; do
  if [ "$f" = nas_indexer.py ]; then cp "$S/$f" nas_indexer.py.new; else cp "$S/$f" "$f"; fi
done
echo "$SHA" > DEPLOYED_SHA
(cd "$S" && sha256sum $FILES) > MANIFEST.sha256
PID="$(pgrep -f 'uvicorn connector:app' | head -1 || true)"
[ -n "$PID" ] && kill "$PID"
for i in $(seq 1 30); do
  sleep 2
  curl -sf -o /dev/null --max-time 3 http://127.0.0.1:8787/health && break
  [ "$i" = 3 ] && setsid bash -c "bash start-nas.sh >> nas.log 2>&1" < /dev/null > /dev/null 2>&1 &
done
curl -sf -o /dev/null --max-time 5 http://127.0.0.1:8787/health || { echo "connector not healthy after restart; restore .bak-$STAMP"; exit 1; }
bash restart-indexer.sh > /dev/null 2>&1 < /dev/null || true
pgrep -f "python nas_indexer.py" > /dev/null || { echo "indexer not running"; exit 1; }
rm -rf ~/forge-stage
echo "deployed $SHA; backups *.bak-$STAMP"
REMOTE
