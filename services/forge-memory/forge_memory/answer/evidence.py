"""What was found for one question, numbered. It is kept outside the model's window."""

from __future__ import annotations

import re
from collections.abc import Sequence

from ..search.found import Hit
from ..search.shelf import Paper
from .check import Part, _figures
from .measures import bare_amounts
from .sums import MONEY


class Evidence:
    """Numbered sources of one question. The same passage keeps its number."""

    def __init__(self) -> None:
        self.hits: list[Hit] = []
        self.quotes: dict[int, list[Part]] = {}  # what was proven from a source, word for word
        self.based_on: dict[int, tuple[Hit, ...]] = {}
        self.papers: dict[int, tuple[Paper, int]] = {}  # papers the model was shown, and the place they count in when there is one
        self.found_for: dict[int, list[str]] = {}  # the places a source was looked up for: a rule of the state counts in many towns

    def add(self, hit: Hit, quote: Part | None = None) -> int:
        number = next((n for n, there in enumerate(self.hits, 1) if (there.origin, there.piece) == (hit.origin, hit.piece)), 0)
        if not number:
            self.hits.append(hit)
            number = len(self.hits)
        if quote is not None and (quote.words, _figures(quote.text)) not in [(part.words, _figures(part.text)) for part in self.quotes.setdefault(number, [])]:  # one table row can prove several things
            self.quotes[number].append(quote)
        return number

    def get(self, number: int) -> Hit | None:
        return self.hits[number - 1] if 1 <= number <= len(self.hits) else None

    def pages_of(self, numbers: Sequence[int]) -> tuple[Hit, ...]:
        """The real pages under these sources; a sum leads on to the pages of its own figures."""
        out: list[Hit] = []
        for number in numbers:
            hit = self.get(number)
            out += self.based_on.get(number, ()) if hit is not None and hit.origin == "sum" else [hit] if hit is not None else []
        return tuple({(h.origin, h.piece): h for h in out}.values())


_AMOUNT = re.compile(r"(?:\brs\.?|₹|`|\brupees|रु[०.]?|रुपय[ेा])\s*([\d,]++(?:\.\d+)?+)(?!\s*(?:/-)?\s*(?:per\b|a\s+sq|/\s*sq|प्रति))"
                     r"|([\d,]++(?:\.\d+)?+)\s*(?:/-|rs\b|rupees|rupaye|₹|रुपय)(?!\s*(?:per\b|/|प्रति))", re.I)


def _amounts(text: str) -> set[float]:
    """Sums of money that stand for themselves; a rate for every square metre is none."""
    found = {(m[1] or m[2]).replace(",", "").rstrip(".") for m in _AMOUNT.finditer(text)}
    return {float(figure) for figure in found if figure}


def _asked_for(text: str, page: Hit) -> set[float]:
    """Amounts of money in these words. In a table of fees they stand without a sign: there the table must speak of money."""
    return _amounts(text) | (bare_amounts(text) if MONEY.search(f"{page.heading}\n{page.body}") else set())
