"""For whom could a doubtful entry, or a cell that gave none, be a rule? A ready figure is only told when nothing doubtful could cover the same case (answer/ready.py), so here a thing
that is not known stays open: an open condition may cover everybody."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from .steps import Step, _plain
from .subjects import COVER, COVER_WORDS, FAR, FAR_WORDS, GAP, GAPS, HEIGHT, HEIGHT_WORDS, PARKING, PARKING_SHARE, PARKING_WORDS, SUBJECTS, sides_named

# With one of these reasons a condition that was read may be the wrong one, or only one of several. All others only add to a case or doubt the figure itself.
USE_OPEN = {"it names a near kind of use only", "row and column name two different uses", "two rows stand in one", "the model gave its case two names"}
STEPS_OPEN = {"no word on the page backs the name of its case", "model and program read its case differently", "two rows stand in one", "the model gave its case two names"}
NAME_OPEN = {"no word for a gap stands with it", "its heading names another side", "its heading names no side", "no word for floor area ratio stands with it", "no word for this figure stands with it",
             "the model gave this column two names", "one cell stands for several different figures"}
EXTRA_OPEN = {"nothing there speaks of extra floor area", "the model gave this column two names"}
TWO_CASES = "two places name two different cases"


def subjects_in(text: str, *, heading: bool = False) -> tuple[str, ...]:
    """Which of the wanted figures a text may speak of. Nothing recognised: any of them. heading: one heading or half a sentence, which names its sides; a whole page may name one and mean all."""
    sides = sides_named(GAP.sub(" ", text)) if heading else frozenset()
    found = [*(side for side in GAPS if side in sides), *(GAPS if GAP.search(text) and not sides else ()), *(name for name, words in ((FAR, FAR_WORDS), (COVER, COVER_WORDS), (HEIGHT, HEIGHT_WORDS)) if words.search(text)),
             *((PARKING, PARKING_SHARE) if PARKING_WORDS.search(text) else ())]
    return tuple(found or SUBJECTS)


def may_be(type_id: str, why: Sequence[str], words: str) -> tuple[str, ...]:
    """A label that the page does not back may hide a figure of another name. words: the heading over it."""
    pair = (PARKING, PARKING_SHARE) if type_id in (PARKING, PARKING_SHARE) else ()  # places or area: two ways to say one rule
    return tuple(dict.fromkeys([type_id, *pair, *(subjects_in(words, heading=True) if NAME_OPEN & set(why) else ())]))


def told(step: Step) -> dict[str, Any]:
    """In the same shape in which the library gives the conditions of an entry."""
    return {"low": _plain(step.low) or None, "high": _plain(step.high) or None, "with_low": step.with_low is not False, "with_high": step.with_high is not False}


def could_be_for(steps: Mapping[str, Step], choices: Mapping[str, str], why: Sequence[str]) -> dict[str, dict[str, Any]]:
    """The conditions that surely limit it. What is left out here is open."""
    reasons = set(why)
    ranges = {} if STEPS_OPEN & reasons else {name: told(step) for name, step in steps.items() if f"{TWO_CASES} ({name})" not in reasons}
    kind = {"kind": {"choice": "with extra"}} if choices.get("kind") == "with extra" and not EXTRA_OPEN & reasons else {}  # bought floor area is no rule for somebody who buys none
    return ranges | kind | ({} if USE_OPEN & reasons else {name: {"choice": choice} for name, choice in choices.items() if name != "kind"})
