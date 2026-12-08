"""Find identity and financial documents in the index by their TEXT (gap A1).

Runs on the office box against the local Qdrant. For each document, joins its
first three passages and applies id_content.identity_reason. Prints counts by
reason only (never names or text). With --apply, deletes all points of the
matched documents and verifies none remain. Files on the NAS are untouched.

  python3 scan-id-content.py            dry run
  python3 scan-id-content.py --apply

Only documents of at most MAX_PASSAGES passages count (an ID card, an ITR-V,
a short statement). A long document with an ID page (a PMAY or RERA
submission with the owner's Aadhaar) is "contains ID": it stays searchable,
with identity numbers masked at read time (plan S3.1 d).
"""
import collections
import json
import os
import sys
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "nas-connector"))
from id_content import identity_reason  # noqa: E402

QDRANT = os.environ.get("QDRANT_LOCAL_URL", "http://127.0.0.1:6333").rstrip("/")
KEY_FILE = os.path.expanduser(os.environ.get("QDRANT_API_KEY_FILE", "~/qdrant/api-key"))
KEY = open(KEY_FILE).read().strip() if os.path.exists(KEY_FILE) else ""
COLLECTIONS = os.environ.get("COLLECTIONS", "nas_documents_e5 trijya_bylaws_e5").split()
MAX_PASSAGES = int(os.environ.get("MAX_PASSAGES", "10"))


def call(method, path, body=None):
    req = urllib.request.Request(f"{QDRANT}/{path}", method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json", **({"api-key": KEY} if KEY else {})})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read())["result"]


def first_pages(collection):
    docs = collections.defaultdict(dict)
    offset = None
    while True:
        body = {"limit": 2000, "with_payload": ["path", "text", "chunkIndex"], "with_vector": False,
                "filter": {"must": [{"key": "chunkIndex", "range": {"lt": 3}}]}}
        if offset is not None:
            body["offset"] = offset
        res = call("POST", f"collections/{collection}/points/scroll", body)
        for p in res["points"]:
            pl = p.get("payload") or {}
            if isinstance(pl.get("path"), str):
                docs[pl["path"]][int(pl.get("chunkIndex", 0))] = pl.get("text") or ""
        offset = res.get("next_page_offset")
        if offset is None:
            return docs


def count(collection, paths):
    total = 0
    for i in range(0, len(paths), 100):
        total += call("POST", f"collections/{collection}/points/count",
                      {"exact": True, "filter": {"must": [{"key": "path", "match": {"any": paths[i:i + 100]}}]}})["count"]
    return total


def main():
    apply = "--apply" in sys.argv
    out = {}
    for c in COLLECTIONS:
        docs = first_pages(c)
        reasons = collections.Counter()
        hits = []
        for path, chunks in docs.items():
            r = identity_reason("\n".join(chunks[k] for k in sorted(chunks)))
            if r:
                if count(c, [path]) > MAX_PASSAGES:
                    reasons["contains_id_kept_masked"] += 1
                    continue
                reasons[r] += 1
                hits.append(path)
        entry = {"documents": len(docs), "identityByContent": len(hits), "byReason": dict(reasons),
                 "points": count(c, hits) if hits else 0}
        if apply and hits:
            for i in range(0, len(hits), 100):
                call("POST", f"collections/{c}/points/delete?wait=true",
                     {"filter": {"must": [{"key": "path", "match": {"any": hits[i:i + 100]}}]}})
            entry["remainingAfter"] = count(c, hits)
        out[c] = entry
    print(json.dumps({"apply": apply, "collections": out}, indent=2))
    if apply and any(v.get("remainingAfter", 0) for v in out.values()):
        sys.exit(1)


if __name__ == "__main__":
    main()
