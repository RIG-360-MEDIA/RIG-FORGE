"""Which printed "24." starts rule 24, and which is only point 24 of a list, a form or the table of contents?

One number alone does not tell. All numbers of a paper together do: the rules run 1, 2, 3 ... through the whole paper,
a list inside rule 24 runs 1, 2, 3 and then the paper goes on with 25. So the best run through the paper is looked for, once."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

TITLE = re.compile(r"^[^\n]{3,150}?[.:।]?\s?[-–—]{1,2}\s?(?=\W*\S)")  # "Height of buildings.—(1) ..."
BEGINS = re.compile(r"\bshort\s+title\b|\bmay\s+be\s+called\b|संक्षिप्त\s+नाम|\btitle\b.{0,40}\bcommencement\b", re.I)
CONTENTS_LINE = 170  # letters: an entry of a table of contents is short
SAME_LETTERS = 14  # so many letters of a title say that it is the same title
MOST_GAP = 40  # missing numbers in a row that a run may jump over: pages may be lost, rules may be omitted
MISSING, AGAIN = 0.4, 3.0  # what one missing number costs, and what a new beginning costs
PLAIN, TITLE_MORE, LONG_MORE = 1.0, 1.0, 1.0
LONG = 200


@dataclass(frozen=True)
class Mark:
    """A number at the start of a block."""

    at: int  # place of the block
    number: int
    letter: str
    dotted: bool  # 4.2.1: it says itself that it belongs to 4
    heading: bool
    text: str  # what stands behind the number
    size: int = 0  # letters up to the next number: a rule says something, a point of a form is a few words


def _letters(text: str) -> str:
    return re.sub(r"[\W\d_]+", "", text.lower())[:SAME_LETTERS]


def contents(marks: Sequence[Mark]) -> set[int]:
    """Entries of a table of contents: short, and the same number with the same title comes again further on."""
    later: set[tuple[int, str, str]] = set()
    out: set[int] = set()
    for mark in reversed(marks):
        same = (mark.number, mark.letter, _letters(mark.text))
        if len(same[2]) < 5:
            continue
        if same in later and len(mark.text) < CONTENTS_LINE:
            out.add(mark.at)
        later.add(same)
    return out if len(out) >= 3 else set()


def _worth(mark: Mark) -> float:
    if mark.dotted:
        return PLAIN
    return PLAIN + TITLE_MORE * bool(mark.heading or TITLE.match(mark.text)) + LONG_MORE * (mark.size >= LONG)


def _follows(before: tuple[int, str], mark: Mark) -> float | None:
    """What it costs to go from one number to the next; None when it can not be the next."""
    step = mark.number - before[0]
    if step == 0:
        return 0.0 if mark.dotted or mark.letter > before[1] else None
    return MISSING * (step - 1) if 0 < step <= MOST_GAP else None


def rules(marks: Sequence[Mark]) -> set[int]:
    """The places of the blocks that start a rule of the paper: the best run of numbers from its first page to its last."""
    left_out = contents(marks)
    score: list[float] = []
    came: list[int | None] = []
    last_with: dict[tuple[int, str], int] = {}  # the best run that ends with this number
    best: int | None = None
    some = [mark for mark in marks if mark.at not in left_out]
    for n, mark in enumerate(some):
        ways: list[tuple[float, int | None]] = [(-min(MISSING * (mark.number - 1), AGAIN), None)]
        for before, i in last_with.items():
            if (cost := _follows(before, mark)) is not None:
                ways.append((score[i] - cost, i))
        if best is not None and mark.number == 1 and not mark.dotted and BEGINS.search(mark.text[:200]):
            ways.append((score[best] - AGAIN, best))  # a second set of rules behind the first
        value, way = max(ways, key=lambda one: one[0])
        score.append(value + _worth(mark))
        came.append(way)
        key = (mark.number, mark.letter)
        if key not in last_with or score[n] >= score[last_with[key]]:
            last_with[key] = n
        if best is None or score[n] > score[best]:
            best = n
    out: set[int] = set()
    while best is not None:
        out.add(some[best].at)
        best = came[best]
    return out
