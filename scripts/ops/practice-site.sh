#!/usr/bin/env bash
# The practice site: a running copy of RIG Forge with made-up data, to click through a branch
# before it is merged. Runbook: docs/runbooks/practice-site.md.
#
#   bash scripts/ops/practice-site.sh deploy <git-ref> | status | stop      (run on the laptop)
#
# Everything on the box lives in ~/forge-practice, plus two user units, forge-practice.service
# (front door and database) and forge-practice-app@<release>.service. It builds and seeds the app
# the way the CI job "practice" does. A new release is checked beside the old one and takes over
# only when health and a sign-in pass.
set -euo pipefail

BOX="${PRACTICE_BOX:-trijya-8}"
ROOT="${PRACTICE_ROOT:-$HOME/forge-practice}"
REPO_URL="https://github.com/RIG-360-MEDIA/RIG-FORGE.git"
SCHEMA=dev_perm
KEEP=2
SIGN_IN_AS="admin@rig360.suite.test" # tests/suite/support/fixtures.ts
NEEDS_COMMIT=42                      # the box does not have the commit: the laptop sends it

say() { echo "practice-site: $*"; }
die() { echo "practice-site: $*" >&2; exit 1; }

# ── What it refuses ──────────────────────────────────────────────────────────
check_ref() {
  [[ "${1:-}" =~ ^[A-Za-z0-9_][A-Za-z0-9._/~^@{}-]*$ ]] || die "refusing git ref \"${1:-}\""
}

# Only the practice database: through the socket in our own folder. Anything else, including
# another Postgres on this machine's network ports, is refused.
check_db_url() { # <url> <socket folder>
  local want="^postgresql://[A-Za-z0-9_-]+@localhost/forge_[a-z0-9_]+[?]host=([^&]+)&schema=$SCHEMA(&connection_limit=[0-9]+)?\$"
  [[ "$1" =~ $want ]] && [ "${BASH_REMATCH[1]}" = "$2" ]
}

env_value() { sed -n "s/^$2='\(.*\)'\$/\1/p" "$1"; }

check_env_file() { # <env file> <socket folder>
  local file="$1" key
  [ -f "$file" ] || die "refusing to start: no env file $file"
  [ "$(stat -c %a "$file")" = 600 ] || die "refusing to start: $file must be mode 600"
  for key in DATABASE_URL DIRECT_URL; do
    [ "$(grep -cE "^[[:space:]]*(export[[:space:]]+)?$key[[:space:]]*=" "$file")" = 1 ] || die "refusing to start: $key must be set exactly once"
    check_db_url "$(env_value "$file" "$key")" "$2" || die "refusing to start: $key does not point at the practice database"
  done
  if grep -qE "^[[:space:]]*(export[[:space:]]+)?((GROQ|GEMINI|CEREBRAS)_API_KEYS|(OPENAI|ANTHROPIC|HF|RESEND)_API_KEY|LOCAL_LLM_|R2_|SMTP_|WA_BRIDGE_|QDRANT_|TRIJYA_NAS_|SUPABASE_|NEXT_PUBLIC_SUPABASE_|GITHUB_TOKEN|VAPID_PRIVATE_KEY|GOOGLE_)" "$file"; then
    die "refusing to start: the env file holds a key for an outside service"
  fi
  [ "$(env_value "$file" NEXT_PUBLIC_PRACTICE_SITE)" = 1 ] || die "refusing to start: NEXT_PUBLIC_PRACTICE_SITE is not 1"
}

check_code() { # <code folder of a release>
  local f
  for f in .env .env.local .env.production .env.production.local; do
    [ ! -e "$1/$f" ] || die "refusing: the branch carries $f; the practice site takes its settings from nowhere else"
  done
  # An older copy of this script would start a server on every address instead of only building.
  grep -q -- "build-only" "$1/tests/suite/scripts/sandbox-server.mjs" 2> /dev/null || die "refusing: this ref is too old (no tests/suite/scripts/sandbox-server.mjs --build-only)"
}

# A branch from before the banner existed gets it added, so no practice page is ever unmarked.
add_banner() { # <code folder> <banner component>
  local layout="$1/app/layout.tsx"
  grep -q "<PracticeBanner" "$layout" && return 0
  [ "$(grep -c '{children}' "$layout")" = 1 ] || die "refusing: cannot place the practice banner in app/layout.tsx"
  cp "$2" "$1/components/shared/PracticeBanner.tsx"
  sed -i -e 's#{children}#<PracticeBanner />{children}#' -e "0,/^import /s##import PracticeBanner from '@/components/shared/PracticeBanner'\nimport #" "$layout"
  say "this ref has no practice banner of its own; added it to the practice copy"
}

# ── On the box ───────────────────────────────────────────────────────────────
box_setup() {
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  SOCK="$ROOT/pg/sock"
  TOOL="$ROOT/tool"
  UNITS="$HOME/.config/systemd/user"
  PGBIN="$(ls -d /usr/lib/postgresql/16/bin 2> /dev/null || ls -d /usr/lib/postgresql/*/bin 2> /dev/null | sort -V | tail -1)"
  [ -x "$PGBIN/initdb" ] || die "no Postgres programs on this box; stopping (nothing is installed by this script)"
  NODE="$(readlink -f "$(command -v node || echo "$HOME/.local/bin/node")")"
  [ -x "$NODE" ] || die "no node on this box"
  NODE_DIR="$(dirname "$NODE")"
}

unit_active() { systemctl --user is-active --quiet "$1"; }
current_release() { cut -d' ' -f1 "$ROOT/current" 2> /dev/null || true; }
listening() { ss -ltnH | awk '{print $4}' | grep -qE ":$1\$"; }

free_port() { # [port to skip]
  local p
  for p in $(seq 3400 3499); do
    [ "$p" = "${1:-}" ] && continue
    listening "$p" || { echo "$p"; return 0; }
  done
  die "no free port in 3400-3499"
}

# Runs a command with a clean environment and its own memory and CPU limit.
limited() { # <name> <command...>
  local name="$1"; shift
  systemd-run --user --scope --quiet --collect --unit="forge-practice-$name" -p MemoryMax=2G -p CPUWeight=20 -- \
    env -i HOME="$ROOT/home" PATH="$NODE_DIR:/usr/bin:/bin" PRACTICE_ROOT="$ROOT" NEXT_TELEMETRY_DISABLED=1 "$@"
}

write_units() {
  mkdir -p "$UNITS"
  cat > "$ROOT/forge-practice.service" << UNIT
[Unit]
Description=RIG Forge practice site: front door and its database
[Service]
ExecStart=/usr/bin/env -i HOME=$ROOT/home PATH=$NODE_DIR:/usr/bin:/bin XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR PGBIN=$PGBIN $NODE $TOOL/scripts/ops/practice-door.mjs $ROOT $ADDRESS $PORT
Restart=always
RestartSec=10
KillMode=mixed
MemoryMax=768M
CPUWeight=20
[Install]
WantedBy=default.target
UNIT
  cat > "$ROOT/forge-practice-app@.service" << UNIT
[Unit]
Description=RIG Forge practice site: release %i
After=forge-practice.service
[Service]
ExecStart=/usr/bin/env -i HOME=$ROOT/home PATH=$NODE_DIR:/usr/bin:/bin /bin/bash $ROOT/releases/%i/run.sh
Restart=on-failure
RestartSec=5
RestartPreventExitStatus=78
MemoryMax=1G
CPUWeight=20
UNIT
  local changed=0 u
  for u in forge-practice.service forge-practice-app@.service; do
    cmp -s "$ROOT/$u" "$UNITS/$u" || { cp "$ROOT/$u" "$UNITS/$u"; changed=1; }
  done
  # The door restarts (and the database with it, for a few seconds) only when it really changed.
  local stamp; stamp="$(cat "$TOOL/scripts/ops/practice-door.mjs" "$ROOT/forge-practice.service" | sha256sum | cut -d' ' -f1)"
  [ "$changed" = 0 ] || systemctl --user daemon-reload
  systemctl --user enable --quiet forge-practice.service
  if [ "$stamp" != "$(cat "$ROOT/door.stamp" 2> /dev/null)" ] && unit_active forge-practice.service; then
    systemctl --user restart forge-practice.service
  else
    systemctl --user start forge-practice.service
  fi
  echo "$stamp" > "$ROOT/door.stamp"
}

wait_for() { # <seconds> <command...>
  local until=$((SECONDS + $1)); shift
  while [ "$SECONDS" -lt "$until" ]; do "$@" > /dev/null 2>&1 && return 0; sleep 2; done
  return 1
}

healthy() { curl -sf --max-time 10 "$1/api/health"; }

sign_in() { # <base url>; the password goes through stdin, never onto a command line
  local code
  code="$(printf '{"email":"%s","password":"%s"}' "$SIGN_IN_AS" "$(cat "$ROOT/password")" \
    | curl -s -o /dev/null -w '%{http_code}' --max-time 60 -H 'content-type: application/json' -d @- "$1/api/auth/login")"
  [ "$code" = 200 ] || { say "sign-in as $SIGN_IN_AS at $1 gave HTTP $code"; return 1; }
}

write_env() { # <release folder> <database> <app port>
  local url="postgresql://$(id -un)@localhost/$2?host=$SOCK&schema=$SCHEMA"
  cat > "$1/env" << ENV
DATABASE_URL='$url'
DIRECT_URL='$url'
JWT_SECRET='$(openssl rand -hex 32)'
FIELD_ENCRYPTION_KEY='$(openssl rand -hex 32)'
CRON_SECRET='$(openssl rand -hex 24)'
RIGFORGE_WA_SECRET='$(openssl rand -hex 24)'
ISSUE_NOTIFY_EMAIL='nobody@example.invalid'
NAS_ORG_ID='trijya'
NEXT_PUBLIC_APP_URL='http://$ADDRESS:$PORT'
NEXT_PUBLIC_PRACTICE_SITE='1'
NEXT_TELEMETRY_DISABLED='1'
NEXT_DIST_DIR='.next-suite'
NODE_ENV='production'
ENV
  chmod 600 "$1/env"
  echo "$3" > "$1/app.port"
  cat > "$1/run.sh" << RUN
#!/usr/bin/env bash
set -euo pipefail
cd "\$(dirname "\$0")"
PRACTICE_ROOT=$ROOT bash $TOOL/scripts/ops/practice-site.sh box check-env "\$PWD/env" || exit 78
set -a; . ./env; set +a
cd code
exec node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "\$(cat ../app.port)"
RUN
}

# Runs inside the limited scope, in the release folder: the steps of the CI job "practice".
box_build() { # <release folder> <port>
  cd "$1/code"
  check_env_file "$1/env" "$ROOT/pg/sock"
  set -a; . "$1/env"; set +a
  unset NODE_ENV # or the build tools would not be installed
  export NODE_OPTIONS=--max-old-space-size=1536
  "$ROOT/tools/node_modules/.bin/pnpm" install --frozen-lockfile --store-dir "$ROOT/pnpm-store"
  node_modules/.bin/prisma db push --skip-generate --accept-data-loss
  node scripts/ops/apply-manual-sql.mjs --url-env DATABASE_URL --schema "$SCHEMA" --include-data-changes
  local build=(node tests/suite/scripts/sandbox-server.mjs --env "$1/env" --no-ai --port "$2" --build-only)
  # Once more when it fails: the build fetches its fonts from the internet, and that sometimes breaks off.
  "${build[@]}" || "${build[@]}" --rebuild
}

# The two made-up companies of the test suite, then this box's own password for every one of their users.
box_seed() { # <release folder> <app port>
  cd "$1/code"
  cat > tests/suite/practice-seed.ts << 'TS'
import bcrypt from 'bcryptjs'
import { closeDb, db } from './support/db'
import seed from './support/global-setup'

async function main() {
  await seed()
  const password = process.env.PRACTICE_PASSWORD as string
  const users = db().user
  await users.updateMany({ where: { email: { endsWith: '.suite.test' } }, data: { passwordHash: await bcrypt.hash(password, 10) } })
  await users.updateMany({ where: { email: { endsWith: '.suite.test' }, tempPassword: { not: null } }, data: { tempPassword: password } })
  await closeDb()
}
main().catch((e) => { console.error(e); process.exit(1) })
TS
  PRACTICE_PASSWORD="$(cat "$ROOT/password")" FORGE_ENV_FILE="$1/env" FORGE_BASE_URL="http://127.0.0.1:$2" \
    node_modules/.bin/tsx tests/suite/practice-seed.ts
  rm tests/suite/practice-seed.ts
}

remove_release() { # <release>; only ever a folder of ours under releases/
  [[ "$1" =~ ^[0-9]{14}_[0-9a-f]{8}$ ]] || die "refusing to remove \"$1\""
  systemctl --user stop "forge-practice-app@$1.service" 2> /dev/null || true
  systemctl --user reset-failed "forge-practice-app@$1.service" 2> /dev/null || true
  "$PGBIN/dropdb" -h "$SOCK" --if-exists --force "forge_$1" || say "could not drop the database of $1"
  rm -rf -- "${ROOT:?}/releases/$1"
}

deploy_failed() {
  local status=$?
  [ "$status" = 0 ] && return
  set +e
  say "DEPLOY FAILED. Last lines of $LOG:"
  tail -25 "$LOG"
  journalctl --user -u "forge-practice-app@$ID.service" -n 15 --no-pager 2> /dev/null
  if [ "$(current_release)" = "$ID" ]; then
    if [ -n "$PREVIOUS" ]; then echo "$PREVIOUS" > "$ROOT/current"; else rm -f "$ROOT/current"; fi
  fi
  remove_release "$ID"
  if [ -n "$PREVIOUS" ]; then say "the old release ${PREVIOUS%% *} keeps serving"; else say "nothing is being served"; fi
}

box_deploy() { # <commit> <ref name>
  local sha="$1" ref="$2" release app_port base old
  umask 077
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "refusing commit \"$sha\""
  box_setup
  ADDRESS="$(tailscale ip -4 | head -1)"
  [[ "$ADDRESS" == 100.* ]] || die "no private-network address found on this box"
  mkdir -p "$ROOT"/{releases,logs,home,tools,pg/sock}
  exec 9> "$ROOT/lock"
  flock -n 9 || die "another deploy is running"

  [ -d "$ROOT/repo.git" ] || git clone -q --mirror "$REPO_URL" "$ROOT/repo.git"
  git -C "$ROOT/repo.git" fetch -q --prune origin
  if [ -f "$ROOT/incoming.bundle" ]; then
    git -C "$ROOT/repo.git" fetch -q "$ROOT/incoming.bundle" refs/practice/incoming
    rm -f "$ROOT/incoming.bundle"
  fi
  git -C "$ROOT/repo.git" cat-file -e "$sha^{commit}" 2> /dev/null || exit "$NEEDS_COMMIT"

  [ -s "$ROOT/password" ] || openssl rand -base64 18 > "$ROOT/password"
  PORT="$(cat "$ROOT/port" 2> /dev/null || true)"
  if [ -z "$PORT" ] || { listening "$PORT" && ! unit_active forge-practice.service; }; then
    PORT="$(free_port)"
    echo "$PORT" > "$ROOT/port"
  fi
  [ -f "$ROOT/pg/data/PG_VERSION" ] || "$PGBIN/initdb" -D "$ROOT/pg/data" -E UTF8 --locale=C.UTF-8 --auth-local=peer --auth-host=reject > "$ROOT/logs/initdb.log"

  ID="$(date -u +%Y%m%d%H%M%S)_${sha:0:8}"
  PREVIOUS="$(cat "$ROOT/current" 2> /dev/null || true)"
  LOG="$ROOT/logs/$ID.log"
  release="$ROOT/releases/$ID"
  : > "$LOG"
  trap deploy_failed EXIT

  say "release $ID ($ref)"
  mkdir -p "$release"
  git clone -q --no-checkout "$ROOT/repo.git" "$release/code"
  git -C "$release/code" checkout -q --detach "$sha"
  check_code "$release/code"
  add_banner "$release/code" "$TOOL/components/shared/PracticeBanner.tsx"
  app_port="$(free_port "$PORT")"
  write_env "$release" "forge_$ID" "$app_port"
  printf 'ref=%s\ncommit=%s\n' "$ref" "$sha" > "$release/meta"

  write_units
  wait_for 60 "$PGBIN/pg_isready" -h "$SOCK" -d postgres || die "the practice database did not start (journalctl --user -u forge-practice)"
  "$PGBIN/createdb" -h "$SOCK" "forge_$ID"
  [ -x "$ROOT/tools/node_modules/.bin/pnpm" ] || limited "pnpm-$ID" npm install --silent --prefix "$ROOT/tools" pnpm@9 >> "$LOG" 2>&1

  say "installing and building (log: $LOG)"
  limited "build-$ID" bash "$TOOL/scripts/ops/practice-site.sh" box build "$release" "$PORT" >> "$LOG" 2>&1

  base="http://127.0.0.1:$app_port"
  systemctl --user start "forge-practice-app@$ID.service"
  wait_for 120 healthy "$base" || die "the new release does not answer /api/health"
  say "new release healthy beside the old one; seeding"
  limited "seed-$ID" bash "$TOOL/scripts/ops/practice-site.sh" box seed "$release" "$app_port" >> "$LOG" 2>&1
  sign_in "$base" || die "the made-up user cannot sign in to the new release"

  echo "$ID $app_port" > "$ROOT/current.new"
  mv "$ROOT/current.new" "$ROOT/current"
  base="http://$ADDRESS:$PORT"
  wait_for 30 healthy "$base" || die "the front door does not reach the new release"
  sign_in "$base" || die "sign-in through the front door failed"
  curl -s --max-time 60 "$base/login" | grep -q "PRACTICE SITE - made-up data" || die "the practice banner is missing"
  trap - EXIT
  date -u +%FT%TZ > "$release/ready"

  for old in "$ROOT"/releases/*/; do
    old="$(basename "$old")"
    [ "$old" = "$ID" ] || systemctl --user stop "forge-practice-app@$old.service" 2> /dev/null || true
  done
  # Keep this release and the one before it; a folder without "ready" is a deploy that was cut off.
  for old in $(cd "$ROOT/releases" && ls -1 | sort -r | while read -r r; do [ "$r" = "$ID" ] || [ ! -f "$r/ready" ] || echo "$r"; done | tail -n +"$KEEP") \
             $(cd "$ROOT/releases" && ls -1 | while read -r r; do [ -f "$r/ready" ] || echo "$r"; done); do
    remove_release "$old"
    say "removed old release $old"
  done
  (cd "$ROOT/logs" && ls -1t ./*.log | tail -n +11 | xargs -r rm -f --)
  say "LIVE: $base  ($ref, ${sha:0:8})"
}

box_status() {
  box_setup
  local id port
  echo "door:    $(systemctl --user is-active forge-practice.service || true)"
  [ -f "$ROOT/current" ] || { echo "nothing is deployed"; return 0; }
  read -r id _ < "$ROOT/current"
  port="$(cat "$ROOT/port")"
  echo "release: $id ($(systemctl --user is-active "forge-practice-app@$id.service" || true))"
  sed 's/^/         /' "$ROOT/releases/$id/meta"
  echo "address: http://$(tailscale ip -4 | head -1):$port"
  echo "health:  $(healthy "http://127.0.0.1:$port" || echo 'no answer')"
  echo "kept:    $(ls -1 "$ROOT/releases" | tr '\n' ' ')"
}

box_stop() {
  box_setup
  systemctl --user disable --now --quiet forge-practice.service 2> /dev/null || true
  systemctl --user stop 'forge-practice-app@*.service' 2> /dev/null || true
  say "stopped; code, data and password stay in $ROOT (deploy starts it again)"
}

# ── On the laptop ────────────────────────────────────────────────────────────
laptop_ship() { # <repo root>
  tar -C "$1" -cf - scripts/ops/practice-site.sh scripts/ops/practice-door.mjs components/shared/PracticeBanner.tsx \
    | ssh "$BOX" 'umask 077; mkdir -p forge-practice/tool && tar -xf - -C forge-practice/tool'
}

remote() { ssh "$BOX" "bash forge-practice/tool/scripts/ops/practice-site.sh box $*"; }

laptop_deploy() { # <git-ref>
  local ref="$1" repo sha bundle status=0
  check_ref "$ref"
  repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
  git -C "$repo" fetch -q origin
  sha="$(git -C "$repo" rev-parse --verify -q "$ref^{commit}")" || die "no such commit: $ref"
  laptop_ship "$repo"
  remote deploy "$sha" "'$ref'" || status=$?
  [ "$status" = "$NEEDS_COMMIT" ] || return "$status"
  say "that commit is not on GitHub yet; sending just the new commits"
  bundle="$(mktemp)"
  git -C "$repo" update-ref refs/practice/incoming "$sha"
  git -C "$repo" bundle create -q "$bundle" refs/practice/incoming --not origin/main
  git -C "$repo" update-ref -d refs/practice/incoming
  [ "$(wc -c < "$bundle")" -le 5000000 ] || { rm -f "$bundle"; die "more than 5 MB of unpushed work; push the branch first"; }
  ssh "$BOX" 'cat > forge-practice/incoming.bundle' < "$bundle"
  rm -f "$bundle"
  remote deploy "$sha" "'$ref'"
}

main() {
  case "${1:-}" in
    deploy) [ $# = 2 ] || die "usage: practice-site.sh deploy <git-ref>"; laptop_deploy "$2" ;;
    status | stop) laptop_ship "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; remote "$1" ;;
    box) # what the laptop and the units call on the box
      case "${2:-}" in
        deploy) box_deploy "$3" "$4" ;;
        build) box_setup; box_build "$3" "$4" ;;
        seed) box_setup; box_seed "$3" "$4" ;;
        check-env) check_env_file "$3" "$ROOT/pg/sock" ;;
        status) box_status ;;
        stop) box_stop ;;
        *) die "unknown box command" ;;
      esac ;;
    *) die "usage: practice-site.sh deploy <git-ref> | status | stop" ;;
  esac
}

# The tests load the functions without running anything.
[ -n "${PRACTICE_SITE_LIB:-}" ] || main "$@"
