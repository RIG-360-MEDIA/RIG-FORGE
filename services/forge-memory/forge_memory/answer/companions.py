"""A rule never goes out alone: the table it names is read with it, and its provisos, exceptions and bans are told with it."""

from __future__ import annotations

import logging
from collections.abc import Callable, Sequence
from dataclasses import replace

from ..search.along import Came
from ..search.found import Ask, Hit
from .beside import beside, forbids, pointing
from .check import Part
from .fits import Case
from .words import say

READ_FIRST, TARGETS = 8, 3  # passages whose pointers are followed, and passages that come in this way
FEW_POINTS, EACH, ALL = 2, 3, 8  # in a long answer every point brings fewer lines
log = logging.getLogger("forge.answer")

ComesAlong = Callable[[str, Sequence[int], Ask], Sequence[Came]]


class Companions:
    def __init__(self, along: ComesAlong | None = None) -> None:
        self.along = along

    def _came(self, seal: str, pieces: Sequence[int], ask: Ask | None) -> Sequence[Came]:
        """What helps an answer never stops one: when the links can not be read, the answer goes out without them, and the log says so."""
        if self.along is None or ask is None or not pieces:
            return ()
        try:
            return self.along(seal, list(dict.fromkeys(pieces)), ask)
        except Exception:
            log.exception("the links of a passage could not be read")
            return ()

    def named(self, seal: str, ask: Ask | None, hits: Sequence[Hit]) -> list[Hit]:
        """The tables and clauses to which the first passages point ("as given in Table 7") and that were not found themselves."""
        there, out = {hit.piece for hit in hits}, {}
        for one in self._came(seal, [hit.piece for hit in hits[:READ_FIRST] if hit.origin == "law"], ask):
            if one.way == "names" and one.hit and not one.several and one.hit.piece not in there:
                out.setdefault(one.hit.piece, one.hit)
        return list(out.values())[:TARGETS]

    def with_them(self, seal: str, ask: Ask | None, parts: Sequence[Part], case: Case, question: str, language: str) -> tuple[list[Part], list[str]]:
        """The points with what belongs to them, and lines about pointers that lead nowhere or to several places."""
        law = [part for part in parts if part.source.origin == "law" and part.source.kind != "sum"]
        came = self._came(seal, [part.source.piece for part in law], ask)
        told = " ".join(f"{part.text} {part.words} {part.shown}" for part in parts)
        seen: set[str] = set()
        out: list[Part] = []
        for part in parts:
            lines = [] if part not in law else self._of(part, [one for one in came if one.for_piece == part.source.piece], case, told, question)
            fresh = [line for line in lines if line[0] not in seen]
            fresh = fresh if len(law) <= FEW_POINTS else sorted(fresh, key=lambda line: not forbids(line[0]))[:EACH]
            fresh = fresh[:max(0, ALL - len(seen))]
            seen |= {words for words, _ in fresh}
            out.append(replace(part, beside=tuple(fresh)) if fresh else part)
        return out, _pointers(law, came, language)

    @staticmethod
    def _of(part: Part, came: Sequence[Came], case: Case, told: str, question: str) -> list[tuple[str, int]]:
        here = [(line, part.source.page) for line in beside(part.words, part.source, case, told, question)]
        there = [(line, one.hit.page) for one in came if one.way == "named_by" and one.hit for line in pointing(part.words, part.source, one.hit, one.said, case, question)]
        return [*here, *there]


def _pointers(parts: Sequence[Part], came: Sequence[Came], language: str) -> list[str]:
    """Only pointers that stand in the very words of the answer: the rest of the page is not our business."""
    lines, pages = [], {part.source.piece: part for part in parts}
    for piece, said in dict.fromkeys((one.for_piece, one.said) for one in came if one.way == "names"):
        part, these = pages.get(piece), [one for one in came if one.for_piece == piece and one.said == said and one.way == "names"]
        if part is None or said.lower() not in f"{part.words} {part.shown}".lower():
            continue
        found = sorted({one.hit.page for one in these if one.hit})
        if not found:
            lines.append(say("points_nowhere", language, page=part.source.page, said=said))
        elif these[0].several:
            lines.append(say("points_to_several", language, page=part.source.page, said=said, pages=", ".join(map(str, found))))
    return lines
