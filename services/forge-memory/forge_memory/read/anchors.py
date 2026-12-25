"""Where in a paper does "Table 7", "Annexure III" or "rule 12" stand? A number that stands twice (old and new text, two languages) keeps every place."""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field

from .labels import SISTERS, Label, mentions, tidy, titles_in

TITLED = ("table", "schedule", "annexure", "appendix", "form")
PAPERS = TITLED[1:]  # a part of the paper with its own pages, not one table
LIST_OF = 5  # so many titles in one passage: a list of contents, not the thing itself
MOST_PARTS, MOST_OF_PART = 6, 40  # pieces of one long table, and of an annexure or a rule
NUMBERED = re.compile(r"(?:^|\n)[\s|*\[\"“]*(?:(?:rule|regulation|section|clause|bye-?\s?law|नियम|धारा)\s*[-–:]?\s*)?(\d{1,3}(?:\.\d{1,3}){0,3}\s?-?[A-Z]?)\s?[.):–—-]+\s*(?=[\"“'(]?[A-Zऀ-ॿ(])", re.I)


@dataclass(frozen=True)
class Piece:
    id: int
    seq: int
    kind: str  # clause | table | page
    key: str | None
    heading: str
    body: str
    page: int
    title: str = ""


@dataclass(frozen=True)
class Place:
    pieces: tuple[int, ...]  # ids, first one first
    seq: int
    page: int


@dataclass
class Anchors:
    at: dict[Label, list[Place]] = field(default_factory=dict)

    def find(self, label: Label, away_from: Sequence[int] = ()) -> list[Place]:
        """All places with this number. An unknown "rule 12.3" is looked for as rule 12; "Annexure 3" also as "Appendix 3"."""
        tries = [label]
        if label.kind == "clause":
            steps = label.number.split(".")
            tries += [Label("clause", ".".join(steps[:n])) for n in range(len(steps) - 1, 0, -1)]
        elif label.kind in SISTERS:
            tries.append(Label(SISTERS[label.kind], label.number))
        for one in tries:
            places = [p for p in self.at.get(one, ()) if not set(p.pieces[:1]) & set(away_from)]
            if places:
                return places
        return []


def _runs(some: Sequence[Piece], order: Mapping[int, int], gap: int = 2) -> list[list[Piece]]:
    """Pieces that follow each other are one place."""
    runs: list[list[Piece]] = []
    for piece in sorted(some, key=lambda p: p.seq):
        if runs and order[piece.id] - order[runs[-1][-1].id] <= gap:
            runs[-1].append(piece)
        else:
            runs.append([piece])
    return runs


def anchors_of(pieces: Sequence[Piece]) -> Anchors:
    real = sorted((p for p in pieces if p.kind != "page"), key=lambda p: p.seq)
    order = {p.id: n for n, p in enumerate(real)}
    strong: dict[Label, list[Place]] = defaultdict(list)
    weak: dict[Label, list[Place]] = defaultdict(list)
    _tables(real, strong, weak)
    _parts(real, order, strong, weak)
    _clauses(real, order, strong, weak)
    last: dict[Label, list[Place]] = defaultdict(list)  # a form or drawing that was kept as one page of words
    for piece in pieces:
        titles = {label for label, _ in titles_in(piece.body, TITLED)} if piece.kind == "page" else set()
        for label in titles if len(titles) < LIST_OF else ():
            last[label].append(Place((piece.id,), piece.seq, piece.page))
    return Anchors({**last, **weak, **strong})


def _tables(real: Sequence[Piece], strong: dict[Label, list[Place]], weak: dict[Label, list[Place]]) -> None:
    current: tuple[tuple[Label, ...], list[Piece]] = ((), [])

    def close() -> None:
        for label in current[0]:
            strong[label].append(Place(tuple(p.id for p in current[1][:MOST_PARTS]), current[1][0].seq, current[1][0].page))

    for n, piece in enumerate(real):
        before = real[n - 1] if n else None
        if piece.kind != "table":
            titles = titles_in(piece.body, ("table",))
            follows = n + 1 < len(real) and real[n + 1].kind == "table"
            for label, start in titles if len(titles) < LIST_OF else ():
                if not (follows and len(piece.body) - start < 700):  # else it is the title of the table that comes next
                    weak[label].append(Place((piece.id,), piece.seq, piece.page))
            continue
        said = [label for text in (piece.title, piece.body[:400]) for label, _ in titles_in(text, ("table",))][:2]
        if not said and before and before.kind != "table":
            said = [label for label, start in titles_in(before.body, ("table",)) if len(before.body) - start < 700][-1:]
        if not said and before and before.kind != "table":  # "shall have the widths specified in the following Table X:"
            said = [m.label for m in mentions(before.body[-80:], ("table",)) if not re.sub(r"(?i)\b(?:below|hereunder|as follows|as under|given)\b|[\s.:;\-–—|)\"']", "", before.body[-80:][m.end:])]
        if not said:
            said = [label for label, _ in titles_in(piece.heading.split(" > ")[-1], ("table",))][:1] if not (current[1] and before is current[1][-1]) else []
        goes_on = bool(current[1]) and before is current[1][-1]
        if goes_on and (not said or set(said) & set(current[0])):
            current[1].append(piece)
            continue
        close()
        current = (tuple(dict.fromkeys(said)), [piece])
    close()


def _parts(real: Sequence[Piece], order: Mapping[int, int], strong: dict[Label, list[Place]], weak: dict[Label, list[Place]]) -> None:
    under: dict[Label, list[Piece]] = defaultdict(list)
    for piece in real:
        for label in {found[0][0] for step in piece.heading.split(" > ") if (found := titles_in(step, PAPERS))}:
            under[label].append(piece)
        titles = titles_in(piece.body, PAPERS)
        for label, _ in titles if len({label for label, _ in titles}) < LIST_OF else ():
            weak[label].append(Place((piece.id,), piece.seq, piece.page))
    for label, some in under.items():
        strong[label] += [Place(tuple(p.id for p in run[:MOST_OF_PART]), run[0].seq, run[0].page) for run in _runs(some, order, 3)]


def _clauses(real: Sequence[Piece], order: Mapping[int, int], strong: dict[Label, list[Place]], weak: dict[Label, list[Place]]) -> None:
    """A rule number counts in the body of the rules. The same number inside an annexure is another thing, and only taken when the body has none."""
    body: dict[Label, list[Piece]] = defaultdict(list)
    inside: dict[Label, list[Piece]] = defaultdict(list)
    for piece in real:
        if piece.key and piece.kind == "clause":
            number = tidy("clause", piece.key)
            if re.match(r"\d", number):
                in_part = any(titles_in(step, PAPERS) for step in piece.heading.split(" > "))
                (inside if in_part else body)[Label("clause", number)].append(piece)
        if piece.kind == "clause" and not piece.key:
            for hit in list(NUMBERED.finditer(piece.body))[:40]:
                weak[Label("clause", tidy("clause", hit[1]))].append(Place((piece.id,), piece.seq, piece.page))
    for label, some in {**inside, **body}.items():
        strong[label] += [Place(tuple(p.id for p in run[:MOST_OF_PART]), run[0].seq, run[0].page) for run in _runs(some, order, 4)]
