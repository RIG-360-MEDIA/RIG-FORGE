#!/usr/bin/env bash
# Install the Forge brain on t7 from a TAGGED, CLEAN checkout (plan ST4.02.01 L4):
# the box runs exactly a tag of this repo, never a hand-edited copy.
#
#   deploy.sh --check-only   refuse a dirty or untagged checkout; print the tag; change nothing
#   deploy.sh                install: runtime from pinned archives, deploy/brain of the tag
#                            into $FORGE_BRAIN_HOME/releases/<sha>, current -> it, user unit;
#                            does NOT start or restart the server
#   deploy.sh --restart      the same, then restart the unit, wait for health, write VERSION.json
#
#   FORGE_BRAIN_SRC   the checkout to deploy (default: this repo)
#   FORGE_BRAIN_HOME  install dir (default ~/forge-brain); the llama.cpp archives
#                     must be in $FORGE_BRAIN_HOME/dist/ (copied, sha256-checked here)
#
# Before --restart: OWN-13 (who holds the t7 GPU) must be settled; the server
# needs 18.85 GB and will not load beside another 27B.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=common.sh
. "$HERE/common.sh"
load_conf "$HERE/brain.conf"
SRC="${FORGE_BRAIN_SRC:-$(cd "$HERE/../.." && pwd)}"
MODE="${1:-install}"
case "$MODE" in --check-only|install|--restart) ;; *) die "unknown argument: $MODE" ;; esac

git -C "$SRC" rev-parse --git-dir > /dev/null 2>&1 || die "$SRC is not a git checkout"
if [ -n "$(git -C "$SRC" status --porcelain --untracked-files=normal)" ]; then
  die "dirty checkout: $SRC has uncommitted changes; deploy only a clean tag"
fi
TAG="$(git -C "$SRC" describe --exact-match --tags HEAD 2>/dev/null)" || die "HEAD of $SRC is not tagged; tag the commit to deploy (box SHA = tag)"
SHA="$(git -C "$SRC" rev-parse HEAD)"
echo "deploy $TAG $SHA"
[ "$MODE" = "--check-only" ] && exit 0

# Runtime: the two pinned archives, unpacked once per build.
RUNTIME_DIR="$FORGE_BRAIN_HOME/llamacpp-$LLAMACPP_BUILD"
if [ ! -x "$RUNTIME_DIR/llama-server" ]; then
  for pair in "$LLAMACPP_ARCHIVE:$LLAMACPP_ARCHIVE_SHA256" "$LLAMACPP_CUDART:$LLAMACPP_CUDART_SHA256"; do
    f="$FORGE_BRAIN_HOME/dist/${pair%%:*}"
    [ -f "$f" ] || die "missing $f (copy the ggml-org release archive there)"
    [ "$(sha256_of "$f")" = "${pair##*:}" ] || die "sha256 mismatch: $f"
  done
  mkdir -p "$RUNTIME_DIR"
  tar -xzf "$FORGE_BRAIN_HOME/dist/$LLAMACPP_ARCHIVE" -C "$RUNTIME_DIR"
  tar -xzf "$FORGE_BRAIN_HOME/dist/$LLAMACPP_CUDART" -C "$RUNTIME_DIR"
  found="$(find "$RUNTIME_DIR" -type f -name llama-server -perm -u+x | head -n 1)"
  [ -n "$found" ] || die "llama-server not found in the unpacked archive"
  [ "$found" = "$RUNTIME_DIR/llama-server" ] || ln -sfn "$found" "$RUNTIME_DIR/llama-server"
fi

# The tag's deploy/brain, immutable per commit; current -> it.
REL="$FORGE_BRAIN_HOME/releases/$SHA"
if [ ! -d "$REL" ]; then
  mkdir -p "$REL.tmp"
  git -C "$SRC" -c core.autocrlf=false archive --format=tar "$SHA" deploy/brain | tar -x -C "$REL.tmp"
  mv "$REL.tmp" "$REL"
fi
printf '%s %s\n' "$TAG" "$SHA" > "$REL/DEPLOYED"
ln -sfn "$REL" "$FORGE_BRAIN_HOME/current"

"$REL/deploy/brain/serve-27b.sh" --check-model

mkdir -p "$HOME/.config/systemd/user"
cp "$REL/deploy/brain/forge-brain.service" "$HOME/.config/systemd/user/forge-brain.service"
systemctl --user daemon-reload
systemctl --user enable forge-brain.service > /dev/null
echo "installed $TAG ($SHA) at $FORGE_BRAIN_HOME/current; unit enabled, not restarted"
[ "$MODE" = "--restart" ] || exit 0

systemctl --user restart forge-brain.service
for _ in $(seq 1 60); do
  if "$REL/deploy/brain/health-check.sh" > /dev/null; then
    GIT_SHA="$SHA" "$REL/deploy/brain/write-version.sh" "$REL/VERSION.json"
    "$REL/deploy/brain/health-check.sh"
    exit 0
  fi
  sleep 10
done
die "the server did not become healthy within 10 minutes (journalctl --user -u forge-brain)"
