#!/usr/bin/env bash
# practice-site.sh: what it refuses (another database, outside keys, stray env files, odd refs,
# public addresses) and the banner it adds to older branches. Temporary files only; nothing
# reaches a box or a database. Run: bash tests/ops/practice-site.test.sh
set -uo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
S="$ROOT_DIR/scripts/ops/practice-site.sh"
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; fails=$((fails + 1)); }
PRACTICE_SITE_LIB=1 . "$S"
set +e
# Each refusal ends the shell, so every check runs in its own.
accepts() { local name="$1"; shift; ("$@") > /dev/null 2>&1 && pass "$name" || fail "$name"; }
refuses() { local name="$1"; shift; ("$@") > /dev/null 2>&1 && fail "$name" || pass "$name"; }

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
SOCK="/home/u/forge-practice/pg/sock"
OK="postgresql://u@localhost/forge_20260101000000_abcdef12?host=$SOCK&schema=dev_perm"

accepts "own database accepted" check_db_url "$OK" "$SOCK"
refuses "remote host refused" check_db_url "postgresql://u:p@db.example.com:5432/forge_a?host=$SOCK&schema=dev_perm" "$SOCK"
refuses "local network port (another product's Postgres) refused" check_db_url "postgresql://u@localhost:5432/forge_a?schema=dev_perm" "$SOCK"
refuses "other socket folder refused" check_db_url "postgresql://u@localhost/forge_a?host=/var/run/postgresql&schema=dev_perm" "$SOCK"
refuses "second host setting refused" check_db_url "$OK&host=db.example.com" "$SOCK"
refuses "public schema refused" check_db_url "postgresql://u@localhost/forge_a?host=$SOCK&schema=public" "$SOCK"
refuses "database not made by us refused" check_db_url "postgresql://u@localhost/postgres?host=$SOCK&schema=dev_perm" "$SOCK"

env_file() { # <extra line...>
  printf "DATABASE_URL='%s'\nDIRECT_URL='%s'\nNEXT_PUBLIC_PRACTICE_SITE='1'\n" "$OK" "$OK" > "$T/env"
  for line in "$@"; do echo "$line" >> "$T/env"; done
  chmod 600 "$T/env"
}
# Git Bash on Windows has no file modes.
case "$(uname -s)" in MINGW* | MSYS*) stat() { echo 600; } ;; esac
env_file; accepts "made env file accepted" check_env_file "$T/env" "$SOCK"
env_file "OPENAI_API_KEY='x'"; refuses "AI key refused" check_env_file "$T/env" "$SOCK"
env_file "R2_BUCKET='x'"; refuses "storage setting refused" check_env_file "$T/env" "$SOCK"
env_file "SMTP_HOST='x'"; refuses "mail setting refused" check_env_file "$T/env" "$SOCK"
env_file "DATABASE_URL='postgresql://u:p@db.example.com/forge'"; refuses "second DATABASE_URL refused" check_env_file "$T/env" "$SOCK"
env_file "export DIRECT_URL=postgresql://u:p@db.example.com/forge"; refuses "second DIRECT_URL refused" check_env_file "$T/env" "$SOCK"
refuses "missing env file refused" check_env_file "$T/none" "$SOCK"
(
  stat() { echo 644; }
  env_file
  check_env_file "$T/env" "$SOCK"
) > /dev/null 2>&1 && fail "readable env file refused" || pass "env file not mode 600 refused"

for ref in origin/main claude/practice-site v1.2 HEAD~3 0123abc; do accepts "ref $ref accepted" check_ref "$ref"; done
for ref in "" "-x" "a;rm -rf ~" "a b" "\$(id)" "a'b"; do refuses "ref \"$ref\" refused" check_ref "$ref"; done

mkdir -p "$T/code/tests/suite/scripts" "$T/code/app" "$T/code/components/shared"
echo "// --build-only" > "$T/code/tests/suite/scripts/sandbox-server.mjs"
accepts "clean branch accepted" check_code "$T/code"
for f in .env .env.local .env.production; do
  touch "$T/code/$f"; refuses "branch carrying $f refused" check_code "$T/code"; rm "$T/code/$f"
done
echo "// old" > "$T/code/tests/suite/scripts/sandbox-server.mjs"
refuses "ref without --build-only refused" check_code "$T/code"
refuses "removing anything but a release refused" remove_release "../pg"

printf "import './globals.css'\nexport default function L({\n  children,\n}) {\n  return <body>\n        {children}\n  </body>\n}\n" > "$T/code/app/layout.tsx"
add_banner "$T/code" "$ROOT_DIR/components/shared/PracticeBanner.tsx" > /dev/null
grep -q "<PracticeBanner />{children}" "$T/code/app/layout.tsx" && [ "$(head -1 "$T/code/app/layout.tsx")" = "import PracticeBanner from '@/components/shared/PracticeBanner'" ] \
  && [ -f "$T/code/components/shared/PracticeBanner.tsx" ] && pass "older branch gets the banner" || fail "older branch gets the banner"
cp "$T/code/app/layout.tsx" "$T/once"
add_banner "$T/code" "$ROOT_DIR/components/shared/PracticeBanner.tsx" > /dev/null
cmp -s "$T/once" "$T/code/app/layout.tsx" && pass "banner added only once" || fail "banner added only once"

door="$ROOT_DIR/scripts/ops/practice-door.mjs"
command -v cygpath > /dev/null && door="$(cygpath -m "$door")"
for address in 0.0.0.0 192.168.1.10 8.8.8.8 100.200.0.1 ::; do
  PGBIN=/nowhere node "$door" "$T" "$address" 3400 > "$T/out" 2>&1
  [ $? = 78 ] && pass "door refuses to listen on $address" || fail "door refuses $address"
done
PGBIN=/nowhere node "$door" "$T" 127.0.0.1 80 > /dev/null 2>&1
[ $? = 78 ] && pass "door refuses a port outside 3400-3499" || fail "door port"
DOOR="$door" node --input-type=module -e '
  const { pathToFileURL } = await import("node:url")
  const d = await import(pathToFileURL(process.env.DOOR).href)
  const ok = d.allowedAddress("127.0.0.1") && d.allowedAddress("100.64.0.1")
    && d.plainCookies(["a=1; Path=/; Secure; HttpOnly", "b=2; Secure"]).join("|") === "a=1; Path=/; HttpOnly|b=2"
    && d.localLocation("http://localhost:3401/login") === "/login" && d.localLocation("https://example.com/x") === "https://example.com/x"
  process.exit(ok ? 0 : 1)
' && pass "door: private addresses, plain cookies, own redirects" || fail "door helpers"

! grep -nE "(^|[;&|] *)(sudo|docker) " "$S" && pass "no sudo, no docker" || fail "sudo or docker in the script"
! grep -nE "(echo|say|cat) [^|>]*\\\$ROOT/password" "$S" | grep -vF '$(cat "$ROOT/password")' && pass "password never printed" || fail "password printed"

echo
[ "$fails" = 0 ] && { echo "all practice-site tests passed"; exit 0; } || { echo "$fails failed"; exit 1; }
