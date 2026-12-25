"""Which letter answers which, and which papers belong to an approval: told by reference numbers and dates on the papers.

A link is a fact only when the number is a telling one, exactly one paper carries it as its own and the dates agree."""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass

# "Your ref: X", "with reference to your letter no. X dated ...": the number of somebody else's paper.
CITED = re.compile(r"(?:your\s+ref(?:erence)?\.?|(?:with\s+)?reference\s+(?:is\s+made\s+)?to\s+(?:your|the|our)?\s*(?:above\s+)?(?:letter|memo|order|notice|approval|sanction)|"
                   r"(?:your|vide)\s+(?:letter|memo|order|notice)|in\s+reply\s+to\s+(?:your\s+)?(?:letter|memo))\s*(?:no\.?|number|bearing\s+no\.?)?\s*[:\-]?\s*"
                   r"(?P<no>[A-Za-z0-9][A-Za-z0-9./\-_()]{3,50}\d[A-Za-z0-9./\-_()]*|\d[A-Za-z0-9./\-_()]{4,50})", re.I)
OWN = re.compile(r"(?m)^\s*(?:our\s+ref(?:erence)?\.?|ref(?:erence)?\.?|letter|memo)\s*(?:no\.?|number)?\s*[:\-]\s*(?P<no>[^\s,;]{4,60})", re.I)
APPROVAL = re.compile(r"\b(?:approval|sanction|permit|noc|file|memo|order)\s*(?:no\.?|number)\s*[:\-]?\s*(?P<no>[A-Za-z0-9][A-Za-z0-9./\-_()]{3,60})", re.I)


@dataclass(frozen=True)
class Paper:
    item: int
    words: str
    dated: str | None = None  # date on the paper, YYYY-MM-DD
    kind: str | None = None  # doc_type of its card


@dataclass(frozen=True)
class Link:
    from_item: int
    to_item: int
    kind: str  # answers, belongs_to_approval
    reference: str
    sure: float


def number(text: str) -> str | None:
    """A reference number as compared: telling ones only (long, or with a slash, and with a digit)."""
    plain = re.sub(r"[\s().\-_]+$", "", text).casefold()
    squashed = re.sub(r"[^0-9a-z/]", "", plain)
    return squashed if any(c.isdigit() for c in squashed) and (len(squashed) >= 6 or "/" in squashed and len(squashed) >= 4) else None


def numbers(pattern: re.Pattern, text: str) -> set[str]:
    return {found for hit in pattern.finditer(text[:6000]) if (found := number(hit["no"]))}


def links_of(papers: Iterable[Paper]) -> list[Link]:
    held = list(papers)
    own: dict[str, list[Paper]] = {}
    approvals: dict[str, list[Paper]] = {}
    for p in held:
        cited = numbers(CITED, p.words)
        for found in numbers(OWN, p.words) - cited:
            own.setdefault(found, []).append(p)
        if p.kind == "approval":
            for found in numbers(APPROVAL, p.words) - cited:
                approvals.setdefault(found, []).append(p)
    out: dict[tuple[int, int, str], Link] = {}
    for p in held:
        for ref in sorted(numbers(CITED, p.words) | numbers(APPROVAL, p.words)):
            for kind, table in (("belongs_to_approval", approvals), ("answers", own)):
                others = [o for o in table.get(ref, ()) if o.item != p.item]
                if len(others) != 1 or (kind == "answers" and ref not in numbers(CITED, p.words)) or (kind == "belongs_to_approval" and p.kind == "approval"):
                    continue
                o = others[0]
                if p.dated and o.dated and p.dated < o.dated:
                    continue  # nothing answers a paper that was written later
                out[p.item, o.item, kind] = Link(p.item, o.item, kind, ref, 0.9 if p.dated and o.dated else 0.7)
    return list(out.values())
