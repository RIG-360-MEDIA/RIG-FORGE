"""The sentence above a table. Often it is the only one that says what the table is for ("corridors", "floors built with bought rights")."""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from collections.abc import Iterable, Sequence

LEAD = 420  # letters above a table
OPENS = re.compile(r"[:：-]\s*$|\b(?:below|following|under|namely|as given|as per|table)\b|निम्न|नीचे|तालिका|सारणी", re.I)  # the same as in the database: lead_ins


def last_lines(words: str, heading: str) -> str:
    """The end of a passage, from the start of a line or a sentence. What the heading says already is not said twice."""
    if len(words) > LEAD:
        cut = words[-LEAD:]
        start = re.search(r"\n|(?<=[.;:])\s", cut[:-60])
        words = cut[start.end():] if start else cut.split(" ", 1)[-1]
    return "\n".join(line.strip() for line in words.split("\n") if line.strip() and line.strip() not in heading)


def title_again(words: str, table_before: str) -> bool:
    """A long table repeats its title on the next page. That is not the sentence above the table."""
    squeezed = "".join(words.lower().split())
    return 0 < len(words.strip()) <= 200 and "".join(table_before.lower().split()).startswith(squeezed)


_SAYS = re.compile(r"table|annex|schedule|appendix|\bnote|\bform\b|तालिका|सारणी|अनुसूची|टिप्पणी", re.I)
SAME_ON = 3  # pages with the very same line


def _letters(words: str) -> str:
    return "".join(c for c in words.lower() if unicodedata.category(c)[0] in "LM")


def lines_on_top(bodies: Iterable[str]) -> set[str]:
    """What a gazette prints on every page ("GOVT. GAZ., SEPTEMBER 10, 2021"), known by its letters. The same rule as is_title_again in the database (law/0038)."""
    short = Counter(_letters(body) for body in bodies if len(body) <= 160 and not _SAYS.search(body))
    return {words for words, times in short.items() if times >= SAME_ON and len(words) >= 6}


def on_top(words: str, known: set[str]) -> bool:
    return len(words) <= 160 and _letters(words) in known


_ITEM = re.compile(r"\s*(?:\(?(?:[ivxlc]{1,8}|[a-z]{1,2}|\d{1,3}|[क-ह])\)|\d{1,3}(?:\.\d{1,3}){0,4}\.?(?=\s)|[•●▪➢–-](?=\s)|[\"“”‘'][\w ])", re.I)
_MEANS = re.compile(r"\bmeans?\b|\bshall (?:mean|include)\b|\bincludes\b|अभिप्रेत|तात्पर्य|अर्थ|अंतर्गत|सम्मिलित")
LONG_ITEM = 900  # letters of one definition in its search entry


def definitions(body: str) -> list[str]:
    """The single definitions of a passage that holds several of them. "Habitable room means a room of at least 9 sq m" is lost for a search when
    five other meanings stand around it. Empty for all other passages."""
    items: list[str] = []
    for line in body.split("\n"):
        if _ITEM.match(line) or not items:
            items.append(line.strip())
        else:
            items[-1] += f" {line.strip()}"
    told = [item[:LONG_ITEM] for item in items if len(item) >= 40 and _MEANS.search(item[:260])]
    return told if len(told) >= 2 else []


def words_above(words: str, passage: Sequence[float] | None, beside: Sequence[float] | None) -> str:
    """A table often stands in the middle of the passage before it, not under it. Then the last line of the passage belongs to the next table, and this one is
    named by a line further up. Where it stands on the page decides. The boxes are (left, bottom, right, top). The same rule in the database: words_above (law/0039)."""
    if not passage or not beside or len(passage) != 4 or len(beside) != 4 or beside[1] < passage[1] - 2:
        return words
    if beside[1] > passage[3] - 2:
        return ""
    part = max(0.0, passage[3] - beside[3]) / max(1.0, (passage[3] - passage[1]) - (min(beside[3], passage[3]) - beside[1]))
    found, best, place = "", None, 0
    for line in words.split("\n"):
        place += len(line) + 1
        gap = abs(min(1.0, place / max(1, len(words))) - part)
        if OPENS.search(line.strip()[-200:]) and (best is None or gap < best):
            found, best = words[:place - 1], gap
    return found


def lead_of(above: str, heading: str) -> str:
    """Empty when the passage above is an ordinary one that says nothing about a table."""
    return last_lines(re.sub(r"[ \t]+", " ", above.strip()[-600:]), heading) if OPENS.search(above.strip()[-200:]) else ""
