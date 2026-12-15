#!/usr/bin/env bash
# Write the brain's VERSION record (the #40 contract fields, lib/llm/brain-client.ts
# VERSION_FIELDS) as JSON to the path given (default $FORGE_BRAIN_HOME/current/VERSION.json).
#
#   GIT_SHA             default: the installed tag's commit (deploy.sh sets it)
#   CHAT_TEMPLATE_FILE  the served chat template; unset = read from the running
#                       server's /props (chat_template, the GGUF's own with --jinja)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
. "$HERE/common.sh"
load_conf "$HERE/brain.conf"
OUT="${1:-$FORGE_BRAIN_HOME/current/VERSION.json}"

SHA="${GIT_SHA:-$(git -C "$HERE" rev-parse HEAD 2>/dev/null || true)}"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "GIT_SHA must be a 40-hex commit, got '$SHA'"
[ -f "$MODEL_PATH" ] || die "model file not found: $MODEL_PATH"
MODEL_HASH="sha256:$(sha256_of "$MODEL_PATH")"

if [ -n "${CHAT_TEMPLATE_FILE:-}" ]; then
  [ -f "$CHAT_TEMPLATE_FILE" ] || die "chat template file not found: $CHAT_TEMPLATE_FILE"
  TEMPLATE_HASH="sha256:$(sha256_of "$CHAT_TEMPLATE_FILE")"
else
  URL="${BRAIN_URL:-http://$BIND_HOST:$BIND_PORT}"
  props="$(curl -s -f --max-time "${HEALTH_TIMEOUT_S}" "$URL/props")" || die "cannot read $URL/props for the chat template"
  template="$(printf '%s' "$props" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("chat_template") or "", end="")')"
  [ -n "$template" ] || die "$URL/props has no chat_template"
  TEMPLATE_HASH="sha256:$(printf '%s' "$template" | sha256sum | cut -d' ' -f1)"
fi
[ "$LOG_BODIES" = "false" ] || die "LOG_BODIES must be false"

mkdir -p "$(dirname "$OUT")"
cat > "$OUT.tmp" <<JSON
{
  "sha": "$SHA",
  "runtime": "llama.cpp",
  "runtime_version": "$LLAMACPP_BUILD",
  "quantisation": "$QUANTISATION",
  "chat_template_hash": "$TEMPLATE_HASH",
  "model_file_hash": "$MODEL_HASH",
  "log_bodies": false,
  "model_alias": "$MODEL_ALIAS",
  "ctx_size": $CTX_SIZE,
  "slots": $SLOTS,
  "written_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON
mv "$OUT.tmp" "$OUT"
echo "wrote $OUT"
