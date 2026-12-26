"""Find passages: two searches joined, never replaced; the place, the day and the standing are fixed before searching."""

from __future__ import annotations

import re
from collections import OrderedDict
from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import date
from typing import Protocol

import psycopg
from qdrant_client import models as m
from rapidfuzz import fuzz

from ..index.store import MEANING, WORDS, IndexStore
from ..index.words import sparse_question
from ..read.leads import last_lines
from ..read.numbers import UNCLEAR, numbers
from .found import Ask, Draft, Found, Hit
from .looked import broken, states, with_states, without_broken
from .order import LONGEST_QUESTION, Sorter, by_wording, counted, moved_up
from .schemes import SCHEMES
from .spread import spread_rows
from .torn import runs, whole

USABLE = ("latest", "change")
UNSORTED = ("not_sure",)
POOL = 60  # entries each single search may bring
WIDE = 100  # and as many when the lists are counted together
OPEN_AT_MOST = 80
LEADS_ON = re.compile(r"(?::|\b(?:as under|as follows|given below|shown below|namely|the following)|निम्न\w*|इस प्रकार|नीचे)[\s\-–—|.:]*$", re.I)
KEPT = 64  # questions whose meaning is remembered
SAME_TEXT = 90  # out of 100
MAYBE = re.compile(r"[\d.,०-९]+(?: or [^|\n]{1,40}?)?" + re.escape(UNCLEAR))
SEATS = 4  # passages every level (town, state, country) gets at least, when it has them
NUMBERED = re.compile(r"(?:\btable|\bannexure|\bschedule|तालिका|सारणी|अनुसूची)[\s.:–—-]*[0-9IVX]", re.I)
SIGNS = re.compile(r"[#$*+;<>=\"^~`{}\\@]")
AT_ONCE = 400  # changes the database takes in one question
CHANGES = 3  # passages of a later paper that a changed clause brings along
TORN, PER_TABLE = 8, 2  # the first passages whose other halves are brought, and halves for each
MAYBE_BROUGHT, MAYBE_WITHIN = 2, 80  # and of papers that only may change it: so many, from the first places of the search
SAME_PHRASES = 3  # so many rows of four words in common, and a change speaks of this very rule
OF_ANY_CHANGE = frozenset("following substituted inserted omitted namely figure figures words after shall clause rules under these building buildings government minimum maximum exceed exceeding where which there"
                          " amendment municipality panchayat municipal corporation".split())


class QuestionEmbedder(Protocol):
    def question(self, text: str) -> Sequence[float]: ...


def join_lists(first: Sequence[int], second: Sequence[int], *, keep_first: int, at_most: int) -> list[int]:
    """Ids from both lists. The top of the first list always stays; what both found comes first."""
    kept, other = list(dict.fromkeys(first)), list(dict.fromkeys(second))
    both = sorted((i for i in kept if i in other), key=lambda i: kept.index(i) + other.index(i))
    sure = [i for i in kept[:keep_first] if i not in both]
    rest = [i for pair in zip(kept[keep_first:] + [None] * len(other), other) for i in pair if i is not None]
    return list(dict.fromkeys([*both, *sure, *rest, *other, *kept]))[:max(at_most, len(set(both) | set(sure)))]


def leads_on(body: str) -> bool:
    return bool(LEADS_ON.search(body[-120:]))


def _same_figures(one: str, two: str) -> bool:
    """Every figure of one text stands in the other. A figure that is not clear counts as every value it may have."""
    def known(body: str) -> tuple[set[str], set[str]]:
        clear = set(numbers(MAYBE.sub(" ", body)))
        return clear, clear | set(numbers(body))

    (clear_one, all_one), (clear_two, all_two) = known(one), known(two)
    return clear_one <= all_two and clear_two <= all_one


def _columns(body: str) -> tuple[int, int]:
    """How many columns of a table have a title of their own, and how many figures stand alone in a cell."""
    rows = [[cell.strip() for cell in line.strip().strip("|").split("|")] for line in body.split("\n") if line.startswith("|") and not re.fullmatch(r"[|\s:-]+", line)]
    if not rows:
        return 0, 0
    return len({cell.lower() for cell in rows[0] if re.search(r"[^\W\d_]", cell)}), sum(len(numbers(cell)) == 1 for row in rows[1:] for cell in row)


def _read_better(new: Hit, old: Hit) -> bool:
    """Fewer figures that are hard to read; for tables with as many of them, the copy whose columns were kept apart."""
    unclear = new.body.count(UNCLEAR), old.body.count(UNCLEAR)
    return unclear[0] < unclear[1] or unclear[0] == unclear[1] and new.kind == "table" and _columns(new.body) > _columns(old.body)


def once(hits: Sequence[Hit]) -> list[Hit]:
    """The same text often lies in several files. One copy stays, at the place of the first one: the copy that was read best."""
    kept: list[Hit] = []
    plain: list[str] = []
    for hit in hits:
        text = re.sub(r"[\W_]+", " ", MAYBE.sub("", hit.body).lower()).strip()
        twin = next((n for n, there in enumerate(kept) if (there.place, there.dated, there.code, there.kind) == (hit.place, hit.dated, hit.code, hit.kind)
                     and there.file != hit.file and fuzz.ratio(plain[n], text, score_cutoff=SAME_TEXT) and _same_figures(there.body, hit.body)), None)
        if twin is None:
            kept.append(hit)
            plain.append(text)
        elif _read_better(hit, kept[twin]):
            kept[twin], plain[twin] = hit, text
    return kept


def _best_changes(changes: Sequence[int], opened: Mapping[int, Hit], rank: Mapping[int, int], there: set[int]) -> tuple[int, ...]:
    """A short change stays whole. Of a long one the passages that fit the question, those that are there anyway, and one of every page."""
    if len(changes) <= CHANGES:
        return tuple(changes)
    by_fit = sorted(changes, key=lambda c: rank.get(c, len(rank)))
    pages = {(opened[c].file, opened[c].page): c for c in reversed(by_fit)}
    keep = {*by_fit[:CHANGES], *pages.values(), *(there & set(changes))}
    return tuple(c for c in changes if c in keep)


def garbled(text: str) -> bool:
    """Letters of a broken font: signs stand where words should be. Such a passage helps nobody and pushes a good one out."""
    letters = re.sub(r"[\s|]|-{2,}|\.{2,}|_{2,}", "", text)
    return len(letters) >= 60 and len(SIGNS.findall(letters)) > 0.08 * len(letters)


def _any(key: str, values: Sequence[object]) -> m.FieldCondition:
    return m.FieldCondition(key=key, match=m.MatchAny(any=list(values)))


# A paper with one of these in its title is made for one kind of project. High-rise papers stand here only: whether such a rule fits is worked out from the height.
KINDS = (*SCHEMES, ("high-rise buildings", re.compile(r"high.?rise|multi.?stor", re.I),
                    re.compile(r"high.?rise|multi.?stor|tower|apartment|\b(?:1[5-9]|[2-9]\d|\d{3}) ?m(?:et(?:er|re)s?)?\b|height", re.I)))
LEFT_IN = 2  # so many of them stay among the first passages all the same: the title may say less than the paper holds


def general_first(pool: Sequence[Hit], asked: str, how_many: int) -> list[Hit]:
    """The rules for everybody stand before those of a scheme that the question does not speak of. Nothing is thrown away."""
    def of_a_scheme(hit: Hit) -> bool:
        kinds = [words for _, title, words in KINDS if title.search(hit.paper)]
        return bool(kinds) and not any(words.search(asked) for words in kinds)

    schemes = [hit for hit in pool if of_a_scheme(hit)]
    if not schemes or len(schemes) == len(pool):
        return list(pool)
    aside = {hit.piece for hit in schemes}
    general = [hit for hit in pool if hit.piece not in aside]
    seats = max(how_many - LEFT_IN, 1)
    return [*general[:seats], *schemes[:LEFT_IN], *general[seats:], *schemes[LEFT_IN:]]


def _phrases(text: str) -> set[tuple[str, ...]]:
    """Four words in a row that say something: two of them are longer ones, and not those that every changing paper and every limit uses."""
    words = re.findall(r"[^\W\d_]+", text.lower())
    rows = [tuple(words[n:n + 4]) for n in range(len(words) - 3)]
    return {row for row in rows if sum(len(word) > 4 and word not in OF_ANY_CHANGE for word in row) >= 2}


def repeats(rule: str, change: str) -> bool:
    """The change prints a sentence of this very rule again."""
    return len(_phrases(rule) & _phrases(change)) >= SAME_PHRASES


def filter_for(path: Sequence[int], place: int, day: date, today: date, *, strict: bool = False, only: int | None = None, standing: Sequence[str] = USABLE) -> m.Filter:
    """only: rules of this one place. strict: nothing that counts only in a town inside the asked place."""
    inside = [] if strict else [m.FieldCondition(key="places", match=m.MatchValue(value=place))]
    here = m.Filter(should=[_any("place", [only])] if only is not None else [_any("place", path), *inside], must_not=[_any("not_in", path)])
    if day == today:
        return m.Filter(must=[here, _any("standing", standing)])
    number = int(day.strftime("%Y%m%d"))
    started = m.Filter(should=[m.IsEmptyCondition(is_empty=m.PayloadField(key="from")), m.FieldCondition(key="from", range=m.Range(lte=number))])
    not_over = m.Filter(should=[m.IsEmptyCondition(is_empty=m.PayloadField(key="to")), m.FieldCondition(key="to", range=m.Range(gt=number))])
    return m.Filter(must=[here, m.FieldCondition(key="stage", match=m.MatchValue(value="final")), started, not_over])


class Finder:
    def __init__(self, con: psycopg.Connection, store: IndexStore, embedder: QuestionEmbedder, sorter: Sorter | None = None) -> None:
        self.con, self.store, self.embedder, self.sorter = con, store, embedder, sorter
        self._meant: OrderedDict[str, list[float]] = OrderedDict()  # one question is searched at several levels: its meaning is worked out once

    def _meaning(self, text: str) -> list[float]:
        if text not in self._meant:
            self._meant[text] = list(self.embedder.question(text))
            while len(self._meant) > KEPT:
                self._meant.popitem(last=False)
        return self._meant[text]

    def find(self, seal: str, ask: Ask) -> Found:
        if ask.place is None:
            raise ValueError("which place?")
        today = date.today()
        day = date.fromisoformat(ask.day) if ask.day else today
        path = self.con.execute("SELECT place_path(%s)", (ask.place,)).fetchone()[0]
        limits = filter_for(path, ask.place, day, today, strict=ask.strict)
        pairs = self._each_search([ask.question, *ask.also], limits)
        ids, wide = by_wording(pairs), counted([found for pair in pairs for found in pair]) if self.sorter else []
        opened = self.open(seal, list(dict.fromkeys([*ids[:OPEN_AT_MOST], *wide[:OPEN_AT_MOST]])), ask, day)
        ids = self._second_look(ask, wide, opened) or ids
        pool = once([opened[i] for i in ids if i in opened and not garbled(opened[i].body)])
        pool = general_first(pool, " ".join([ask.question, *ask.also]), ask.how_many)
        chosen = pool[:ask.how_many]
        for level in path:  # a town's own papers never push out the rules of its state, nor the other way round
            chosen += self._more_of(level, seal, ask, chosen, pool, filter_for(path, ask.place, day, today, only=level), day)
        rank = {piece: n for n, piece in enumerate(ids)}
        return Found(self.with_changes(seal, self._with_rest(seal, self._with_next(seal, chosen, ask, day), ask, day), ask, day, rank), self._drafts(seal, ask.place))

    def unsorted(self, seal: str, ask: Ask) -> list[Hit]:
        """Passages of papers that nobody could sort for sure. No answer is made from them; that they are there may be said."""
        today = date.today()
        if ask.place is None or ask.day and date.fromisoformat(ask.day) != today:
            return []
        path = self.con.execute("SELECT place_path(%s)", (ask.place,)).fetchone()[0]
        ids = self._search(ask.question, filter_for(path, ask.place, today, today, strict=ask.strict, standing=UNSORTED))[:ask.how_many]
        opened = self.open(seal, ids, ask, today, codes=UNSORTED) if ids else {}
        return once([opened[i] for i in ids if i in opened and not garbled(opened[i].body)])

    def _with_next(self, seal: str, hits: list[Hit], ask: Ask, day: date) -> list[Hit]:
        """A passage that ends with "as under:" brings the one below it, right behind it."""
        have = {hit.piece for hit in hits}
        leads = [hit.piece for hit in hits[:ask.how_many] if leads_on(hit.body)]
        if not leads:
            return hits
        after = {first: then for first, then in self.con.execute("SELECT for_piece, piece_id FROM pieces_after(%s, %s)", (seal, leads)) if then not in have}
        opened = self.open(seal, sorted(set(after.values())), ask, day) if after else {}
        out: list[Hit] = []
        for hit in hits:
            out.append(hit)
            follower = opened.pop(after.get(hit.piece, 0), None)
            if follower is not None and follower.file == hit.file:
                out.append(follower)
        return out

    def _with_rest(self, seal: str, hits: list[Hit], ask: Ask, day: date) -> list[Hit]:
        """A table over a page turn is stored in halves: whoever finds one of them gets the others, right behind it."""
        have = {hit.piece for hit in hits}
        near = {}
        for piece, run in runs(self.con, seal, [hit.piece for hit in hits[:TORN] if hit.kind == "table"]).items():
            near[piece] = [other for other in whole(run, piece)[2] if other not in have][:PER_TABLE]
        opened = self.open(seal, sorted({other for others in near.values() for other in others}), ask, day) if any(near.values()) else {}
        out: list[Hit] = []
        for hit in hits:
            out += [hit, *(half for other in near.get(hit.piece, ()) if (half := opened.pop(other, None)) is not None and half.file == hit.file)]
        return out

    def _more_of(self, level: int, seal: str, ask: Ask, chosen: list[Hit], pool: list[Hit], limits: m.Filter, day: date) -> list[Hit]:
        """The best passages of one level, until it has its seats."""
        have = {hit.piece for hit in chosen}
        open_seats = min(SEATS, ask.how_many) - sum(hit.place == level for hit in chosen)
        if open_seats <= 0:
            return []
        more = [hit for hit in pool if hit.place == level and hit.piece not in have]
        if len(more) < open_seats:
            ids = [i for i in self._search(ask.question, limits)[:SEATS * 4] if i not in have]
            opened = self.open(seal, ids, ask, day) if ids else {}
            more = list({hit.piece: hit for hit in [*more, *(opened[i] for i in ids if i in opened)]}.values())
        return [hit for hit in once([*chosen, *more]) if hit.piece not in have][:open_seats]

    def _second_look(self, ask: Ask, wide: Sequence[int], opened: Mapping[int, Hit]) -> list[int] | None:
        """The order after the second model has read the first passages against the question in English; None without its word."""
        question = ask.also[0] if ask.also else ask.question
        known = {piece: hit for piece, hit in opened.items() if not garbled(hit.body)}
        ids = [piece for piece in wide if piece in known]
        return moved_up(ids, known, question, self.sorter) if self.sorter and ids and len(question) <= LONGEST_QUESTION else None

    def _each_search(self, texts: Sequence[str], limits: m.Filter) -> list[tuple[list[int], list[int]]]:
        """For every wording what the meaning found and what the exact words found, best first. One call to the engine."""
        asks, which = [], []
        for n, text in enumerate(texts):
            words = sparse_question(text)
            asks.append(m.QueryRequest(query=self._meaning(text), using=MEANING, filter=limits, limit=WIDE, with_payload=["piece"]))
            which.append((n, 0))
            if words:
                asks.append(m.QueryRequest(query=m.SparseVector(indices=list(words), values=list(words.values())), using=WORDS, filter=limits, limit=WIDE,
                                           with_payload=["piece"]))
                which.append((n, 1))
        out: list[tuple[list[int], list[int]]] = [([], []) for _ in texts]
        for (n, side), found in zip(which, self.store.client.query_batch_points(self.store.collection, requests=asks), strict=True):
            out[n][side].extend(dict.fromkeys(int(point.payload["piece"]) for point in found.points if point.payload))
        return out

    def _search(self, text: str, limits: m.Filter) -> list[int]:
        """Meaning and exact words together, in one call to the engine. Returns piece ids, best first."""
        words = sparse_question(text)
        parts = [m.Prefetch(query=self._meaning(text), using=MEANING, filter=limits, limit=POOL)]
        if words:
            parts.append(m.Prefetch(query=m.SparseVector(indices=list(words), values=list(words.values())), using=WORDS, filter=limits, limit=POOL))
        found = self.store.client.query_points(self.store.collection, prefetch=parts, query=m.RrfQuery(rrf=m.Rrf(k=20)), limit=POOL * 2,
                                               with_payload=["piece"]).points
        return list(dict.fromkeys(int(point.payload["piece"]) for point in found if point.payload))

    def open(self, seal: str, ids: Sequence[int], ask: Ask, day: date, codes: Sequence[str] = USABLE) -> dict[int, Hit]:
        rows = self.con.execute(
            "SELECT id, hash, page, spots, paper, dated, coalesce(heading, ''), clause, kind, body, how, code, words, only_in, by_person, "
            "place_id, coalesce(of_place, ''), not_in "
            "FROM open_rules(%s, %s, %s, %s)", (seal, list(ids), ask.place, day)).fetchall()
        hits = [Hit(*row[:15], place=row[15], of_place=row[16], not_in=row[17]) for row in rows]
        kept = {hit.piece: hit for hit in hits if hit.code in codes and not (ask.strict and hit.only_in)}
        every = [piece for piece, hit in kept.items() if hit.kind == "table"]
        for piece, body in self.con.execute("SELECT piece_id, body FROM filled_tables(%s, %s)", (seal, every)) if every else ():
            kept[piece] = replace(kept[piece], body=body)
        for piece, run in runs(self.con, seal, every).items() if every else ():  # the later half of a table has no title and no headings of its own
            headed, begins, _ = whole(run, piece)
            if headed is not None:
                kept[piece] = replace(kept[piece], body=headed, begins=begins)
        for piece in every:
            kept[piece] = replace(kept[piece], body=spread_rows(kept[piece].body))
        for piece, words in self.con.execute("SELECT piece_id, words FROM lead_ins(%s, %s)", (seal, every)) if every else ():
            kept[piece] = replace(kept[piece], lead=last_lines(words, kept[piece].heading))
        tables = [piece for piece, hit in kept.items() if hit.kind == "table" and not NUMBERED.search(f"{hit.heading} {hit.body[:120]}")]
        for piece, caption in self.con.execute("SELECT piece_id, caption FROM captions(%s, %s)", (seal, tables)) if tables else ():
            kept[piece] = replace(kept[piece], heading=f"{kept[piece].heading} > {caption}".strip(" >"))
        looked = with_states(kept.values(), states(self.con, seal, every))
        return {hit.piece: hit for hit in without_broken(looked, broken(self.con, seal, list(kept)))}

    def with_changes(self, seal: str, hits: list[Hit], ask: Ask, day: date, rank: Mapping[int, int] | None = None) -> list[Hit]:
        """A clause never comes without the later paper that changes it.
        rank: how well a passage fits the question. With it a clause brings the best passages of the change, and always one of every page."""
        hits = self._with_unplaced(seal, hits, ask, day)
        links, extra, maybe = self._changes_of(seal, [hit.piece for hit in hits if hit.code in USABLE], ask, day)
        if not links and not maybe:
            return hits
        hits = self._with_maybe(hits, links, maybe, extra, rank or {})
        done: dict[int, Hit] = {}
        for hit in hits:
            changes = tuple(c for c in links.get(hit.piece, ()) if c in extra)
            unseen = any(c not in extra for c in links.get(hit.piece, ()))
            changes = changes if rank is None else _best_changes(changes, extra, rank, {h.piece for h in hits})
            done[hit.piece] = replace(hit, changes=changes, unseen_change=unseen or hit.unseen_change)
            for change in changes:
                done.setdefault(change, extra[change])
        # a change may be changed again by a still later paper: that one comes too, once more and no further
        there = {hit.piece for hit in hits}
        again, latest, _ = self._changes_of(seal, [piece for piece in done if piece not in there], ask, day)
        for change, later in again.items():
            follows = tuple(c for c in later if c in latest and c != change)[:CHANGES]
            done[change] = replace(done[change], changes=follows, unseen_change=any(c not in latest for c in later))
            for one in follows:
                done.setdefault(one, latest[one])
        return list(done.values())

    @staticmethod
    def _with_maybe(hits: list[Hit], links: Mapping[int, list[int]], maybe: Mapping[int, list[int]], extra: Mapping[int, Hit], rank: Mapping[int, int]) -> list[Hit]:
        """A change that only may belong to a rule found here goes along too, right behind it, and the rule says so. It is never dropped: it may be the only page with
        the figure that counts today. Only passages that the search itself found for this question are brought, the best ones, and those that say sentences of the rule again:
        "The permit once issued [exclusively for wells] shall be valid for [five] years"."""
        sure, there = {change for changes in links.values() for change in changes}, {hit.piece for hit in hits}
        out: list[Hit] = []
        for hit in hits:
            open_ = [c for c in dict.fromkeys(maybe.get(hit.piece, ())) if c in extra]
            says_again = {c for c in open_ if repeats(hit.body, extra[c].body)}
            later = sorted(open_, key=lambda c: (c not in says_again, rank.get(c, len(rank))))
            papers: dict[str, Hit] = {}
            for change in later:
                papers.setdefault(extra[change].file, extra[change])
            brought = [c for c in later if c not in there | sure and (c in says_again or rank.get(c, MAYBE_WITHIN) < MAYBE_WITHIN)][:MAYBE_BROUGHT]
            there |= set(brought)
            out.append(replace(hit, maybe_changed_by=tuple(papers.values()), maybe_changes=tuple(later), unseen_change=any(c not in extra for c in maybe.get(hit.piece, ()))))
            out += [extra[change] for change in brought]
        return out

    def _with_unplaced(self, seal: str, hits: list[Hit], ask: Ask, day: date) -> list[Hit]:
        """Later papers of the same law whose place in it nobody could find (law 0036). They touch no clause we can name, so the rule itself must say that they exist."""
        pieces, lost = [hit.piece for hit in hits if hit.code in USABLE], {}
        try:
            for start in range(0, len(pieces), 200):
                for main, change in self.con.execute("SELECT for_piece, piece_id FROM unplaced_changes(%s, %s, %s)", (seal, pieces[start:start + 200], day)):
                    lost.setdefault(main, []).append(change)
        except psycopg.errors.UndefinedFunction:  # an older copy of the library
            return hits
        if not lost:
            return hits
        seen = self.open(seal, sorted({change for changes in lost.values() for change in changes}), ask, day)
        return [replace(hit, unplaced=tuple(seen[c] for c in lost[hit.piece] if c in seen), unseen_change=hit.unseen_change or any(c not in seen for c in lost[hit.piece]))
                if hit.piece in lost else hit for hit in hits]

    def _changes_of(self, seal: str, pieces: Sequence[int], ask: Ask, day: date) -> tuple[dict[int, list[int]], dict[int, Hit], dict[int, list[int]]]:
        """The changes that surely belong to each piece, all of them opened, and those that only may belong to it."""
        pairs = [(main, change) for main, change, _ in self.con.execute("SELECT for_piece, piece_id, clause FROM rule_changes(%s, %s, %s)", (seal, list(pieces), day))] if pieces else []
        if not pairs:
            return {}, {}, {}
        certain = self._sure(seal, pairs)
        links: dict[int, list[int]] = {}
        maybe: dict[int, list[int]] = {}
        for main, change in pairs:
            (links if (main, change) in certain else maybe).setdefault(main, []).append(change)
        return links, self.open(seal, sorted({change for _, change in pairs}), ask, day), maybe

    def _sure(self, seal: str, pairs: Sequence[tuple[int, int]]) -> set[tuple[int, int]]:
        """law 0030. A library that can not say it has no certain pair."""
        mains, changes, sure = sorted({main for main, _ in pairs}), sorted({change for _, change in pairs}), set()
        try:
            for start in range(0, len(changes), AT_ONCE):
                sure |= set(self.con.execute("SELECT for_piece, piece_id FROM sure_changes(%s, %s, %s)", (seal, mains[:200], changes[start:start + AT_ONCE])))
        except psycopg.errors.UndefinedFunction:
            return set()
        return sure

    def _drafts(self, seal: str, place: int) -> list[Draft]:
        return [Draft(*row) for row in self.con.execute("SELECT hash, title, dated, page FROM known_drafts(%s, %s)", (seal, place))]
