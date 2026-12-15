#!/usr/bin/env bash
# Pre-change dump for every data-changing production SQL (plan ST7.05.04; RT1-11; RB-06).
# Before asking the owner's OK (OWN-08): dump the tables the SQL touches plus
# their foreign-key parents with the READ-ONLY role, restore the dump into a
# throwaway local cluster, and compare row counts. The owner is asked only
# with this log and a tested down-script (prisma/manual/down/) in hand.
#
# Usage: pre-change-dump.sh <step-id> <table> [<table> ...]
# Env:   PG_ENV_FILE (default ~/forge-ops/pg.env, mode 600, PG_URL = read-only role)
#        PGBIN (default /usr/lib/postgresql/18/bin)
# Output: ~/forge-backups/pre-change/<step>-<stamp>/{tables.dump,counts.json,restore-check.log}
set -uo pipefail

STEP="${1:?usage: pre-change-dump.sh <step-id> <table>...}"
shift
[ "$#" -gt 0 ] || { echo "name at least one table" >&2; exit 64; }
ENV_FILE="${PG_ENV_FILE:-$HOME/forge-ops/pg.env}"
PGBIN="${PGBIN:-/usr/lib/postgresql/18/bin}"
DEST="${PRE_CHANGE_DIR:-$HOME/forge-backups/pre-change}/$STEP-$(date -u +%Y%m%d-%H%M%S)"
LOG="$DEST/restore-check.log"
mkdir -p "$DEST" && chmod 700 "$DEST"
fail() { echo "[$(date -Is)] PRE-CHANGE DUMP FAILED: $1" | tee -a "$LOG" >&2; exit 1; }

[ -f "$ENV_FILE" ] && [ "$(stat -c %a "$ENV_FILE")" = 600 ] || fail "$ENV_FILE missing or not mode 600"
PG_URL="$(sed -n 's/^PG_URL=//p' "$ENV_FILE" | tr -d '\r"')"
for t in "$@"; do case "$t" in *[!A-Za-z0-9_]*) fail "bad table name: $t" ;; esac; done

# The tables plus their foreign-key parents (one level is enough for a restore check).
list="$(printf "'%s'," "$@")"
parents="$("$PGBIN/psql" "$PG_URL" -XAtq -v ON_ERROR_STOP=1 -c "
  select distinct pc.relname from pg_constraint k
    join pg_class c on c.oid = k.conrelid join pg_class pc on pc.oid = k.confrelid
   where k.contype = 'f' and c.relname in (${list%,})")" || fail "foreign-key lookup failed"
tables="$(printf '%s\n' "$@" $parents | sort -u)"
targs=(); for t in $tables; do targs+=(-t "public.\"$t\""); done

"$PGBIN/psql" "$PG_URL" -XAtq -v ON_ERROR_STOP=1 -c "select json_object_agg(t, n) from (
  $(for t in $tables; do printf "select '%s' as t, count(*) as n from public.\"%s\" union all " "$t" "$t"; done | sed 's/ union all $//')) x" > "$DEST/counts.json" \
  || fail "row counts failed"
"$PGBIN/pg_dump" "$PG_URL" -Fc --no-owner --no-acl "${targs[@]}" -f "$DEST/tables.dump" 2>> "$LOG" || fail "pg_dump failed"
echo "[$(date -Is)] dumped: $(echo $tables)" >> "$LOG"

SCRATCH="$(mktemp -d)"; PORT=55434
trap '"$PGBIN/pg_ctl" -D "$SCRATCH/data" -m immediate stop >/dev/null 2>&1; rm -rf "$SCRATCH"' EXIT
"$PGBIN/initdb" -D "$SCRATCH/data" -A trust -U drill > /dev/null || fail "initdb failed"
"$PGBIN/pg_ctl" -D "$SCRATCH/data" -o "-k $SCRATCH -c listen_addresses='' -p $PORT" -w start > /dev/null || fail "scratch cluster did not start"
"$PGBIN/pg_restore" -h "$SCRATCH" -p "$PORT" -U drill -d postgres --no-owner "$DEST/tables.dump" >> "$LOG" 2>&1 || echo "[$(date -Is)] pg_restore reported errors (see above); checking data" >> "$LOG"
python3 - "$DEST/counts.json" "$SCRATCH" "$PORT" "$PGBIN" <<'PY' >> "$LOG" || fail "restored row counts differ (see $LOG)"
import json, subprocess, sys
want = json.load(open(sys.argv[1]))
bad = []
for t, n in want.items():
    got = subprocess.run([sys.argv[4] + "/psql", "-h", sys.argv[2], "-p", sys.argv[3], "-U", "drill", "-d", "postgres", "-XAtq", "-c", f'select count(*) from public."{t}"'], capture_output=True, text=True).stdout.strip()
    print(f"{t}: dumped {n}, restored {got or 'missing'}")
    if got != str(n):
        bad.append(t)
sys.exit(1 if bad else 0)
PY
echo "[$(date -Is)] restore check OK: $DEST" | tee -a "$LOG"
