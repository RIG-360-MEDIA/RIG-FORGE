"""The title of a table as it is printed. The number and the name of a table often stand on two lines, and readers bring only one of them."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import replace
from statistics import median

from .seen import Seen
from .words import Word

CAPTION = re.compile(r"^\W*(?:extract of\s+)?(?:table|schedule|annexure|appendix|तालिका|सारणी|अनुसूची|परिशिष्ट)\s*(?:no\.?|संख्या|क्रमांक)?\s*[-–—:.]?\s*(?:[\d.]+|[ivxlc]+\b|[a-z]\b|[a-z]?[-–.]\s*\d)", re.I)
LEADS_TO = re.compile(r"\b(?:shall|following|as (?:below|under|follows|given)|given (?:below|under)|namely|tabulated|hereunder|(?:is|are) given)\b|निम्न|इस प्रकार|अनुसार", re.I)
LINES, WORDS = 3, 40  # a title is not longer
GAP = 2.6  # heights of a line between two lines of one title, and to the table


def _lines(words: Sequence[Word]) -> list[list[Word]]:
    out: list[list[Word]] = []
    for word in sorted(words, key=lambda w: (w.box[1] + w.box[3]) / 2):
        middle = (word.box[1] + word.box[3]) / 2
        if out and out[-1][0].box[1] <= middle <= out[-1][0].box[3]:
            out[-1].append(word)
        else:
            out.append([word])
    return [sorted(line, key=lambda w: w.box[0]) for line in out]


def _above(words: Sequence[Word], top: float) -> list[str]:
    """The lines right above the table, from top to bottom, as long as they stand close together."""
    out: list[str] = []
    edge = top
    for line in reversed(_lines([word for word in words if (word.box[1] + word.box[3]) / 2 < top])):
        high = median(word.box[3] - word.box[1] for word in line)
        if len(out) == LINES or edge - max(word.box[3] for word in line) > GAP * high:
            break
        out.append(" ".join(word.text for word in line))
        edge = min(word.box[1] for word in line)
    return out[::-1]


def titled(table: Seen, words: Sequence[Word], top: float) -> Seen:
    """words: what is typed on the page (nothing for a scan). top: upper edge of the table, share of the page."""
    lines = _above(words, top)
    for n in range(len(lines) - 1, -1, -1):
        own = lines[n:]
        if CAPTION.match(own[0]) and not any(LEADS_TO.search(line) for line in own) and len(" ".join(own).split()) <= WORDS:
            return replace(table, title=" ".join(own))
    if LEADS_TO.search(table.title) and not CAPTION.match(table.title):
        return replace(table, title="", intro=table.title)
    return table
