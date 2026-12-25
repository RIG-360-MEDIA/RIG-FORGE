"""One question in, one checked answer out. "Not found" and asking back are decided by the code, not by the model."""

from __future__ import annotations

import logging
import re
import threading
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from dataclasses import dataclass, replace
from datetime import date
from typing import Protocol

from ..read.ask import Model, NoAnswer
from ..search.found import Ask, Draft, Found, Hit
from ..search.shelf import Paper
from .agent import DETAILS, Agent, Looked, Task
from .careful import NotThere, in_doubt, newest, no_places, not_covered, special_first, without_replaced
from . import diary
from .beside import _shares, _topic
from .cases import classes_of, really_differ
from .check import Part, _sentences, check
from .clash import clashes
from .companions import Companions, ComesAlong
from .days import day_of
from .fits import Case, case_of
from .measures import facts_of, plot_from_sides
from .place import Place
from .proof import proven
from .quick_sum import quick_sums
from .regions import Land, land_said
from .reply import Reply, Turn
from .sources import ANSWER, ANSWER_FORM, OFFICE_SOURCES, all_sources
from .tell import _carried, _grouped, _name, _not_found, _note, _short, _still_open, about, beside_lines, clash_lines, for_another, holdings
from .understand import SEVERAL, understand
from .where import Where
from .words import say

# Which paper or edition counts is for us to know: nobody is asked that.
OF_PAPERS = re.compile(r"\b(?:amend\w*|sources?|editions?|versions?|gazettes?|sansho?dhan\w*|srot\w*|(?:19|20)\d\d)\b|संशोधन|स्रोत|संस्करण|राजपत्र", re.I)
VILLAGE = re.compile(r"\b(?:village|gaon|gaanv|gram panchayat|gram sabha)\b|गाँव|गांव|ग्राम", re.I)
FOR_VILLAGES = re.compile(r"\b(?:villages?|rural|gram)\b|(?<!nagar )\bpanchayats?\b|ग्राम|गाँव|गांव|(?<!नगर )पंचायत", re.I)
FIRST, MORE = 12, 24
MEANINGS = 3  # passages that may say what a named class means
FEW = 8  # passages for one look-up of the agent: it asks one thing at a time, so the right one stands higher, and it asks many
CLOSE = 4  # passages in a closer reading: among many, our model overlooks a line that stands in the first of them
ASKING = re.compile(r"\b(?:how|what|can|does|tell|want|need|please|kitn[aeiou]|kya|kaise|kaun\w*|chahiye|hona|hoga|sakte|sakta|karna|mera|mere|meri|hai|hain)\b|कितन[ाेी]|क्या|कैसे|कौन\S*|चाहिए|होना|सकते|मेर[ाेी]", re.I)
ALONE, SPEAKS = 2, 0.6  # passages that are read once more alone before "not there" is believed, and how much of the question one line of them must name
KEEP_TURNS = 3  # how much of the talk is read again with a new question
TONGUE = {"en": "English", "hi": "Hindi in Hindi letters", "hinglish": "Hindi in English letters"}
log = logging.getLogger("forge.answer")


OfficeLook = Callable[[str, tuple[str, ...]], Sequence[Hit]]


class CanFind(Protocol):
    def find(self, seal: str, ask: Ask) -> Found: ...


@dataclass(frozen=True)
class _Asked:
    """One question, made ready: everything the lanes need, nothing outlives it."""

    seal: str
    question: str
    full: str
    said: str  # the person's own words in this talk; only figures from here need no page
    language: str
    place: Place | None
    day: str | None
    also: tuple[str, ...]
    rule: bool
    several: bool
    places: tuple[tuple[str, Place | None], ...] = ()  # the places the question names, as it names them
    needs: tuple[str, ...] = ()  # what the question asks for, as the model sorted it
    village: bool = False  # a village we hold no paper for: rules made for towns do not count there
    tell: Callable[[list[str]], None] | None = None  # hears the steps while they are made

    @property
    def one_sum(self) -> bool:
        """One rule in one place and a figure worked out from it: the quick way can do that."""
        return "sum" in self.needs and set(self.needs) <= {"one_rule", "sum"} and len(self.places) <= 1 and self.place is not None


_Read = tuple[str, list[Part], str, Sequence[Hit]]  # verdict, proven points, what it depends on, passages read


def _speak_of_it(question: str, hits: Sequence[Hit]) -> list[int]:
    """The passages in which one sentence or row has nearly everything that is asked for. A "not there" about these is not believed at once."""
    asked = _topic(ASKING.sub(" ", question))
    if not asked:
        return []
    best = {n: max((sum(_shares({word}, _topic(line)) for word in asked) / len(asked) for line in _sentences(f"{hit.heading}\n{hit.body}")), default=0) for n, hit in enumerate(hits) if hit.origin == "law"}
    return [n for n in sorted(best, key=lambda n: (-best[n], n)) if best[n] >= SPEAKS][:ALONE]


def _land(land: Land, place: Place | None, language: str) -> str:
    if land.square_metres is None:
        return say("land_unknown", language, said=land.said)
    return say("land_taken", language, said=land.said, size=f"{land.square_metres:g}", state=(place.state or place.name) if place else "")


def _broken(reply: Reply, language: str) -> Reply:
    """Something was down while this was looked up. That is never told as "not found"."""
    return replace(reply, status="no_model", text=say("broken", language))


class Answerer:
    """office: searches the firm's own files for the person who asks. Without it only the rules are searched.
    agent: the second gear, for questions of several steps. Every question starts without it."""

    def __init__(self, finder: CanFind, model: Model, known_place: Callable[[str], Place | None], office: OfficeLook | None = None,
                 agent: Agent | None = None, *, second_look: bool = True, near_place: Callable[[str], Place | None] | None = None,
                 said_places: Callable[[str], Sequence[str]] | None = None,
                 extent: Callable[[str, int, Sequence[str], str | None], Sequence[Hit]] | None = None, along: ComesAlong | None = None,
                 papers: Callable[[str, int, str | None], Sequence[Paper]] | None = None) -> None:
        self.where = Where(known_place, near_place, said_places, agent is not None)
        self.companions = Companions(along, model)  # what belongs to a rule and stands somewhere else
        self.papers = papers  # what we hold for a place
        self.extent = extent  # finds what a paper says about where it counts
        self.second_look = second_look  # every point is held against its page once more before it goes out
        self.finder, self.model, self.office, self.agent = finder, model, office, agent
        self._finding = threading.Lock()  # one search at a time: the connection and the search model are shared by all look-ups of a question

    def answer(self, seal: str, question: str, here: Place | None, *, day: str | None = None, before: Sequence[Turn] = (),
               tell: Callable[[list[str]], None] | None = None) -> Reply:
        """tell: hears every step of a question that takes several, for the one who waits."""
        pages = diary.begin()
        reply = self._which_town(self._answer(seal, question, here, day, before, tell), [question, *(turn.question for turn in before[-KEEP_TURNS:])], here)
        return replace(reply, diary=pages)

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

    def _answer(self, seal: str, question: str, here: Place | None, day: str | None, before: Sequence[Turn], tell: Callable[[list[str]], None] | None) -> Reply:
        diary.note("asked", here=here.name if here else "")
        started, talk = time.monotonic(), before[-KEEP_TURNS:]
        understood = understand(self.model, question, talk, here)
        if understood.get("failed"):  # not even the place is known for sure: an answer could be the rule of another town
            return Reply("no_model", understood["language"], say("broken", understood["language"]), seconds={"understood": round(time.monotonic() - started, 1)}, place=here)
        seconds, language, full = {"understood": round(time.monotonic() - started, 1)}, understood["language"], understood["full"]
        place, named, warnings = self.where.look(understood, question, here, language, bool(talk) and understood["same_case"])
        diary.note("understood", **{key: value for key, value in understood.items()}, place=place.name if place else "", not_held=place.not_held if place else "")
        also = tuple(dict.fromkeys(t.strip() for t in (understood["english"], *understood["other_words"]) if t.strip() and t.strip() != full))
        said = " ".join([question, *(turn.question for turn in talk if understood["same_case"])])
        plot = plot_from_sides(said)  # the rules speak of the size of a plot, people often of its sides
        land = land_said(said, place) if not plot else None
        plot = plot or (land.square_metres if land else None)
        sides = f" (plot of {plot:g} sq m)" if plot else ""
        warnings += [_land(land, place, language)] if land else []
        on, known = (None, "") if day else day_of(understood["asked_day"])
        warnings += [say("day_unclear", language)] if known == "unclear" else [say("day_guessed", language, day=on.isoformat())] if known in ("month", "year") else []
        warnings += [say("as_of_day", language, day=on.isoformat())] if on and on < date.today() else []
        asked = _Asked(seal, question, full + sides, said + sides, language, place,
                       day or (on.isoformat() if on else None), also, understood["asks_rule"], any(need in SEVERAL for need in understood["needs"]), named,
                       tuple(understood["needs"]), bool(place and place.not_held and VILLAGE.search(f"{question} {full}")), tell)
        if place is None and asked.rule and not ((asked.several or named) and self.agent):
            return Reply("ask", language, say("which_place", language), missing="place", seconds=seconds)
        carried = _carried(question, full)
        warnings += [say("from_before", language, things=carried)] if carried else []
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

    def _fast(self, asked: _Asked, warnings: list[str], seconds: dict[str, float], started: float, *, once: bool = False) -> tuple[Reply, Sequence[Hit]]:
        """One search, one reading, one wider try. Right for most questions, and the first step of all others.
        once: only one reading, when the agent looks up every single thing at the same time."""
        place, language, full = asked.place, asked.language, asked.full
        ask = Ask(full, place.id, asked.day, asked.also, FIRST, bool(place.not_held)) if place else None
        ask, found = self._rules(asked.seal, ask, asked.village)
        files, away = self._files(full, asked.also)
        warnings = warnings + ([say("office_away", language)] if away else [])
        seconds = {**seconds, "found": round(time.monotonic() - started, 1)}
        drafts = [say("draft", language, paper=_name(d)) for d in found.drafts[:2]]
        try:
            verdict, parts, detail, used = self._read(full, asked.said, language, [*found.hits, *files], asked.also, closer=not once, repair=not once)
            if not parts and found.hits and ask and not once:
                verdict, parts, detail, used = self._wider(asked, ask, found.hits) or (verdict, parts, detail, used)
            if ask and not once:
                verdict, parts, detail, used = self._careful(asked, ask, language, (verdict, parts, detail, used))
        except NoAnswer:
            return Reply("no_model", language, say("no_model", language), warnings=warnings, note=_note(place, files, language),
                         closest=[*found.hits[:4], *files[:4]], seconds=seconds, place=place), []
        seconds["answered"] = round(time.monotonic() - started, 1)
        if not parts and asked.village and place:
            return Reply("not_found", language, say("village", language, name=place.not_held, place=place.name), note=_note(place, files, language), seconds=seconds, place=place), used
        if not parts:
            return Reply("not_found", language, self._nothing(asked, self.office is not None and not away), warnings=warnings + drafts,
                         note=_note(place, files, language), closest=[*found.hits[:3], *files[:3]], seconds=seconds, place=place), used
        stop = self._stopped(asked, place, full, parts) if not once else None
        if stop and place:
            return Reply("not_found", language, say("not_covered", language, name=place.not_held or place.name, paper=_name(stop.page), page=stop.page.page, words=stop.words),
                         warnings=[w for w in warnings if w != say("other_place", language, name=place.not_held, place=place.name)], note=_note(place, files, language),
                         closest=[stop.page], seconds=seconds, place=place, stopped=True), used
        parts, pointers = self._with_them(asked, ask, parts, language) if not once else (parts, [])
        if "sum" in asked.needs and not once and not self._undecided(asked, parts):
            parts = [*parts, *quick_sums(self.model, parts, full, asked.said)]
        warnings = warnings + clash_lines(clashes(parts, used, self._case(asked)), language) + about(parts, used, language, asked.said) + pointers + drafts
        if asked.rule and all(part.source.origin != "law" for part in parts):
            warnings.append(say("only_office", language))
        note = _note(place if any(part.source.origin == "law" for part in parts) else None, files, language)
        if open_fact := self._undecided(asked, parts) if not once else "":
            cases = self._cases(asked, open_fact, language, used) or parts
            return Reply("ask", language, say("ask", language, detail=open_fact.rstrip(" .।")), cases, open_fact, warnings, note, seconds=seconds, place=place), used
        special = for_another(parts) if not once else ("", "")
        if special[0] == "special":  # code has seen in the title that all of it is made for one kind of project
            text = "\n\n".join([say("special_case", language, words=special[1]), _grouped(parts, language), *([rest] if (rest := beside_lines(parts, language)) else [])])
            return Reply("ask", language, text, parts, special[1], warnings, note, seconds=seconds, place=place), used
        if verdict == "depends" and really_differ(parts) and not OF_PAPERS.search(detail):
            return Reply("ask", language, say("ask", language, detail=detail.rstrip(" .।")), parts, detail, warnings, note, seconds=seconds, place=place), used
        left = list(dict.fromkeys(part.left_open for part in parts)) if all(part.left_open for part in parts) else []  # one full reading is enough
        text = "\n\n".join(t for t in (_grouped(parts, language), beside_lines(parts, language), _still_open(left[:1], language)) if t)
        return Reply("answered", language, text, parts, "", warnings, note, seconds=seconds, place=place, open=left[:1]), used

    def _nothing(self, asked: _Asked, office: bool) -> str:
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

    def _case(self, asked: _Asked) -> Case:
        return case_of(asked.said, " ".join([asked.full, *asked.also]))

    def _with_them(self, asked: _Asked, ask: Ask | None, parts: Sequence[Part], language: str) -> tuple[list[Part], list[str]]:
        with self._finding:
            return self.companions.with_them(asked.seal, ask, parts, self._case(asked), asked.question, language)

    @staticmethod
    def _undecided(asked: _Asked, parts: Sequence[Part]) -> str:
        """The one fact that decides which figure counts and that the person did not say. Somebody who wants the whole list is not asked."""
        facts = [part.undecided for part in parts if part.source.origin == "law"]
        return facts[0] if facts and all(facts) and "list" not in asked.needs and not OF_PAPERS.search(facts[0]) else ""

    def _cases(self, asked: _Asked, fact: str, language: str, hits: Sequence[Hit]) -> list[Part]:
        """The figures for the different cases, so that the person sees what hangs on the missing fact."""
        question = f"{asked.full}\n(The person did not say this: {fact}. Give one part for each case that the sources name, with its figure.)"
        try:
            _, parts, _, _ = self._read_once(question, asked.said, language, list(hits)[:FEW], asked.also, repair=False)
        except NoAnswer:
            return []
        return parts if really_differ(parts) else []

    def _wider(self, asked: _Asked, ask: Ask, seen: Sequence[Hit], language: str = "") -> tuple[str, list[Part], str, Sequence[Hit]] | None:
        known = {hit.piece for hit in seen}
        wider = [hit for hit in self._rules(asked.seal, replace(ask, how_many=MORE), asked.village)[1].hits if hit.piece not in known]
        return self._read(ask.question, asked.said, language or asked.language, wider[:FIRST + 2], ask.also, closer=False) if wider else None

    def _newest(self, asked: _Asked, ask: Ask, language: str, read: _Read) -> _Read:
        return newest(lambda question, said, tongue, hits: self._read_once(question, said, tongue, hits, (), repair=True)[:3],
                      lambda more: self._rules(asked.seal, more, asked.village)[1], ask, asked.said, language, read)

    def _careful(self, asked: _Asked, ask: Ask, language: str, read: _Read) -> _Read:
        """What was found is held against later changes, special cases and named classes before it counts."""
        if not read[1] or not self.second_look:
            return self._with_meanings(asked, ask, language, read)

        def once(question: str, said: str, tongue: str, hits: Sequence[Hit]) -> tuple[str, list[Part], str]:
            return self._read_once(question, said, tongue, hits, (), repair=True)[:3]

        names = [name for place in (asked.place, *(place for _, place in asked.places)) if place for name in (place.name, place.not_held, place.state)] + [name for name, _ in asked.places]

        def look_for(more: Ask) -> Found:
            return self._rules(asked.seal, more, asked.village)[1]

        verdict, parts, detail, used = self._newest(asked, ask, language, self._general_first(asked, ask, language, read))
        read = (verdict, no_places(parts, names), detail, used)
        read = special_first(once, look_for, ask, asked.said, language, read)
        return self._with_meanings(asked, ask, language, read)

    def _stopped(self, asked: _Asked, place: Place | None, question: str, parts: Sequence[Part]) -> NotThere | None:
        """The papers behind the answer say themselves that they do not count in this place."""
        if place is None or self.extent is None or not self.second_look or not in_doubt(place, f"{question} {asked.question}"):
            return None
        extent = self.extent

        def on_extent(files: Sequence[str]) -> Sequence[Hit]:
            with self._finding:
                return extent(asked.seal, place.id, files, asked.day)

        return not_covered(self.model, on_extent, place, question, parts)

    def _general_first(self, asked: _Asked, ask: Ask, language: str, read: _Read) -> _Read:
        """Everything that was found is made for a special case (disabled people, special projects): the general rule is looked for once more, further down.
        The special one stays, behind it and named as what it is: the second look can be wrong about what was asked."""
        verdict, parts, detail, used = read
        if not parts or not all(part.only_for for part in parts):
            return read
        special = {part.source.piece for part in parts}
        rest = [hit for hit in used if hit.piece not in special and hit.origin == "law"]
        for look in (lambda: self._read(ask.question, asked.said, language, rest, ask.also), lambda: self._wider(asked, ask, used, language)):
            again = look() or ("not_there", [], "", [])
            general = [part for part in again[1] if not part.only_for]
            if general:
                return again[0], [*general, *parts], again[2], [*used, *(hit for hit in again[3] if hit not in used)]
        return read

    def _with_meanings(self, asked: _Asked, ask: Ask, language: str, read: _Read) -> _Read:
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
        again = self._read_once(question, asked.said, language, [*there, *fresh], (), repair=True)
        if not again[1]:
            return read
        kept = again[1] if again[0] == "answer" else [*parts, *(part for part in again[1] if part.source.piece not in {page.piece for page in there})]
        return again[0], kept, again[2] or detail, [*used, *(hit for hit in fresh if hit not in used)]

    def _look_up(self, asked: _Asked, drafts: list[Draft]) -> Callable[..., Looked]:
        """One rule in one place, for the agent: the fast lane again, in English and without office files."""
        def look(place: Place, question: str, rule_words: str = "") -> Looked:
            also = (rule_words,) if rule_words else ()
            ask = Ask(question, place.id, asked.day, also, FEW, bool(place.not_held))
            told = f"{question} (rule books may call it: {rule_words})" if rule_words else question
            found = self._rules(asked.seal, ask)[1]
            drafts.extend(found.drafts[:1])
            if not found.hits:
                return Looked([])
            verdict, parts, detail, used = self._read(told, asked.said, "en", found.hits, also)
            noted = detail
            if not parts:
                verdict, parts, detail, used = self._wider(asked, ask, found.hits, "en") or (verdict, parts, detail, used)
            verdict, parts, detail, used = self._careful(asked, ask, "en", (verdict, parts, detail, used))
            stop = self._stopped(asked, place, question, parts)
            if stop:
                return Looked([], "", [stop.page], f"these rules do not count in {place.not_held or place.name}: {stop.words}")
            return Looked(parts, detail if verdict == "depends" else "", used if parts else found.hits, "" if parts else noted or detail)
        return look

    def _deep(self, asked: _Asked, quick: Callable[[], tuple[Reply, Sequence[Hit]]], warnings: list[str], started: float) -> Reply:
        """Several steps. If they prove nothing, what the fast lane proved is still the answer."""
        assert self.agent is not None
        language, drafts = asked.language, []
        task = Task(asked.seal, asked.full, asked.said, TONGUE[language], asked.place, asked.day, self._look_up(asked, drafts),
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
            missed = say("not_found_both" if self.office else "not_found", language, place=names) if names and first.status == "not_found" and not asked.village else first.text
            text = missed + (f"\n\n{_still_open(work.open, language)}" if work.open and first.parts else "")
            return replace(first, status="answered" if first.parts else first.status, text=text, open=work.open, seconds=seconds, looked=work.trail)
        if self.second_look:  # points read from an opened page have not been held against later changes yet
            try:
                _, parts, _, pages = self._newest(asked, Ask(asked.full, asked.place.id if asked.place else None, asked.day), language,
                                                  ("answer", list(work.parts), "", [*work.hits, *seen]))
            except NoAnswer:
                return _broken(first, language)
            same = {part.words for part in parts} == {part.words for part in work.parts}
            work = replace(work, parts=parts, hits=list(pages), short=work.short if same else "")  # the short answer may hold the old figure
        parts, pointers = self._with_them(asked, Ask(asked.full, asked.place.id if asked.place else None, asked.day), work.parts, language)
        work = replace(work, parts=parts)
        lines = [*warnings, *pointers, *about(work.parts, [*work.hits, *seen], language, asked.said),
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
                     say("note", language), seconds=seconds, place=asked.place, open=work.open, looked=work.trail)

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
        with self._finding:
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

    def _read(self, question: str, said: str, language: str, hits: Sequence[Hit], also: Sequence[str] = (),
              *, closer: bool = True, repair: bool = True) -> tuple[str, list[Part], str, Sequence[Hit]]:
        """said: the words of the person. Only figures from there may be repeated without proof.
        When nothing comes out, the passages that the model named and the first ones are read once more, few at a time."""
        if not hits:
            return "not_there", [], "", hits
        closer = closer and len(hits) > CLOSE
        verdict, parts, detail, named = self._read_once(question, said, language, hits, also, repair=repair and not closer)
        if parts or not closer:
            return verdict, parts, detail, hits
        close = list(dict.fromkeys([*named, *range(len(hits))]))[:CLOSE]
        changed_by = {change for n in close for change in hits[n].changes}
        close += [n for n, hit in enumerate(hits) if hit.piece in changed_by and n not in close]
        again = self._read_once(question, said, language, [hits[n] for n in sorted(close)], also, repair=True)
        if again[1]:
            return (*again[:3], hits)
        for n in _speak_of_it(" ".join([question, *also]), hits):  # one passage alone, at full length: here our model overlooks nothing
            alone = self._read_once(question, said, language, [hits[n]], also, repair=True)
            if alone[1]:
                return (*alone[:3], hits)
        return verdict, parts, detail, hits

    def _read_once(self, question: str, said: str, language: str, hits: Sequence[Hit], also: Sequence[str], *, repair: bool) -> tuple[str, list[Part], str, list[int]]:
        """One reading, checked. The last value: the passages that the model spoke of, by their place in the list."""
        sources = all_sources(hits, facts_of(said), " ".join([question, *also]))
        case = case_of(said, " ".join([question, *also]))
        asked = f"====\n{sources}\n====\nLanguage of the answer: {TONGUE[language]}\nQuestion: {question}"
        system = ANSWER + OFFICE_SOURCES if any(hit.origin != "law" for hit in hits) else ANSWER
        raw = self.model.ask(system, asked, ANSWER_FORM)
        read = {"question": question, "handed": [{"piece": hit.piece, "paper": hit.file, "page": hit.page, "letters": len(hit.body)} for hit in hits], "sources": sources}
        parts, wrong = check(raw["parts"], hits, said, case)
        if wrong and not parts and repair:
            again = self.model.ask(system, f"{asked}\n\nYour last answer was refused:\n" + "\n".join(wrong[:4]), ANSWER_FORM)
            diary.note("refused", raw=raw, wrong=wrong)
            raw, (parts, wrong) = again, check(again["parts"], hits, said, case)
        diary.note("read", **read, raw=raw, wrong=wrong, held=[part.text for part in parts])
        named = [n - 1 for n in (*(part["source"] for part in raw["parts"]), *map(int, re.findall(r"\[(\d{1,2})\]", raw.get("where", "")))) if 0 < n <= len(hits)]
        if raw["verdict"] == "not_there":
            return raw["verdict"], [], raw["detail"], named
        return raw["verdict"], proven(self.model, parts, question, case) if self.second_look else parts, raw["detail"], named
