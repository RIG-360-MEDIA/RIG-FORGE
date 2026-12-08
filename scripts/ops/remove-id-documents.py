"""Remove identity and financial documents from the search index (gap A1).

Runs on the office box against the local Qdrant. Lists every document in each
collection (one point per document: chunkIndex 0), picks the ones
id_documents.is_identity_document matches, and deletes all their points.
Prints counts only, never file names (they carry people's names).

The files on the NAS are not touched. The indexer skips these files from now
on (nas_indexer.py walk), so they do not come back.

Usage:
  python3 remove-id-documents.py            dry run: counts only
  python3 remove-id-documents.py --apply    delete, then verify none remain
"""
import json
import os
import sys
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "nas-connector"))
from id_documents import is_identity_document  # noqa: E402

QDRANT = os.environ.get("QDRANT_LOCAL_URL", "http://127.0.0.1:6333").rstrip("/")
KEY_FILE = os.environ.get("QDRANT_API_KEY_FILE", os.path.expanduser("~/qdrant/api-key"))
COLLECTIONS = os.environ.get("COLLECTIONS", "nas_documents_e5 trijya_bylaws_e5").split()
KEY = open(KEY_FILE).read().strip() if os.path.exists(KEY_FILE) else ""


def call(method, path, body=None):
    req = urllib.request.Request(
        f"{QDRANT}/{path}", method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json", **({"api-key": KEY} if KEY else {})},
    )
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(r.read())["result"]


def document_paths(collection):
    paths, offset = set(), None
    while True:
        body = {"limit": 1000, "with_payload": ["path"], "with_vector": False,
                "filter": {"must": [{"key": "chunkIndex", "match": {"value": 0}}]}}
        if offset is not None:
            body["offset"] = offset
        res = call("POST", f"collections/{collection}/points/scroll", body)
        for p in res["points"]:
            path = (p.get("payload") or {}).get("path")
            if isinstance(path, str):
                paths.add(path)
        offset = res.get("next_page_offset")
        if offset is None:
            return paths


def count_points(collection, paths):
    total = 0
    for i in range(0, len(paths), 100):
        batch = paths[i:i + 100]
        total += call("POST", f"collections/{collection}/points/count",
                      {"exact": True, "filter": {"must": [{"key": "path", "match": {"any": batch}}]}})["count"]
    return total


def main():
    apply = "--apply" in sys.argv
    summary = {}
    for c in COLLECTIONS:
        docs = document_paths(c)
        hits = sorted(p for p in docs if is_identity_document(p))
        points = count_points(c, hits) if hits else 0
        entry = {"documents": len(docs), "identityDocuments": len(hits), "identityPoints": points}
        if apply and hits:
            for i in range(0, len(hits), 100):
                call("POST", f"collections/{c}/points/delete?wait=true",
                     {"filter": {"must": [{"key": "path", "match": {"any": hits[i:i + 100]}}]}})
            entry["remainingAfter"] = count_points(c, hits)
            entry["documentsAfter"] = len(document_paths(c))
        summary[c] = entry
    print(json.dumps({"apply": apply, "collections": summary}, indent=2))
    if apply and any(v.get("remainingAfter", 0) for v in summary.values()):
        sys.exit(1)


if __name__ == "__main__":
    main()
