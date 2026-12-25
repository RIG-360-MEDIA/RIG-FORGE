"""Lists of contents: names of rules or chapters and the pages on which they begin. They are no tables."""

from __future__ import annotations

import re

from .seen import Seen

PAGES = re.compile(r"\b(?:pages?|pg)\b|पृष्ठ|पेज|पान क्र", re.I)
CONTENTS = re.compile(r"\b(?:contents|index)\b|विषय.?सूची|अनुक्रम", re.I)
NUMBER = re.compile(r"\W{0,2}(\d{1,4})(?:\s*[-–—]\s*\d{1,4})?\W{0,2}")
MARKED = re.compile(r"^\W*(?:rule|chapter|part|section|clause)?\s*[\d.]+(?:\s?-?[A-Za-z])?\b", re.I)
LEAST, LONG = 4, 8  # rows; without a word of pages a list must be long
LISTED = "it looks like a list of contents with page numbers"
NONE = "no table"


def rising(table: Seen) -> int:
    """How many rows have a page number at the end, when all of them do and the numbers only rise. 0: it is something else."""
    body = table.rows[table.heads:]
    last = [line[-1].strip() for line in body if line[-1].strip()]
    found = [NUMBER.fullmatch(text) for text in last]
    if table.width < 2 or len(body) < LEAST or len(last) < 0.6 * len(body) or not all(found):
        return 0
    pages = [int(one[1]) for one in found]
    named = sum(any(re.search(r"[^\W\d_]{3}", cell) for cell in line[:-1]) for line in body)
    return len(body) if pages == sorted(pages) and named >= 0.7 * len(body) else 0


def _figures_inside(table: Seen) -> bool:
    """Figures beside the number of the rule itself: measures, and so a real table."""
    return any(re.search(r"\d", MARKED.sub("", cell)) for line in table.rows[table.heads:] for cell in line[:-1])


def contents(table: Seen) -> str:
    """NONE: a list of contents. LISTED: it may be one, and nothing on the page says so. Empty: it is another thing."""
    rows = rising(table)
    if not rows:
        return ""
    if any(PAGES.search(line[-1]) for line in table.rows[:table.heads]) or CONTENTS.search(table.title):
        return NONE
    return LISTED if rows >= LONG and not _figures_inside(table) else ""
