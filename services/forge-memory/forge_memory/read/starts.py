"""The day a paper itself names for its start: "They shall come into force with effect from the 1st June, 2012". Only its own start: an Act that quotes ten such days gives none."""

from __future__ import annotations

import re
from collections.abc import Iterable
from datetime import date

MONTHS = {name: n for n, names in enumerate(("january jan", "february feb", "march mar", "april apr", "may", "june jun", "july jul", "august aug", "september sept sep", "october oct", "november nov", "december dec"), 1)
          for name in names.split()}
DAY = (r"(?:(?P<d>\d{1,2})\s?(?:st|nd|rd|th)?\W{0,3}(?:day\s+)?(?:of\s+)?(?P<m>[A-Za-z]{3,9})\W{1,3}(?P<y>(?:19|20)\d\d)(?!\d)"
       r"|(?P<d2>\d{1,2})[./-](?P<m2>\d{1,2})[./-](?P<y2>(?:19|20)\d\d)(?!\d)|(?P<m3>[A-Za-z]{3,9})\s+(?P<d3>\d{1,2})\s?(?:st|nd|rd|th)?,?\s+(?P<y3>(?:19|20)\d\d)(?!\d))")
SENTENCE = re.compile(
    r"\b(?P<what>it|they|th(?:is|e|ese)\s+(?:said\s+)?(?:\w+\s+){0,3}?(?:notification|order|rules?|regulations?|bye-?\s?laws|amendments?|policy|scheme|act))\s+(?:shall|will)\s+(?:be\s+deemed\s+to\s+have\s+)?"
    r"(?:come|be\s+brought)\s+into\s+(?:force|operation|effect)\s+(?:on\s+and\s+)?(?:with\s+effect\s+)?(?:from|on|w\.?e\.?f\.?)\s+(?:the\s+)?" + DAY, re.I)


def _day(hit: re.Match[str]) -> date | None:
    d, m, y = (hit["d"], MONTHS.get(hit["m"].lower()) if hit["m"] else None, hit["y"]) if hit["d"] else (hit["d2"], hit["m2"], hit["y2"]) if hit["d2"] else (hit["d3"], MONTHS.get(hit["m3"].lower()), hit["y3"])
    try:
        return date(int(y), int(m), int(d)) if m else None
    except ValueError:
        return None


def starts_on(texts: Iterable[str], dated: date | None) -> tuple[date, str] | None:
    """The start and the words that say it. None when the paper names several days, or one that is years away from its own day."""
    found = {}
    for text in texts:
        for hit in SENTENCE.finditer(re.sub(r"\s+", " ", text)):
            if (day := _day(hit)) is None:
                return None
            found.setdefault(day, hit[0])
    if len(found) != 1 or dated is None:
        return None
    day, words = next(iter(found.items()))
    return (day, words) if day != dated and abs((day - dated).days) <= 3 * 366 else None
