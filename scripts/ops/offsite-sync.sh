#!/usr/bin/env bash
# Off-site copy to Cloudflare R2 (plan ST7.05.02; gap F1, TB7; T7-S4, T7-X4). Runs on t8.
#
# Takes the newest database dump folder (pg-backup.sh, ~/forge-backups/pg/<stamp>/)
# and the newest off-box Qdrant folder (offbox-sync.sh, ~/forge-backups/qdrant/<stamp>/),
# encrypts every file with age to the owner's recipient key, checks the age
# header, and uploads ONLY .age files to R2 under
#   daily/<stamp>/...     every night
#   weekly/<stamp>/...    on Sundays (UTC)
#   monthly/<stamp>/...   on the 1st (UTC)
# Retention is done by R2 lifecycle rules on those prefixes (daily 7 d, weekly
# 28 d, monthly 90 d = 7 daily + 4 weekly + 3 monthly), so the box key can be
# write-only for one bucket and never needs list or delete (SUB c).
# A manifest (names, sizes, plaintext and ciphertext SHA-256) is uploaded too,
# also encrypted. Writes ~/forge-ops/offsite-status.json for the monitor (AL-16:
# off-site older than 50 h). R2 down -> status ok:false; local and t8 copies stay.
#
# Settings: ~/forge-ops/r2.env (mode 600; values never printed):
#   R2_ENDPOINT (https://<account>.r2.cloudflarestorage.com), R2_BUCKET,
#   R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (write-only token for this bucket),
#   AGE_RECIPIENT (age1..., the owner's backup key; the identity is NOT on t8)
#
# Usage: offsite-sync.sh             (cron: 0 23 * * *, after pg-backup and offbox-sync)
#        offsite-sync.sh --prefixes YYYY-MM-DD   print the prefixes for a date (test)
# Test hooks: OFFSITE_CURL, OFFSITE_AGE (replace the binaries).
set -uo pipefail

prefixes_for() { # YYYY-MM-DD -> "daily [weekly] [monthly]"
  local d="$1" out="daily"
  [ "$(date -u -d "$d" +%u)" = 7 ] && out="$out weekly"
  [ "$(date -u -d "$d" +%d)" = 01 ] && out="$out monthly"
  echo "$out"
}
if [ "${1:-}" = "--prefixes" ]; then prefixes_for "$2"; exit 0; fi

OPS="${FORGE_OPS_DIR:-$HOME/forge-ops}"
ENV_FILE="${R2_ENV_FILE:-$OPS/r2.env}"
PG_ROOT="${PG_BACKUP_DIR:-$HOME/forge-backups/pg}"
Q_ROOT="${OFFBOX_ROOT:-$HOME/forge-backups/qdrant}"
OUT="$OPS/offsite-status.json"
CURL="${OFFSITE_CURL:-curl}"
AGE="${OFFSITE_AGE:-age}"
TODAY="$(date -u +%F)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/offsite-XXXXXX")"
chmod 700 "$WORK"
trap 'rm -rf "$WORK"' EXIT

prev_success() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("lastSuccess") or "")' "$OUT" 2>/dev/null || echo ""; }
fail() {
  mkdir -p "$OPS"
  printf '{"ok":false,"at":"%s","error":"%s","lastSuccess":"%s"}\n' "$(date -Is)" "$1" "$(prev_success)" > "$OUT"
  echo "[$(date -Is)] OFFSITE FAILED: $1" >&2
  exit 1
}

[ -f "$ENV_FILE" ] || fail "no $ENV_FILE"
[ "$(stat -c %a "$ENV_FILE")" = "600" ] || fail "$ENV_FILE must be mode 600"
val() { sed -n "s/^$1=//p" "$ENV_FILE" | tr -d '\r"' | head -1; }
R2_ENDPOINT="$(val R2_ENDPOINT)"; R2_BUCKET="$(val R2_BUCKET)"; RECIPIENT="$(val AGE_RECIPIENT)"
[ -n "$R2_ENDPOINT" ] && [ -n "$R2_BUCKET" ] && [ -n "$(val R2_ACCESS_KEY_ID)" ] && [ -n "$(val R2_SECRET_ACCESS_KEY)" ] || fail "R2 settings incomplete in $ENV_FILE"
case "$RECIPIENT" in age1*) ;; *) fail "AGE_RECIPIENT missing or not an age public key" ;; esac

newest() { find "$1" -mindepth 1 -maxdepth 1 -type d -name '20*' 2>/dev/null | sort | tail -1; }
PG_DIR="$(newest "$PG_ROOT")"
Q_DIR="$(newest "$Q_ROOT")"
[ -n "$PG_DIR" ] || [ -n "$Q_DIR" ] || fail "no local backup folders to copy"

put() { # local-file key ; credentials go to curl on stdin, never argv
  printf 'user = "%s:%s"\n' "$(val R2_ACCESS_KEY_ID)" "$(val R2_SECRET_ACCESS_KEY)" | \
    "$CURL" -sS --fail --max-time 1800 -K - --aws-sigv4 "aws:amz:auto:s3" -T "$1" "$R2_ENDPOINT/$R2_BUCKET/$2" > /dev/null
}

manifest="$WORK/manifest.tsv"
: > "$manifest"
upload_dir() { # dir kind
  local dir="$1" kind="$2" stamp f enc
  stamp="$(basename "$dir")"
  for f in "$dir"/*; do
    [ -f "$f" ] || continue
    enc="$WORK/$(basename "$f").age"
    "$AGE" -r "$RECIPIENT" -o "$enc" "$f" || fail "age encryption failed for $kind/$(basename "$f")"
    [ "$(head -c 21 "$enc")" = "age-encryption.org/v1" ] || fail "refusing to upload $(basename "$enc"): not age-encrypted"
    for p in $PREFIXES; do
      put "$enc" "$p/$kind/$stamp/$(basename "$enc")" || fail "upload failed: $p/$kind/$stamp/$(basename "$enc") (R2 unreachable? local copies kept)"
    done
    printf '%s\t%s\t%s\t%s\t%s\n' "$kind/$stamp/$(basename "$f")" "$(stat -c %s "$f")" "$(sha256sum "$f" | cut -d' ' -f1)" \
      "$(stat -c %s "$enc")" "$(sha256sum "$enc" | cut -d' ' -f1)" >> "$manifest"
    rm -f "$enc"
  done
}

PREFIXES="$(prefixes_for "$TODAY")"
[ -n "$PG_DIR" ] && upload_dir "$PG_DIR" pg
[ -n "$Q_DIR" ] && upload_dir "$Q_DIR" qdrant
"$AGE" -r "$RECIPIENT" -o "$WORK/manifest.tsv.age" "$manifest" || fail "manifest encryption failed"
for p in $PREFIXES; do put "$WORK/manifest.tsv.age" "$p/manifest-$TODAY.tsv.age" || fail "manifest upload failed"; done

files="$(wc -l < "$manifest" | tr -d ' ')"
bytes="$(awk -F'\t' '{s+=$4} END {print s+0}' "$manifest")"
printf '{"ok":true,"at":"%s","lastSuccess":"%s","prefixes":"%s","pg":"%s","qdrant":"%s","files":%s,"bytes":%s}\n' \
  "$(date -Is)" "$(date -Is)" "$PREFIXES" "$(basename "${PG_DIR:-none}")" "$(basename "${Q_DIR:-none}")" "$files" "$bytes" > "$OUT"
echo "[$(date -Is)] offsite ok: $files files, $bytes bytes encrypted, prefixes: $PREFIXES"
