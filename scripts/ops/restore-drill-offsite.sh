#!/usr/bin/env bash
# Full restore drill FROM THE OFF-SITE COPIES ONLY (plan ST7.05.03; G-S7.05; RB-07).
# Simulates the loss of t3 and the production database: fetches the newest
# daily/ objects from R2, decrypts them with the owner's age identity, checks
# every file against the encrypted manifest, then restores into SCRATCH only:
#   - database: pg-restore-drill.sh (throwaway local cluster, row counts >= dump counts)
#   - Qdrant:   qdrant-restore-drill.sh per backed-up collection (scratch collection
#               dev_restore_drill on DRILL_QDRANT_URL; never a live collection)
#   - aliases:  aliases.json must parse and every alias must point at a collection in
#               the backup (the restore recreates them under scratch names)
# and records elapsed time against the RTO (D-11 proposal: 4 h for search).
# Optional: DRILL_HRET_CMD runs BY-DEV retrieval on the restored copy (M-CTX-01 within
# 1 point of the live nightly value is checked by the operator from its report).
#
# Never on production: refuses when DRILL_QDRANT_URL is unset or equals QDRANT_PROD_URL.
# Settings: ~/forge-ops/r2-read.env (mode 600): R2_ENDPOINT, R2_BUCKET,
#   R2_READ_ACCESS_KEY_ID, R2_READ_SECRET_ACCESS_KEY; AGE_IDENTITY_FILE (owner's key,
#   brought to the drill host for the drill and removed after).
# Usage: restore-drill-offsite.sh [--prefix daily]   (monthly; quarterly in full)
# Output: ~/forge-ops/restore-drill/<stamp>/restore-drill.md, restore-timings.csv
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OPS="${FORGE_OPS_DIR:-$HOME/forge-ops}"
ENV_FILE="${R2_READ_ENV_FILE:-$OPS/r2-read.env}"
PREFIX="daily"
[ "${1:-}" = "--prefix" ] && PREFIX="${2:-daily}"
CURL="${OFFSITE_CURL:-curl}"
AGE="${OFFSITE_AGE:-age}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
REPORT_DIR="$OPS/restore-drill/$STAMP"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/restore-drill-XXXXXX")"
chmod 700 "$STAGE"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$REPORT_DIR"
TIMINGS="$REPORT_DIR/restore-timings.csv"
echo "step,seconds,ok,detail" > "$TIMINGS"
T0=$(date +%s)

note() { echo "[$(date -Is)] $*" | tee -a "$REPORT_DIR/drill.log"; }
step() { printf '%s,%s,%s,"%s"\n' "$1" "$2" "$3" "$4" >> "$TIMINGS"; }
fail() { note "DRILL FAILED: $1"; step total "$(( $(date +%s) - T0 ))" false "$1"; report false "$1"; exit 1; }
report() {
  {
    echo "# Restore drill from off-site copies ($STAMP)"; echo
    echo "Result: **$([ "$1" = true ] && echo PASS || echo FAIL)**${2:+ - $2}"; echo
    echo "Elapsed: $(( $(date +%s) - T0 )) s (RTO proposal D-11: 14400 s for search)."; echo
    echo "Prefix: $PREFIX. Database: ${PG_STAMP:-?}. Qdrant: ${Q_STAMP:-?}."; echo
    echo "| step | seconds | ok | detail |"; echo "|---|---|---|---|"
    tail -n +2 "$TIMINGS" | awk -F, '{print "| "$1" | "$2" | "$3" | "$4" |"}'
  } > "$REPORT_DIR/restore-drill.md"
}

[ -n "${DRILL_QDRANT_URL:-}" ] || fail "DRILL_QDRANT_URL (scratch Qdrant) is not set"
[ "${DRILL_QDRANT_URL%/}" != "${QDRANT_PROD_URL:-none}" ] || fail "DRILL_QDRANT_URL is the production Qdrant: refused"
[ -f "$ENV_FILE" ] && [ "$(stat -c %a "$ENV_FILE")" = 600 ] || fail "$ENV_FILE missing or not mode 600"
[ -f "${AGE_IDENTITY_FILE:-}" ] || fail "AGE_IDENTITY_FILE not found (owner key needed for the drill)"
val() { sed -n "s/^$1=//p" "$ENV_FILE" | tr -d '\r"' | head -1; }
EP="$(val R2_ENDPOINT)"; BUCKET="$(val R2_BUCKET)"
r2() { # extra curl args...
  printf 'user = "%s:%s"\n' "$(val R2_READ_ACCESS_KEY_ID)" "$(val R2_READ_SECRET_ACCESS_KEY)" | "$CURL" -sS --fail --max-time 1800 -K - --aws-sigv4 "aws:amz:auto:s3" "$@"
}

t=$(date +%s)
r2 "$EP/$BUCKET?list-type=2&prefix=$PREFIX/&max-keys=1000" > "$STAGE/list.xml" || fail "cannot list $PREFIX/ in R2"
keys="$(python3 -c 'import re,sys; print("\n".join(re.findall(r"<Key>([^<]+)</Key>", open(sys.argv[1]).read())))' "$STAGE/list.xml")"
PG_STAMP="$(printf '%s\n' "$keys" | sed -n "s#^$PREFIX/pg/\([^/]*\)/.*#\1#p" | sort -u | tail -1)"
Q_STAMP="$(printf '%s\n' "$keys" | sed -n "s#^$PREFIX/qdrant/\([^/]*\)/.*#\1#p" | sort -u | tail -1)"
[ -n "$PG_STAMP" ] && [ -n "$Q_STAMP" ] || fail "off-site copy incomplete (pg: ${PG_STAMP:-none}, qdrant: ${Q_STAMP:-none})"
MANIFEST_KEY="$(printf '%s\n' "$keys" | grep "^$PREFIX/manifest-" | sort | tail -1)"
[ -n "$MANIFEST_KEY" ] || fail "no manifest in $PREFIX/"

r2 -o "$STAGE/manifest.tsv.age" "$EP/$BUCKET/$MANIFEST_KEY" || fail "manifest download failed"
"$AGE" -d -i "$AGE_IDENTITY_FILE" -o "$STAGE/manifest.tsv" "$STAGE/manifest.tsv.age" || fail "manifest decrypt failed"
for kind in pg qdrant; do
  st="$([ "$kind" = pg ] && echo "$PG_STAMP" || echo "$Q_STAMP")"
  mkdir -p "$STAGE/$kind/$st"
  for key in $(printf '%s\n' "$keys" | grep "^$PREFIX/$kind/$st/"); do
    name="$(basename "$key" .age)"
    r2 -o "$STAGE/$name.age" "$EP/$BUCKET/$key" || fail "download failed: $key"
    "$AGE" -d -i "$AGE_IDENTITY_FILE" -o "$STAGE/$kind/$st/$name" "$STAGE/$name.age" || fail "decrypt failed: $name"
    rm -f "$STAGE/$name.age"
    want="$(awk -F'\t' -v k="$kind/$st/$name" '$1 == k {print $3}' "$STAGE/manifest.tsv")"
    got="$(sha256sum "$STAGE/$kind/$st/$name" | cut -d' ' -f1)"
    [ -n "$want" ] && [ "$want" = "$got" ] || fail "checksum mismatch for $kind/$st/$name"
  done
done
step fetch-decrypt-verify "$(( $(date +%s) - t ))" true "pg $PG_STAMP, qdrant $Q_STAMP"

t=$(date +%s)
python3 - "$STAGE/qdrant/$Q_STAMP" <<'PY' || fail "aliases.json inconsistent with the backed-up collections"
import json, os, sys
d = sys.argv[1]
aliases = json.load(open(os.path.join(d, "aliases.json"))).get("result", {}).get("aliases", [])
cols = {f.split("-")[0] for f in os.listdir(d) if f.endswith(".snapshot")}
status = json.load(open(os.path.join(d, "backup-status.json")))
cols |= {s["collection"] for s in status.get("snapshots", [])}
bad = [a["alias_name"] for a in aliases if a["collection_name"] not in cols]
if bad:
    sys.exit("aliases without a backed-up target: " + ", ".join(bad))
PY
step aliases "$(( $(date +%s) - t ))" true "every alias target is in the backup"

t=$(date +%s)
if PG_BACKUP_DIR="$STAGE/pg" "$HERE/pg-restore-drill.sh" >> "$REPORT_DIR/drill.log" 2>&1; then step pg-restore "$(( $(date +%s) - t ))" true "row counts >= dump counts"
else fail "database restore drill failed (see drill.log)"; fi

cp "$STAGE/qdrant/$Q_STAMP/backup-status.json" "$STAGE/qdrant/status.json"
for c in $(python3 -c 'import json,sys; print(" ".join(s["collection"] for s in json.load(open(sys.argv[1]))["snapshots"]))' "$STAGE/qdrant/status.json"); do
  t=$(date +%s)
  if QDRANT_LOCAL_URL="$DRILL_QDRANT_URL" BACKUP_DIR="$STAGE/qdrant" "$HERE/qdrant-restore-drill.sh" "$c" >> "$REPORT_DIR/drill.log" 2>&1; then
    step "qdrant-$c" "$(( $(date +%s) - t ))" true "$(cat "$STAGE/qdrant/drill.json" | tr -d '\n"' | cut -c1-160)"
  else fail "Qdrant restore of $c failed (see drill.log)"; fi
done

if [ -n "${DRILL_HRET_CMD:-}" ]; then
  t=$(date +%s)
  sh -c "$DRILL_HRET_CMD" >> "$REPORT_DIR/drill.log" 2>&1 && step hret-by-dev "$(( $(date +%s) - t ))" true "see restored-retrieval report" \
    || fail "retrieval on the restored copy failed"
fi

total=$(( $(date +%s) - T0 ))
step total "$total" "$([ "$total" -le "${DRILL_RTO_S:-14400}" ] && echo true || echo false)" "RTO ${DRILL_RTO_S:-14400} s"
report "$([ "$total" -le "${DRILL_RTO_S:-14400}" ] && echo true || echo false)" ""
note "drill done in ${total}s: $REPORT_DIR/restore-drill.md"
[ "$total" -le "${DRILL_RTO_S:-14400}" ]
