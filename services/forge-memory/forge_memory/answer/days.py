"""The day on which a rule must have counted: a project approved years ago stands under the rules of its time."""

from __future__ import annotations

import re
from datetime import date

FIRST = 1947


def day_of(text: str, today: date | None = None) -> tuple[date | None, str]:
    """The day and how well it is known: "day", "month", "year" (then a day in the middle is taken, and that must be said), "" for no day at all, "unclear" for one that can not be read."""
    text = text.strip()
    if not text:
        return None, ""
    found = re.fullmatch(r"(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?", text)
    if not found:
        return None, "unclear"
    year, month, day = int(found[1]), int(found[2] or 0), int(found[3] or 0)
    known = "day" if month and day else "month" if month else "year"
    try:
        got = date(year, month or 7, day or (15 if month else 1))
    except ValueError:
        return None, "unclear"
    today = today or date.today()
    if got.year < FIRST or got > today and (got.year, known) != (today.year, "year"):
        return None, "unclear"
    return min(got, today), known
