#!/usr/bin/env bash
# Off-box copy of the nightly Qdrant backup (gap F1). Runs on t3 after
# qdrant-backup.sh. If t3's disks die, the index and its C: backups go
# together; this keeps a checked copy on t8 (another box on the tailnet).
#
# Copies the newest successful backup folder (snapshots + aliases.json, the
# collection alias state) to t8, checks every snapshot's SHA-256 ON t8 against
# the one recorded at backup time, keeps OFFBOX_KEEP_DAYS days there, and
# writes offbox-status.json (read by forge_monitor.py on t8).
#
# Usage: offbox-sync.sh            (cron: 20 21 * * *, 02:50 IST)
# Env:   BACKUP_DIR (default /mnt/c/forge-backups/qdrant)
#        OFFBOX_HOST (default trijya-8@100.95.0.11), OFFBOX_KEY (default ~/.ssh/to_trijya8)
#        OFFBOX_DIR (default forge-backups/qdrant, under the remote home)
#        OFFBOX_KEEP_DAYS (default 7)
set -uo pipefail

BACKUP_DIR="${BACKUP_DIR:-/mnt/c/forge-backups/qdrant}"
HOST="${OFFBOX_HOST:-trijya-8@100.95.0.11}"
KEY="${OFFBOX_KEY:-$HOME/.ssh/to_trijya8}"
RDIR="${OFFBOX_DIR:-forge-backups/qdrant}"
KEEP="${OFFBOX_KEEP_DAYS:-7}"
OUT="$HOME/forge-ops/offbox-status.json"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=30 -i "$KEY")

write_status() { # ok stamp bytes error
  printf '{"ok":%s,"at":"%s","host":"%s","dir":"%s","stamp":"%s","bytes":%s,"error":"%s"}\n' \
    "$1" "$(date -Is)" "${HOST#*@}" "$RDIR" "$2" "${3:-0}" "$4" > "$OUT"
  "${SSH[@]}" "$HOST" "mkdir -p ~/forge-ops/from-t3 && cat > ~/forge-ops/from-t3/offbox-status.json" < "$OUT" 2>/dev/null || true
}
fail() { echo "[$(date -Is)] OFFBOX FAILED: $1" >&2; write_status false "${STAMP:-}" 0 "$1"; exit 1; }

[ -f "$BACKUP_DIR/status.json" ] || fail "no status.json in $BACKUP_DIR"
# Freeze status.json once: a manual backup during this run rewrites it, and
# the folder, the checksums and backup-status.json must all describe the same
# backup (9 Dec 2026: a 07:21 manual backup made a good copy fail its check).
FROZEN="$(mktemp)"
trap 'rm -f "$FROZEN"' EXIT
cp "$BACKUP_DIR/status.json" "$FROZEN"
read -r OK STAMP < <(python3 - "$FROZEN" <<'PY'
import json, sys
s = json.load(open(sys.argv[1]))
snaps = s.get("snapshots") or []
stamp = snaps[0]["file"].split("/")[0] if snaps else ""
print("true" if s.get("ok") and stamp else "false", stamp or "-")
PY
) || fail "status.json unreadable"
[ "$OK" = "true" ] || fail "last backup did not succeed; nothing new to copy"
[ -d "$BACKUP_DIR/$STAMP" ] || fail "backup folder $STAMP missing"

echo "[$(date -Is)] copying $STAMP to $HOST:$RDIR"
"${SSH[@]}" "$HOST" "mkdir -p '$RDIR/$STAMP'" || fail "cannot reach $HOST"
# Owner-only modes on t8 (G-S7.05 R-03/R-05): t3's /mnt/c copies show 777 in WSL and
# rsync -a would carry that over to an ext4 disk where it is real.
PERMS=(--chmod=Du=rwx,Dgo=,Fu=rw,Fgo=)
rsync -a "${PERMS[@]}" --partial --timeout=900 -e "${SSH[*]}" "$BACKUP_DIR/$STAMP/" "$HOST:$RDIR/$STAMP/" || fail "rsync failed"
rsync -a "${PERMS[@]}" --timeout=120 -e "${SSH[*]}" "$FROZEN" "$HOST:$RDIR/$STAMP/backup-status.json" || fail "status copy failed"
"${SSH[@]}" "$HOST" "chmod 700 $RDIR $RDIR/$STAMP" || fail "chmod on $HOST failed"

# Verify on t8: every snapshot's SHA-256 must equal the one recorded at backup
# (for an encrypted copy, the SHA-256 of the .age file: t8 has no key and needs none).
expect="$(python3 -c 'import json,sys
for x in json.load(open(sys.argv[1]))["snapshots"]: print((x.get("sha256Age") or x["sha256"]) + "  " + x["file"].split("/",1)[1])' "$FROZEN")"
printf '%s\n' "$expect" | "${SSH[@]}" "$HOST" "cd '$RDIR/$STAMP' && sha256sum -c --quiet -" || fail "checksum mismatch on $HOST"
bytes="$("${SSH[@]}" "$HOST" "du -sb '$RDIR/$STAMP' | cut -f1")" || bytes=0

# Keep KEEP days on t8 (never the copy just made).
"${SSH[@]}" "$HOST" "find '$RDIR' -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +$KEEP ! -name '$STAMP' -exec rm -rf {} +" || true

write_status true "$STAMP" "${bytes:-0}" ""
echo "[$(date -Is)] offbox ok: $STAMP, $bytes bytes, checksums verified on ${HOST#*@}"
