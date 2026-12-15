"""
Plan P6 S6.06 (ST6.06.04): the ID-document gate for every NAS reader, and
the quarantine store.

The existing gate (id_documents.py by name and folder, id_content.py by text)
now runs on the output of every reader, including OCR of scans that used to
be NO_TEXT, images, DOC and PPTX. A file it stops goes to `nas_quarantine`
with path, file hash, detector and reason only: no text, no vectors, so the
quarantine itself cannot leak what it holds. `scan_points` is the read-only
nightly scan of a collection's payloads: any hit is an alert (and blocks an
alias swap, G-S6.07). Standard library only.
"""
import sqlite3
from datetime import datetime, timezone

from id_content import identity_reason
from id_documents import is_identity_document


class Quarantine:
    def __init__(self, path):
        self.db = sqlite3.connect(path, timeout=120)
        self.db.execute("""CREATE TABLE IF NOT EXISTS nas_quarantine (server TEXT, path TEXT, sha256 TEXT,
            detector TEXT, reason TEXT, quarantined_at TEXT, PRIMARY KEY (server, path))""")
        self.db.commit()

    def add(self, server, path, sha256, detector, reason):
        self.db.execute("INSERT OR REPLACE INTO nas_quarantine VALUES (?,?,?,?,?,?)",
                        (server, path, sha256, detector, reason,
                         datetime.now(timezone.utc).isoformat(timespec="seconds")))
        self.db.commit()

    def is_quarantined(self, server, path):
        return self.db.execute("SELECT 1 FROM nas_quarantine WHERE server=? AND path=?", (server, path)).fetchone() is not None

    def count(self):
        return self.db.execute("SELECT COUNT(*) FROM nas_quarantine").fetchone()[0]


def gate(store, server, path, sha256, text, reader):
    """None when the file may be indexed; otherwise the detector that stopped
    it ("name" or "content:<kind>"), after recording it in quarantine."""
    if is_identity_document(path):
        store.add(server, path, sha256, "name", f"identity document by name ({reader})")
        return "name"
    why = identity_reason(text or "")
    if why:
        store.add(server, path, sha256, f"content:{why}", f"identity document by text ({reader})")
        return f"content:{why}"
    return None


def scan_points(points):
    """Read-only scan: [(point id, server, path, detector)] for every point
    whose path or text is an identity document. Never returns the text."""
    hits = []
    for pt in points:
        pl = pt.get("payload") or {}
        path = pl.get("path") or ""
        if is_identity_document(path):
            hits.append((pt.get("id"), pl.get("server"), path, "name"))
            continue
        why = identity_reason(pl.get("text") or "")
        if why:
            hits.append((pt.get("id"), pl.get("server"), path, f"content:{why}"))
    return hits
