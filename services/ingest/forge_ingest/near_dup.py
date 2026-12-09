"""Near-duplicate documents: the same text under a different cover (9 Dec 2026).

The library holds the BIS Standardized Development and Building Regulations
2023 once per state: 36 files of 348 pages whose text is identical except the
cover. Their bytes differ, so the sha256 duplicate check misses them, and the
build read each one in full (layout and table reading: about 50 minutes each,
some 30 hours for one text). A document whose page texts match one already
read (or being read by another shard) is recorded as a near duplicate of it
and not read again; the registry links it as a copy (copyOf).

Pages with little text (covers, blanks, image pages) are ignored. Matching is
by the share of the smaller document's page fingerprints found in the other
(containment), so a copy with an extra cover or annex page still matches.
"""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import unicodedata

MIN_CHARS = 200          # a page with less text is not fingerprinted
MIN_PAGES = 5            # fewer fingerprinted pages: never called a near duplicate
CONTAINMENT = 0.90       # share of the smaller document's pages found in the other


def fingerprints(page_texts: list[str]) -> list[str]:
    out = []
    for t in page_texts:
        n = re.sub(r"\s+", " ", unicodedata.normalize("NFC", t or "")).strip().casefold()
        if len(n) >= MIN_CHARS:
            out.append(hashlib.sha1(n.encode("utf-8")).hexdigest()[:16])
    return out


def containment(a: list[str], b: list[str]) -> float:
    sa, sb = set(a), set(b)
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / min(len(sa), len(sb))


class Registry:
    """Fingerprints of documents read or being read, in the build's state.db
    (shared by the shards; sqlite serialises the claim)."""

    def __init__(self, db: sqlite3.Connection):
        self.db = db
        self.db.execute("""CREATE TABLE IF NOT EXISTS fingerprints (
            server TEXT, path TEXT, hashes TEXT, status TEXT, PRIMARY KEY (server, path))""")
        self.db.commit()

    def claim_or_match(self, server: str, path: str, hashes: list[str]) -> tuple[str, str] | None:
        """The document this one duplicates, or None after claiming it as a
        new text (status 'started'). One transaction, so two shards starting
        two copies at once do not both read them."""
        if len(set(hashes)) < MIN_PAGES:
            return None
        cur = self.db.cursor()
        cur.execute("BEGIN IMMEDIATE")
        try:
            for s, p, h in cur.execute(
                    "SELECT server, path, hashes FROM fingerprints WHERE status IN ('started','done') AND NOT (server=? AND path=?)",
                    (server, path)).fetchall():
                if containment(hashes, json.loads(h)) >= CONTAINMENT:
                    self.db.commit()
                    return s, p
            cur.execute("INSERT OR REPLACE INTO fingerprints VALUES (?,?,?,?)", (server, path, json.dumps(sorted(set(hashes))), "started"))
            self.db.commit()
            return None
        except Exception:
            self.db.rollback()
            raise

    def finish(self, server: str, path: str, status: str) -> None:
        """done: copies match it from now on; failed: they no longer do (a
        copy is then read on the retry pass)."""
        self.db.execute("UPDATE fingerprints SET status=? WHERE server=? AND path=?", (status, server, path))
        self.db.commit()

    def canonical_done(self, ref: str) -> bool:
        """True when the document a near duplicate points at ("server:path") was read."""
        server, _, path = (ref or "").partition(":")
        row = self.db.execute("SELECT status FROM files WHERE server=? AND path=?", (server, path)).fetchone()
        return bool(row and row[0] == "done")
