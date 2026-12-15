#!/usr/bin/env bash
# Postgres backup chain against a REAL throwaway Postgres (CI service container; never a
# real database). G-S7.05 H-05 / ST7.05.02 TEST and ST7.05.04 L3:
#   pg-backup.sh (read-only role, PG_REQUIRE_READONLY=1, 2 age recipients) -> dump readable with
#   either key -> pg-restore-drill.sh into a scratch cluster -> pg_restore into a fresh database,
#   counts AND row content equal; writer / superuser / no-BYPASSRLS roles refused or failing
#   closed; retention pruner keeps the newest and non-dated folders; pre-change-dump.sh on the
#   real server (one exported snapshot, FK parent, encrypted, restore check).
# Env: PG_SU_URL (superuser URL of the service), PGBIN (server binaries: initdb, pg_ctl).
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OPS="$ROOT/scripts/ops"
SU="${PG_SU_URL:?PG_SU_URL}"
export PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; fails=$((fails + 1)); }
q() { "$PGBIN/psql" "$1" -XAtq -v ON_ERROR_STOP=1 -c "$2"; }
hostpart="${SU#*@}"   # localhost:55432/forge
url_for() { echo "postgresql://$1:$1@$hostpart"; }

T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export HOME="$T/home"; mkdir -p "$HOME/forge-ops"
age-keygen -o "$T/k1" 2> /dev/null; age-keygen -o "$T/k2" 2> /dev/null
{ age-keygen -y "$T/k1"; age-keygen -y "$T/k2"; } > "$T/two.pub"
export BACKUP_ENV_FILE="$T/none.env" BACKUP_AGE_RECIPIENT_FILE="$T/two.pub" BACKUP_AGE_MIN_RECIPIENTS=2

# Fixture: two tables with RLS on and no policy (as in production: only BYPASSRLS sees rows).
"$PGBIN/psql" "$SU" -XAq -v ON_ERROR_STOP=1 <<'SQL' || { echo "FAIL - fixture setup"; exit 1; }
-- As production (PG 15+ default; this runner image may be older): PUBLIC may not CREATE in public.
-- The first CI run on PG 14 showed the read-only check refusing the role for exactly this grant.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
DROP TABLE IF EXISTS public."Chat", public."User";
CREATE TABLE public."User" (id int PRIMARY KEY, email text NOT NULL);
CREATE TABLE public."Chat" (id int PRIMARY KEY, uid int REFERENCES public."User"(id), body text);
INSERT INTO public."User" SELECT g, 'u' || g || '@x.test' FROM generate_series(1, 3) g;
INSERT INTO public."Chat" SELECT g, 1 + g % 3, md5(g::text) FROM generate_series(1, 5) g;
ALTER TABLE public."User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Chat" ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ro') THEN CREATE ROLE ro LOGIN PASSWORD 'ro' BYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ronorls') THEN CREATE ROLE ronorls LOGIN PASSWORD 'ronorls'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rw') THEN CREATE ROLE rw LOGIN PASSWORD 'rw' BYPASSRLS; END IF;
END $$;
ALTER ROLE ro SET default_transaction_read_only = on;
ALTER ROLE ronorls SET default_transaction_read_only = on;
GRANT USAGE ON SCHEMA public TO ro, ronorls, rw;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO ro, ronorls;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA public TO rw;
SQL
envf() { printf 'PG_URL=%s\n' "$(url_for "$1")" > "$T/$1.env"; chmod 600 "$T/$1.env"; echo "$T/$1.env"; }
content() { q "$1" "select md5(string_agg(x, '|' order by x)) from (select 'u'||id||email as x from public.\"User\" union all select 'c'||id||uid||body from public.\"Chat\") s"; }

# 1. Nightly dump as the read-only role, encrypted to 2 recipients.
PG_ENV_FILE="$(envf ro)" PG_BACKUP_DIR="$T/pg" PG_REQUIRE_READONLY=1 bash "$OPS/pg-backup.sh" > "$T/out" 2>&1 \
  && pass "pg-backup.sh as the read-only role with PG_REQUIRE_READONLY=1" || { fail "read-only dump"; cat "$T/out"; }
d="$(ls -1d "$T/pg"/20* | sort | tail -1)"
python3 -c 'import json,sys; c=json.load(open(sys.argv[1])); assert c=={"User":3,"Chat":5}, c' "$d/counts.json" \
  && pass "counts.json = live counts (RLS bypassed: 3 + 5 rows)" || fail "counts.json"
[ -f "$d/forge-public.dump.age" ] && [ -z "$(find "$T/pg" -name '*.dump' -type f)" ] && pass "only ciphertext written" || fail "plaintext dump written"
for k in k1 k2; do
  age -d -i "$T/$k" "$d/forge-public.dump.age" | "$PGBIN/pg_restore" -l > /dev/null && pass "dump readable with key $k" || fail "dump with key $k"
done

# 2. Restore drill (scratch cluster, decrypt through the restore command) passes with exact rows.
RESTORE_AGE_DECRYPT="age -d -i $T/k1" PG_BACKUP_DIR="$T/pg" bash "$OPS/pg-restore-drill.sh" > "$T/out" 2>&1 \
  && python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); assert d["ok"] and d["check"]["rows"]==8 and d["check"]["pass"], d' "$HOME/forge-ops/pg-drill.json" \
  && pass "pg-restore-drill.sh: 2 tables, 8 rows, pass" || { fail "restore drill"; cat "$T/out" "$HOME/forge-ops/pg-drill.json"; }

# 3. Real restore into a fresh database: counts AND row content equal (K-02).
q "$SU" "DROP DATABASE IF EXISTS restore_check" ; q "$SU" "CREATE DATABASE restore_check"
RC="${SU%/*}/restore_check"
age -d -i "$T/k2" "$d/forge-public.dump.age" > "$T/plain.dump"
"$PGBIN/pg_restore" --no-owner --no-acl -d "$RC" "$T/plain.dump" > "$T/out" 2>&1 || true
rm -f "$T/plain.dump"
[ "$(content "$SU")" = "$(content "$RC")" ] && [ -n "$(content "$RC")" ] && pass "restored rows equal the source rows (md5 over all rows)" || fail "row content differs"

# 4. Refusals: a role that can write, a superuser, and a role without BYPASSRLS.
PG_ENV_FILE="$(envf rw)" PG_BACKUP_DIR="$T/pg-rw" PG_REQUIRE_READONLY=1 bash "$OPS/pg-backup.sh" > /dev/null 2>&1 && fail "writer refused" || pass "role with INSERT -> refused"
grep -q 'not read-only' "$HOME/forge-ops/pg-status.json" && [ -z "$(find "$T/pg-rw" -type f 2>/dev/null)" ] && pass "refusal recorded, nothing written" || fail "writer refusal record"
printf 'PG_URL=%s\n' "$SU" > "$T/su.env"; chmod 600 "$T/su.env"
PG_ENV_FILE="$T/su.env" PG_BACKUP_DIR="$T/pg-su" PG_REQUIRE_READONLY=1 bash "$OPS/pg-backup.sh" > /dev/null 2>&1 && fail "superuser refused" || pass "superuser -> refused"
PG_ENV_FILE="$(envf ronorls)" PG_BACKUP_DIR="$T/pg-norls" PG_REQUIRE_READONLY=1 bash "$OPS/pg-backup.sh" > /dev/null 2>&1 && fail "no-BYPASSRLS role must not produce a silent partial dump" || pass "role without BYPASSRLS -> dump fails closed (RLS tables)"
grep -q '"ok":false' "$HOME/forge-ops/pg-status.json" && pass "that failure is recorded (AL-16 path)" || fail "no-BYPASSRLS failure record"

# 4b. Schema CREATE alone (the PG 14 default for PUBLIC) is a write path: refused.
q "$SU" "GRANT CREATE ON SCHEMA public TO ronorls" > /dev/null
PG_ENV_FILE="$(envf ronorls)" PG_BACKUP_DIR="$T/pg-cr" PG_REQUIRE_READONLY=1 bash "$OPS/pg-backup.sh" > /dev/null 2>&1 && fail "schema CREATE refused" || pass "role with CREATE on schema public -> refused"
grep -q 'not read-only' "$HOME/forge-ops/pg-status.json" && pass "schema CREATE refusal names the rule" || fail "schema CREATE refusal record"
q "$SU" "REVOKE CREATE ON SCHEMA public FROM ronorls" > /dev/null

# 5. Retention: folders older than PG_KEEP_DAYS go, the newest and non-dated folders stay.
mkdir -p "$T/pg/20200101-000000" "$T/pg/s705-keep"; touch -d '30 days ago' "$T/pg/20200101-000000" "$T/pg/s705-keep"
PG_ENV_FILE="$(envf ro)" PG_BACKUP_DIR="$T/pg" PG_KEEP_DAYS=14 PG_REQUIRE_READONLY=1 bash "$OPS/pg-backup.sh" > /dev/null 2>&1
[ ! -d "$T/pg/20200101-000000" ] && [ -d "$T/pg/s705-keep" ] && [ -d "$d" ] && pass "pruner: 30-day-old set removed, recent and non-dated kept" || fail "pruner"

# 6. Pre-change dump on the real server: FK parent added, one snapshot, encrypted, restore check OK.
PG_ENV_FILE="$(envf ro)" PRE_CHANGE_DIR="$T/pre" RESTORE_AGE_DECRYPT="age -d -i $T/k2" bash "$OPS/pre-change-dump.sh" it-step Chat > "$T/out" 2>&1 \
  && pass "pre-change-dump.sh on a real Postgres as the read-only role" || { fail "pre-change dump"; cat "$T/out"; }
p="$(ls -1d "$T/pre"/it-step-* | tail -1)"
grep -q 'restore check OK (counts and dump in one snapshot)' "$p/restore-check.log" && grep -q '"User"' "$p/counts.json" && grep -q 'dumped in snapshot' "$p/restore-check.log" \
  && pass "pre-change: FK parent User included, counts and dump in one exported snapshot, restore check OK" || { fail "pre-change details"; cat "$p/restore-check.log"; }
[ -f "$p/tables.dump.age" ] && [ ! -f "$p/tables.dump" ] && pass "pre-change dump encrypted" || fail "pre-change plaintext"
PG_ENV_FILE="$(envf rw)" PRE_CHANGE_DIR="$T/pre-rw" bash "$OPS/pre-change-dump.sh" it-step Chat > /dev/null 2>&1 && fail "pre-change writer refused" || pass "pre-change with a writer role -> refused"

q "$SU" "DROP DATABASE IF EXISTS restore_check" > /dev/null 2>&1
echo
[ "$fails" = 0 ] && { echo "all pg backup integration tests passed"; exit 0; } || { echo "$fails failed"; exit 1; }
