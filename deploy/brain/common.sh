#!/usr/bin/env bash
# Shared helpers for deploy/brain scripts. Sourced, never run.

die() { echo "forge-brain: $*" >&2; exit 1; }

# KEY=value lines of a conf file into the environment. A variable already set
# in the environment wins (tests and one-off checks); comments and blank lines
# are skipped; surrounding double quotes are removed.
load_conf() {
  local line k v
  [ -f "$1" ] || die "missing config $1"
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    [[ "$line" =~ ^([A-Z0-9_]+)=(.*)$ ]] || continue
    k="${BASH_REMATCH[1]}"
    v="${BASH_REMATCH[2]}"
    v="${v%\"}"
    v="${v#\"}"
    if [ -z "${!k+x}" ]; then
      printf -v "$k" '%s' "$v"
      export "${k?}"
    fi
  done < "$1"
  : "${FORGE_BRAIN_HOME:=$HOME/forge-brain}"
  export FORGE_BRAIN_HOME
}

file_size() { stat -c %s "$1" 2>/dev/null || wc -c < "$1" | tr -d ' '; }

sha256_of() { sha256sum "$1" | cut -d' ' -f1; }

# The model file must be the pinned blob: size first (cheap), then sha256.
# A verified hash is remembered by size + mtime so a restart does not re-hash 16.8 GB.
check_model() {
  [ -f "$MODEL_PATH" ] || die "model file not found: $MODEL_PATH"
  local size mtime marker key got
  size="$(file_size "$MODEL_PATH")"
  [ "$size" = "$MODEL_BYTES" ] || die "model size $size != pinned $MODEL_BYTES: $MODEL_PATH"
  mtime="$(stat -c %Y "$MODEL_PATH")"
  marker="$FORGE_BRAIN_HOME/model.verified"
  key="$MODEL_SHA256 $size $mtime $MODEL_PATH"
  if [ -f "$marker" ] && [ "$(cat "$marker")" = "$key" ]; then return 0; fi
  got="$(sha256_of "$MODEL_PATH")"
  [ "$got" = "$MODEL_SHA256" ] || die "model sha256 $got != pinned $MODEL_SHA256"
  mkdir -p "$FORGE_BRAIN_HOME"
  printf '%s\n' "$key" > "$marker"
}
