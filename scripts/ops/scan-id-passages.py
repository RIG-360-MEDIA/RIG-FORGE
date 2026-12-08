"""Remove ID pages from long documents (gap A1). Runs on the office box.

A project submission (PMAY, RERA, map approval) may carry the owner's Aadhaar
or PAN card as one page. The document stays searchable; the passages that ARE
an identity document (id_content.identity_reason on the passage) are deleted.
Prints counts only. Files on the NAS are untouched.

  python3 scan-id-passages.py           dry run
  python3 scan-id-passages.py --apply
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


def call(method, path, body=None):
    req = urllib.request.Request(f"{QDRANT}/{path}", method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json", **({"api-key": KEY} if KEY else {})})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read())["result"]


def scan(collection):
    """Every point whose own text is an identity document."""
    ids, docs, reasons = [], set(), collections.Counter()
    offset = None
    while True:
        body = {"limit": 2000, "with_payload": ["path", "text"], "with_vector": False}
        if offset is not None:
            body["offset"] = offset
        res = call("POST", f"collections/{collection}/points/scroll", body)
        for p in res["points"]:
            pl = p.get("payload") or {}
            r = identity_reason(pl.get("text") or "")
            if r:
                ids.append(p["id"])
                docs.add(pl.get("path"))
                reasons[r] += 1
        offset = res.get("next_page_offset")
        if offset is None:
            return ids, docs, reasons


def main():
    apply = "--apply" in sys.argv
    out = {}
    for c in COLLECTIONS:
        ids, docs, reasons = scan(c)
        entry = {"idPassages": len(ids), "inDocuments": len(docs), "byReason": dict(reasons)}
        if apply and ids:
            for i in range(0, len(ids), 500):
                call("POST", f"collections/{c}/points/delete?wait=true", {"points": ids[i:i + 500]})
            entry["remainingAfter"] = len(scan(c)[0])
        out[c] = entry
    print(json.dumps({"apply": apply, "collections": out}, indent=2))
    if apply and any(v.get("remainingAfter", 0) for v in out.values()):
        sys.exit(1)


if __name__ == "__main__":
    main()
