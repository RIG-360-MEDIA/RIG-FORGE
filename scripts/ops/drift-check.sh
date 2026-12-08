#!/usr/bin/env bash
# Nightly on the office box (gap F8): the connector files must match what the
# last deploy from git installed (MANIFEST.sha256, written by
# connector-deploy.sh). A hand edit on the box shows up here.
# Writes ~/forge-ops/drift.json; exit 1 on drift.
# Cron: 0 21 * * *  (02:30 IST)
set -uo pipefail
cd "$HOME/nas-connector" || exit 1
OUT="$HOME/forge-ops/drift.json"
SHA="$(cat DEPLOYED_SHA 2>/dev/null || echo unknown)"
if [ ! -f MANIFEST.sha256 ]; then
  printf '{"ok":false,"at":"%s","deployedSha":"%s","error":"no MANIFEST.sha256 (deploy with connector-deploy.sh)"}\n' "$(date -Is)" "$SHA" > "$OUT"
  exit 1
fi
changed="$(sha256sum -c --quiet MANIFEST.sha256 2>/dev/null | sed -E 's/: FAILED.*//' | tr '\n' ' ' | sed 's/ $//')"
if [ -n "$changed" ]; then
  printf '{"ok":false,"at":"%s","deployedSha":"%s","changed":"%s"}\n' "$(date -Is)" "$SHA" "$changed" > "$OUT"
  echo "DRIFT: $changed differ from deploy $SHA" >&2
  exit 1
fi
printf '{"ok":true,"at":"%s","deployedSha":"%s"}\n' "$(date -Is)" "$SHA" > "$OUT"
