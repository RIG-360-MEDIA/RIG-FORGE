"""The different cases on which figures hang."""

from __future__ import annotations

import re
from collections.abc import Sequence

from .check import Part, _figures

_CLASS = re.compile(r"\b([A-Z][A-Za-z()/]+(?: [A-Z][A-Za-z()/]+){0,2})\s*[-–—]?\s*['\"“‘]?(I{1,3}|IV|V|[A-F])\b")


def classes_of(parts: Sequence[Part]) -> tuple[str, ...]:
    """Names of the classes on which different figures hang: "Residential - A" and "Residential - B", or the names in front of the rows."""
    named = {f"{m[1]} {m[2]}": None for part in parts for m in _CLASS.finditer(part.words)}
    if not named:
        rows = [[cell.strip() for cell in part.words.strip().strip("|").split("|")] for part in parts if part.words.strip().startswith("|")]
        labels = [next((cell for cell in row if len(re.findall(r"[^\W\d_]", cell)) > 3 and not re.search(r"\d", cell)), "") for row in rows]
        named = dict.fromkeys(label for label in labels if label) if len({label for label in labels if label}) > 1 else {}
    return tuple(named)[:4]


def general_first(parts: Sequence[Part]) -> list[Part]:
    """One rule for everybody and beside it rules for special cases: the general one first. Nothing when there is no such one rule."""
    law = [part for part in parts if part.source.origin == "law"]
    special = [part for part in law if part.only_for or any(kind in ("scheme", "other") for kind, _ in part.only_if)]
    general = [part for part in law if part not in special]
    if any(part.only_if for part in general):  # it counts only for some plots or buildings: the person must be asked
        return []
    if not special or not general or really_differ(general) or len(law) < len(parts):
        return []
    return [*general, *special]


def _in_order(text: str) -> tuple[str, ...]:
    return tuple(figure for word in text.split() for figure in sorted(_figures(word)))


def really_differ(parts: Sequence[Part]) -> bool:
    """"Up to 300 sq m: 70 %" and "above 300 sq m: 70 %" are two rules with one answer: nobody has to be asked for the plot. Without figures the words decide."""
    told = {_in_order(part.text) for part in parts}
    if len(parts) >= 2 and len(told) == 1 and len(next(iter(told))) >= 2:
        return False
    return len(parts) >= 2 and len({(frozenset(_figures(part.text)), part.words) for part in parts}) >= 2
