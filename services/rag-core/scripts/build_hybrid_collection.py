"""Build a hybrid (dense + BM25 sparse) copy of a Qdrant collection (plan ST2.4.1).

Copies every point of SOURCE into a NEW collection TARGET with the same id,
dense vector and payload, and adds a named sparse vector "bm25" computed from
the stored passage text with rag_core.sparse (no re-embedding).

Safety: TARGET must start with "dev_" (live collections are never written
here), must differ from SOURCE, and an existing TARGET is only replaced with
--recreate. SOURCE is only read.

Run on TRIJYA-3 (local Qdrant), from services/rag-core:
  QDRANT_API_KEY=... python scripts/build_hybrid_collection.py dev_trijya_bylaws_e5 dev_trijya_bylaws_e5_hybrid
Writes ~/forge-rag-core/builds/<TARGET>.json (avgdl, scheme, counts; RAG_BUILDS_DIR overrides).
Holds a ForgeBuildLock row while it runs when FORGE_BUILD_LOCK_URL is set (plan ST0.02.04;
deploy-check then refuses production deploys); dev_ targets are never served, so without
the URL it runs with a warning.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from rag_core import build_lock, sparse, textnorm  # noqa: E402

QDRANT = os.environ.get("QDRANT_LOCAL_URL", "http://127.0.0.1:6333").rstrip("/")
KEY = os.environ.get("QDRANT_API_KEY", "")
PAGE = 256


def call(method: str, path: str, body: dict | None = None, timeout: int = 120) -> dict:
    req = urllib.request.Request(f"{QDRANT}{path}", method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"content-type": "application/json", **({"api-key": KEY} if KEY else {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        raise SystemExit(f"qdrant {method} {path}: HTTP {e.code} {e.read()[:300]!r}")


def scroll(collection: str, with_vector: bool):
    offset = None
    while True:
        body = {"limit": PAGE, "with_payload": True, "with_vector": with_vector}
        if offset is not None:
            body["offset"] = offset
        res = call("POST", f"/collections/{collection}/points/scroll", body)["result"]
        yield res["points"]
        offset = res.get("next_page_offset")
        if offset is None:
            return


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("source")
    ap.add_argument("target")
    ap.add_argument("--recreate", action="store_true")
    a = ap.parse_args()
    if not a.target.startswith("dev_") or a.target == a.source:
        raise SystemExit("refused: target must be a new dev_ collection, not the source")

    info = call("GET", f"/collections/{a.source}")["result"]
    vec = info["config"]["params"]["vectors"]
    if "size" not in vec:
        raise SystemExit("refused: source has named dense vectors; this script copies the unnamed one")
    src_count = call("POST", f"/collections/{a.source}/points/count", {"exact": True})["result"]["count"]

    exists = call("GET", f"/collections/{a.target}/exists")["result"]["exists"]
    if exists and not a.recreate:
        raise SystemExit(f"refused: {a.target} exists; --recreate to rebuild it")

    with build_lock.hold(kind=f"hybrid-build {a.target}"):
        build(a, vec, src_count, exists)


def build(a, vec, src_count, exists):

    t0 = time.time()
    lengths, n = 0, 0
    for page in scroll(a.source, with_vector=False):
        for p in page:
            lengths += len(textnorm.tokenize((p.get("payload") or {}).get("text") or ""))
            n += 1
    avgdl = lengths / max(n, 1)
    print(f"pass 1: {n} passages, avgdl {avgdl:.1f} tokens, {time.time() - t0:.0f}s", flush=True)

    if exists:
        call("DELETE", f"/collections/{a.target}")
    call("PUT", f"/collections/{a.target}", {
        "vectors": {"size": vec["size"], "distance": vec.get("distance", "Cosine")},
        "sparse_vectors": {"bm25": {"modifier": "idf"}},
    })
    for field, schema in (("organizationId", "keyword"), ("server", "keyword"), ("path", "keyword"), ("chunkIndex", "integer")):
        call("PUT", f"/collections/{a.target}/index?wait=true", {"field_name": field, "field_schema": schema})

    done, empty = 0, 0
    for page in scroll(a.source, with_vector=True):
        points = []
        for p in page:
            sv = sparse.document_vector((p.get("payload") or {}).get("text") or "", avgdl)
            if not sv["indices"]:
                empty += 1
            points.append({"id": p["id"], "payload": p.get("payload") or {},
                           "vector": {"": p["vector"], "bm25": sv}})
        call("PUT", f"/collections/{a.target}/points?wait=true", {"points": points}, timeout=300)
        done += len(points)
        if done % (PAGE * 40) < PAGE:
            print(f"pass 2: {done}/{n}", flush=True)

    tgt_count = call("POST", f"/collections/{a.target}/points/count", {"exact": True})["result"]["count"]
    manifest = {"source": a.source, "target": a.target, "source_count": src_count, "target_count": tgt_count,
                "avgdl": round(avgdl, 3), "scheme": sparse.SCHEME, "passages_without_terms": empty,
                "dense": {"size": vec["size"], "distance": vec.get("distance")},
                "built_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "seconds": int(time.time() - t0)}
    out_dir = os.path.expanduser(os.environ.get("RAG_BUILDS_DIR", "~/forge-rag-core/builds"))
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, f"{a.target}.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    print(json.dumps(manifest))
    if tgt_count != src_count:
        raise SystemExit(f"count mismatch: source {src_count}, target {tgt_count}")


if __name__ == "__main__":
    main()
