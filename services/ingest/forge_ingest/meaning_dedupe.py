"""Build-time dedupe of meaning chunks (owner instruction 16 Dec 2026).

Exact normalised matches collapse to ONE canonical chunk that carries every
place it stands for. Nothing is deleted from sources or the registry; the
result is a candidate-index build plus a manifest (dedupe-map.jsonl).

Key (decided and documented):
    key = sha1( normalised text ) + "|" + normalised clause-path labels
- Normalised text: NFKC, lower case, hyphenation at line ends joined
  ("build-\\ning" -> "building"), every run of non-letter/digit removed.
- The context header is NOT in the hash, except its clause-path part: the
  State > Authority > Title prefix is document identity (it is what differs
  between 36 BIS state copies and must not stop the merge), but the clause
  path is meaning. Identical text under different clause paths stays two
  chunks; identical text under the same path merges, in one document or across
  documents.
- Table rows additionally key on their column names (same row text under a
  different header is a different fact).
- Near duplicates are reported (candidate pairs), never merged here.

A canonical chunk carries:
    also_in : [{documentId, state, authority, page, anchor, chunk_id}]
    states, authorities : sorted unique arrays (scope filters use these)
    label   : "model_text" when every member is an authority BIS copy
A state-scoped search must match `state in states` (not the first member's
state), so a state whose only document is the BIS copy still finds it.
"""
from __future__ import annotations

import hashlib
import re
import unicodedata
from dataclasses import dataclass, field

_HYPH = re.compile(r"(\w)-\s*\n\s*(\w)")
_KEEP = re.compile(r"[^\w]+|_", re.U)


def norm_text(s: str) -> str:
    s = unicodedata.normalize("NFKC", s or "")
    s = _HYPH.sub(r"\1\2", s).lower()
    out = []
    for ch in s:
        cat = unicodedata.category(ch)
        if cat == "Nd":
            out.append(str(unicodedata.digit(ch, 0)))
        elif cat[0] in "LNM":
            out.append(ch)
    return "".join(out)


def key_of(text: str, clause_path: list, columns: list | None = None, kind: str = "") -> str:
    h = hashlib.sha1(norm_text(text).encode("utf-8")).hexdigest()
    path = ">".join(norm_text(p) for p in (clause_path or []))
    cols = "|".join(norm_text(c) for c in (columns or []))
    return f"{h}|{path}|{cols}"


@dataclass
class Member:
    chunk_id: str
    document_id: str
    state: str = ""
    authority: str = ""
    page: int = 0
    anchor: list = field(default_factory=list)


@dataclass
class Canonical:
    canonical_id: str
    chunk: dict  # the first member's chunk (text, header, kind, ...)
    members: list = field(default_factory=list)

    @property
    def also_in(self) -> list:
        return [{"documentId": m.document_id, "state": m.state, "authority": m.authority, "page": m.page,
                 "anchor": m.anchor, "chunk_id": m.chunk_id} for m in self.members]

    @property
    def states(self) -> list:
        return sorted({m.state for m in self.members if m.state})

    @property
    def authorities(self) -> list:
        return sorted({m.authority for m in self.members if m.authority})

    @property
    def label(self) -> str:
        return "model_text" if self.members and all(m.authority.upper() == "BIS" for m in self.members) else ""

    def reachable(self, state: str | None = None, document_id: str | None = None) -> bool:
        """Would a search scoped to this state / document find the chunk?"""
        if document_id is not None and any(m.document_id == document_id for m in self.members):
            return True
        return state is not None and state in self.states


def dedupe(items: list) -> tuple:
    """items: [(chunk dict with chunk_id, text, clause_path?, columns, kind, page, anchors; Member)].
    Returns (canonicals, map rows). Order of first appearance is kept."""
    by_key: dict = {}
    order: list = []
    for chunk, mem in items:
        k = key_of(chunk["text"], chunk.get("clause_path") or _path_from_header(chunk), chunk.get("columns"), chunk.get("kind", ""))
        c = by_key.get(k)
        if c is None:
            c = Canonical(f"c{len(order):07d}", chunk)
            by_key[k] = c
            order.append(c)
        c.members.append(mem)
    rows = [{"canonical_id": c.canonical_id, "members": [{"chunk_id": m.chunk_id, "documentId": m.document_id, "page": m.page} for m in c.members]}
            for c in order]
    return order, rows


def _path_from_header(chunk: dict) -> list:
    """The clause part of 'State > Authority > Title > a > b': everything after
    the third segment (older runs stored only the header)."""
    parts = [p.strip() for p in (chunk.get("context_header") or "").split(" > ")]
    return parts[3:] if len(parts) > 3 else []


def near_duplicate_candidates(canonicals: list, prefix: int = 60, limit: int = 2000) -> list:
    """Report only: canonical chunks that share the first `prefix` normalised
    characters and a similar length but differ (small OCR/Kruti differences).
    A cheap bucket heuristic, not MinHash; MinHash >= 0.95 replaces it in the
    build."""
    buckets: dict = {}
    for c in canonicals:
        n = norm_text(c.chunk["text"])
        if len(n) < prefix:
            continue
        buckets.setdefault((n[:prefix], len(n) // 50), []).append(c.canonical_id)
    out = [ids for ids in buckets.values() if len(ids) > 1]
    return out[:limit]
