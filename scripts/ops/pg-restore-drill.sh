#!/usr/bin/env bash
# Restore drill for the database dump (gap F1). Runs on t8.
#
# Starts a throwaway Postgres 18 cluster owned by this user (its own folder,
# a local socket, no TCP), restores the newest dump into it, and checks that
# every table has at least the rows counted at dump time (counts.json). Then
# stops the cluster and deletes it. Never connects to production.
#
# Supabase-only objects (policies calling auth.uid(), grants to anon /
# authenticated roles) may fail to restore into plain Postgres; they are
# counted and listed, but the drill passes only on the data check.
#
# Usage: pg-restore-drill.sh        (cron: 30 23 * * 0, Mondays 05:00 IST)
#
# Encrypted dumps (forge-*.dump.age, backup-age.sh): SHA256SUMS is checked on the
# ciphertext, then the dump is decrypted with RESTORE_AGE_DECRYPT (a command run
# against the key host, e.g. ssh to t7) into the scratch folder, checked against
# PLAINTEXT.sha256, restored, and deleted with the scratch folder.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=backup-age.sh
. "$HERE/backup-age.sh"

PGBIN="${PGBIN:-/usr/lib/postgresql/18/bin}"
ROOT="${PG_BACKUP_DIR:-$HOME/forge-backups/pg}"
OUT="$HOME/forge-ops/pg-drill.json"
SCRATCH="$(mktemp -d "$HOME/forge-ops/pg-drill-XXXXXX")"
PORT=55433

cleanup() {
  "$PGBIN/pg_ctl" -D "$SCRATCH/data" -m immediate stop > /dev/null 2>&1 || true
  rm -rf "$SCRATCH"
}
trap cleanup EXIT
fail() {
  printf '{"ok":false,"at":"%s","dump":"%s","error":"%s"}\n' "$(date -Is)" "${latest:-}" "$1" > "$OUT"
  echo "[$(date -Is)] PG DRILL FAILED: $1" >&2
  exit 1
}

latest="$(ls -1d "$ROOT"/20* 2>/dev/null | sort | tail -1)"
[ -n "$latest" ] || fail "no dumps in $ROOT"
dump="$(ls -1 "$latest"/forge-*.dump "$latest"/forge-*.dump.age 2>/dev/null | head -1)"
[ -n "$dump" ] || fail "no dump file in $latest"
(cd "$latest" && sha256sum -c --quiet SHA256SUMS) || fail "dump checksum mismatch"
case "$dump" in
  *.age)
    want="$(cut -d' ' -f1 "$latest/PLAINTEXT.sha256" 2>/dev/null)"
    [ -n "$want" ] || fail "encrypted dump without PLAINTEXT.sha256"
    restore_age_decrypt "$dump" "$SCRATCH/restore.dump" "$want" 2> "$SCRATCH/decrypt.err" \
      || fail "cannot decrypt $(basename "$dump"): $(head -c 160 "$SCRATCH/decrypt.err" | tr '\n"' '  ')"
    dump="$SCRATCH/restore.dump" ;;
esac

"$PGBIN/initdb" -D "$SCRATCH/data" -A trust -U drill > /dev/null || fail "initdb failed"
"$PGBIN/pg_ctl" -D "$SCRATCH/data" -o "-k $SCRATCH -c listen_addresses='' -p $PORT" -l "$SCRATCH/pg.log" -w start > /dev/null || fail "scratch cluster did not start"
PSQL=("$PGBIN/psql" -h "$SCRATCH" -p "$PORT" -U drill -XAtq)
"${PSQL[@]}" -d postgres -c "create database drill" || fail "createdb failed"
# Roles and the auth schema that Supabase objects refer to, so fewer of them fail.
"${PSQL[@]}" -d drill -c "create role anon; create role authenticated; create role service_role; create schema if not exists auth; create or replace function auth.uid() returns uuid language sql as 'select null::uuid'; create schema if not exists extensions;" > /dev/null 2>&1 || true

t0=$(date +%s)
"$PGBIN/pg_restore" -h "$SCRATCH" -p "$PORT" -U drill -d drill --no-owner --no-acl "$dump" 2> "$SCRATCH/restore.err"
secs=$(( $(date +%s) - t0 ))
errors="$(grep -c '^pg_restore: error' "$SCRATCH/restore.err" || true)"
first_errors="$(grep '^pg_restore: error' "$SCRATCH/restore.err" | head -3 | cut -c1-140 | tr '\n"\\' '|  ')"

# Every table must have at least the rows counted at dump time.
result="$("${PSQL[@]}" -d drill -c "
  select coalesce(json_object_agg(c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text::bigint), '{}')
  from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind in ('r','p')")" || fail "restored database not readable"
check="$(python3 - "$latest/counts.json" <<PY
import json, sys
want = json.load(open(sys.argv[1]))
got = json.loads('''$result''')
missing = sorted(t for t in want if t not in got)
short = sorted(f"{t} {got[t]}<{n}" for t, n in want.items() if t in got and got[t] < n)
print(json.dumps({"tables": len(want), "restoredTables": len(got), "rows": sum(got.values()), "expectedRows": sum(want.values()), "missing": missing[:10], "short": short[:10], "pass": not missing and not short}))
PY
)" || fail "count comparison failed"
pass="$(printf '%s' "$check" | python3 -c 'import json,sys; print(json.load(sys.stdin)["pass"])')"

printf '{"ok":%s,"at":"%s","dump":"%s","seconds":%s,"restoreErrors":%s,"firstErrors":"%s","check":%s}\n' \
  "$([ "$pass" = True ] && echo true || echo false)" "$(date -Is)" "$(basename "$latest")" "$secs" "${errors:-0}" "$first_errors" "$check" > "$OUT"
[ "$pass" = True ] || { echo "[$(date -Is)] PG DRILL FAILED: $check" >&2; exit 1; }
echo "[$(date -Is)] pg drill ok: $(basename "$latest") restored in ${secs}s, $check"
