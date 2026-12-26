#!/usr/bin/env bash
# Deploy the Forge ops scripts (backups, drills, monitor) from a git commit to
# t3 and t8 (gaps F1, F8, F9). Never hand-edit them on a box.
#
# Installs scripts/ops of <git-ref> into ~/forge-ops/scripts/ops on each box,
# writes ~/forge-ops/OPS_DEPLOYED_SHA and OPS_MANIFEST.sha256 (checked by
# box_report.py on t3 and forge_monitor.py on t8), runs the monitor tests on
# t8, and adds the cron lines below once (existing lines are left alone), except
# the OWNED lines (marked = below): those replace any existing line for the same
# script, so the box runs exactly the settings in git (G-S7.05 H-02).
# Sets in ~/forge-ops/backup.env (other lines kept): BACKUP_AGE_RECIPIENT_FILE
# (encryption at rest on), BACKUP_AGE_MIN_RECIPIENTS (default 2: the t7 key and the
# owner's offline key, H-04) and, when ~/.ssh/forge_backup_decrypt exists on the box,
# RESTORE_AGE_DECRYPT (decrypt-only forced command on t7, forge-backup-decrypt.sh).
# chmod go-rwx on ~/forge-backups (R-03, R-05; no effect on /mnt/c drvfs).
# Does NOT touch the connector or the indexer (that is connector-deploy.sh).
#
#   t3: */15 box_report.py · =20:45 UTC qdrant-backup.sh (alias-aware, lock and space
#       checks) · 21:20 UTC offbox-sync.sh
#   t3 also: =hourly :47 backup-catchup.sh qdrant; t8 also: =hourly :17 backup-catchup.sh pg (R-02)
#   t8: 2-59/15 forge_monitor.py · =22:30 UTC pg-backup.sh (PG_REQUIRE_READONLY) ·
#       =22:50 UTC media-backup.sh ·
#       Sun 23:30 UTC pg-restore-drill.sh · 2nd of the month 01:00 UTC search-restore-drill.sh
#
# Run from the repo root on a machine with SSH to both boxes:
#   scripts/ops/ops-box-deploy.sh [git-ref]          (default HEAD)
# Env: T3 (default trijya-3@100.99.155.88), T3_KEY (default ~/.ssh/trijya7_embed)
#      T8 (default trijya-8@100.95.0.11),  T8_KEY (default: ssh's own default key)
#      ONLY=t3|t8 to deploy one box
#      QDRANT_BACKUP_ALIASES (default "bylaws_live nas_live"), PG_REQUIRE_READONLY
#      (default 1: the t8 nightly dump refuses a role that can write, OWN-07),
#      BACKUP_MIN_RECIPIENTS (default 2), DECRYPT_HOST (default trijya-7@100.72.225.89)
set -euo pipefail

REF="${1:-HEAD}"
SHA="$(git rev-parse --short=12 "$REF")"
T3="${T3:-trijya-3@100.99.155.88}"
T3_KEY="${T3_KEY:-$HOME/.ssh/trijya7_embed}"
T8="${T8:-trijya-8@100.95.0.11}"
ALIASES="${QDRANT_BACKUP_ALIASES:-bylaws_live nas_live}"
# The collection the live app really reads has no alias; without this line it had no backup until 25 Dec 2026.
EXTRA="${EXTRA_COLLECTIONS:-bylaws_hybrid_v1_20261215_cand}"
PG_RO="${PG_REQUIRE_READONLY:-1}"
MIN_RECIP="${BACKUP_MIN_RECIPIENTS:-2}"
DECRYPT_HOST="${DECRYPT_HOST:-trijya-7@100.72.225.89}"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=15)

install_on() { # box key-args... -- cron lines
  local box="$1"; shift
  local -a key=()
  while [ "$1" != "--" ]; do key+=("$1"); shift; done; shift
  local crons; crons="$(printf '%s\n' "$@")"
  echo "ops-box-deploy: $SHA -> $box"
  git -c core.autocrlf=false archive "$REF" scripts/ops | ssh "${SSH_OPTS[@]}" "${key[@]}" "$box" \
    "rm -rf ~/forge-ops-stage && mkdir -p ~/forge-ops-stage && tar -x -C ~/forge-ops-stage"
  ssh "${SSH_OPTS[@]}" "${key[@]}" "$box" "bash -s -- '$SHA' '$MIN_RECIP' '$DECRYPT_HOST'" <<REMOTE
set -euo pipefail
SHA="\$1"; MIN_RECIP="\$2"; DECRYPT_HOST="\$3"
S=~/forge-ops-stage/scripts/ops
cd "\$S"
for f in *.py; do python3 -c "import ast,sys; ast.parse(open(sys.argv[1]).read())" "\$f"; done
for f in *.sh; do bash -n "\$f"; done
PYTHONDONTWRITEBYTECODE=1 python3 test_forge_monitor.py > /dev/null 2>&1 || { echo "monitor tests failed"; exit 1; }
mkdir -p ~/forge-ops/scripts/ops
# scripts/ops has subfolders since #54 (lib/, nightly/, ...): copy and hash recursively.
cp -r "\$S"/. ~/forge-ops/scripts/ops/
(cd "\$S" && find . -type f -printf '%P\n' | LC_ALL=C sort | xargs -d '\n' sha256sum) > ~/forge-ops/OPS_MANIFEST.sha256
echo "\$SHA" > ~/forge-ops/OPS_DEPLOYED_SHA
# Box default for backups: encrypted at rest to the backup PUBLIC keys (backup-age.sh,
# G-S7.05). Without backup.pub (or with fewer keys than required) backups fail closed (AL-16).
ENVF=~/forge-ops/backup.env
touch "\$ENVF"; chmod 600 "\$ENVF"
set_env() { grep -v "^\$1=" "\$ENVF" > "\$ENVF.new" || true; printf '%s=%s\n' "\$1" "\$2" >> "\$ENVF.new"; mv "\$ENVF.new" "\$ENVF"; chmod 600 "\$ENVF"; }
set_env BACKUP_AGE_RECIPIENT_FILE "\$HOME/forge-backups/backup.pub"
set_env BACKUP_AGE_MIN_RECIPIENTS "\$MIN_RECIP"
if [ -f ~/.ssh/forge_backup_decrypt ]; then
  set_env RESTORE_AGE_DECRYPT "ssh -o BatchMode=yes -o ConnectTimeout=20 -o IdentitiesOnly=yes -i \$HOME/.ssh/forge_backup_decrypt \$DECRYPT_HOST decrypt"
else
  echo "WARNING: no ~/.ssh/forge_backup_decrypt: restore drills cannot decrypt (.age) until it exists"
fi
n=\$(grep -c '^age1' ~/forge-backups/backup.pub 2>/dev/null || true)
[ "\${n:-0}" -ge "\$MIN_RECIP" ] || echo "WARNING: ~/forge-backups/backup.pub holds \${n:-0} key(s), \$MIN_RECIP required: encrypted backups will refuse to run"
[ -d ~/forge-backups ] && chmod -R go-rwx ~/forge-backups
add_cron() { crontab -l 2>/dev/null | grep -qF "\$2" || { crontab -l 2>/dev/null; echo "\$1"; } | crontab -; }
own_cron() { { crontab -l 2>/dev/null | grep -vF "\$2" || true; echo "\$1"; } | crontab -; }
while IFS= read -r line; do
  [ -n "\$line" ] || continue
  owned=0
  case "\$line" in =*) owned=1; line="\${line#=}" ;; esac
  marker="\$(printf '%s' "\$line" | grep -oE '[a-z_-]+\.(sh|py)' | head -1)"
  if [ "\$owned" = 1 ]; then own_cron "\$line" "/\$marker"; else add_cron "\$line" "\$marker"; fi
done <<'CRONS'
$crons
CRONS
rm -rf ~/forge-ops-stage
echo "installed \$SHA on \$(hostname); crons: \$(crontab -l | grep -cE 'box_report|offbox-|pg-backup|pg-restore-drill|forge_monitor|qdrant-backup|media-backup')"
REMOTE
}

if [ "${ONLY:-t3}" != "t8" ]; then
  install_on "$T3" -i "$T3_KEY" -- \
    "*/15 * * * * python3 \$HOME/forge-ops/scripts/ops/box_report.py > /dev/null 2>> \$HOME/forge-ops/box-report.log" \
    "=45 20 * * * QDRANT_BACKUP_ALIASES=\"$ALIASES\" EXTRA_COLLECTIONS=\"$EXTRA\" BACKUP_LOCK_CHECK=1 BACKUP_SPACE_CHECK=1 bash \$HOME/forge-ops/scripts/ops/qdrant-backup.sh >> \$HOME/forge-ops/backup.log 2>&1" \
    "20 21 * * * bash \$HOME/forge-ops/scripts/ops/offbox-sync.sh >> \$HOME/forge-ops/offbox.log 2>&1" \
    "=47 * * * * QDRANT_BACKUP_ALIASES=\"$ALIASES\" EXTRA_COLLECTIONS=\"$EXTRA\" BACKUP_LOCK_CHECK=1 BACKUP_SPACE_CHECK=1 bash \$HOME/forge-ops/scripts/ops/backup-catchup.sh qdrant >> \$HOME/forge-ops/catchup.log 2>&1"
fi
if [ "${ONLY:-t8}" != "t3" ]; then
  install_on "$T8" ${T8_KEY:+-i "$T8_KEY"} -- \
    "2-59/15 * * * * python3 \$HOME/forge-ops/scripts/ops/forge_monitor.py >> \$HOME/forge-ops/monitor.log 2>&1" \
    "=30 22 * * * PG_REQUIRE_READONLY=$PG_RO bash \$HOME/forge-ops/scripts/ops/pg-backup.sh >> \$HOME/forge-ops/pg-backup.log 2>&1" \
    "=17 * * * * PG_REQUIRE_READONLY=$PG_RO bash \$HOME/forge-ops/scripts/ops/backup-catchup.sh pg >> \$HOME/forge-ops/catchup.log 2>&1" \
    "=50 22 * * * bash \$HOME/forge-ops/scripts/ops/media-backup.sh >> \$HOME/forge-ops/media-backup.log 2>&1" \
    "30 23 * * 0 bash \$HOME/forge-ops/scripts/ops/pg-restore-drill.sh >> \$HOME/forge-ops/pg-drill.log 2>&1" \
    "0 1 2 * * bash \$HOME/forge-ops/scripts/ops/search-restore-drill.sh >> \$HOME/forge-ops/restore-drill.log 2>&1"
fi
echo "ops-box-deploy: done ($SHA)"
