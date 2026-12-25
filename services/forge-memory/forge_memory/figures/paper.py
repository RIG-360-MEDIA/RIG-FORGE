"""All ready figures of one paper: each table and passage read with its labels, later changes worked in, and then every entry held against the others."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from typing import Any

from .agree import copies_agree, once, printed_there, steps_fit
from .cells import Gap, Read
from .changes import Later, later, worked_in
from .doubt import subjects_in
from .entry import Entry
from .labels import NotOfTheForm, labels_from
from .sentence import Passage, read_passage
from .source import Ground, Shelf
from .walk import ends_settled, last_name, walk

NO_LABELS, WHOSE = "the model gave no usable answer about it", "it is not certain which rule this change belongs to"


@dataclass(frozen=True)
class Found:
    entries: list[Entry]
    gaps: list[Gap]
    replaced: int = 0  # passages whose place a later paper has taken


def _safely(read: Callable[[], Read], piece: int) -> Read:
    try:
        return read()
    except NotOfTheForm as problem:
        return Read([], [Gap(piece, f"{NO_LABELS}: {problem}")])


def _changed(got: Read, ground: Ground, bodies: Mapping[int, str]) -> tuple[Read, bool]:
    what: Later = later(ground.changes, bodies)
    if what.gone:
        return Read(), True
    entries = worked_in(got.entries, what)
    return Read([one.because(WHOSE) for one in entries] if ground.own_tie not in ("", "sure") else entries, got.gaps, got.empty), False


def read_paper(shelf: Shelf, said: Mapping[int, Any]) -> Found:
    """said: piece -> what the model called its rows and columns; None where it gave nothing usable."""
    entries: list[Entry] = []
    empty: list[Entry] = []
    gaps, replaced, open_name = list(shelf.gaps), 0, {}
    for table in shelf.tables:
        table = replace(table, above=open_name.get(table.chain, ""))
        open_name[table.chain] = last_name(table)
        got, gone = _changed(_safely(lambda table=table: walk(table, labels_from(table, said.get(table.piece) or [])), table.piece), shelf.grounds[table.piece], shelf.bodies)
        entries, gaps, empty, replaced = entries + got.entries, gaps + got.gaps, empty + got.empty, replaced + gone
    for passage in shelf.passages:
        got, gone = _changed(_safely(lambda passage=passage: _passage(passage, said.get(passage.piece)), passage.piece), shelf.grounds[passage.piece], shelf.bodies)
        entries, gaps, replaced = entries + got.entries, gaps + got.gaps, replaced + gone
    out: list[Entry] = []
    for place in dict.fromkeys(shelf.grounds[one.piece].place for one in entries):
        here = once([one for one in entries if shelf.grounds[one.piece].place == place])
        blank = [one for one in empty if shelf.grounds[one.piece].place == place]
        out += copies_agree(ends_settled(steps_fit(here, blank), blank))
    return Found(printed_there(out, shelf.bodies), gaps, replaced)


def _passage(passage: Passage, answer: Any) -> Read:
    if not isinstance(answer, dict):
        raise NotOfTheForm("nothing")
    return read_passage(passage, answer)


def as_rows(shelf: Shelf, found: Found) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Entries and gaps for save_figures."""
    entries = []
    for one in found.entries:
        ground = shelf.grounds[one.piece]
        entries.append(one.as_json({"place": ground.place, "from": ground.from_day and ground.from_day.isoformat(), "to": ground.to_day and ground.to_day.isoformat(),
                                    "proofs": shelf.proofs, "clause": shelf.clauses.get(one.piece)}))
    return entries, [{"piece": one.piece, "row": one.row, "col": one.col, "type": one.type, "printed": one.printed, "why": one.why,
                      "about": list(one.about or ([one.type] if one.type else subjects_in(shelf.bodies.get(one.piece, "")))), "cases": [dict(case) for case in one.cases]} for one in found.gaps]


