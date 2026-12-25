"""Ready figures first: before the words of the search comes the checked figure for exactly this case, when there is one.

It adds to the search and never takes its place. The entry only says where to look: the page is opened again, the figure must stand in its row today, and the point goes through the
same checks and the same second look as every other one. A checked value or an open question instead of a guess is what makes such lists safe (compare dbt's report on their semantic
layer beside free text-to-SQL, 2026: a governed value that does not fit gives an error, not a wrong answer)."""

from __future__ import annotations

import logging
import re
from collections.abc import Callable, Mapping, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass, replace
from datetime import date
from decimal import Decimal
from typing import Any, Protocol

from ..figures.steps import plain
from ..figures.subjects import COVER, FAR, FRONT, HEIGHT, PARKING, PARKING_SHARE, REAR, SIDE
from ..read.ask import Model
from ..search.figures import Doubt, FigureShelf, ReadyFigure
from ..search.found import Ask, Hit
from .asked import Asked
from .check import Part, _sentences, check
from .clash import clashes
from .fits import Case, case_of
from .measures import _cells
from .place import Place
from .proof import proven
from .reply import Reply
from .task import Looked
from .tell import _grouped, beside_lines, clash_lines
from .wanted import NEEDS, Wish, for_this_case, in_the_way, wish
from .words import say

log = logging.getLogger("forge.answer.ready")
LONGEST_ROW = 600  # so much of a row is kept with an entry
MOST_DOUBTS = 3  # so many pages are named at most
NAMES = {
    FRONT: ("Front gap (setback)", "सामने की खुली जगह (फ्रंट सेटबैक)", "Saamne ki khuli jagah (front setback)"), SIDE: ("Side gap (setback)", "बगल की खुली जगह (साइड सेटबैक)", "Bagal ki khuli jagah (side setback)"),
    REAR: ("Rear gap (setback)", "पीछे की खुली जगह (रियर सेटबैक)", "Peeche ki khuli jagah (rear setback)"), FAR: ("Floor area ratio (FAR)", "फ़्लोर एरिया रेशियो (FAR)", "Floor area ratio (FAR)"),
    HEIGHT: ("Height of the building", "इमारत की ऊँचाई", "Building ki height"), COVER: ("Ground cover", "ग्राउंड कवरेज", "Ground coverage"),
    PARKING: ("Parking", "पार्किंग", "Parking"), PARKING_SHARE: ("Area for parking", "पार्किंग का क्षेत्र", "Parking ka area"),
}
KINDS = {"first side": ("first side", "पहली ओर", "pehli taraf"), "second side": ("second side", "दूसरी ओर", "doosri taraf"), "with extra": ("with bought or extra area", "ख़रीदे या अतिरिक्त क्षेत्र के साथ", "kharide ya extra area ke saath")}
LIMITS = {"at least": ("at least", "कम से कम", "kam se kam"), "at most": ("at most", "अधिकतम", "zyada se zyada")}
CASES = {"plot": ("plot", "प्लॉट", "plot", "sq m"), "road": ("road", "सड़क", "sadak", "m"), "height": ("building", "इमारत", "building", "m"),
         "width": ("width of the plot", "प्लॉट की चौड़ाई", "plot ki chaudai", "m"), "depth": ("depth of the plot", "प्लॉट की गहराई", "plot ki gehrai", "m"), "floors": ("storeys", "मंज़िलें", "manzil", "")}
UNITS = {"percent": "%", "ecs": " ECS", "ratio": ""}
TONGUES = ("en", "hi", "hinglish")


class CanOpen(Protocol):
    def open(self, seal: str, ids: Sequence[int], ask: Ask, day: date) -> dict[int, Hit]: ...


@dataclass(frozen=True)
class Told:
    """What the list says to one question: proven points, or the one thing the person has to say first."""

    parts: tuple[Part, ...] = ()
    need: str = ""
    by_person: bool = False  # every one of them was checked by people
    held_back: tuple[Doubt, ...] = ()  # why a figure for this case was not told


def line_for(entry: ReadyFigure, language: str, *, case: bool) -> str:
    """The figure exactly as the page prints it. case: with the measures it counts for."""
    n = TONGUES.index(language)
    kind = entry.conditions.get("kind", {}).get("choice", "")
    unit = "" if re.search(r"[^\W\d_]|%", plain(entry.printed)) else UNITS.get(entry.unit, f" {entry.unit}")
    per = f" {'per' if language == 'en' else '/'} {f'{entry.per.normalize():f} ' if entry.per and entry.per != 1 else ''}{entry.per_what}" if entry.type == PARKING and entry.per_what else f" ({entry.per_what})" if entry.per_what else ""
    head = NAMES[entry.type][n] + (f", {KINDS[kind][n]}" if kind in KINDS else "")
    told = ", ".join(filter(None, (case_in_words(name, entry.conditions.get(name), n) for name in CASES))) if case else ""
    return f"{head}: {LIMITS[entry.direction][n]} {entry.printed}{unit}{per}" + (f" ({told})" if told else "")


def case_in_words(name: str, range_: Mapping[str, Any] | None, n: int) -> str:
    """ "plot above 100 up to 200 sq m": whom the figure is for, so that a wrong case is seen at once."""
    if range_ is None:
        return ""
    low, high = (None if end is None else f"{Decimal(str(end)).normalize():f}" for end in (range_["low"], range_["high"]))
    above, up_to = (("from" if range_["with_low"] else "above", "up to" if range_["with_high"] else "below"), ("से" if range_["with_low"] else "से अधिक", "तक" if range_["with_high"] else "से कम"),
                    ("se" if range_["with_low"] else "se zyada", "tak" if range_["with_high"] else "se kam"))[n]
    unit = CASES[name][3]
    if n == 0:
        return " ".join(filter(None, (CASES[name][0], f"{above} {low}" if low else "", f"{up_to} {high}" if high else "", unit)))
    return " ".join(filter(None, (CASES[name][n], " ".join(filter(None, (low, unit, above))) if low else "", " ".join(filter(None, (high, unit, up_to))) if high else "")))


def words_on(entry: ReadyFigure, page: Hit) -> str:
    """The row or sentence on the opened page that holds the figure today. "" when it is not there any more."""
    if entry.piece != entry.run_piece:  # a later paper put this figure in place of another
        found = [line for line in _sentences(page.body) if re.search(rf"[\"“”„‟'‘’]\s*{re.escape(entry.printed)}\s*[\"“”„‟'‘’]", line)]
        return " ".join(found[0].split()) if len(found) == 1 else ""
    if entry.row is None:
        return next((entry.row_words for body in [" ".join(page.body.split())] if entry.row_words and entry.row_words in body), "")
    whole, long = [cell.strip() for cell in entry.row_words.split(" | ")], len(entry.row_words) >= LONGEST_ROW
    for line in page.body.split("\n"):
        cells = [cell.strip() for cell in _cells(line)] if line.startswith("|") else []
        if cells == whole or long and cells and " | ".join(cells).startswith(entry.row_words):
            return line.strip() if " ".join(cells[entry.col].split()) == entry.printed else ""
    return ""


class Ready:
    def __init__(self, shelf: FigureShelf, finder: CanOpen, model: Model, *, second_look: bool = True) -> None:
        self.shelf, self.finder, self.model, self.second_look = shelf, finder, model, second_look

    def look(self, seal: str, place: Place, question: str, also: Sequence[str], said: str, language: str) -> Told:
        """Nothing at all when any step does not fit: then the search answers as if there were no list."""
        case = case_of(said, " ".join([question, *also]))
        wanted = wish(question, also, case)
        if not wanted.types or place.not_held:
            return Told()
        entries = self.shelf.ready(seal, place.id, wanted.types)
        found, need, held_back = self._chosen(entries, case, wanted)
        if need or not found:
            return Told(need=need, held_back=held_back)
        standing = self.shelf.stand(seal, [one.id for one in found])
        parts, by_person = [], True
        for entry in found:
            part = self._proven(seal, entry, place, question, said, case, language) if entry.id in standing else None
            parts += [part] if part else []
            by_person = by_person and entry.state == "checked by a person"
        if parts and self.second_look:
            parts = [part for part in proven(self.model, parts, question, case) if not (part.unlooked or part.only_for or part.case_left)]
        return Told(tuple(replace(part, left_open="", undecided="") for part in parts), by_person=by_person, held_back=held_back)

    @staticmethod
    def _chosen(entries: Sequence[ReadyFigure], case: Case, wanted: Wish) -> tuple[list[ReadyFigure], str, tuple[Doubt, ...]]:
        """No entry goes on from here while something doubtful may be the rule for the same case. Nor is the person asked for a detail when that something counts whatever they say."""
        found, needs, held_back = [], [], []
        for type_id in wanted.types:
            mine = [one for one in entries if one.type == type_id]
            some, need = for_this_case(mine, case, wanted)
            for entry in some:
                doubts = [doubt for doubt in entry.doubts if in_the_way(doubt, case, wanted)]
                held_back += doubts
                found += [] if doubts else [entry]
            needs += [need] if need and not any(in_the_way(doubt, case, wanted) == "surely" for entry in mine for doubt in entry.doubts) else []
        return found, "" if found or held_back else next((name for name in NEEDS if name in needs), ""), tuple(held_back)

    def _proven(self, seal: str, entry: ReadyFigure, place: Place, question: str, said: str, case: Case, language: str) -> Part | None:
        pages = self.finder.open(seal, list(dict.fromkeys([entry.piece, entry.run_piece])), Ask(question, place.id), date.today())
        page, table = pages.get(entry.piece), pages.get(entry.run_piece)
        words = words_on(entry, page) if page and table else ""
        if not words:
            log.warning("ready figure %s: its words are not on the page", entry.id)
            return None
        for with_case in (True, False):
            parts, wrong = check([{"text": line_for(entry, language, case=with_case), "words": words, "source": 1}], [page], said, case, language)
            if parts and not parts[0].unclear:
                return parts[0] if page is table else replace(parts[0], based_on=(page, table))
        log.warning("ready figure %s did not pass: %s", entry.id, "; ".join(wrong))
        return None

    def in_front(self, asked: Asked, reply: Reply, finding: AbstractContextManager[Any]) -> Reply:
        """The answer of the search with the ready figure in front of it. finding: one at a time, the connection is shared. A list that breaks never costs the answer of the search."""
        try:
            with finding:
                reply = self._with_figure(asked, reply)
        except Exception:
            log.exception("the ready figures could not be read")
        return _with_doubts(asked, reply)

    def beside(self, asked: Asked, look: Callable[..., Looked], finding: AbstractContextManager[Any]) -> Callable[..., Looked]:
        """The same for one step of a longer question. look: the look-up of the search."""
        def with_ready(place: Place, question: str, rule_words: str = "") -> Looked:
            got, told = look(place, question, rule_words), Told()
            try:
                with finding:
                    told = self.look(asked.seal, place, question, (rule_words,) if rule_words else (), asked.said, "en")
            except Exception:
                log.exception("the ready figures could not be read")
            asked.held_back.extend(told.held_back)
            there = {one.source.piece for one in told.parts}
            return replace(got, parts=[*told.parts, *(part for part in got.parts if part.source.piece not in there)]) if there else got
        return look if asked.day or asked.village else with_ready

    def _with_figure(self, asked: Asked, reply: Reply) -> Reply:
        if asked.place is None or asked.village or asked.day or len(asked.places) > 1 or reply.status == "no_model" or reply.stopped:
            return reply
        told = self.look(asked.seal, asked.place, asked.full, asked.also, asked.said, asked.language)
        asked.held_back.extend(told.held_back)
        return _in_front(told, asked, reply) if told.parts else _asked_back(told.need, asked, reply) if told.need and "list" not in asked.needs else reply


def _with_doubts(asked: Asked, reply: Reply) -> Reply:
    """A figure was ready and is not told: the person hears that, and where the other rule may stand."""
    if not asked.held_back or reply.status == "no_model":
        return reply
    language = asked.language
    pages = sorted({(one.paper, one.page) for one in asked.held_back if one.paper and one.page})[:MOST_DOUBTS]
    where = "; ".join(say("ready_doubt_place", language, paper=paper, page=page) for paper, page in pages) or say("ready_doubt_closed", language)
    return replace(reply, warnings=list(dict.fromkeys([*reply.warnings, say("ready_doubt", language, where=where)])))


def _same(one: Part, two: Part) -> bool:
    """The search found the same figure in the same place."""
    return one.source.piece == two.source.piece and (one.words.strip() in two.words or two.words.strip() in one.words)


def _in_front(told: Told, asked: Asked, reply: Reply) -> Reply:
    language, case = asked.language, case_of(asked.said, " ".join([asked.full, *asked.also]))
    rest = [part for part in reply.parts if not any(_same(mine, part) and part.source.kind != "sum" for mine in told.parts)]
    parts = [*told.parts, *rest]
    first = _grouped(told.parts, language)
    # an answer in several steps, and a question back, keep their own words; a plain one is told again without the figure that now stands in front
    below = reply.text if reply.looked or reply.status == "ask" else "\n\n".join(filter(None, (_grouped(rest, language), beside_lines(reply.parts, language)))) if reply.parts else ""
    told_by = say("ready_person" if told.by_person else "ready_program", language)
    warnings = [told_by, *clash_lines(clashes(told.parts, [part.source for part in rest], case), language), *(reply.warnings if reply.parts else [])]
    return replace(reply, status="ask" if reply.status == "ask" else "answered", text="\n\n".join(filter(None, (first, below))), parts=parts, warnings=list(dict.fromkeys(warnings)),
                   closest=[] if reply.status == "not_found" else reply.closest, open=reply.open if reply.parts else [])


def _asked_back(need: str, asked: Asked, reply: Reply) -> Reply:
    """The list has figures for this, but not for all alike. What the search found stays below the question."""
    if reply.status == "ask":
        return reply
    question = say(f"need_{NEEDS[need]}", asked.language)
    return replace(reply, status="ask", missing=NEEDS[need], text="\n\n".join(filter(None, (question, reply.text if reply.parts else ""))))
