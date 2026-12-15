"""The table review queue (plan P2 ST2.06.03, AR2-10; table RagTableReview).

A table that fails validation is still indexed (as text, quality "review",
and kept out of the rules store, S5.07) and is listed here for a person.
Priority: 1 the table holds a gold evidence quote, 2 its document has a
numeric gold item, 3 the rest. Gold decides only the ORDER of the queue:
the TH-13(d) gate is measured on tables with no gold quote (Q-15).

Gold for the order is read from FORGE_TABLE_REVIEW_GOLD, a JSON file
{"quotes": [...], "numericDocs": [docId, ...]}; without it every table is
priority 3. Rows go to the build's audit record and are loaded into
RagTableReview by scripts/registry-table-review-load.ts (sandbox only).
"""
from __future__ import annotations

import json
import os
import re
import unicodedata
from dataclasses import dataclass, field

_WS = re.compile(r"\s+")


def _norm(s: str) -> str:
    return _WS.sub(" ", unicodedata.normalize("NFKC", s or "")).strip().lower()


@dataclass
class Gold:
    quotes: list = field(default_factory=list)
    numeric_docs: set = field(default_factory=set)

    def __post_init__(self):
        self.quotes = [q for q in (_norm(x) for x in self.quotes) if len(q) >= 6]


_GOLD: Gold | None = None


def gold() -> Gold:
    global _GOLD
    if _GOLD is None:
        path = os.environ.get("FORGE_TABLE_REVIEW_GOLD", "")
        if path and os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                g = json.load(f)
            _GOLD = Gold(list(g.get("quotes") or []), set(g.get("numericDocs") or []))
        else:
            _GOLD = Gold()
    return _GOLD


def priority(doc_id: str, text: str, g: Gold) -> int:
    t = _norm(text)
    if any(q in t for q in g.quotes):
        return 1
    if doc_id in g.numeric_docs:
        return 2
    return 3


def rows(doc_id: str, tables: list, g: Gold) -> list:
    """Queue rows for the tables that failed validation, highest priority first."""
    if not doc_id:
        return []
    out = [{
        "id": f"{doc_id}:{t['table_id']}", "documentId": doc_id, "page": int(t["page"]), "pageEnd": int(t.get("page_end") or t["page"]),
        "failedChecks": list(t["issues"]), "priority": priority(doc_id, t.get("text") or "", g),
    } for t in tables if t.get("issues")]
    return sorted(out, key=lambda r: r["priority"])
