#!/usr/bin/env bash
# Nightly dump of the production database's app schema (gap F1). Runs on t8,
# off the box that holds the search index, so one dead disk cannot take both.
#
# pg_dump (custom format) of schema "public" (all Forge tables: users, chats,
# the document registry, rules, the question log, feedback, the index version
# and collection records). Records each table's row count at dump time
# (counts.json) so a restore can be checked exactly (pg-restore-drill.sh).
# Keeps PG_KEEP_DAYS days. Writes ~/forge-ops/pg-status.json for the monitor.
#
# The connection string lives only in ~/forge-ops/pg.env (mode 600):
#   PG_URL=postgresql://...:5432/postgres     (the session pooler, not 6543)
#
# Usage: pg-backup.sh               (cron: 30 22 * * *, 04:00 IST)
#
# PG_REQUIRE_READONLY=1 (plan ST7.05.02, OWN-07; off unless set): refuse to dump
# unless the PG_URL role can NOT insert, update, delete or truncate any table in
# the schema, can NOT create in the schema or the database, can NOT use or update
# any sequence in the schema (nextval / setval), and its sessions start read-only
# (default_transaction_read_only = on, set on the role; G-S7.05 R-06 (2)). So the
# nightly job holds the read-only role only. The off-site copy is done by
# offsite-sync.sh (R2).
#
# Encryption at rest (plan ST7.05.02, T7-S4; backup-age.sh): with
# BACKUP_AGE_RECIPIENT_FILE set (box default via ~/forge-ops/backup.env) pg_dump is
# streamed through `pg_restore -l` (readability check on the same bytes) and age into
# forge-<schema>.dump.age; no plaintext dump is written. SHA256SUMS then covers the
# .age file; PLAINTEXT.sha256 keeps the dump's own SHA-256 for the restore check.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=backup-age.sh
. "$HERE/backup-age.sh"

ENV_FILE="${PG_ENV_FILE:-$HOME/forge-ops/pg.env}"
PGBIN="${PGBIN:-/usr/lib/postgresql/18/bin}"
ROOT="${PG_BACKUP_DIR:-$HOME/forge-backups/pg}"
KEEP="${PG_KEEP_DAYS:-14}"
SCHEMA="${PG_SCHEMA:-public}"
OUT="$HOME/forge-ops/pg-status.json"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
DEST="$ROOT/$STAMP"

fail() {
  printf '{"ok":false,"at":"%s","stamp":"%s","error":"%s"}\n' "$(date -Is)" "$STAMP" "$1" > "$OUT"
  rm -rf "$DEST"
  echo "[$(date -Is)] PG BACKUP FAILED: $1" >&2
  exit 1
}

mkdir -p "$(dirname "$OUT")"
backup_age_init || fail "$BACKUP_AGE_ERROR"
[ -f "$ENV_FILE" ] || fail "no $ENV_FILE"
[ "$(stat -c %a "$ENV_FILE")" = "600" ] || fail "$ENV_FILE must be mode 600"
PG_URL="$(sed -n 's/^PG_URL=//p' "$ENV_FILE" | tr -d '\r"')"
[ -n "$PG_URL" ] || fail "PG_URL missing in $ENV_FILE"
export PGCONNECT_TIMEOUT=30
mkdir -p "$DEST" && chmod 700 "$ROOT" "$DEST"

if [ "${PG_REQUIRE_READONLY:-0}" = 1 ]; then
  writable="$("$PGBIN/psql" "$PG_URL" -XAtq -v ON_ERROR_STOP=1 -c "
    select (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = '$SCHEMA' and c.relkind in ('r','p')
        and (has_table_privilege(c.oid, 'INSERT') or has_table_privilege(c.oid, 'UPDATE')
             or has_table_privilege(c.oid, 'DELETE') or has_table_privilege(c.oid, 'TRUNCATE')))
    + (select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = '$SCHEMA' and c.relkind = 'S'
        and (has_sequence_privilege(c.oid, 'UPDATE') or has_sequence_privilege(c.oid, 'USAGE')))
    + case when has_schema_privilege('$SCHEMA', 'CREATE') then 1 else 0 end
    + case when has_database_privilege(current_database(), 'CREATE') then 1 else 0 end
    + case when current_setting('default_transaction_read_only') = 'on' then 0 else 1 end" 2>/dev/null)" \
    || fail "read-only check failed (cannot query privileges)"
  [ "$writable" = 0 ] || fail "PG_URL role is not read-only ($writable write grant(s) or a read-write session): use the read-only role (OWN-07)"
fi

# Row counts first: rows written during the dump can only add to them, so the
# drill checks restored >= counted (and == for tables nobody writes at night).
"$PGBIN/psql" "$PG_URL" -XAtq -v ON_ERROR_STOP=1 -c "
  select coalesce(json_object_agg(t, n), '{}') from (
    select c.relname as t, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', '$SCHEMA', c.relname), false, true, '')))[1]::text::bigint as n
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = '$SCHEMA' and c.relkind in ('r','p')) x" > "$DEST/counts.json" 2> "$DEST/counts.err" \
  || fail "row count query failed: $(head -c 160 "$DEST/counts.err" | tr '\n"' '  ')"
rm -f "$DEST/counts.err"

t0=$(date +%s)
DUMP="forge-$SCHEMA.dump"
if [ "$BACKUP_ENCRYPT" = 1 ]; then
  DUMP="forge-$SCHEMA.dump.age"
  "$PGBIN/pg_dump" "$PG_URL" -Fc -Z 6 -n "$SCHEMA" --no-owner --no-acl 2> "$DEST/dump.err" \
    | backup_age_stream "$DEST/$DUMP" "$DEST/.plain.sha256" "$PGBIN/pg_restore" -l
  st=("${PIPESTATUS[@]}")
  [ "${st[0]}" = 0 ] || fail "pg_dump failed: $(head -c 160 "$DEST/dump.err" | tr '\n"' '  ')"
  [ "${st[1]}" != 2 ] || fail "dump unreadable (pg_restore -l)"
  [ "${st[1]}" = 0 ] || fail "age encryption of the dump failed"
  sha="$(tr -d '\n' < "$DEST/.plain.sha256")"
  rm -f "$DEST/.plain.sha256"
  echo "$sha  forge-$SCHEMA.dump" > "$DEST/PLAINTEXT.sha256"
  enc_sha="$(sha256sum "$DEST/$DUMP" | cut -d' ' -f1)"
  echo "$enc_sha  $DUMP" > "$DEST/SHA256SUMS"
else
  "$PGBIN/pg_dump" "$PG_URL" -Fc -Z 6 -n "$SCHEMA" --no-owner --no-acl -f "$DEST/$DUMP" 2> "$DEST/dump.err" \
    || fail "pg_dump failed: $(head -c 160 "$DEST/dump.err" | tr '\n"' '  ')"
  "$PGBIN/pg_restore" -l "$DEST/$DUMP" > /dev/null || fail "dump unreadable (pg_restore -l)"
  sha="$(sha256sum "$DEST/$DUMP" | cut -d' ' -f1)"
  echo "$sha  $DUMP" > "$DEST/SHA256SUMS"
fi
secs=$(( $(date +%s) - t0 ))
rm -f "$DEST/dump.err"
bytes="$(stat -c %s "$DEST/$DUMP")"
tables="$(python3 -c 'import json,sys; print(len(json.load(open(sys.argv[1]))))' "$DEST/counts.json")"
rows="$(python3 -c 'import json,sys; print(sum(json.load(open(sys.argv[1])).values()))' "$DEST/counts.json")"

enc_fields=""
[ "$BACKUP_ENCRYPT" = 1 ] && enc_fields=",\"encrypted\":true,\"sha256Age\":\"$enc_sha\""
printf '{"ok":true,"at":"%s","lastSuccess":"%s","stamp":"%s","file":"%s/%s","bytes":%s,"sha256":"%s"%s,"tables":%s,"rows":%s,"seconds":%s}\n' \
  "$(date -Is)" "$(date -Is)" "$STAMP" "$STAMP" "$DUMP" "$bytes" "$sha" "$enc_fields" "$tables" "$rows" "$secs" > "$OUT"

find "$ROOT" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime "+$KEEP" ! -name "$STAMP" -exec rm -rf {} + 2>/dev/null || true
echo "[$(date -Is)] pg backup ok: $DEST ($bytes bytes, $tables tables, $rows rows, ${secs}s)"
