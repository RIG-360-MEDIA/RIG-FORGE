"""One question in, one checked answer out. "Not found" and asking back are decided by the code, not by the model."""

from __future__ import annotations

import logging
import re
import threading
import time
from collections.abc import Callable, Iterable, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from dataclasses import replace
from datetime import date
from typing import Protocol

from ..read.ask import Model, NoAnswer
from ..search.looked import BROKEN
from ..search.found import Ask, Draft, Found, Hit
from ..search.shelf import Paper
from .agent import DETAILS, Agent, Looked, Task
from .careful import NotThere, in_doubt, newest, no_places, not_covered, special_first, without_overtaken, without_replaced
from . import diary
from .asked import Asked, land_line
from .cases import classes_of, general_first, really_differ
from .check import Part
from .above import besides, for_everybody, from_above, general_rules, one_figure, only_of_towns, own_rules
from .clash import clashes
from .companions import Companions, ComesAlong
from .days import day_of
from .fits import Case, case_of
from .measures import plot_from_sides
from .place import Place
from .quick_sum import quick_sums
from .regions import land_said
from .reading import CLOSE, TONGUE, Reader, not_sure_tables, speak_of_it
from .ready import Ready
from .reply import Reply, Turn
from .tell import MAYBE_SHOWN, _carried, _grouped, _name, _not_found, _note, _short, _still_open, about, beside_lines, clash_lines, for_another, holdings
from .tell import said_so_far, unplaced_lines
from .side import side_by_side
from .tongue import in_their_letters
from .understand import SEVERAL, understand
from .where import Where
from .words import say

# Which paper or edition counts is for us to know: nobody is asked that.
OF_PAPERS = re.compile(r"\b(?:amend\w*|sources?|editions?|versions?|gazettes?|sansho?dhan\w*|srot\w*|(?:19|20)\d\d)\b|संशोधन|स्रोत|संस्करण|राजपत्र", re.I)
VILLAGE = re.compile(r"\b(?:village|gaon|gaanv|gram panchayat|gram sabha)\b|गाँव|गांव|ग्राम", re.I)
FOR_VILLAGES = re.compile(r"\b(?:villages?|rural|gram)\b|(?<!nagar )\bpanchayats?\b|ग्राम|गाँव|गांव|(?<!नगर )पंचायत", re.I)
FIRST, MORE = 12, 24
FIRST_PAGES = 4  # shown while the answer is still being made
MEANINGS = 3  # passages that may say what a named class means
FEW = 8  # passages for one look-up of the agent: it asks one thing at a time, so the right one stands higher, and it asks many
KEEP_TURNS = 3  # how much of the talk is read again with a new question
log = logging.getLogger("forge.answer")


OfficeLook = Callable[[str, tuple[str, ...]], Sequence[Hit]]


class CanFind(Protocol):
    def find(self, seal: str, ask: Ask) -> Found: ...


_Read = tuple[str, list[Part], str, Sequence[Hit]]  # verdict, proven points, what it depends on, passages read


def _broken(reply: Reply, language: str) -> Reply:
    """Something was down while this was looked up. That is never told as "not found"."""
    return replace(reply, status="no_model", text=say("broken", language))


def _with_maybe_changes(reply: Reply) -> Reply:
    """The pages of papers that may change a rule shown here go along, so that the person can open them. Under "not found" they are named too."""
    shown = [page for part in reply.parts for page in (part.based_on or (part.source,))] or reply.closest
    maybe = [(page, one) for page in shown for one in page.maybe_changed_by[:MAYBE_SHOWN]]
    there = {(hit.origin, hit.piece) for hit in reply.closest}
    unplaced = [one for page in shown for one in page.unplaced[:MAYBE_SHOWN]]
    more = {one.piece: one for one in [*(one for _, one in maybe), *unplaced] if (one.origin, one.piece) not in there}
    lines = [] if reply.parts else [say("maybe_changed", reply.language, page=page.page, paper=_name(one), at=one.page) for page, one in maybe]
    lines += [] if reply.parts else [line for page in shown for line in unplaced_lines(page, reply.language)]
    return replace(reply, closest=[*reply.closest, *more.values()], warnings=list(dict.fromkeys([*reply.warnings, *lines])))


class Answerer:
    """office: searches the firm's own files for the person who asks. Without it only the rules are searched.
    agent: the second gear, for questions of several steps. Every question starts without it."""

    def __init__(self, finder: CanFind, model: Model, known_place: Callable[[str], Place | None], office: OfficeLook | None = None,
                 agent: Agent | None = None, *, second_look: bool = True, near_place: Callable[[str], Place | None] | None = None,
                 said_places: Callable[[str], Sequence[str]] | None = None,
                 extent: Callable[[str, int, Sequence[str], str | None], Sequence[Hit]] | None = None, along: ComesAlong | None = None,
                 papers: Callable[[str, int, str | None], Sequence[Paper]] | None = None, tested: Iterable[str] | None = None, at_once: int = 1,
                 unsettled: Callable[[str, Sequence[str], int], Sequence[str]] | None = None, ready: Ready | None = None) -> None:
        """tested: the states whose answers have passed an exam. None: nobody keeps a list. at_once: talks with our model side by side for one question. unsettled: what is not settled about these papers of a place. ready: the list of ready figures, told in front of what the search finds."""
        self.where = Where(known_place, near_place, said_places, agent is not None)
        self._finding = threading.Lock()  # one search at a time: the connection and the search model are shared by all look-ups of a question
        self.reader = Reader(model, second_look=second_look)
        self.companions = Companions(along, model, self._finding)  # what belongs to a rule and stands somewhere else
        self.tested = None if tested is None else frozenset(name.lower() for name in tested)
        self.at_once, self.unsettled, self.ready = at_once, unsettled, ready
        self.papers = papers  # what we hold for a place
        self.extent = extent  # finds what a paper says about where it counts
        self.second_look = second_look  # every point is held against its page once more before it goes out
        self.finder, self.model, self.office, self.agent = finder, model, office, agent

    def answer(self, seal: str, question: str, here: Place | None, *, day: str | None = None, before: Sequence[Turn] = (),
               tell: Callable[[list[str]], None] | None = None, show: Callable[[list[Hit]], None] | None = None) -> Reply:
        """tell: hears every step of a question that takes several, for the one who waits. show: gets the best pages as soon as the question is understood and searched, long before the answer. Pages from the bare question were tried
        and left out: on fresh questions the right one was among them only 7 of 10 times."""
        pages = diary.begin()
        reply = self._which_town(self._answer(seal, question, here, day, before, tell, show), [question, *(turn.question for turn in before[-KEEP_TURNS:])], here)
        reply = _with_maybe_changes(reply)
        return replace(reply, diary=pages, warnings=[*self._not_tested(reply), *reply.warnings, *self._open_points(seal, reply)])

    def _open_points(self, seal: str, reply: Reply) -> list[str]:
        """Under an answer: what is not settled about its papers. Under "not found": which rules of the place are known to be missing."""
        files = list(dict.fromkeys(page.file for part in reply.parts for page in (part.based_on or (part.source,)) if page.origin == "law"))
        if self.unsettled is None or reply.place is None or not files and reply.status != "not_found":
            return []
        try:
            with self._finding:
                return [say("open_point", reply.language, means=means) for means in self.unsettled(seal, files, reply.place.id)]
        except Exception:
            log.exception("the open points could not be read")
            return []

    def _unsorted(self, asked: Asked, ask: Ask | None) -> list[str]:
        """Papers that speak of the very thing and that nobody could sort for sure are named, never used."""
        if ask is None or not hasattr(self.finder, "unsorted"):
            return []
        try:
            with self._finding:
                found = self.finder.unsorted(asked.seal, replace(ask, question=asked.also[0] if asked.also else ask.question, how_many=CLOSE))
        except Exception:
            log.exception("the papers that are not sorted could not be searched")
            return []
        speaking = [found[n] for n in speak_of_it(" ".join([asked.full, *asked.also]), found)]
        return list(dict.fromkeys(say("unsorted", asked.language, paper=hit.paper, page=hit.page) for hit in speaking))

    def _not_tested(self, reply: Reply) -> list[str]:
        """The states of the rules in this answer that have no exam of their own behind them."""
        if self.tested is None or not any(page.origin == "law" for part in reply.parts for page in (part.based_on or (part.source,))):
            return []
        shown = [place for place in ([*reply.places] or [reply.place]) if place]
        states = dict.fromkeys(place.state or place.name for place in shown)
        return [say("not_tested", reply.language, state=state) for state in states if state.lower() not in self.tested]

    @staticmethod
    def _which_town(reply: Reply, said: Sequence[str], here: Place | None) -> Reply:
        """Rules made for one town are no answer for somebody who never spoke of that town."""
        law = [page for part in reply.parts for page in (part.based_on or (part.source,)) if page.origin == "law"]
        towns = list(dict.fromkeys(page.only_in for page in law if page.only_in))
        words = " ".join([*said, *(name for place in (here, reply.place) if place for name in (place.name, place.not_held))]).lower()
        if reply.status != "answered" or reply.place is None or not law or any(not page.only_in for page in law) or any(town.lower() in words for town in towns):
            return reply
        asked_back = say("which_town", reply.language, names=", ".join(towns))
        return replace(reply, status="ask", missing="place", text=f"{asked_back}\n\n{reply.text}")

    def _answer(self, seal: str, question: str, here: Place | None, day: str | None, before: Sequence[Turn], tell: Callable[[list[str]], None] | None, show: Callable[[list[Hit]], None] | None = None) -> Reply:
        diary.note("asked", here=here.name if here else "")
        started, talk = time.monotonic(), before[-KEEP_TURNS:]
        understood = understand(self.model, question, talk, here)
        if understood.get("failed"):  # not even the place is known for sure: an answer could be the rule of another town
            return Reply("no_model", understood["language"], say("broken", understood["language"]), seconds={"understood": round(time.monotonic() - started, 1)}, place=here)
        seconds, language, full = {"understood": round(time.monotonic() - started, 1)}, understood["language"], understood["full"]
        place, named, warnings = self.where.look(understood, question, here, language, bool(talk) and understood["same_case"], [turn.question for turn in talk])
        diary.note("understood", **{key: value for key, value in understood.items()}, place=place.name if place else "", not_held=place.not_held if place else "")
        also = tuple(dict.fromkeys(t.strip() for t in (understood["english"], *understood["other_words"], understood["hindi"]) if t.strip() and t.strip() != full))
        said = said_so_far(question, full, [turn.question for turn in talk] if understood["same_case"] else [])
        plot = plot_from_sides(said)  # the rules speak of the size of a plot, people often of its sides
        land = land_said(said, place) if not plot else None
        plot = plot or (land.square_metres if land else None)
        sides = f" (plot of {plot:g} sq m)" if plot else ""
        warnings += [land_line(land, place, language)] if land else []
        on, known = (None, "") if day else day_of(understood["asked_day"])
        warnings += [say("day_unclear", language)] if known == "unclear" else [say("day_guessed", language, day=on.isoformat())] if known in ("month", "year") else []
        warnings += [say("as_of_day", language, day=on.isoformat())] if on and on < date.today() else []
        asked = Asked(seal, question, full + sides, said + sides, language, place,
                       day or (on.isoformat() if on else None), also, understood["asks_rule"], any(need in SEVERAL for need in understood["needs"]), named,
                       tuple(understood["needs"]), bool(place and place.not_held and VILLAGE.search(f"{question} {full}")), tell, show)
        if place is None and asked.rule and not ((asked.several or named) and self.agent):
            return Reply("ask", language, say("which_place", language), missing="place", seconds=seconds)
        carried = _carried(question, full)
        warnings += [say("from_before", language, things=carried)] if carried else []
        reply = self._lanes(asked, warnings, seconds, started)
        return self.ready.in_front(asked, reply, self._finding) if self.ready else reply

    def _lanes(self, asked: Asked, warnings: list[str], seconds: dict[str, float], started: float) -> Reply:
        """The quick lane, the one in several steps, or both."""
        place, named = asked.place, asked.places
        if (asked.several and not asked.one_sum or place is None and named) and self.agent and not asked.village:  # the quick look at the whole question goes on beside the first step of the agent
            with ThreadPoolExecutor(1) as beside:
                return self._deep(asked, beside.submit(copy_context().run, self._fast, asked, warnings, seconds, started, once=True).result, warnings, started)
        reply, seen = self._fast(asked, warnings, seconds, started)
        if asked.one_sum and self.agent and reply.status == "answered" and not any(part.source.kind == "sum" for part in reply.parts):
            return self._deep(asked, lambda: (reply, seen), warnings, started)  # the figure was not worked out: step by step then
        if self.agent is None or reply.status == "no_model":
            return reply
        if self.agent.limits.second_look and asked.rule and not asked.village and (reply.open or reply.status == "not_found" and not reply.stopped):
            return self._deep(asked, lambda: (reply, seen), warnings, started)
        return reply

    @staticmethod
    def _shown(show: Callable[[list[Hit]], None], pages: Sequence[Hit]) -> bool:
        try:
            show(list(pages)[:FIRST_PAGES])
        except Exception:  # the screen is gone: the answer is made all the same
            log.exception("the pages could not be shown")
            return False
        return True

    def _fast(self, asked: Asked, warnings: list[str], seconds: dict[str, float], started: float, *, once: bool = False) -> tuple[Reply, Sequence[Hit]]:
        """One search, one reading, one wider try. Right for most questions, and the first step of all others.
        once: only one reading, when the agent looks up every single thing at the same time."""
        place, language, full = asked.place, asked.language, asked.full
        ask = Ask(full, place.id, asked.day, asked.also, FIRST, place.strict) if place else None
        ask, found = self._rules(asked.seal, ask, asked.village)
        if asked.show and found.hits:
            self._shown(asked.show, found.hits)
        files, away = self._files(full, asked.also)
        warnings = warnings + ([say("office_away", language)] if away else [])
        seconds = {**seconds, "found": round(time.monotonic() - started, 1)}
        drafts = [say("draft", language, paper=_name(d)) for d in found.drafts[:2]] + (self._unsorted(asked, ask) if not once else [])
        try:
            verdict, parts, detail, used = self.reader.read(full, asked.said, language, [*found.hits, *files], asked.also, closer=not once, repair=not once)
            if not parts and found.hits and ask and not once:
                verdict, parts, detail, used = self._wider(asked, ask, found.hits) or (verdict, parts, detail, used)
            if ask and not once:
                verdict, parts, detail, used = self._careful(asked, ask, language, (verdict, parts, detail, used))
        except NoAnswer:
            return Reply("no_model", language, say("no_model", language), warnings=warnings, note=_note(place, files, language),
                         closest=[*found.hits[:4], *files[:4]], seconds=seconds, place=place), []
        seconds["answered"] = round(time.monotonic() - started, 1)
        parts, late = without_overtaken(parts)
        warnings = warnings + [say("overtaken", language, paper=_name(hit), page=hit.page) for hit in late]
        if late and not parts:
            return Reply("not_found", language, say("overtaken", language, paper=_name(late[0]), page=late[0].page), warnings=[w for w in warnings if w != say("overtaken", language, paper=_name(late[0]), page=late[0].page)] + drafts,
                         note=_note(place, files, language), closest=late, seconds=seconds, place=place), used
        if not parts and asked.village and place:
            return Reply("not_found", language, say("village", language, name=place.not_held, place=place.name), note=_note(place, files, language), seconds=seconds, place=place), used
        if not parts:
            maybe = not_sure_tables(full, asked.also, found.hits)
            look = [say("text_broken_maybe" if hit.look == BROKEN else "table_maybe", language, page=hit.page, paper=_name(hit)) for hit in maybe]  # first of all where to look
            return Reply("not_found", language, "\n\n".join([*look, self._nothing(asked, self.office is not None and not away)]), warnings=warnings + drafts,
                         note=_note(place, files, language), closest=[*maybe, *(hit for hit in [*found.hits[:3], *files[:3]] if hit not in maybe)], seconds=seconds, place=place), used
        stop, pointers, sums, newer, general = None, [], [], [], None
        if not once:
            found_parts, worked = parts, "sum" in asked.needs and not self._undecided(asked, parts)
            stop, (parts, pointers), sums, newer, general = side_by_side([
                lambda: self._stopped(asked, place, full, found_parts), lambda: self._with_them(asked, ask, found_parts, language),
                lambda: quick_sums(self.model, found_parts, full, asked.said) if worked else [], lambda: self._from_above(asked, language, found_parts, used),
                lambda: self._for_all(asked, ask, language, found_parts, verdict)], self.at_once)
        if stop and place:
            return Reply("not_found", language, say("not_covered", language, name=place.not_held or place.name, paper=_name(stop.page), page=stop.page.page, words=stop.words),
                         warnings=[w for w in warnings if w != say("other_place", language, name=place.not_held, place=place.name)], note=_note(place, files, language),
                         closest=[stop.page], seconds=seconds, place=place, stopped=True), used
        if general and place:
            verdict, newer, detail = general  # the reading of the state's rules decides, no longer that of the towns
            warnings, parts = [say("state_general", language, state=place.name), *warnings], besides(parts, newer) if verdict == "answer" else []
        elif newer:
            older = next(part.source for part in parts if part.source.origin == "law")
            warnings = [say("state_newer", language, state=place.state, newer=_name(newer[0].source), older=_name(older)), *warnings]
        parts = [*newer, *parts, *sums] if once else in_their_letters(self.model, [*newer, *parts, *sums], language)
        warnings = warnings + clash_lines(clashes(parts, used, self._case(asked)), language) + about(parts, used, language, asked.said) + pointers + drafts
        if asked.rule and all(part.source.origin != "law" for part in parts):
            warnings.append(say("only_office", language))
        note = _note(place if any(part.source.origin == "law" for part in parts) else None, files, language)
        if open_fact := self._undecided(asked, parts) if not once else "":
            cases = self._cases(asked, open_fact, language, used, parts)
            if cases or cases is None or verdict == "depends" or really_differ(parts):
                return Reply("ask", language, say("ask", language, detail=open_fact.rstrip(" .।")), cases or parts, open_fact, warnings, note, seconds=seconds, place=place), used
            if len(parts) < 2 or really_differ(parts):  # both cases are told, with the same figure: nothing hangs on the fact
                warnings.append(say("hangs_on", language, fact=open_fact.rstrip(" .।")))  # the reading was sure and the pages know no other case: the figure is said, with what it hangs on
        special = for_another(parts) if not once else ("", "")
        if special[0] == "special":  # code has seen in the title that all of it is made for one kind of project
            text = "\n\n".join([say("special_case", language, words=special[1]), _grouped(parts, language), *([rest] if (rest := beside_lines(parts, language)) else [])])
            return Reply("ask", language, text, parts, special[1], warnings, note, seconds=seconds, place=place), used
        ordered = general_first(parts) if verdict == "depends" else []
        if ordered:
            parts = ordered
        elif verdict == "depends" and detail.strip(" .।") and really_differ(parts) and not one_figure(parts) and not OF_PAPERS.search(detail):  # without a fact to ask for, or with one figure in every case, all cases are told
            return Reply("ask", language, say("ask", language, detail=detail.rstrip(" .।")), parts, detail, warnings, note, seconds=seconds, place=place), used
        left = list(dict.fromkeys(part.left_open for part in parts)) if all(part.left_open for part in parts) else []  # one full reading is enough
        text = "\n\n".join(t for t in (_grouped(parts, language), beside_lines(parts, language), _still_open(left[:1], language)) if t)
        return Reply("answered", language, text, parts, "", warnings, note, seconds=seconds, place=place, open=left[:1]), used

    def _nothing(self, asked: Asked, office: bool) -> str:
        """Not found, and what was looked through."""
        text = _not_found(asked.place, office, asked.language)
        if asked.place is None or self.papers is None:
            return text
        try:
            with self._finding:
                held = self.papers(asked.seal, asked.place.id, asked.day)
        except Exception:
            log.exception("the list of papers could not be read")
            return text
        return f"{text} {holdings(asked.place, held, asked.language)}"

    def _case(self, asked: Asked) -> Case:
        return case_of(asked.said, " ".join([asked.full, *asked.also]))

    def _with_them(self, asked: Asked, ask: Ask | None, parts: Sequence[Part], language: str) -> tuple[list[Part], list[str]]:
        return self.companions.with_them(asked.seal, ask, parts, self._case(asked), asked.question, language)

    def _for_all(self, asked: Asked, ask: Ask | None, language: str, parts: Sequence[Part], verdict: str = "answer") -> tuple[str, list[Part], str] | None:
        """Only towns answered a question about their state: what do the rules for the whole state say?"""
        told = f"{asked.question} {asked.full} {asked.said}"
        if own := own_rules(asked.place, parts, told):
            return "depends" if verdict == "depends" and really_differ(own) and not one_figure(own) else "answer", own, ""
        if ask is None or asked.place is None or not only_of_towns(asked.place, parts, told):
            return None
        found = general_rules(asked.place, self._rules(asked.seal, replace(ask, strict=True), asked.village)[1].hits)
        try:
            verdict, others, detail, _ = self.reader.once(asked.full, asked.said, language, found, asked.also, repair=True) if found else ("", [], "", [])
        except NoAnswer:
            return None
        others = for_everybody(others)
        return ("depends" if verdict == "depends" and really_differ(others) and not one_figure(others) else "answer", others, detail) if others else None

    def _from_above(self, asked: Asked, language: str, parts: Sequence[Part], hits: Sequence[Hit]) -> list[Part]:
        """What newer rules of the state say about a town whose own book is older."""
        def once(found: Sequence[Hit]) -> Sequence[Part]:
            try:
                verdict, others, _, _ = self.reader.once(asked.full, asked.said, language, found, asked.also, repair=False)
            except NoAnswer:
                return []
            return others if verdict == "answer" else []

        return from_above(once, asked.place, parts, hits, f"{asked.question} {asked.full}")

    @staticmethod
    def _undecided(asked: Asked, parts: Sequence[Part]) -> str:
        """The one fact that decides which figure counts and that the person did not say. Somebody who wants the whole list is not asked."""
        facts = [part.undecided for part in parts if part.source.origin == "law"]
        return facts[0] if facts and all(facts) and "list" not in asked.needs and not OF_PAPERS.search(facts[0]) else ""

    @staticmethod
    def _of_the_points(points: Sequence[Part], hits: Sequence[Hit]) -> list[Hit]:
        """The passages the points come from and what changes them, then the best others."""
        by_piece = {hit.piece: hit for hit in hits}
        own = [hit for part in points for hit in (part.source, *(by_piece[c] for c in part.source.changes if c in by_piece)) if hit.origin == "law"]
        return list({hit.piece: hit for hit in [*own, *hits]}.values())[:FEW]

    def _cases(self, asked: Asked, fact: str, language: str, hits: Sequence[Hit], points: Sequence[Part] = ()) -> list[Part] | None:
        """The figures for the different cases, so that the person sees what hangs on the missing fact. Empty: the pages know no other case. None: nobody could tell."""
        question = f"{asked.full}\n(The person did not say this: {fact}. Give one part for each case that the sources name, with its figure.)"
        try:
            _, parts, _, _ = self.reader.once(question, asked.said, language, self._of_the_points(points, hits), asked.also, repair=False)
        except NoAnswer:
            return None
        if not parts:
            return None
        return parts if really_differ(parts) else []

    def _wider(self, asked: Asked, ask: Ask, seen: Sequence[Hit], language: str = "") -> tuple[str, list[Part], str, Sequence[Hit]] | None:
        known = {hit.piece for hit in seen}
        wider = [hit for hit in self._rules(asked.seal, replace(ask, how_many=MORE), asked.village)[1].hits if hit.piece not in known]
        return self.reader.read(ask.question, asked.said, language or asked.language, wider[:FIRST + 2], ask.also, closer=False) if wider else None

    def _newest(self, asked: Asked, ask: Ask, language: str, read: _Read) -> _Read:
        return newest(lambda question, said, tongue, hits: self.reader.once(question, said, tongue, hits, (), repair=True),
                      lambda more: self._rules(asked.seal, more, asked.village)[1], ask, asked.said, language, read, self.at_once)

    def _careful(self, asked: Asked, ask: Ask, language: str, read: _Read) -> _Read:
        """What was found is held against later changes, special cases and named classes before it counts."""
        if not read[1] or not self.second_look:
            return self._with_meanings(asked, ask, language, read)

        def once(question: str, said: str, tongue: str, hits: Sequence[Hit]) -> tuple[str, list[Part], str]:
            return self.reader.once(question, said, tongue, hits, (), repair=True)[:3]

        names = [name for place in (asked.place, *(place for _, place in asked.places)) if place for name in (place.name, place.not_held, place.state)] + [name for name, _ in asked.places]

        def look_for(more: Ask) -> Found:
            return self._rules(asked.seal, more, asked.village)[1]

        verdict, parts, detail, used = self._newest(asked, ask, language, self._general_first(asked, ask, language, read))
        read = (verdict, no_places(parts, names), detail, used)
        read = special_first(once, look_for, ask, asked.said, language, read)
        return self._with_meanings(asked, ask, language, read)

    def _stopped(self, asked: Asked, place: Place | None, question: str, parts: Sequence[Part]) -> NotThere | None:
        """The papers behind the answer say themselves that they do not count in this place."""
        if place is None or self.extent is None or not self.second_look or not in_doubt(place, f"{question} {asked.question}"):
            return None
        extent = self.extent

        def on_extent(files: Sequence[str]) -> Sequence[Hit]:
            with self._finding:
                return extent(asked.seal, place.id, files, asked.day)

        return not_covered(self.model, on_extent, place, question, parts)

    def _general_first(self, asked: Asked, ask: Ask, language: str, read: _Read) -> _Read:
        """Everything that was found is made for a special case (disabled people, special projects): the general rule is looked for once more, further down.
        The special one stays, behind it and named as what it is: the second look can be wrong about what was asked."""
        verdict, parts, detail, used = read
        if not parts or not all(part.only_for for part in parts):
            return read
        special = {part.source.piece for part in parts}
        rest = [hit for hit in used if hit.piece not in special and hit.origin == "law"]
        for look in (lambda: self.reader.read(ask.question, asked.said, language, rest, ask.also), lambda: self._wider(asked, ask, used, language)):
            again = look() or ("not_there", [], "", [])
            general = [part for part in again[1] if not part.only_for]
            if general:
                return again[0], [*general, *parts], again[2], [*used, *(hit for hit in again[3] if hit not in used)]
        return read

    def _with_meanings(self, asked: Asked, ask: Ask, language: str, read: _Read) -> _Read:
        """The figures hang on a named class (Residential A or B): the papers say somewhere else what falls into it, so that is read together with them."""
        verdict, parts, detail, used = read
        names = classes_of(parts) if verdict == "depends" else ()
        if not names:
            return read
        there = list({part.source.piece: part.source for part in parts}.values())
        meant = self._rules(asked.seal, replace(ask, question=f"meaning of {' and '.join(names)}", also=(), how_many=MEANINGS), asked.village)[1].hits
        fresh = [hit for hit in meant if hit.piece not in {page.piece for page in there}]
        if not fresh:
            return read
        question = ask.question if asked.said.strip() in ask.question else f"{ask.question}\nThe person's own words: {asked.said}"
        again = self.reader.once(question, asked.said, language, [*there, *fresh], (), repair=True)
        if not again[1]:
            return read
        kept = again[1] if again[0] == "answer" else [*parts, *(part for part in again[1] if part.source.piece not in {page.piece for page in there})]
        return again[0], kept, again[2] or detail, [*used, *(hit for hit in fresh if hit not in used)]

    def _look_up(self, asked: Asked, drafts: list[Draft], late: list[Hit]) -> Callable[..., Looked]:
        """One rule in one place, for the agent: the fast lane again, in English and without office files.
        late: gets the later papers whose new figure could not be proved. The old figure is not handed on."""
        def look(place: Place, question: str, rule_words: str = "") -> Looked:
            also = (rule_words,) if rule_words else ()
            ask = Ask(question, place.id, asked.day, also, FEW, place.strict)
            told = f"{question} (rule books may call it: {rule_words})" if rule_words else question
            found = self._rules(asked.seal, ask)[1]
            drafts.extend(found.drafts[:1])
            if not found.hits:
                return Looked([])
            verdict, parts, detail, used = self.reader.read(told, asked.said, "en", found.hits, also)
            noted = detail
            if not parts:
                verdict, parts, detail, used = self._wider(asked, ask, found.hits, "en") or (verdict, parts, detail, used)
            verdict, parts, detail, used = self._careful(asked, ask, "en", (verdict, parts, detail, used))
            parts, newer = without_overtaken(parts)
            late.extend(newer)
            if newer and not parts:
                return Looked([], "", newer, say("overtaken", "en", paper=_name(newer[0]), page=newer[0].page))
            stop = self._stopped(asked, place, question, parts)
            if stop:
                return Looked([], "", [stop.page], f"these rules do not count in {place.not_held or place.name}: {stop.words}")
            return Looked(parts, detail if verdict == "depends" else "", used if parts else found.hits, "" if parts else noted or detail)
        return self.ready.beside(asked, look, self._finding) if self.ready else look

    def _deep(self, asked: Asked, quick: Callable[[], tuple[Reply, Sequence[Hit]]], warnings: list[str], started: float) -> Reply:
        """Several steps. If they prove nothing, what the fast lane proved is still the answer."""
        assert self.agent is not None
        language, drafts, late, places = asked.language, [], [], tuple(place for _, place in asked.places if place)
        task = Task(asked.seal, asked.full, asked.said, TONGUE[language], asked.place, asked.day, self._look_up(asked, drafts, late),
                    self._office_quietly if self.office else None, asked.places, asked.also[0] if asked.also else "", asked.needs, asked.tell)

        def looked() -> Looked:
            reply = quick()[0]
            return Looked(reply.parts, reply.missing, reply.closest)

        try:
            work = self.agent.work(task, looked, opening=asked.several)
        except Exception:
            log.exception("the agent failed")
            reply = quick()[0]
            return _broken(reply, language) if reply.status == "not_found" else reply
        first, seen = quick()
        if first.status == "no_model" and not work.parts:
            return first
        if first.parts and not work.parts:  # the quick look was made without the careful checks; now it would be the answer itself
            first, seen = self._fast(asked, warnings, first.seconds, started)
        seconds = {**first.seconds, "steps": round(time.monotonic() - started, 1)}
        if work.ask and not work.parts:
            return Reply("ask", language, say(f"need_{work.ask}", language), missing=DETAILS[work.ask], warnings=warnings, note=first.note, seconds=seconds,
                         place=asked.place, looked=work.trail)
        if not work.parts and first.status == "not_found" and work.model_away:
            return replace(_broken(first, language), seconds=seconds, looked=work.trail)
        if not work.parts:
            names = " + ".join(name for name, _ in asked.places)
            missed = say("not_found_both" if self.office else "not_found", language, place=names) if len(asked.places) > 1 and first.status == "not_found" and not asked.village else first.text
            text = missed + (f"\n\n{_still_open(work.open, language)}" if work.open and first.parts else "")
            return replace(first, status="answered" if first.parts else first.status, text=text, open=work.open, seconds=seconds, looked=work.trail, places=places)
        if self.second_look:  # points read from an opened page have not been held against later changes yet
            try:
                _, parts, _, pages = self._newest(asked, Ask(asked.full, asked.place.id if asked.place else None, asked.day), language,
                                                  ("answer", list(work.parts), "", [*work.hits, *seen]))
            except NoAnswer:
                return _broken(first, language)
            parts, newer = without_overtaken(parts)
            late.extend(newer)
            if newer and not parts:
                return Reply("not_found", language, say("overtaken", language, paper=_name(newer[0]), page=newer[0].page), warnings=warnings, note=first.note,
                             closest=newer, seconds=seconds, place=asked.place, places=places, looked=work.trail)
            same = {part.words for part in parts} == {part.words for part in work.parts}
            work = replace(work, parts=parts, hits=list(pages), short=work.short if same else "")  # the short answer may hold the old figure
        parts, pointers = self._with_them(asked, Ask(asked.full, asked.place.id if asked.place else None, asked.day), work.parts, language)
        work = replace(work, parts=parts)
        lines = [*warnings, *(say("overtaken", language, paper=_name(paper), page=paper.page) for paper in {paper.piece: paper for paper in late}.values()),
                 *clash_lines(clashes(work.parts, [*work.hits, *seen], self._case(asked)), language), *pointers, *about(work.parts, [*work.hits, *seen], language, asked.said),
                 *dict.fromkeys(say("draft", language, paper=_name(draft)) for draft in drafts[:2])]
        if asked.rule and not any(part.source.origin == "law" or part.based_on for part in work.parts):
            lines.append(say("only_office", language))
        lines += [say("not_looked_at", language, things=", ".join(work.skipped))] if work.skipped else []
        lines += [say("not_all_rules", language)] if work.checked else []
        lines += [say("part_down", language)] if work.model_away and work.open else []
        need = say(f"need_{work.ask}", language) if work.ask else ""  # what is proven is shown together with what is still needed
        points = _grouped(work.parts, language)
        bare = any(kind != "other" for part in work.parts for kind, _ in part.only_if)  # a short reply would say the figure without its condition
        text = "\n\n".join(t for t in ("" if bare else _short(work.short, points), points, beside_lines(work.parts, language), _still_open(work.open, language), need) if t)
        return Reply("ask" if need else "answered", language, text, work.parts, DETAILS[work.ask] if need else "", list(dict.fromkeys(lines)),
                     say("note", language), seconds=seconds, place=asked.place, places=places, open=work.open, looked=work.trail)

    def _office_quietly(self, question: str, also: tuple[str, ...]) -> list[Hit]:
        return self._files(question, also)[0]

    def _rules(self, seal: str, ask: Ask | None, village: bool = False) -> tuple[Ask | None, Found]:
        if ask is None:
            return None, Found()
        with self._finding:
            try:
                found = self.finder.find(seal, ask)
            except ValueError:  # a day that can not be read is no reason to fail: today is asked
                ask = replace(ask, day=None)
                found = self.finder.find(seal, ask)
        found = replace(found, hits=without_replaced(found.hits))
        found = replace(found, hits=[*found.hits, *self.companions.named(seal, ask, found.hits)])
        if village:
            found = replace(found, hits=[hit for hit in found.hits if FOR_VILLAGES.search(f"{hit.paper} {hit.heading} {hit.only_in}")])
        return ask, found

    def _files(self, question: str, also: tuple[str, ...]) -> tuple[list[Hit], bool]:
        """Office files are searched with every question. When that fails the rules still answer, and the reader is told."""
        if self.office is None:
            return [], False
        try:
            with self._finding:
                return list(self.office(question, also)), False
        except Exception:
            log.exception("office search failed")
            return [], True
