#!/usr/bin/env bash
# Host check of the 27B server (not the user route): /health must be 200 (model
# loaded; 503 while loading) and /v1/models must list MODEL_ALIAS. One line per
# run on stdout; exit 0 = healthy. Polled from t3 every 5 minutes (README.md).
#
#   BRAIN_URL   default http://BIND_HOST:BIND_PORT (brain.conf)
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
. "$HERE/common.sh"
load_conf "$HERE/brain.conf"
URL="${BRAIN_URL:-http://$BIND_HOST:$BIND_PORT}"
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

code="$(curl -s -o /dev/null -w '%{http_code}' --max-time "${HEALTH_TIMEOUT_S}" "$URL/health")" || true
if [ "$code" != "200" ]; then
  echo "$NOW FAIL health: GET $URL/health -> HTTP ${code:-000}"
  exit 1
fi
models="$(curl -s -f --max-time "${HEALTH_TIMEOUT_S}" "$URL/v1/models")" || {
  echo "$NOW FAIL models: GET $URL/v1/models failed"
  exit 2
}
if ! printf '%s' "$models" | grep -q "\"id\"[[:space:]]*:[[:space:]]*\"$MODEL_ALIAS\""; then
  echo "$NOW FAIL models: $MODEL_ALIAS not listed by $URL/v1/models"
  exit 3
fi
echo "$NOW OK health 200, model $MODEL_ALIAS"
