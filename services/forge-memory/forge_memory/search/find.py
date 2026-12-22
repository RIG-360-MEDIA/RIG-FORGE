"""Find passages: two searches joined, never replaced; the place, the day and the standing are fixed before searching."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from datetime import date
from typing import Any, Protocol

import psycopg
from qdrant_client import models as m

from ..index.store import MEANING, WORDS, IndexStore
from ..index.words import sparse_question

USABLE = ("latest", "change")
POOL = 60  # entries each single search may bring
OPEN_AT_MOST = 80


class QuestionEmbedder(Protocol):
    def question(self, text: str) -> Sequence[float]: ...


class Sorter(Protocol):
    def order(self, question: str, texts: Sequence[str]) -> list[int]: ...


@dataclass(frozen=True)
class Ask:
    question: str
    place: int | None
    day: str | None = None  # yyyy-mm-dd; empty means today
    also: tuple[str, ...] = ()  # the same question in other words or in the other language
    how_many: int = 12


@dataclass(frozen=True)
class Hit:
    piece: int
    file: str
    page: int
    spots: list[dict[str, Any]]
    paper: str
    dated: date | None
    heading: str
    clause: str | None
    kind: str
    body: str
    how: str | None
    code: str
    words: str
    only_in: str | None
    by_person: bool
    changes: tuple[int, ...] = ()  # pieces it is changed by


@dataclass(frozen=True)
class Draft:
    file: str
    title: str
    dated: date | None
    page: int


@dataclass(frozen=True)
class Found:
    hits: list[Hit] = field(default_factory=list)
    drafts: list[Draft] = field(default_factory=list)


def join_lists(first: Sequence[int], second: Sequence[int], *, keep_first: int, at_most: int) -> list[int]:
    """Ids from both lists. The top of the first list always stays; what both found comes first."""
    kept, other = list(dict.fromkeys(first)), list(dict.fromkeys(second))
    both = sorted((i for i in kept if i in other), key=lambda i: kept.index(i) + other.index(i))
    sure = [i for i in kept[:keep_first] if i not in both]
    rest = [i for pair in zip(kept[keep_first:] + [None] * len(other), other) for i in pair if i is not None]
    return list(dict.fromkeys([*both, *sure, *rest, *other, *kept]))[:max(at_most, len(set(both) | set(sure)))]


def _any(key: str, values: Sequence[object]) -> m.FieldCondition:
    return m.FieldCondition(key=key, match=m.MatchAny(any=list(values)))


def filter_for(path: Sequence[int], place: int, day: date, today: date) -> m.Filter:
    here = m.Filter(should=[_any("place", path), m.FieldCondition(key="places", match=m.MatchValue(value=place))])
    if day == today:
        return m.Filter(must=[here, _any("standing", USABLE)])
    number = int(day.strftime("%Y%m%d"))
    started = m.Filter(should=[m.IsEmptyCondition(is_empty=m.PayloadField(key="from")), m.FieldCondition(key="from", range=m.Range(lte=number))])
    not_over = m.Filter(should=[m.IsEmptyCondition(is_empty=m.PayloadField(key="to")), m.FieldCondition(key="to", range=m.Range(gt=number))])
    return m.Filter(must=[here, m.FieldCondition(key="stage", match=m.MatchValue(value="final")), started, not_over])


class Finder:
    def __init__(self, con: psycopg.Connection, store: IndexStore, embedder: QuestionEmbedder, sorter: Sorter | None = None) -> None:
        self.con, self.store, self.embedder, self.sorter = con, store, embedder, sorter

    def find(self, seal: str, ask: Ask) -> Found:
        if ask.place is None:
            raise ValueError("which place?")
        today = date.today()
        day = date.fromisoformat(ask.day) if ask.day else today
        path = self.con.execute("SELECT place_path(%s)", (ask.place,)).fetchone()[0]
        limits = filter_for(path, ask.place, day, today)
        ids = self._search(ask.question, limits)
        for other in ask.also:
            ids = join_lists(ids, self._search(other, limits), keep_first=ask.how_many, at_most=OPEN_AT_MOST)
        opened = self._open(seal, ids[:OPEN_AT_MOST], ask.place, day)
        chosen = self._choose(ask, [opened[i] for i in ids if i in opened])
        return Found(self._with_changes(seal, chosen, ask.place, day), self._drafts(seal, ask.place))

    def _search(self, text: str, limits: m.Filter) -> list[int]:
        """Meaning and exact words together, in one call to the engine. Returns piece ids, best first."""
        words = sparse_question(text)
        parts = [m.Prefetch(query=list(self.embedder.question(text)), using=MEANING, filter=limits, limit=POOL)]
        if words:
            parts.append(m.Prefetch(query=m.SparseVector(indices=list(words), values=list(words.values())), using=WORDS, filter=limits, limit=POOL))
        found = self.store.client.query_points(self.store.collection, prefetch=parts, query=m.RrfQuery(rrf=m.Rrf(k=20)), limit=POOL * 2,
                                               with_payload=["piece"]).points
        return list(dict.fromkeys(int(point.payload["piece"]) for point in found if point.payload))

    def _open(self, seal: str, ids: Sequence[int], place: int, day: date) -> dict[int, Hit]:
        rows = self.con.execute(
            "SELECT id, hash, page, spots, paper, dated, coalesce(heading, ''), clause, kind, body, how, code, words, only_in, by_person "
            "FROM open_rules(%s, %s, %s, %s)", (seal, list(ids), place, day)).fetchall()
        return {row[0]: Hit(*row) for row in rows if row[11] in USABLE}

    def _choose(self, ask: Ask, pool: list[Hit]) -> list[Hit]:
        first = pool[:ask.how_many]
        if self.sorter is None or len(pool) <= ask.how_many:
            return first
        # The second sorter may add passages to the first list. It can not take one away.
        order = self.sorter.order(ask.question, [f"{hit.heading}\n{hit.body}" for hit in pool])
        added = [pool[n] for n in order[:ask.how_many // 2] if pool[n] not in first]
        return first + added

    def _with_changes(self, seal: str, hits: list[Hit], place: int, day: date) -> list[Hit]:
        """A clause never comes without the later paper that changes it."""
        mains = [hit.piece for hit in hits if hit.code == "latest" and hit.clause]
        if not mains:
            return hits
        links: dict[int, list[int]] = {}
        for main, change, _ in self.con.execute("SELECT for_piece, piece_id, clause FROM rule_changes(%s, %s, %s)", (seal, mains, day)):
            links.setdefault(main, []).append(change)
        extra = self._open(seal, sorted({c for changes in links.values() for c in changes}), place, day)
        done: dict[int, Hit] = {}
        for hit in hits:
            changes = tuple(c for c in links.get(hit.piece, ()) if c in extra)
            done[hit.piece] = replace(hit, changes=changes)
            for change in changes:
                done.setdefault(change, extra[change])
        return list(done.values())

    def _drafts(self, seal: str, place: int) -> list[Draft]:
        return [Draft(*row) for row in self.con.execute("SELECT hash, title, dated, page FROM known_drafts(%s, %s)", (seal, place))]
