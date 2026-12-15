#!/usr/bin/env bash
# Deploy rag-core to TRIJYA-3 from a git commit (gap F8: the box runs what git
# holds). Same pattern as scripts/ops/connector-deploy.sh.
#
# Run from the repo root on a machine with SSH to the box:
#   services/rag-core/deploy.sh [git-ref]        (default HEAD)
# Env: BOX (default trijya-3@100.99.155.88), SSH_KEY (default ~/.ssh/trijya7_embed),
#      XLIT=1 also builds .venv-xlit (Python 3.10) from requirements-xlit.txt (IndicXlit + PyTorch, large).
#
# Layout on the box (~/forge-rag-core):
#   releases/<sha>-<stamp>/services/rag-core   one folder per deploy (old ones kept)
#   current -> releases/...                     switched only after the tests pass
#   .venv (Python 3.11, uv), start.sh, ensure-running.sh, env (optional overrides)
#   DEPLOYED_SHA, MANIFEST.sha256, rag-core.log, watchdog.log
# Cron (added once, if missing): @reboot + every minute ensure-running.sh.
# Nothing is deleted: a failed deploy leaves `current` where it was.
# Refuses while a reindex runs or a t3 build holds the build lock (scripts/deploy-check.mjs,
# plan ST0.02.04, red-team RT-P0A-14e): rag-core serves every answer, and t3 is the build box.
# FORCE=1 overrides (an emergency fix; say so in the deploy note).
set -euo pipefail

REF="${1:-HEAD}"
BOX="${BOX:-trijya-3@100.99.155.88}"
KEY="${SSH_KEY:-$HOME/.ssh/trijya7_embed}"
SHA="$(git rev-parse --short=12 "$REF")"
STAMP="$(date +%Y%m%d-%H%M%S)"
REL="$SHA-$STAMP"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 -i "$KEY" "$BOX")

if [ "${FORCE:-0}" != "1" ]; then
  node scripts/deploy-check.mjs || { echo "rag-core deploy: refused by deploy-check (reindex or build running, or DB unreadable); FORCE=1 to override"; exit 1; }
fi

echo "rag-core deploy: shipping $SHA"
git -c core.autocrlf=false archive "$REF" services/rag-core \
  | "${SSH[@]}" "mkdir -p ~/forge-rag-core/releases/$REL && tar -x -C ~/forge-rag-core/releases/$REL"

"${SSH[@]}" bash -s -- "$SHA" "$REL" "${XLIT:-0}" <<'REMOTE'
set -euo pipefail
SHA="$1"; REL="$2"; XLIT="$3"
BASE=~/forge-rag-core
SRC="$BASE/releases/$REL/services/rag-core"
UV=~/.local/bin/uv
export UV_HTTP_TIMEOUT=300  # CUDA wheels are large; the 30 s default timed out
[ -f "$SRC/rag_core/app.py" ] && [ -f "$SRC/ops/start.sh" ] || { echo "release is incomplete: $SRC"; exit 1; }
cd "$BASE"
[ -x .venv/bin/python ] || "$UV" venv -p 3.11 .venv > /dev/null
VIRTUAL_ENV="$BASE/.venv" "$UV" pip install -q -r "$SRC/requirements.txt"
if [ "$XLIT" = 1 ]; then  # IndicXlit worker venv (Python 3.10: fairseq 0.12.2 fails on 3.11)
  [ -x .venv-xlit/bin/python ] || "$UV" venv -p 3.10 .venv-xlit > /dev/null
  VIRTUAL_ENV="$BASE/.venv-xlit" "$UV" pip install -q -r "$SRC/requirements-xlit.txt"
fi
(cd "$SRC" && RAG_XLIT_INDICXLIT=0 "$BASE/.venv/bin/python" -m unittest discover -s tests > /dev/null 2>&1) \
  || { echo "tests failed in $SRC; current not switched"; exit 1; }
cp "$SRC/ops/start.sh" "$SRC/ops/ensure-running.sh" "$BASE/"
chmod +x "$BASE/start.sh" "$BASE/ensure-running.sh"
ln -sfn "releases/$REL" "$BASE/current.new" && mv -T "$BASE/current.new" "$BASE/current"
echo "$SHA" > DEPLOYED_SHA
(cd "$SRC" && find rag_core scripts ops -type f -name '*.py' -o -type f -name '*.sh' -o -type f -name '*.txt' | sort | xargs sha256sum) > MANIFEST.sha256

# Cron lines, added once. The current crontab is saved first and must be
# readable and non-empty, so a failed `crontab -l` can never wipe it.
LINE1='@reboot sleep 45 && $HOME/forge-rag-core/ensure-running.sh'
LINE2='* * * * * $HOME/forge-rag-core/ensure-running.sh'
crontab -l > "$BASE/crontab.before" 2>/dev/null || true
if [ -s "$BASE/crontab.before" ] && ! grep -qF 'forge-rag-core/ensure-running.sh' "$BASE/crontab.before"; then
  cp "$BASE/crontab.before" "$BASE/crontab.bak-$REL"
  { cat "$BASE/crontab.before"; echo "# RIG Forge rag-core (services/rag-core/deploy.sh)"; echo "$LINE1"; echo "$LINE2"; } | crontab -
  echo "cron lines added (backup crontab.bak-$REL)"
fi

# Restart: stop the old process; ensure-running starts the new one.
PID="$(pgrep -f 'uvicorn rag_core.app:app' | head -1 || true)"
[ -n "$PID" ] && kill "$PID" && sleep 2
rm -f "$BASE/STOPPED"
bash "$BASE/ensure-running.sh"
for i in $(seq 1 30); do
  sleep 2
  curl -sf -o /dev/null --max-time 3 http://127.0.0.1:8790/v1/health && break
done
curl -sf --max-time 5 http://127.0.0.1:8790/v1/version || { echo "rag-core not healthy; see $BASE/rag-core.log"; exit 1; }
echo
echo "deployed $SHA ($REL)"
REMOTE
