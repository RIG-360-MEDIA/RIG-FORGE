#!/usr/bin/env bash
# Cron entry for the bylaws source watcher: one run of a subcommand at a time
# (flock), lowest CPU priority (t3 is shared with ROBIN, search and the index
# build), settings from ~/forge-watch/watch.env (no secrets in it).
#   run.sh check | promote | monitor [args...]
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p "$HOME/forge-watch"
if [ -f "$HOME/forge-watch/watch.env" ]; then set -a; . "$HOME/forge-watch/watch.env"; set +a; fi
export FORGE_WATCH_INGEST_DIR="${FORGE_WATCH_INGEST_DIR:-$HERE/../../services/ingest}"
exec flock -n "$HOME/forge-watch/.$1.lock" nice -n 19 python3 "$HERE/watcher.py" "$@"
