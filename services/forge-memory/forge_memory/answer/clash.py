"""Two papers that both count say the same thing with other figures. Nobody but the authority can settle that: both are shown side by side."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

from ..read.letters import whole_words
from ..search.found import Hit
from .beside import _NUMBER
from .careful import likeness
from .check import Part, _figures, _sentences
from .fits import Case, fit
from .measures import _cells, table_top

ALIKE, TITLES, WORDS, MOST = 0.8, 0.75, 4, 2  # of the words of both sentences; of the titles of both tables; words a sentence must have; clashes that are told


@dataclass(frozen=True)
class Clash:
    ours: Hit
    our_words: str
    other: Hit
    words: str


def _bare(sentence: str) -> str:
    return re.sub(_NUMBER, "", sentence, flags=re.I).strip()


def _rivals(source: Hit, hits: Sequence[Hit]) -> list[Hit]:
    """Papers of the same place that count beside this one and are not tied to it as its change."""
    return [hit for hit in hits if hit.origin == "law" and hit.file != source.file and hit.place == source.place and (hit.only_in or "") == (source.only_in or "")
            and hit.piece not in source.changes and source.piece not in hit.changes
            and not (source.code == "change" and hit.dated and source.dated and hit.dated < source.dated)]


def _differ(one: str, two: str) -> bool:
    """Other figures for the same case. Where all figures of one stand in the other it is only cut shorter; where several differ and none is shared, it is another case."""
    a, b = _figures(one), _figures(two)
    return bool(a and b) and not (a <= b or b <= a) and (bool(a & b) or len(a) == 1 or len(b) == 1)


def _sentence(words: str, other: Hit, case: Case) -> str:
    mine = _bare(words)
    if len(whole_words(mine, 4)) < WORDS or not _figures(mine):
        return ""
    for line in _sentences(other.body):
        bare = _bare(line)
        if not line.startswith("|") and _differ(mine, bare) and min(likeness(mine, bare), likeness(bare, mine)) >= ALIKE and not fit(line, other, case).against:
            return " ".join(line.split())
    return ""


_SERIAL = re.compile(r"\W*(?:\d{1,3}|[a-z]|[ivxlc]{1,5}|)\W*", re.I)


def _plain(cell: str) -> str:
    return re.sub(r"\W+", " ", cell.lower()).strip()


def _label(cells: Sequence[str]) -> int:
    """How many cells at the start say what the row is about: behind a serial number ("4") the name of the thing belongs to it."""
    return 2 if len(cells) > 2 and _SERIAL.fullmatch(cells[0]) and re.search(r"[^\W\d_]{3}", cells[1]) else 1


def _row(words: str, source: Hit, other: Hit, said: str = "") -> str:
    """The row about the same thing in a table with the same titles, when it has another figure. said: the point made from our row; where the other row
    gives the same figure in the same column, the two agree on what was asked."""
    tops = table_top(source.body), table_top(other.body)
    if other.kind != "table" or min(likeness(tops[0], tops[1]), likeness(tops[1], tops[0])) < TITLES:
        return ""
    mine = _cells(words)
    label = _label(mine)
    used = [n for n, cell in enumerate(mine) if n >= label and _figures(cell) & _figures(said)]
    for line in other.body.split("\n"):
        cells = _cells(line) if line.startswith("|") else []
        if len(cells) != len(mine) or len(mine) <= label or _plain(cells[label - 1]) != _plain(mine[label - 1]):
            continue
        look_at = used or range(label, len(mine))
        ours, theirs = (_figures(" ".join(row[n] for n in look_at)) for row in (mine, cells))
        if theirs and ours != theirs:
            return line.strip()
    return ""


def clashes(parts: Sequence[Part], hits: Sequence[Hit], case: Case) -> list[Clash]:
    out: dict[tuple[str, str], Clash] = {}
    for part in parts:
        if part.source.origin != "law" or part.source.kind == "sum":
            continue
        ours = part.shown or part.words
        for other in _rivals(part.source, hits):
            row = "|" in part.words
            words = _row(ours if "|" in ours else part.words, part.source, other, part.text) if row else _sentence(ours, other, case)
            if words and not any(words in told.words for told in parts):  # an answer that gives both figures itself needs no second telling
                out.setdefault((part.source.file, other.file), Clash(part.source, ours, other, words))
    return list(out.values())[:MOST]
