"""Where in a paper does "Table 7", "Annexure III" or "rule 12" stand? A number that stands twice (old and new text, two languages) keeps every place."""

from __future__ import annotations

import re
from bisect import bisect_left
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace

from .contents import numbers_of, rows_of, titles_found
from .labels import SISTERS, Label, mentions, tidy, titles_in

TITLED = ("table", "schedule", "annexure", "appendix", "form")
PAPERS = TITLED[1:]  # a part of the paper with its own pages, not one table
LIST_OF = 5  # so many titles in one passage: a list of contents, not the thing itself
MOST_LOST, MOST_BETWEEN = 3, 12  # so many numbers may be lost in a row, within so many pieces
MOST_PARTS, MOST_OF_PART = 6, 40  # pieces of one long table, and of an annexure or a rule
NUMBERED = re.compile(r"(?:^|\n)[\s|*\[\"“]*(?:(?:rule|regulation|section|clause|bye-?\s?law|नियम|धारा)\s*[-–:]?\s*)?(\d{1,3}(?:\.\d{1,3}){0,3}\s?-?[A-Z]?)\s?[.):–—-]+\s*(?=[\"“'(]?[A-Zऀ-ॿ(])", re.I)

OF_A_CHANGE = re.compile(r"^[\s\W]*(?:\d{1,3}\W+)?(?:amendment|insertion|substitution|omission|deletion|addition)s?\s+(?:of|in|to)\b", re.I)


# A form, or an annexure "[see rule 9]": its numbers are never the rules themselves, even where the rules lost theirs. A whole rulebook printed as "Annexure" is.
CONTENTS_ROW = re.compile(r"^.*\|\s*\d{1,3}\s*\|\s*$")  # "50. First Schedule: Forms | 29 |": a line of the list of contents
UNDER_A_RULE = re.compile(r"^\W*(?:नियम|धारा|विनियम)\W{0,3}\d+\w?\W{0,3}(?:के\s+(?:अधीन|अनुसार|अंतर्गत|अन्तर्गत))")  # "a certificate under rule 37 ..." is not rule 37
FILLED_IN = re.compile(r"^\W*form\b|^\W*(?:प्ररूप|प्रपत्र)|(?:annexure|appendix|schedule|परिशिष्ट|अनुसूची|अनुलग्नक).{0,25}[\[(]\s*(?:see|vide|refer|under|rules?|regulations?|clause|bye-?\s?law|नियम|देखें|धारा)|^\W*(?:परिशिष्ट|अनुसूची|अनुलग्नक).{0,40}देखि", re.I)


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
    inside: bool = False  # a number inside an annexure or in the text of a change, while the paper has rules of its own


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
        if label.kind in ("table", "form") and label.number[-1:].isdigit():  # "Table 6" where the paper has 6-A and 6-B
            parts = [p for one, some in self.at.items() if one.kind == label.kind and re.fullmatch(re.escape(label.number) + "[A-H]", one.number) for p in some]
            return sorted((p for p in parts if not set(p.pieces[:1]) & set(away_from)), key=lambda p: p.seq)
        return []

    def only_itself(self, label: Label, piece: int) -> bool:
        """ "see rule 12(3)" inside rule 12, "Table 5" above Table 5: nothing else to bring."""
        return any(piece in place.pieces for place in self.find(label))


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
        titles = titles_in(piece.body, PAPERS) if piece.kind != "table" else [
            (label, start) for label, start in titles_in(piece.body, PAPERS) if not CONTENTS_ROW.match(piece.body[start:].split("\n")[0])]
        for label, _ in titles if len({label for label, _ in titles}) < LIST_OF else ():
            weak[label].append(Place((piece.id,), piece.seq, piece.page))
    for label, some in under.items():
        strong[label] += [Place(tuple(p.id for p in run[:MOST_OF_PART]), run[0].seq, run[0].page) for run in _runs(some, order, 3)]


def _clauses(real: Sequence[Piece], order: Mapping[int, int], strong: dict[Label, list[Place]], weak: dict[Label, list[Place]]) -> None:
    """A rule number counts in the body of the rules. The same number inside an annexure is another thing, and only taken when the body has none."""
    body: dict[Label, list[Piece]] = defaultdict(list)
    inside: dict[Label, list[Piece]] = defaultdict(list)
    forms: set[int] = set()
    for piece in real:
        if piece.key and piece.kind == "clause" and not UNDER_A_RULE.match(piece.body):
            number = tidy("clause", piece.key)
            if re.match(r"\d", number):
                steps = piece.heading.split(" > ")
                filled = any(FILLED_IN.search(step) for step in steps)
                in_part = filled or any(titles_in(step, PAPERS) for step in steps) or OF_A_CHANGE.match(piece.heading.split(" > ")[-1] or piece.body[:80])
                (inside if in_part else body)[Label("clause", number)].append(piece)
                forms |= {piece.id} if filled else set()
        own = re.match(r"\d+", tidy("clause", piece.key)) if piece.key else None
        if piece.kind == "clause":
            for hit in list(NUMBERED.finditer(piece.body))[:40]:
                if piece.key and not (own and int(own[0]) < int(re.match(r"\d+", hit[1])[0]) <= int(own[0]) + 15):
                    continue  # numbers of a list inside a rule; the rules that follow in the same passage go up
                weak[Label("clause", tidy("clause", hit[1]))].append(Place((piece.id,), piece.seq, piece.page, bool(FILLED_IN.search(piece.heading))))
    lists = {p.id for p in real[:len(real) // 4 + 3] if rows_of(p.body)}
    titles = numbers_of(p.body for p in real if p.id in lists)
    for piece in real if titles else ():
        for number in titles_found(piece.body, titles) if piece.id not in lists and piece.kind == "clause" else ():
            label = Label("clause", tidy("clause", number))
            if label not in body:
                weak[label].insert(0, Place((piece.id,), piece.seq, piece.page))
                inside.pop(label, None)
    chain = _in_order([(p.seq, int(label.number)) for label, some in body.items() if label.number.isdigit() for p in some])
    _doubt_out_of_turn(weak, chain)
    for label, place in _between(body, real, order):
        if label not in inside:
            weak.setdefault(label, []).append(place)
    for label, some in {**inside, **body}.items():
        strong[label] += [Place(tuple(p.id for p in run[:MOST_OF_PART]), run[0].seq, run[0].page, run[0].id in forms or label not in body and bool(body) and "." not in label.number) for run in _runs(some, order, 4)]
    _doubt_out_of_turn(strong, chain)


def _in_order(some: Sequence[tuple[int, int]]) -> list[tuple[int, int]]:
    """The longest row of (place, number) in which both only go up: the real run of the rules. "1. 2. 3." of a list in the middle falls out of it."""
    ends: list[int] = []  # smallest number at which a row of this length ends
    at: list[int] = []
    back: list[int] = []
    ordered = sorted(set(some), key=lambda pair: (pair[0], -pair[1]))
    for n, (_, number) in enumerate(ordered):
        spot = bisect_left(ends, number)
        back.append(at[spot - 1] if spot else -1)
        ends[spot:spot + 1] = [number]
        at[spot:spot + 1] = [n]
    out, n = [], at[-1] if at else -1
    while n >= 0:
        out.append(ordered[n])
        n = back[n]
    return out[::-1]


def _doubt_out_of_turn(found: dict[Label, list[Place]], chain: Sequence[tuple[int, int]]) -> None:
    """ "6." behind rule 140 is a line of a form, not rule 6."""
    if len(chain) < 5:
        return
    for label, places in found.items():
        if label.kind == "clause" and (hit := re.fullmatch(r"(\d+)[a-z]?", label.number)):  # "6.3" says itself where it belongs
            n = int(hit[1])
            for spot, place in enumerate(places):
                wrong = sum((number < n) != (seq < place.seq) for seq, number in chain if number != n)
                if wrong > max(2, 0.06 * len(chain)):
                    places[spot] = replace(place, inside=True)
            places.sort(key=lambda place: place.inside)


def _between(body: Mapping[Label, Sequence[Piece]], real: Sequence[Piece], order: Mapping[int, int]) -> list[tuple[Label, Place]]:
    """Rule 38 and rule 40 are known and 39 is not: its text stands between them, the reader only lost the number."""
    rows: dict[str, dict[int, Piece]] = defaultdict(dict)
    for label, some in body.items():
        before, _, last = label.number.rpartition(".")
        if last.isdigit():
            rows[before][int(last)] = min(some, key=lambda p: p.seq)
    out = []
    for before, there in rows.items():
        numbers = sorted(there)
        for a, b in zip(numbers, numbers[1:], strict=False):
            first, end = order[there[a].id], order[there[b].id]
            if 1 < b - a <= MOST_LOST + 1 and 0 < end - first <= MOST_BETWEEN:
                span = real[first + 1:end] or real[first:end]
                out += [(Label("clause", f"{before}.{n}" if before else str(n)), Place(tuple(p.id for p in span), span[0].seq, span[0].page)) for n in range(a + 1, b)]
    return out
