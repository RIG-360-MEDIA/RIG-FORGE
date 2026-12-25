"""Is a point already proved by the code alone? Only the plainest kind counts: one whole sentence of the page that names everything that is asked for,
with one figure, for everybody, without a condition. In all other cases our model looks a second time."""

from __future__ import annotations

import re
from collections.abc import Sequence

from .beside import BANS, LEANS, MEASURE, TIED, _shares, _topic
from .check import Part, _figures
from .fits import Case, fit, ranges_in

NAMES_ALL = 0.8  # so much of what is asked must stand in the sentence itself or right above it
ASKING = re.compile(r"\b(?:how|what|which|when|can|does|must|have|many|much|long|far|tell|want|need|please|keep|leave|give|minimum|maximum|least|most|my|our|house|building|plot)\b", re.I)


def proved_by_code(verdict: str, parts: Sequence[Part], question: str, case: Case) -> bool:
    """question: with its English words, because most papers are in English."""
    if verdict != "answer" or not 1 <= len(parts) <= 2:
        return False
    asked = _topic(ASKING.sub(" ", question))
    return bool(asked) and all(_plain_rule(part, asked, case) for part in parts)


def _plain_rule(part: Part, asked: set[str], case: Case) -> bool:
    source, words = part.source, part.shown or part.words
    if source.origin != "law" or source.kind == "sum" or source.changes or part.unclear or part.only_if or part.undecided or "|" in words or "..." in part.words:
        return False
    figures = _figures(re.sub(r"^\W*\d[\d.]*\W+", "", part.words))
    if len(figures) != 1 or not figures <= _figures(part.text):
        return False
    if LEANS.match(words) or TIED.search(words) or BANS.search(MEASURE.sub(" ", words)) or ranges_in(words):
        return False
    found = fit(words, source, case)
    if found.against or found.decides or found.unsure:
        return False
    there = _topic(f"{source.heading} {words}")
    return sum(_shares({word}, there) for word in asked) / len(asked) >= NAMES_ALL
