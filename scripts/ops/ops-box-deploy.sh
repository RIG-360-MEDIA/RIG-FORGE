#!/usr/bin/env bash
# Deploy the Forge ops scripts (backups, drills, monitor) from a git commit to
# t3 and t8 (gaps F1, F8, F9). Never hand-edit them on a box.
#
# Installs scripts/ops of <git-ref> into ~/forge-ops/scripts/ops on each box,
# writes ~/forge-ops/OPS_DEPLOYED_SHA and OPS_MANIFEST.sha256 (checked by
# box_report.py on t3 and forge_monitor.py on t8), runs the monitor tests on
# t8, and adds the cron lines below once (existing lines are left alone).
# Writes ~/forge-ops/backup.env (encryption at rest on) when absent.
# Does NOT touch the connector or the indexer (that is connector-deploy.sh).
#
#   t3: */15 box_report.py · 21:20 UTC offbox-sync.sh · 15th 21:30 UTC offbox-restore-drill.sh
#   t8: 2-59/15 forge_monitor.py · 22:30 UTC pg-backup.sh · Sun 23:30 UTC pg-restore-drill.sh
#
# Run from the repo root on a machine with SSH to both boxes:
#   scripts/ops/ops-box-deploy.sh [git-ref]          (default HEAD)
# Env: T3 (default trijya-3@100.99.155.88), T3_KEY (default ~/.ssh/trijya7_embed)
#      T8 (default trijya-8@100.95.0.11),  T8_KEY (default: ssh's own default key)
#      ONLY=t3|t8 to deploy one box
set -euo pipefail

REF="${1:-HEAD}"
SHA="$(git rev-parse --short=12 "$REF")"
T3="${T3:-trijya-3@100.99.155.88}"
T3_KEY="${T3_KEY:-$HOME/.ssh/trijya7_embed}"
T8="${T8:-trijya-8@100.95.0.11}"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=15)

install_on() { # box key-args... -- cron lines
  local box="$1"; shift
  local -a key=()
  while [ "$1" != "--" ]; do key+=("$1"); shift; done; shift
  local crons; crons="$(printf '%s\n' "$@")"
  echo "ops-box-deploy: $SHA -> $box"
  git -c core.autocrlf=false archive "$REF" scripts/ops | ssh "${SSH_OPTS[@]}" "${key[@]}" "$box" \
    "rm -rf ~/forge-ops-stage && mkdir -p ~/forge-ops-stage && tar -x -C ~/forge-ops-stage"
  ssh "${SSH_OPTS[@]}" "${key[@]}" "$box" "bash -s -- '$SHA'" <<REMOTE
set -euo pipefail
SHA="\$1"
S=~/forge-ops-stage/scripts/ops
cd "\$S"
for f in *.py; do python3 -c "import ast,sys; ast.parse(open(sys.argv[1]).read())" "\$f"; done
for f in *.sh; do bash -n "\$f"; done
PYTHONDONTWRITEBYTECODE=1 python3 test_forge_monitor.py > /dev/null 2>&1 || { echo "monitor tests failed"; exit 1; }
mkdir -p ~/forge-ops/scripts/ops
cp "\$S"/* ~/forge-ops/scripts/ops/
(cd "\$S" && sha256sum *) > ~/forge-ops/OPS_MANIFEST.sha256
echo "\$SHA" > ~/forge-ops/OPS_DEPLOYED_SHA
# Box default for backups: encrypted at rest to the backup PUBLIC key (backup-age.sh,
# G-S7.05). Kept if it already exists. Without backup.pub the backups fail closed (AL-16).
[ -f ~/forge-ops/backup.env ] || printf 'BACKUP_AGE_RECIPIENT_FILE=%s\n' "\$HOME/forge-backups/backup.pub" > ~/forge-ops/backup.env
[ -f ~/forge-backups/backup.pub ] || echo "WARNING: ~/forge-backups/backup.pub missing: encrypted backups will refuse to run"
add_cron() { crontab -l 2>/dev/null | grep -qF "\$2" || { crontab -l 2>/dev/null; echo "\$1"; } | crontab -; }
while IFS= read -r line; do
  [ -n "\$line" ] || continue
  marker="\$(printf '%s' "\$line" | grep -oE '[a-z_-]+\.(sh|py)' | head -1)"
  add_cron "\$line" "\$marker"
done <<'CRONS'
$crons
CRONS
rm -rf ~/forge-ops-stage
echo "installed \$SHA on \$(hostname); crons: \$(crontab -l | grep -cE 'box_report|offbox-|pg-backup|pg-restore-drill|forge_monitor')"
REMOTE
}

if [ "${ONLY:-t3}" != "t8" ]; then
  install_on "$T3" -i "$T3_KEY" -- \
    "*/15 * * * * python3 \$HOME/forge-ops/scripts/ops/box_report.py > /dev/null 2>> \$HOME/forge-ops/box-report.log" \
    "20 21 * * * bash \$HOME/forge-ops/scripts/ops/offbox-sync.sh >> \$HOME/forge-ops/offbox.log 2>&1" \
    "30 21 15 * * bash \$HOME/forge-ops/scripts/ops/offbox-restore-drill.sh trijya_bylaws_e5 >> \$HOME/forge-ops/offbox-drill.log 2>&1"
fi
if [ "${ONLY:-t8}" != "t3" ]; then
  install_on "$T8" ${T8_KEY:+-i "$T8_KEY"} -- \
    "2-59/15 * * * * python3 \$HOME/forge-ops/scripts/ops/forge_monitor.py >> \$HOME/forge-ops/monitor.log 2>&1" \
    "30 22 * * * bash \$HOME/forge-ops/scripts/ops/pg-backup.sh >> \$HOME/forge-ops/pg-backup.log 2>&1" \
    "30 23 * * 0 bash \$HOME/forge-ops/scripts/ops/pg-restore-drill.sh >> \$HOME/forge-ops/pg-drill.log 2>&1"
fi
echo "ops-box-deploy: done ($SHA)"
