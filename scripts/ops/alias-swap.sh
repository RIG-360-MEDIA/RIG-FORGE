#!/usr/bin/env bash
# Point a Qdrant alias at a collection in ONE atomic call (RB-02 alias swap back; RB-13).
# A rollback is never blocked by the build lock, CI or review: this script does
# not check them. It refuses an unknown target collection or an empty one
# (a missing collection must never be recreated empty, gap F2), prints the
# previous target first so the move can be undone, and logs to
# ~/forge-ops/alias-swaps.log.
#
# Usage: alias-swap.sh <alias> <collection> [--dry-run]
# Env:   QDRANT_LOCAL_URL (default http://127.0.0.1:6333), QDRANT_API_KEY_FILE
set -euo pipefail

ALIAS="${1:?usage: alias-swap.sh <alias> <collection> [--dry-run]}"
TARGET="${2:?usage: alias-swap.sh <alias> <collection> [--dry-run]}"
DRY="${3:-}"
QDRANT="${QDRANT_LOCAL_URL:-http://127.0.0.1:6333}"
KEY_FILE="${QDRANT_API_KEY_FILE:-$HOME/qdrant/api-key}"
LOG="${FORGE_OPS_DIR:-$HOME/forge-ops}/alias-swaps.log"
hdr=(-H "Content-Type: application/json")
[ -f "$KEY_FILE" ] && hdr+=(-H "api-key: $(tr -d '\r\n' < "$KEY_FILE")")

prev="$(curl -sS --fail --max-time 30 "${hdr[@]}" "$QDRANT/aliases" | python3 -c '
import json, sys
a = sys.argv[1]
print(next((x["collection_name"] for x in json.load(sys.stdin)["result"]["aliases"] if x["alias_name"] == a), ""))' "$ALIAS")"
points="$(curl -sS --fail --max-time 30 "${hdr[@]}" "$QDRANT/collections/$TARGET" | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["points_count"] or 0)')" \
  || { echo "refused: collection $TARGET does not exist" >&2; exit 2; }
[ "$points" -gt 0 ] || { echo "refused: collection $TARGET is empty" >&2; exit 2; }
echo "alias $ALIAS: ${prev:-<none>} -> $TARGET ($points points)"
[ "$prev" = "$TARGET" ] && { echo "already pointing there; nothing to do"; exit 0; }
if [ "$DRY" = "--dry-run" ]; then echo "dry run: no change"; exit 0; fi

if [ -n "$prev" ]; then
  body="{\"actions\":[{\"delete_alias\":{\"alias_name\":\"$ALIAS\"}},{\"create_alias\":{\"collection_name\":\"$TARGET\",\"alias_name\":\"$ALIAS\"}}]}"
else
  body="{\"actions\":[{\"create_alias\":{\"collection_name\":\"$TARGET\",\"alias_name\":\"$ALIAS\"}}]}"
fi
curl -sS --fail --max-time 60 -X POST "${hdr[@]}" "$QDRANT/collections/aliases" -d "$body" > /dev/null
mkdir -p "$(dirname "$LOG")"
echo "$(date -Is) $(hostname) $ALIAS ${prev:-<none>} -> $TARGET" >> "$LOG"
echo "done. Undo: alias-swap.sh $ALIAS ${prev:-<previous>}"
