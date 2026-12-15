#!/usr/bin/env python3
"""Build a versioned hybrid bylaws collection (plan S1.02, ST1.02.03).

Run on TRIJYA-3 inside a D-07 window, with the build lock held and
t3-guards.sh --preflight passed (ST0.11.02):

  python3 scripts/ops/build-hybrid-collection.py \
      --config services/rag-core/collections/bylaws_hybrid_v1.json \
      --registry registry-payloads.json [--date 20261215] \
      [--unregistered owner-decisions.json] [--dense-endpoint http://127.0.0.1:8080/embed] \
      [--manifest-out build-manifest.json]

--registry: the output of scripts/ops/export-registry-payloads.ts (one
object per document: server, path and the registry payload fields with
jurisdictionStateVerified). --unregistered: a JSON list of paths the owner
decided to index without a registry row (RISK-17); each gets the stable
docId "unregistered:<sha256(path)[:16]>".

Writes only the new collection <name_prefix>_<date>; the source is read
only; aliases are not touched (see --print-alias-swap). Exit code 1 with
the reason on any refusal or failure.

Env: QDRANT_LOCAL_URL (default http://127.0.0.1:6333), QDRANT_API_KEY (the
write key; never printed).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "services", "rag-core"))
from rag_core import collection_build as cb  # noqa: E402

QDRANT = os.environ.get("QDRANT_LOCAL_URL", "http://127.0.0.1:6333").rstrip("/")
KEY = os.environ.get("QDRANT_API_KEY", "")


def call(method: str, path: str, body: dict | None = None, timeout: int = 120) -> dict:
    req = urllib.request.Request(f"{QDRANT}{path}", method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"content-type": "application/json", **({"api-key": KEY} if KEY else {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        raise SystemExit(f"qdrant {method} {path}: HTTP {e.code} {e.read()[:300]!r}")


def http_embed(url: str):
    def embed(texts: list[str]) -> list[list[float]]:
        req = urllib.request.Request(url, method="POST", data=json.dumps({"inputs": texts}).encode(),
                                     headers={"content-type": "application/json"})
        with urllib.request.urlopen(req, timeout=300) as r:
            out = json.loads(r.read())
        if not isinstance(out, list) or len(out) != len(texts):
            raise SystemExit("embedding endpoint: bad response")
        return out
    return embed


def load_registry(path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        rows = json.load(f)
    out = {}
    for r in rows:
        key = (r.pop("server"), r.pop("path"))
        out[key] = r
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True)
    ap.add_argument("--registry", required=True)
    ap.add_argument("--date", default=time.strftime("%Y%m%d"))
    ap.add_argument("--unregistered")
    ap.add_argument("--dense-endpoint")
    ap.add_argument("--manifest-out")
    ap.add_argument("--print-alias-swap", nargs=2, metavar=("ALIAS", "PREVIOUS"),
                    help="print the atomic alias swap body for the new collection (not executed)")
    a = ap.parse_args()
    with open(a.config, encoding="utf-8") as f:
        config = json.load(f)
    unregistered = set()
    if a.unregistered:
        with open(a.unregistered, encoding="utf-8") as f:
            unregistered = set(json.load(f))
    try:
        manifest = cb.build(config, a.date, call, load_registry(a.registry), unregistered_ok=unregistered,
                            embed=http_embed(a.dense_endpoint) if a.dense_endpoint else None)
    except cb.BuildError as e:
        print(f"build failed: {e}", file=sys.stderr)
        return 1
    text = json.dumps(manifest, indent=2, ensure_ascii=False)
    if a.manifest_out:
        with open(a.manifest_out, "w", encoding="utf-8") as f:
            f.write(text)
    print(text)
    if a.print_alias_swap:
        alias, previous = a.print_alias_swap
        print(json.dumps(cb.alias_actions(alias, manifest["target"], previous=previous)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
