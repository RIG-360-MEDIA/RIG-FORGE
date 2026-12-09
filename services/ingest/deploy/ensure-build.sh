#!/usr/bin/env bash
# On TRIJYA-3: keep one versioned build running until every document of the
# manifest has an outcome, then run finish.sh once. Safe to call any number of
# times (cron every 10 minutes and @reboot): it starts only the shards that are
# not alive, and does nothing once the build is finished or a STOP file exists.
#
# Why: the 8 Dec build died with the Windows restart at 19:02 UTC and nothing
# resumed it (18 of 380 documents done). Each shard resumes per document from
# the build's state.db, so a restart loses at most the document in progress.
#
#   FORGE_INGEST_BUILD=bylaws__e5__struct__20261208 FORGE_INGEST_SHARDS=4 \
#     ~/forge-ingest/current/deploy/ensure-build.sh
set -uo pipefail
BUILD="${FORGE_INGEST_BUILD:?set FORGE_INGEST_BUILD, e.g. bylaws__e5__struct__20261208}"
SHARDS="${FORGE_INGEST_SHARDS:-4}"
BASELINE="${FORGE_INGEST_BASELINE:-dev_trijya_bylaws_e5}"
MANIFEST="${FORGE_INGEST_MANIFEST:-$HOME/forge-ingest/work/bylaws-manifest.json}"
W="$HOME/forge-ingest/work/$BUILD"
LOGS="$HOME/forge-ingest/logs"
RUN="$HOME/forge-ingest/current/deploy/run.sh"
CORPUS="${BUILD%%__*}"; DAY="${BUILD##*__}"
mkdir -p "$W" "$LOGS"
say() { echo "$(date -u +%FT%TZ) $*" >> "$LOGS/ensure-$BUILD.log"; }

[ -e "$W/STOP" ] && exit 0
[ -e "$W/FINISHED" ] && exit 0
# One caller at a time (cron and @reboot can overlap).
exec 9> "$W/.ensure.lock"
flock -n 9 || exit 0

# Documents in the manifest vs documents with an outcome in state.db.
read -r total settled <<EOF
$(python3 - "$MANIFEST" "$W/state.db" <<'PY'
import json, os, sqlite3, sys
m = json.load(open(sys.argv[1]))
docs = m.get("documents", m) if isinstance(m, dict) else m
total = len(docs)
settled = 0
if os.path.exists(sys.argv[2]):
    c = sqlite3.connect(sys.argv[2])
    settled = c.execute("select count(*) from files where status in ('done','failed','skipped','duplicate','near_duplicate')").fetchone()[0]
print(total, settled)
PY
)
EOF

alive() { [ -f "$1" ] && kill -0 "$(cat "$1")" 2>/dev/null; }

if [ "${settled:-0}" -ge "${total:-1}" ]; then
  # Every document has an outcome: wait for the shards to exit, then finish once.
  for k in $(seq 0 $((SHARDS - 1))); do alive "$W/shard-$k.pid" && exit 0; done
  alive "$W/finish.pid" && exit 0
  say "all $total documents settled; starting finish.sh"
  setsid nohup "$HOME/forge-ingest/current/deploy/finish.sh" "$BUILD" "$BASELINE" \
    > "$LOGS/finish-$BUILD.log" 2>&1 < /dev/null &
  echo $! > "$W/finish.pid"
  touch "$W/FINISHED"
  exit 0
fi

for k in $(seq 0 $((SHARDS - 1))); do
  alive "$W/shard-$k.pid" && continue
  log=$(bash "$RUN" run --manifest "$MANIFEST" --corpus "$CORPUS" --day "$DAY" --shard "$k/$SHARDS" | tail -1)
  cp "${log%.log}.pid" "$W/shard-$k.pid"
  say "shard $k/$SHARDS started ($settled/$total settled): $log"
done
