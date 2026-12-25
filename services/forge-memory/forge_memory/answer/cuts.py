"""Ways to a quicker answer, each behind its own switch, so that what it wins and what it costs can be measured one by one.

FORGE_CUTS="short_hand,sure_rule" turns two of them on. All are off as long as nobody has measured them."""

from __future__ import annotations

import os

CUTS = {
    "short_hand": "the first reading gets the 8 best passages, and less of each; nothing is called \"not there\" before all of them were read as before",
    "short_notes": "our model writes shorter notes to itself before it answers",
    "sure_rule": "no second look where the code already proves the point: one plain sentence that names all that is asked and hangs on nothing",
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
