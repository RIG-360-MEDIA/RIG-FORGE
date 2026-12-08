#!/usr/bin/env bash
# On TRIJYA-3: start a forge_ingest command in the background, detached from
# the ssh session (setsid + nohup, stdin from /dev/null), at low CPU and IO
# priority, CPU only. Prints the log file. Example:
#
#   ~/forge-ingest/current/deploy/run.sh run --manifest ~/forge-ingest/work/bylaws-manifest.json --corpus bylaws --day 20261208
set -euo pipefail
cd "$HOME/forge-ingest/current"
export PATH="$HOME/ocr/bin:$PATH"
export CUDA_VISIBLE_DEVICES=""            # never touch the shared GPU
export OMP_NUM_THREADS="${FORGE_INGEST_DOCLING_THREADS:-6}"
export TOKENIZERS_PARALLELISM=false
LOG="$HOME/forge-ingest/logs/$1-$(date +%Y%m%d-%H%M%S).log"
setsid nohup nice -n 15 ionice -c3 "$HOME/forge-ingest/.venv/bin/python" -m forge_ingest "$@" > "$LOG" 2>&1 < /dev/null &
echo $! > "$HOME/forge-ingest/$1.pid"
echo "$LOG"
