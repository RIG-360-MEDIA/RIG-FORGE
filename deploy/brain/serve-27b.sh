#!/usr/bin/env bash
# Start the production 27B server on t7: the B0 command (evidence S0.09
# B0-ANS-BYDEV run.md), values from brain.conf. Run by the systemd user unit
# forge-brain.service from the installed tag (deploy.sh); never by hand-edited copies.
#
#   serve-27b.sh                  check the model file, then exec llama-server
#   serve-27b.sh --print-command  print the command, start nothing
#   serve-27b.sh --check-model    check the model file (size, sha256), start nothing
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
. "$HERE/common.sh"
load_conf "$HERE/brain.conf"

RUNTIME_DIR="$FORGE_BRAIN_HOME/llamacpp-$LLAMACPP_BUILD"
SERVER="$RUNTIME_DIR/llama-server"

# Thinking off (--reasoning-budget 0), MTP speculative decoding, q8_0 KV cache,
# metrics on (slot use), no web UI. No --verbose and no request logging (LOG_BODIES=false).
CMD=(
  "$SERVER" -m "$MODEL_PATH"
  --alias "$MODEL_ALIAS" --host "$BIND_HOST" --port "$BIND_PORT"
  -ngl all -fa on -c "$CTX_SIZE" -np "$SLOTS" -ctk q8_0 -ctv q8_0
  --jinja --reasoning-budget 0 --spec-type draft-mtp --spec-draft-n-max 3 --metrics --no-webui
)

case "${1:-}" in
  --print-command) echo "${CMD[*]}"; exit 0 ;;
  --check-model) check_model; echo "model ok: $MODEL_PATH"; exit 0 ;;
  '') ;;
  *) die "unknown argument: $1 (use --print-command or --check-model)" ;;
esac

[ "$LOG_BODIES" = "false" ] || die "LOG_BODIES must be false"
check_model
[ -x "$SERVER" ] || die "llama-server not installed at $SERVER (run deploy.sh)"
SERVER_DIR="$(dirname "$(readlink -f "$SERVER")")"
export LD_LIBRARY_PATH="$SERVER_DIR:$RUNTIME_DIR${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
exec "${CMD[@]}"
