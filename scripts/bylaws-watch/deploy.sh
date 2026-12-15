#!/usr/bin/env bash
# Deploy the bylaws source watcher from a git commit. Never hand-edit it on a box.
#
#   t3 (TRIJYA-3): check (daily 01:30 UTC = 07:00 IST) and promote (every 2 h).
#       Release: ~/forge-watch/releases/<sha> (scripts/bylaws-watch + a copy of
#       services/ingest/forge_ingest for `extract`; the live ~/forge-ingest is
#       not touched), ~/forge-watch/current -> it, WATCH_DEPLOYED_SHA.
#   t8 (TRIJYA-8): monitor (hourly at :40), Telegram via ~/.config/robin-alerts
#       (the Forge monitor's channel), reads the status t3 ships to
#       ~/forge-ops/from-t3/bylaws-watch.json and Forge's source-check table.
#
# The watcher's own tests run on each box before `current` switches.
# Cron lines are added once (existing lines are left alone).
#
#   scripts/bylaws-watch/deploy.sh [git-ref]     (default HEAD; run from the repo root)
# Env: T3 (default trijya-3), T8 (default trijya-8): ssh hosts. ONLY=t3|t8.
set -euo pipefail

REF="${1:-HEAD}"
SHA="$(git rev-parse --short=12 "$REF")"
T3="${T3:-trijya-3}"
T8="${T8:-trijya-8}"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20)

install_on() { # host env-lines cron-lines
  local host="$1" envlines="$2" crons="$3"
  echo "bylaws-watch deploy: $SHA -> $host"
  git -c core.autocrlf=false archive "$REF" scripts/bylaws-watch services/ingest/forge_ingest     | "${SSH[@]}" "$host" "rm -rf ~/forge-watch-stage && mkdir -p ~/forge-watch-stage && tar -x -C ~/forge-watch-stage"
  "${SSH[@]}" "$host" "bash -s -- '$SHA'" <<'REMOTE'
set -euo pipefail
SHA="$1"
d="$HOME/forge-watch/releases/$SHA"
mkdir -p "$HOME/forge-watch/releases"
rm -rf "$d" && mv "$HOME/forge-watch-stage" "$d"
chmod +x "$d/scripts/bylaws-watch/run.sh" "$d/scripts/bylaws-watch/deploy.sh"
if ! (cd "$d/scripts/bylaws-watch" && python3 test_watcher.py > "$d/tests.log" 2>&1); then
  echo "  TESTS FAILED on this box; current not switched"; tail -20 "$d/tests.log"; exit 1
fi
ln -sfn "$d" "$HOME/forge-watch/current"
echo "$SHA" > "$HOME/forge-watch/WATCH_DEPLOYED_SHA"
ls -1dt "$HOME"/forge-watch/releases/*/ | tail -n +6 | xargs -r rm -rf
echo "  tests passed; current -> $SHA"
REMOTE
  printf '%s\n' "$envlines" | "${SSH[@]}" "$host" 'f=$HOME/forge-watch/watch.env; if [ ! -f "$f" ]; then umask 077; cat > "$f"; echo "  wrote $f"; else cat > /dev/null; fi'
  local cur; cur="$("${SSH[@]}" "$host" 'crontab -l 2>/dev/null || true')"
  local add=""
  while IFS= read -r l; do
    [ -n "$l" ] && ! grep -qF -- "$l" <<<"$cur" && add+="$l"$'\n'
  done <<<"$crons"
  if [ -n "$add" ]; then
    printf '%s\n%s' "$cur" "$add" | "${SSH[@]}" "$host" 'crontab -'
    echo "  cron lines added"
  fi
  echo "  ok: $host runs $SHA"
}

if [ "${ONLY:-t3}" = t3 ] || [ -z "${ONLY:-}" ]; then
  install_on "$T3" \
"FORGE_WATCH_INGEST_PY=\$HOME/forge-ingest/.venv/bin/python
FORGE_WATCH_APP_ENV=\$HOME/forge-watch/app.env
FORGE_WATCH_SHIP_HOST=trijya-8@100.95.0.11
FORGE_WATCH_SHIP_KEY=\$HOME/.ssh/to_trijya8" \
"30 1 * * * \$HOME/forge-watch/current/scripts/bylaws-watch/run.sh check >> \$HOME/forge-watch/watch.log 2>&1
15 */2 * * * \$HOME/forge-watch/current/scripts/bylaws-watch/run.sh promote >> \$HOME/forge-watch/promote.log 2>&1"
fi
if [ "${ONLY:-t8}" = t8 ] || [ -z "${ONLY:-}" ]; then
  install_on "$T8" \
"FORGE_WATCH_APP_ENV=\$HOME/forge-ops/monitor.env
FORGE_WATCH_STATUS_IN=\$HOME/forge-ops/from-t3/bylaws-watch.json" \
"40 * * * * \$HOME/forge-watch/current/scripts/bylaws-watch/run.sh monitor >> \$HOME/forge-watch/monitor.log 2>&1"
fi
