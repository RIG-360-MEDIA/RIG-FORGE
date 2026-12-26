"""For the screens of the app beside the chat: search passages, list the papers of a place, read one paper, search the office files.
Nothing is written here. Which paper may be read, which one counts and where is decided by the database functions, like in the chat."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date
from typing import Any

from ..answer.known import Known
from ..answer.open import Desk, FirmDesk
from ..answer.place import Place
from ..read.places import COUNTRY
from ..search.found import Ask, Hit
from ..search.looked import GOOD, PARTLY
from ..search.office import Person
from ..search.shelf import Paper, Shelf

AT_MOST = 80  # so many passages the database gives at once (pieces_on)
MOST_PAGES = 40  # of one paper in one call
ALL_CODES = ("latest", "change", "stopped", "draft", "replaced", "not_sure")  # to read a paper, not to answer from it: its standing goes along


def source_of(hit: Hit) -> dict[str, Any]:
    return {"origin": hit.origin, "piece": hit.piece, "paper": hit.paper, "page": None if hit.kind == "name" else hit.page, "spots": hit.spots, "dated": hit.dated and hit.dated.isoformat(),
            "clause": hit.clause, "project": hit.project, "standing": hit.words, "place": hit.of_place, "read_from": hit.how}


def passage_of(hit: Hit) -> dict[str, Any]:
    """A source with its words. changed: a later paper changes it or may change it; that paper stands in the same list when it may be shown."""
    return {**source_of(hit), "heading": hit.above, "body": hit.body, "kind": hit.kind, "code": hit.code, "only_in": hit.only_in,
            "table": _table(hit),
            "changed": bool(hit.changes or hit.maybe_changed_by or hit.unplaced or hit.unseen_change)}


def _table(hit: Hit) -> str:
    """How far a table was held against its page: "" for plain text, else sure, partly or unchecked."""
    if hit.kind != "table" or hit.origin != "law":
        return ""
    return "sure" if hit.look == GOOD else "partly" if hit.look == PARTLY else "unchecked"


def country_of(places: Known) -> int | None:
    """The country itself: rules that count everywhere. None in a library that does not know it."""
    found = places.named(COUNTRY)
    return found.id if found and places.by_id[found.id][1] is None else None


def meant(places: Known, question: str) -> Place | None:
    """The one place a question names itself. Several names, or none: no place."""
    named = places.said_in(question)
    return places.named(named[0]) if len(named) == 1 else None


def search(law: Desk, seal: str, question: str, place: Place, how_many: int, day: str | None = None) -> list[dict[str, Any]]:
    found = law.finder.find(seal, Ask(question, place.id, day, (), how_many, place.strict))
    return [passage_of(hit) for hit in found.hits]


def papers(law: Desk, seal: str, place: Place, country: int | None) -> list[dict[str, Any]]:
    """The papers of one state with its towns, without those of the whole country; for the country only its own; everything when no place is said."""
    rows = Shelf(law.finder).papers(seal, place.id)
    if place.alone:
        rows = [row for row in rows if row.place == place.id]
    elif place.id != country:
        inside = set(law.places.inside(place.id).values())
        rows = [row for row in rows if row.place in inside]
    return [_paper(law.places, row) for row in rows]


def _paper(places: Known, row: Paper) -> dict[str, Any]:
    state = places.by_id[places.state_above(row.place)][0] if row.place in places.by_id else row.of_place
    return {"paper": row.number, "title": row.title, "of_place": row.of_place, "place": row.place, "state": state, "role": row.role, "code": row.code,
            "standing": row.words, "dated": row.dated and row.dated.isoformat(), "first": row.first, "last": row.last}


def paper(law: Desk, seal: str, number: int, place: int, first: int, last: int) -> dict[str, Any]:
    """The words of these pages in the order of the paper, also of a draft or a replaced paper: each passage says how it stands."""
    last = min(last, first + MOST_PAGES - 1)
    ids, cut = _on(law, seal, number, first, last)
    opened = law.finder.open(seal, ids, Ask("", place), date.today(), codes=ALL_CODES) if ids else {}
    return {"first": first, "last": last, "cut": cut, "passages": [passage_of(opened[i]) for i in ids if i in opened]}


def _on(law: Desk, seal: str, number: int, first: int, last: int) -> tuple[list[int], bool]:
    """All passages on these pages. The database gives 80 at once: a full hand is asked for again in two halves. cut: one single page holds more."""
    ids = [row[0] for row in law.chat.execute("SELECT piece_id FROM pieces_on(%s, %s, %s, %s)", (seal, number, first, last))]
    if len(ids) < AT_MOST or first >= last:
        return ids, len(ids) >= AT_MOST
    middle = (first + last) // 2
    (one, cut_one), (two, cut_two) = _on(law, seal, number, first, middle), _on(law, seal, number, middle + 1, last)
    return list(dict.fromkeys([*one, *two])), cut_one or cut_two


def passage(law: Desk, seal: str, piece: int, place: int) -> dict[str, Any] | None:
    hit = law.finder.open(seal, [piece], Ask("", place), date.today(), codes=ALL_CODES).get(piece)
    return hit and passage_of(hit)


def office_files(own: FirmDesk, readers: Sequence[Person], question: str, how_many: int) -> list[dict[str, Any]]:
    """Passages of the firm's files that every reader may see, each with the place of its file on the office drive: the app checks its own folder rules on it once more."""
    out = []
    for hit in own.finder.find(readers, question, how_many=how_many):
        file = _lies(own, readers, hit.piece)
        if file is not None:
            out.append({**passage_of(hit), "file": file})
    return out


def office_passage(own: FirmDesk, readers: Sequence[Person], piece: int) -> dict[str, Any] | None:
    hit = own.finder.opened(readers, [piece]).get(piece)
    return hit and {**passage_of(hit), "file": _lies(own, readers, piece)}


def _lies(own: FirmDesk, readers: Sequence[Person], piece: int) -> dict[str, str] | None:
    row = None
    for reader in readers:
        row = own.chat.execute("SELECT place FROM open_page(%s, %s)", (reader.seal, piece)).fetchone()
        if row is None:
            return None
    if row is None or row[0].startswith("/") or "/" not in row[0]:  # not on the office drive
        return None
    server, _, path = row[0].partition("/")
    return {"server": server, "path": f"/{path}"}
