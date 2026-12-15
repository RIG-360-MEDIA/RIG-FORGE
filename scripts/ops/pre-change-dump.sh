#!/usr/bin/env bash
# Pre-change dump for every data-changing production SQL (plan ST7.05.04; RT1-11; RB-06).
# Before asking the owner's OK (OWN-08): dump the tables the SQL touches plus
# their foreign-key parents with the READ-ONLY role, restore the dump into a
# throwaway local cluster, and compare row counts. The owner is asked only
# with this log and a tested down-script (prisma/manual/down/) in hand.
#
# G-S7.05 R-06 (3):
#  - Read-only enforced: refuses unless the PG_URL role has no write grant on any table
#    in public, no sequence USAGE/UPDATE, no CREATE on public or the database, and its
#    session starts read-only (the same rule as pg-backup.sh PG_REQUIRE_READONLY=1).
#    PRE_CHANGE_ALLOW_WRITER=1 skips this (never for production).
#  - One snapshot: the counts and the dump are taken in ONE exported snapshot
#    (REPEATABLE READ READ ONLY session + pg_export_snapshot + pg_dump --snapshot), so
#    rows written between them cannot make the check lie. Needs a session-mode
#    connection (Supabase pooler port 5432, not 6543).
#  - Encrypted at rest when backup encryption is on (backup-age.sh; box default
#    ~/forge-ops/backup.env): tables.dump.age + PLAINTEXT.sha256, no plaintext dump kept;
#    the restore check decrypts through RESTORE_AGE_DECRYPT into the scratch folder and
#    checks the plaintext SHA-256 first.
#
# Usage: pre-change-dump.sh <step-id> <table> [<table> ...]
# Env:   PG_ENV_FILE (default ~/forge-ops/pg.env, mode 600, PG_URL = read-only role)
#        PGBIN (default /usr/lib/postgresql/18/bin)
# Output: ~/forge-backups/pre-change/<step>-<stamp>/{tables.dump[.age],counts.json,restore-check.log}
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=backup-age.sh
. "$HERE/backup-age.sh"

STEP="${1:?usage: pre-change-dump.sh <step-id> <table>...}"
shift
[ "$#" -gt 0 ] || { echo "name at least one table" >&2; exit 64; }
ENV_FILE="${PG_ENV_FILE:-$HOME/forge-ops/pg.env}"
PGBIN="${PGBIN:-/usr/lib/postgresql/18/bin}"
DEST="${PRE_CHANGE_DIR:-$HOME/forge-backups/pre-change}/$STEP-$(date -u +%Y%m%d-%H%M%S)"
LOG="$DEST/restore-check.log"
mkdir -p "$DEST" && chmod 700 "$DEST"
fail() { echo "[$(date -Is)] PRE-CHANGE DUMP FAILED: $1" | tee -a "$LOG" >&2; exit 1; }

backup_age_init || fail "$BACKUP_AGE_ERROR"
[ -f "$ENV_FILE" ] && [ "$(stat -c %a "$ENV_FILE")" = 600 ] || fail "$ENV_FILE missing or not mode 600"
PG_URL="$(sed -n 's/^PG_URL=//p' "$ENV_FILE" | tr -d '\r"')"
[ -n "$PG_URL" ] || fail "PG_URL missing in $ENV_FILE"
for t in "$@"; do case "$t" in *[!A-Za-z0-9_]*) fail "bad table name: $t" ;; esac; done
export PGCONNECT_TIMEOUT=30

if [ "${PRE_CHANGE_ALLOW_WRITER:-0}" != 1 ]; then
  writable="$("$PGBIN/psql" "$PG_URL" -XAtq -v ON_ERROR_STOP=1 -c "
    select (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'public' and c.relkind in ('r','p')
        and (has_table_privilege(c.oid, 'INSERT') or has_table_privilege(c.oid, 'UPDATE')
             or has_table_privilege(c.oid, 'DELETE') or has_table_privilege(c.oid, 'TRUNCATE')))
    + (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'public' and c.relkind = 'S'
        and (has_sequence_privilege(c.oid, 'UPDATE') or has_sequence_privilege(c.oid, 'USAGE')))
    + case when has_schema_privilege('public', 'CREATE') then 1 else 0 end
    + case when has_database_privilege(current_database(), 'CREATE') then 1 else 0 end
    + case when current_setting('default_transaction_read_only') = 'on' then 0 else 1 end" 2>/dev/null)" \
    || fail "read-only check failed (cannot query privileges)"
  [ "$writable" = 0 ] || fail "PG_URL role is not read-only ($writable write grant(s) or a read-write session): use the read-only role (OWN-07)"
fi

# The tables plus their foreign-key parents (one level is enough for a restore check).
list="$(printf "'%s'," "$@")"
parents="$("$PGBIN/psql" "$PG_URL" -XAtq -v ON_ERROR_STOP=1 -c "
  select distinct pc.relname from pg_constraint k
    join pg_class c on c.oid = k.conrelid join pg_class pc on pc.oid = k.confrelid
   where k.contype = 'f' and c.relname in (${list%,})")" || fail "foreign-key lookup failed"
tables="$(printf '%s\n' "$@" $parents | sort -u)"
targs=(); for t in $tables; do targs+=(-t "public.\"$t\""); done
count_sql="select coalesce(json_object_agg(t, n), '{}') from (
  $(for t in $tables; do printf "select '%s' as t, count(*) as n from public.\"%s\" union all " "$t" "$t"; done | sed 's/ union all $//')) x;"

# One snapshot for counts and dump: a session holds REPEATABLE READ READ ONLY open,
# exports its snapshot, counts in it, and pg_dump reads the same snapshot.
coproc SNAPQ { "$PGBIN/psql" "$PG_URL" -XAtq -v ON_ERROR_STOP=1 2>> "$LOG"; }
SNAP_PID=$SNAPQ_PID; SQ_IN=${SNAPQ[1]}; SQ_OUT=${SNAPQ[0]}
# Ends the snapshot session: commit, then close the ONLY write end so psql sees EOF.
close_snap() {
  [ -n "${SQ_IN:-}" ] || return 0
  echo "commit;" >&"$SQ_IN" 2>/dev/null
  exec {SQ_IN}>&-; SQ_IN=""
  wait "$SNAP_PID" 2>/dev/null
}
echo "begin isolation level repeatable read read only; select pg_export_snapshot();" >&"$SQ_IN"
read -r -t 60 snap <&"$SQ_OUT" || { close_snap; fail "could not export a snapshot (session-mode connection needed)"; }
case "$snap" in ''|*[!A-Za-z0-9-]*) close_snap; fail "bad snapshot id" ;; esac
# (coproc fds exist only in this shell, not in pipeline subshells: flatten first.)
count_line="$(printf '%s' "$count_sql" | tr '\n' ' ')"
printf '%s\n' "$count_line" >&"$SQ_IN"
read -r -t 600 counts <&"$SQ_OUT" || { close_snap; fail "row counts failed"; }
printf '%s\n' "$counts" > "$DEST/counts.json"
python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$DEST/counts.json" 2>/dev/null || { close_snap; fail "row counts unreadable"; }
echo "[$(date -Is)] snapshot $snap: counts taken" >> "$LOG"

if [ "$BACKUP_ENCRYPT" = 1 ]; then
  DUMP="tables.dump.age"
  "$PGBIN/pg_dump" "$PG_URL" -Fc --no-owner --no-acl --snapshot="$snap" "${targs[@]}" 2>> "$LOG" \
    | backup_age_stream "$DEST/$DUMP" "$DEST/.plain.sha256" "$PGBIN/pg_restore" -l
  st=("${PIPESTATUS[@]}")
  close_snap
  [ "${st[0]}" = 0 ] || fail "pg_dump failed"
  [ "${st[1]}" != 2 ] || fail "dump unreadable (pg_restore -l)"
  [ "${st[1]}" = 0 ] || fail "age encryption of the dump failed"
  plain_sha="$(tr -d '\n' < "$DEST/.plain.sha256")"; rm -f "$DEST/.plain.sha256"
  echo "$plain_sha  tables.dump" > "$DEST/PLAINTEXT.sha256"
  echo "$(sha256sum "$DEST/$DUMP" | cut -d' ' -f1)  $DUMP" > "$DEST/SHA256SUMS"
else
  DUMP="tables.dump"
  "$PGBIN/pg_dump" "$PG_URL" -Fc --no-owner --no-acl --snapshot="$snap" "${targs[@]}" -f "$DEST/$DUMP" 2>> "$LOG"
  rc=$?
  close_snap
  [ "$rc" = 0 ] || fail "pg_dump failed"
  echo "$(sha256sum "$DEST/$DUMP" | cut -d' ' -f1)  $DUMP" > "$DEST/SHA256SUMS"
fi
echo "[$(date -Is)] dumped in snapshot $snap: $(echo $tables)" >> "$LOG"

SCRATCH="$(mktemp -d)"; PORT=55434
trap '"$PGBIN/pg_ctl" -D "$SCRATCH/data" -m immediate stop >/dev/null 2>&1; rm -rf "$SCRATCH"' EXIT
RESTORE_FROM="$DEST/$DUMP"
if [ "$BACKUP_ENCRYPT" = 1 ]; then
  restore_age_decrypt "$DEST/$DUMP" "$SCRATCH/tables.dump" "$plain_sha" 2>> "$LOG" || fail "decrypt for the restore check failed"
  RESTORE_FROM="$SCRATCH/tables.dump"
fi
"$PGBIN/initdb" -D "$SCRATCH/data" -A trust -U drill > /dev/null || fail "initdb failed"
"$PGBIN/pg_ctl" -D "$SCRATCH/data" -o "-k $SCRATCH -c listen_addresses='' -p $PORT" -w start > /dev/null || fail "scratch cluster did not start"
"$PGBIN/pg_restore" -h "$SCRATCH" -p "$PORT" -U drill -d postgres --no-owner "$RESTORE_FROM" >> "$LOG" 2>&1 || echo "[$(date -Is)] pg_restore reported errors (see above); checking data" >> "$LOG"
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
echo "[$(date -Is)] restore check OK (counts and dump in one snapshot): $DEST" | tee -a "$LOG"
