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


def really_differ(parts: Sequence[Part]) -> bool:
    return len(parts) >= 2 and len({(frozenset(_figures(part.text)), part.words) for part in parts}) >= 2
