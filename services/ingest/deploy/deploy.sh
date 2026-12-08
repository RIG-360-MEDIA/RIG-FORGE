#!/usr/bin/env bash
# Ship services/ingest to TRIJYA-3 (~/forge-ingest) from git: the committed
# HEAD only, LF line endings (autocrlf off), one release folder per commit and a
# `current` symlink. Does NOT touch ~/nas-connector, the running indexer, Qdrant
# or the connector. Run from the repo root in Git Bash:
#
#   services/ingest/deploy/deploy.sh            # ship HEAD
#   services/ingest/deploy/deploy.sh --test     # ship HEAD, then run the unit tests on the box
#
# First run builds the environment: Python 3.11 from conda-forge via the
# micromamba already on the box (no sudo), a venv, and requirements.lock.
set -euo pipefail
HOST="${FORGE_INGEST_HOST:-trijya-3@100.99.155.88}"
KEY="${FORGE_INGEST_KEY:-$HOME/.ssh/trijya7_embed}"
SSH=(ssh -n -o BatchMode=yes -o ConnectTimeout=15 -i "$KEY" "$HOST")

if ! git diff --quiet HEAD -- services/ingest; then
  echo "uncommitted changes under services/ingest: commit first (the box runs from git)" >&2
  exit 1
fi
SHA="$(git rev-parse --short=12 HEAD)"
TAR="$(mktemp)"
git -c core.autocrlf=false archive --format=tar HEAD services/ingest > "$TAR"

"${SSH[@]}" "mkdir -p ~/forge-ingest/releases/$SHA ~/forge-ingest/logs ~/forge-ingest/work"
scp -q -o BatchMode=yes -i "$KEY" "$TAR" "$HOST:forge-ingest/releases/$SHA.tar"
rm -f "$TAR"

"${SSH[@]}" "set -e; cd ~/forge-ingest
tar -xf releases/$SHA.tar -C releases/$SHA --strip-components=2 && rm -f releases/$SHA.tar
if [ ! -x py311/bin/python ]; then ~/.local/lo/micromamba create -y -q -p ~/forge-ingest/py311 -c conda-forge python=3.11; fi
if [ ! -x .venv/bin/python ]; then py311/bin/python -m venv .venv; fi
if ! cmp -s releases/$SHA/requirements.lock current/requirements.lock 2>/dev/null; then
  timeout 1800 .venv/bin/pip install -q --extra-index-url https://download.pytorch.org/whl/cpu -r releases/$SHA/requirements.lock
fi
ln -sfn releases/$SHA current
echo $SHA > DEPLOYED_SHA
echo deployed \$(cat DEPLOYED_SHA)"

if [[ "${1:-}" == "--test" ]]; then
  "${SSH[@]}" "cd ~/forge-ingest/current && PATH=\$HOME/ocr/bin:\$PATH CUDA_VISIBLE_DEVICES= timeout 600 nice -n 10 ~/forge-ingest/.venv/bin/python -m pytest -q tests 2>&1 | tail -15"
fi
