"""The sentence above a table. Often it is the only one that says what the table is for ("corridors", "floors built with bought rights")."""

from __future__ import annotations

import re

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


def lead_of(above: str, heading: str) -> str:
    """Empty when the passage above is an ordinary one that says nothing about a table."""
    return last_lines(re.sub(r"[ \t]+", " ", above.strip()[-600:]), heading) if OPENS.search(above.strip()[-200:]) else ""
