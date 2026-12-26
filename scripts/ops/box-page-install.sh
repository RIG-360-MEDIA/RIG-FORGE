#!/usr/bin/env bash
# Puts box_page.py of a git commit on t7 and starts its page. Run from the repo root:
#   scripts/ops/box-page-install.sh [git-ref]
set -euo pipefail
REF="${1:-HEAD}"; T7="${T7:-trijya-7-embed}"
git -c core.autocrlf=false archive "$REF" scripts/ops/box_page.py scripts/ops/boxes.json scripts/ops/forge-box-page.service \
  | ssh -o BatchMode=yes "$T7" 'set -e; mkdir -p ~/forge-ops ~/.config/systemd/user; tar -x -C ~/forge-ops
      cp ~/forge-ops/scripts/ops/forge-box-page.service ~/.config/systemd/user/
      export XDG_RUNTIME_DIR=/run/user/$(id -u); systemctl --user daemon-reload; systemctl --user enable -q forge-box-page; systemctl --user restart forge-box-page; sleep 2
      systemctl --user is-active forge-box-page; curl -sf http://100.72.225.89:55490/box.json; echo'
