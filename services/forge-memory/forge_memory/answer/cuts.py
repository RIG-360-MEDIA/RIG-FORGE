"""Ways to a quicker answer, each behind its own switch, so that what it wins and what it costs can be measured one by one.

FORGE_CUTS="short_hand,short_notes" turns two of them on. All are off as long as nobody has measured them.

Tried and left out: no second look where code proves the point. On 454 practice points code could tell only 17 of 292 right ones apart from the wrong ones.
And only the 8 best passages: for 20 of 102 practice questions the deciding words were then not handed over. With all of them, cut shorter, it is 10 of 101."""

from __future__ import annotations

import os

CUTS = {
    "short_hand": "the first reading gets less of each passage; nothing is called \"not there\" before they were read as long as before",
    "short_notes": "our model writes shorter notes to itself before it answers",
    "tries_together": "when the first reading found nothing, the closer readings go side by side instead of one after the other; the same one counts as before",
    "code_beside": "code alone ranks the sentences beside a rule, our model is not asked which of them belong",
}


def on(name: str) -> bool:
    if name not in CUTS:
        raise KeyError(name)
    return name in os.environ.get("FORGE_CUTS", "").replace(" ", "").split(",")


def check_names() -> None:
    """A switch with a slip in its name would silently measure nothing."""
    strange = {name for name in os.environ.get("FORGE_CUTS", "").replace(" ", "").split(",") if name} - set(CUTS)
    if strange:
        raise ValueError(f"unknown in FORGE_CUTS: {', '.join(sorted(strange))}")
