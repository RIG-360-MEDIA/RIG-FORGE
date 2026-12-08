#!/usr/bin/env bash
# On TRIJYA-3: after the shard processes of a build exit, write the build
# summary, the page-quality report, the OCR sanity check and the promotion gate
# into ~/forge-ingest/reports/<collection>/. Promotes nothing. Start detached:
#
#   setsid nohup ~/forge-ingest/current/deploy/finish.sh <collection> <baseline> <pid>... > ~/forge-ingest/logs/finish.log 2>&1 < /dev/null &
set -uo pipefail
COLLECTION="$1"; BASELINE="$2"; shift 2
cd "$HOME/forge-ingest/current"
export PATH="$HOME/ocr/bin:$PATH" CUDA_VISIBLE_DEVICES="" OMP_NUM_THREADS="${FORGE_INGEST_DOCLING_THREADS:-6}" TOKENIZERS_PARALLELISM=false
PY="$HOME/forge-ingest/.venv/bin/python"
OUT="$HOME/forge-ingest/reports/$COLLECTION"
mkdir -p "$OUT"
for pid in "$@"; do
  while kill -0 "$pid" 2>/dev/null; do sleep 60; done
done
echo "$(date -u +%FT%TZ) shards finished; one retry pass over failed files"
MANIFEST="${FORGE_INGEST_MANIFEST:-$HOME/forge-ingest/work/bylaws-manifest.json}"
CORPUS="${COLLECTION%%__*}"; DAY="${COLLECTION##*__}"
# The retry pass writes build.json (summary) at its end.
nice -n 15 "$PY" -m forge_ingest run --manifest "$MANIFEST" --corpus "$CORPUS" --day "$DAY"
cp "$HOME/forge-ingest/work/$COLLECTION/build.json" "$OUT/"
nice -n 15 "$PY" -m forge_ingest report --collection "$COLLECTION" --out "$OUT"
nice -n 15 "$PY" -m forge_ingest ocr-check --collection "$COLLECTION" --pages 40 --out "$OUT"
nice -n 15 "$PY" -m forge_ingest gate --collection "$COLLECTION" --baseline "$BASELINE" --cases gate/bylaws-cases.json --out "$OUT"
echo "$(date -u +%FT%TZ) finished: $OUT"
