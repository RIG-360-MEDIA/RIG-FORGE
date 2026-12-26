"""Find passages in a firm's own files. The search copy only suggests; the firm's database decides who may read what."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass

import psycopg
from qdrant_client import models as m

from ..index.store import MEANING, WORDS, IndexStore
from ..index.words import sparse_question
from ..office.projects import Matcher, Project
from .find import QuestionEmbedder, _any, join_lists
from .found import Hit
from .shut import Shut, is_shut, shut_for_any

POOL = 40
NAMES = 5  # how many files we only know by name may stand among the passages
CARD = "card"  # the kind of a search entry that only says that a file is there
FILE_WANTED = re.compile(r"\b(files?|folders?|drawings?|dwg|cad|autocad|revit|rvt|sketchup|skp|models?|photos?|photographs?|pictures?|pics?|images?|renders?|renderings?|videos?|recordings?|"
                         r"kmz|kml|where (?:is|are)|find|locate|latest version|kahan|kaha|naksha|tasveer|foto)\b|नक्श|फ़ाइल|फाइल|फोटो|तस्वीर|वीडियो|कहाँ|कहां", re.I)
NEWEST_WANTED = re.compile(r"\b(latest|newest|most recent|current (?:version|revision|drawing|set|file)|last (?:version|revision)|sabse naya|nayi wali)\b|नवीनतम|सबसे नया|आखिरी", re.I)
PER_FILE = 3  # passages of one file: a thick book must not fill the whole list
# Books that every office has. They say nothing about this office's own work, so they come behind it unless the question names one.
BOOK = re.compile(r"\b(national building code|nbc|dsr|csr|ssr|schedules? of rates|rate analysis|is[ _:\-]?\d{3,5}|astm|ashrae|neufert|time.?saver|catalogues?|catalogs?|brochures?|"
                  r"bye?.?laws|building (?:rules|regulations|code)|hand ?book|text ?book|e-?books?)\b", re.I)
SAVED_AGAIN = re.compile(r"^auto.?save[ _-]+|(?:\.\d{4}|[ _]*\(\d{1,2}\)|[ _-]+(?:copy|backup|recovery|recovered))+(?=\.\w{2,4}$)", re.I)  # copies that a program or a second click makes by itself
NEVER = ("withdrawn", "clause removed")  # not shown as an answer at all


@dataclass(frozen=True)
class Person:
    """One reader: a signed pass of this firm, and the names in it (only to search less, never to decide)."""

    seal: str
    names: tuple[str, ...]
    shut: tuple[Shut, ...] | None = ()  # folders the app has shut for this person; None: the app did not say, so nothing is open


class OfficeFinder:
    def __init__(self, con: psycopg.Connection, store: IndexStore, embedder: QuestionEmbedder) -> None:
        self.con, self.store, self.embedder = con, store, embedder

    def find(self, readers: Sequence[Person], question: str, also: Sequence[str] = (), *, project: int | None = None, how_many: int = 8) -> list[Hit]:
        """Only what every reader may see: in a group, the one with the fewest rights decides."""
        if not readers:
            raise ValueError("who is asking?")
        named = self._named(readers, question) if project is None else []
        newest = bool(NEWEST_WANTED.search(question))
        found = self._found(readers, question, also, project, how_many, named, newest)
        if (named or newest) and len(found) < how_many:  # a filter that leaves too little is topped up, so a wrong card never hides the answer
            taken = {hit.piece for hit in found}
            found += [hit for hit in self._found(readers, question, also, None, how_many, [], False) if hit.piece not in taken]
        return found[:how_many]

    def _found(self, readers: Sequence[Person], question: str, also: Sequence[str], project: int | None, how_many: int,
               named: Sequence[int], newest: bool) -> list[Hit]:
        only = {"named": named, "newest": newest}
        passages, names = self._all(readers, question, also, None, how_many, **only), self._all(readers, question, also, None, how_many, names=True, **only)
        opened = self._open(readers, names)
        ids = self._with_names(passages, _one_of_each([opened[i] for i in names if i in opened]), question, how_many)
        if project is not None:  # the project comes first, but the rest of the office is never left out
            own = self._all(readers, question, also, project, how_many, newest=newest)
            ids = [*own, *(i for i in ids if i not in own)]
        opened = self._open(readers, ids[:POOL * 2])
        found = own_work_first([opened[i] for i in ids if i in opened], question)
        if project is None:
            return found[:how_many]
        inside = set(own)
        first = [hit for hit in found if hit.piece in inside][:max(how_many - 2, 1)]
        return (first + [hit for hit in found if hit not in first])[:how_many]

    def _named(self, readers: Sequence[Person], question: str) -> list[int]:
        """The projects the question means, of those every reader may see."""
        seen: dict[str, tuple[int, Project]] = {}
        allowed: set[int] | None = None
        for reader in readers:
            rows = self.con.execute("SELECT id, ref, name, also, codes FROM my_project_names(%s)", (reader.seal,)).fetchall()
            seen.update({ref or str(i): (i, Project(ref or str(i), name, tuple(codes), tuple(also))) for i, ref, name, also, codes in rows})
            allowed = {row[0] for row in rows} if allowed is None else allowed & {row[0] for row in rows}
        match = Matcher([project for _, project in seen.values()])
        return sorted(i for i in (seen[ref][0] for ref in match.named(question)) if i in (allowed or set()))

    def files(self, readers: Sequence[Person], question: str, endings: Sequence[str], how_many: int = 8) -> list[Hit]:
        """Files of these kinds, found by their name, their folder and the words in them; one entry for each file."""
        opened = self._open(readers, ids := self._all(readers, question, (), None, how_many, names=True))
        hits = [opened[i] for i in ids if i in opened and opened[i].paper.rsplit(".", 1)[-1].lower() in endings]
        keep = set(_one_of_each(hits))
        return [hit for hit in hits if hit.piece in keep][:how_many]

    def opened(self, readers: Sequence[Person], ids: Sequence[int]) -> dict[int, Hit]:
        """These passages, as far as every reader may see them."""
        if not readers:
            raise ValueError("who is asking?")
        return self._open(readers, ids)

    @staticmethod
    def _with_names(passages: list[int], names: list[int], question: str, how_many: int) -> list[int]:
        """Files we only know by name never push out what we have read, unless a file itself is wanted."""
        if FILE_WANTED.search(question):
            return [*passages[:max(how_many - NAMES, 1)], *names[:NAMES], *passages[max(how_many - NAMES, 1):]]
        return [*passages[:how_many - 1], *names[:1], *passages[how_many - 1:]] if len(passages) >= how_many else [*passages, *names[:NAMES]]

    def _all(self, readers: Sequence[Person], question: str, also: Sequence[str], project: int | None, how_many: int, *, names: bool = False,
             named: Sequence[int] = (), newest: bool = False) -> list[int]:
        must = [_any("who", reader.names) for reader in readers]
        cards = [m.FieldCondition(key="kind", match=m.MatchValue(value=CARD))]
        things = [project] if project is not None else list(named)
        older = [m.FieldCondition(key="old", match=m.MatchValue(value=True))] if newest else []
        limits = m.Filter(must=[*must, *([_any("things", things)] if things else []), *(cards if names else [])],
                          must_not=[*([] if names else cards), *older] or None)
        ids = self._search(question, limits)
        for other in also:
            ids = join_lists(ids, self._search(other, limits), keep_first=how_many, at_most=POOL)
        return ids

    def _search(self, text: str, limits: m.Filter) -> list[int]:
        words = sparse_question(text)
        parts = [m.Prefetch(query=list(self.embedder.question(text)), using=MEANING, filter=limits, limit=POOL)]
        if words:
            parts.append(m.Prefetch(query=m.SparseVector(indices=list(words), values=list(words.values())), using=WORDS, filter=limits, limit=POOL))
        found = self.store.client.query_points(self.store.collection, prefetch=parts, query=m.RrfQuery(rrf=m.Rrf(k=20)), limit=POOL,
                                               with_payload=["piece"]).points
        return list(dict.fromkeys(int(point.payload["piece"]) for point in found if point.payload))

    def _shut(self, readers: Sequence[Person], ids: Sequence[int]) -> set[int]:
        """Of these passages those from folders that are shut for one of the readers."""
        folders = shut_for_any(reader.shut for reader in readers)
        if folders is None:
            return set(ids)
        if not folders or not ids:
            return set()
        rows = self.con.execute("SELECT i, o.place FROM unnest(%s::bigint[]) i LEFT JOIN LATERAL open_page(%s, i) o ON true", (list(ids), readers[0].seal)).fetchall()
        return {piece for piece, place in rows if is_shut(place, folders)}

    def _open(self, readers: Sequence[Person], ids: Sequence[int]) -> dict[int, Hit]:
        rows = []
        for reader in readers:  # each pass opens what is left, so only what all may read survives
            rows = self.con.execute(
                "SELECT id, hash, page, spots, title, dated, coalesce(heading, ''), clause, kind, body, how, state, type_id, coalesce(projects, '') "
                "FROM open_office(%s, %s)", (reader.seal, list(ids))).fetchall()
            ids = [row[0] for row in rows]
        closed = self._shut(readers, ids)
        rows = [row for row in rows if row[0] not in closed]
        return {row[0]: Hit(*row[:11], code="office", words=row[11], only_in=None, by_person=False, state=row[11], project=row[13],
                            origin="project" if row[12].endswith(".project") else "office") for row in rows if row[11] not in NEVER}


def _one_of_each(files: Sequence[Hit]) -> list[int]:
    """A drawing program keeps many older savings of one file (tower.0031.rvt). One of them is enough: the real one, else the youngest."""
    best: dict[tuple[str, str], Hit] = {}
    for hit in files:
        folder = hit.body.split("\n")[1] if "\n" in hit.body else ""
        key = (SAVED_AGAIN.sub("", hit.paper).casefold(), folder)
        there = best.get(key)
        if there is None or (not SAVED_AGAIN.search(hit.paper), str(hit.dated or "")) > (not SAVED_AGAIN.search(there.paper), str(there.dated or "")):
            best[key] = hit  # a dict keeps the place of the first one
    return [hit.piece for hit in best.values()]


def own_work_first(found: Sequence[Hit], question: str) -> list[Hit]:
    """At most a few passages of one file at the front, and general books behind the office's own papers. Nothing is thrown away."""
    seen: dict[str, int] = {}
    front, books, more = [], [], []
    wanted = bool(BOOK.search(question))
    for hit in found:
        seen[hit.file] = seen.get(hit.file, 0) + 1
        (books if not wanted and BOOK.search(re.sub(r"[_.]+", " ", hit.paper)) else more if seen[hit.file] > PER_FILE else front).append(hit)
    return [*front, *more, *books]
