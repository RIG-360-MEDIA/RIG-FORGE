"""Is a change certainly tied to its rule? Only when the changing paper itself cites the number or the date of the parent rule, and the spot is proven too.
A wrong tie puts a wrong change beside a rule, so every other tie is shown as "may belong to"."""

from __future__ import annotations

import re
from collections.abc import Collection
from datetime import date

from .days import DAY, day_of

SHORT_NUMBER = 5  # a number with fewer figures ("119") proves nothing without the word "No." before it


def _bare(text: str) -> str:
    return re.sub(r"[\W_]+", "", text.lower())


def _has_number(text: str, number: str) -> bool:
    hit = re.search(r"\d.*", number, re.S)
    if not hit or not (figures := re.sub(r"\D", "", hit[0])):
        return False
    if len(figures) >= SHORT_NUMBER:
        spelled = r"[\W_]{0,3}".join(re.escape(part) for part in re.findall(r"\d+|[^\W\d_]+", hit[0]))
        return bool(re.search(rf"(?<!\d){spelled}(?!\d)", text, re.I))
    letters = _bare(number[:hit.start()])
    near = r"(?:no|nos|number|संख्या|क्रमांक|सं)" if letters.endswith("no") or not letters else r"[\W_]{0,3}".join(map(re.escape, letters))
    return bool(re.search(rf"(?<![^\W\d_]){near}[\W_]{{0,4}}{re.escape(hit[0].strip())}(?![\d/])", text, re.I))


def cites_parent(text: str, numbers: Collection[str], days: Collection[date], own: date | None = None) -> str:
    """ "number", "date" or "": how the changing paper names the paper it changes. Its own day proves nothing."""
    if any(_has_number(text, number) for number in numbers if number):
        return "number"
    said = {day_of(hit) for hit in DAY.finditer(text)}
    return "date" if (set(days) & said) - {own, None} else ""


def is_certain(cited: str, spot: str) -> bool:
    """spot: "words" (the quoted old words stand there), "number" (exactly one place has this number), "missing" (old words are quoted and do not stand there), else a guess."""
    return bool(cited) and spot in ("words", "number")
