"""The steps of one question: what the model asked for is done, counted and ended by the code."""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from typing import TYPE_CHECKING, Any

from rapidfuzz import fuzz

from ..read.ask import NoAnswer
from ..search.found import Hit
from ..search.shelf import MOST_PAGES, Paper
from .check import Part, _figures
from .evidence import Evidence, _amounts, _asked_for
from .measures import facts_of, meant, shorten_table, table_top, units_of, weight
from .place import Place
from .plan import ASKED, TOOLS, _text
from .sums import CannotSum, calculate
from .task import Looked, Task

if TYPE_CHECKING:
    from .agent import Agent

log = logging.getLogger("forge.agent")
QUOTE, OPENED, STEP_WINDOW = 420, 1800, 26000  # letters shown to the model
ALL = ("all", "all places", "everywhere")
OPENING = ("rules", "office")  # the first step only looks up what is asked: a model left alone opens lists of papers first and loses its time there
SAID = {"plot_size": "plot", "road_width": "road", "height": "height"}  # what the code reads in the person's own words
BACK = 3  # how often the code sends the model back to work that it calls done
TOTAL = re.compile(r"\b(?:total|sum|altogether|together|in all|difference)\b", re.I)
BROWSING = ("papers", "contents", "open_pages", "exact_words")  # only while something is missing: a model that may open pages opens them to confirm what is already proven
SEARCHING = ("rules", "papers", "contents", "open_pages", "exact_words", "office")


def _clean(text: str) -> str:
    return text.replace("====", "= = = =").replace("RESULT", "Result")


def _only_places(tool: dict[str, Any], names: Sequence[str]) -> dict[str, Any]:
    """The same tool, for these places only."""
    fields, only = dict(tool["properties"]), {"enum": list(names)}
    if "place" in fields:
        fields["place"] = only
    if "places" in fields:
        fields["places"] = {**fields["places"], "items": only}
    return {**tool, "properties": fields}


def _head(number: int, hit: Hit, found_for: Sequence[str] = ()) -> str:
    if hit.origin == "sum":
        return f"[{number}] Calculation"
    if hit.origin != "law":
        about = [f"[{number}] OFFICE FILE: {hit.paper}", f"page {hit.page}", *([f"project {hit.project}"] if hit.project else []), *([hit.state] if hit.state else [])]
        return _clean(", ".join(about))
    about = [f"[{number}] {hit.paper}", *([f"rule of {hit.of_place}"] if hit.of_place else []), f"page {hit.page}", *([f"dated {hit.dated or hit.year}"] if hit.dated or hit.year else [])]
    about += ["THIS PAPER CHANGES AN OLDER RULE"] if hit.code == "change" else []
    about += [f"counts only in {hit.only_in}"] if hit.only_in else []
    about += [f"does not count in {hit.not_in}"] if hit.not_in else []
    about += [f"looked up for {' and '.join(found_for)}"] if [name for name in found_for if name != hit.of_place] else []
    return _clean(", ".join(about))


def _same(call: Mapping[str, Any]) -> str:
    """Two calls that ask for the same thing, whatever name the model gives the result."""
    return json.dumps({name: value for name, value in call.items() if name != "what"}, sort_keys=True, ensure_ascii=False)


def _single(call: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    """A call with several questions as calls with one question each."""
    if "questions" not in call:
        return [call]
    rest = {name: value for name, value in call.items() if name != "questions"}
    asked = {(q["ask"] if isinstance(q, Mapping) else q).strip(): q["rule_words"].strip() if isinstance(q, Mapping) else "" for q in reversed(call["questions"])}
    return [{**rest, "question": question, **({"rule_words": words} if words else {})} for question, words in reversed(asked.items()) if question]


def _key(place: Place, question: str) -> tuple[int, bool, str]:
    return place.id, bool(place.not_held), question.strip().lower()


class _Run:
    """The state of one question. Nothing here outlives it."""

    def __init__(self, agent: Agent, task: Task) -> None:
        self.agent, self.task, self.found = agent, task, Evidence()
        self.started, self.calls, self.searched, self.stale = agent.clock(), 0, 0, 0
        self.asked: set[tuple[str, str]] = set()
        self.log: list[str] = []
        self.down = False  # something did not work: then "not found" can not be said
        self.total: set[float] = set()  # what the last total of money was made from
        self.trail: list[str] = []
        self.ask, self.use, self.skipped, self.checked = "", [], [], False
        self.facts, self.about = facts_of(task.said), task.question
        self.looked: dict[tuple[int, bool, str], Looked | None] = {}
        self.missing: dict[int, tuple[str, str]] = {}  # per place the look-up that found nothing, until its papers were looked into in another way
        self.depends: dict[int, tuple[str, str]] = {}  # per place what an answer depends on, until it was looked up
        self.opening, self.sent_back = True, 0
        self.fed: set[str] = set()  # sources that went into a sum
        self.put_in: set[str] = set()  # figures of the person that went into a sum or a check
        self.before: dict[str, str] = {}  # every call but rules that was made, and the sources it gave
        self.list: list[Mapping[str, Any]] = []  # the to-do list as the model wrote it last
        self.told: set[str] = set()  # what it was sent back for: never twice for the same
        self.idle = 0  # steps in a row that only repeat what is there
        self.shelves: list[str] = []  # the papers of the places asked about, shown while pages may be opened
        self.stuck = False  # the last step had a sum refused or a line sent back: then the pages may be opened again

    # ---- limits
    def may_search(self) -> bool:
        limits = self.agent.limits
        return (self.searched < limits.rounds and self.calls < limits.calls and self.stale < limits.stale
                and self.agent.clock() - self.started < limits.seconds)

    def settled(self) -> bool:
        """Every look-up so far has an answer that is checked against its page. When everything that applies is asked for, there is always more to look for."""
        return bool(self.found.quotes) and not (self.missing or self.depends or self.stuck or "list" in self.task.needs)

    def form(self) -> dict[str, Any]:
        names = [n for n in TOOLS if n in ("sum", "done") or (self.may_search() and (n != "office" or self.task.office is not None))]
        names = [n for n in names if n == "done" or not self.agent.limits.tools or n in self.agent.limits.tools]
        if self.opening and self.may_search():
            names = [n for n in names if n in OPENING] or names
        elif self.settled():
            names = [n for n in names if n not in BROWSING]
        places = self.places()
        tools = [_only_places(TOOLS[n], places) if places else TOOLS[n] for n in names]
        return {"type": "object", "additionalProperties": False, "required": ["asked", "plan", "calls"], "properties": {
            "asked": ASKED, "plan": _text(400), "calls": {"type": "array", "minItems": 1, "maxItems": 6, "items": {"anyOf": tools}}}}

    def places(self) -> list[str]:
        """What the model may look in: the places the question names. When it names none, the place of the person and all others."""
        if self.task.places:
            return [name for name, _ in self.task.places]
        here = [self.task.here.not_held or self.task.here.name] if self.task.here else []
        return list(dict.fromkeys([*here, "all", *self.agent.held])) if here or self.agent.held else []

    # ---- steps
    def step(self, given: Mapping[str, Any]) -> bool:
        """Do the calls of one step. False when the work is over."""
        before, results, searching, over, new = len(self.found.hits), [], False, False, False
        self.unsettled = dict(self.depends)
        self._keep_list(given.get("asked", []))
        calls = [one for call in given["calls"] for one in _single(call)]
        self.opening, allowed = False, self.may_search()  # decided once: what a step has already looked up is never thrown away for being slow
        if allowed:
            self._look_ahead([call for call in calls if call["tool"] == "rules"][:self.agent.limits.calls - self.calls])
        for call in calls:
            name = call["tool"]
            if name == "done":
                over, self.use = True, [n for n in call["use"] if self.found.get(n)]
                continue
            if name == "ask_person":
                if call["detail"] in self.facts or SAID.get(call["detail"]) in self.facts or (call["detail"] == "place" and self.task.places):
                    results.append("ask_person: the person already said this. Read the question again.")
                    continue
                self.ask = call["detail"]
                return False
            known = self.before.get(_same(call))
            if known is not None:
                results.append(known if known.startswith("RESULT sum: refused") else
                               f"{name}: this was already done, see {known}. Do not repeat it. Go on with what is missing, or with done.")
                continue
            new = True
            if name in SEARCHING:
                if not allowed or self.calls >= self.agent.limits.calls:
                    results.append(f"{name}: no more searching. Finish with what is there.")
                    continue
                searching = True
                self.calls += 1
            try:
                results.append(getattr(self, f"_{name}")(call))
                if name != "rules":
                    refused = results[-1].startswith("RESULT sum: refused")
                    self.before[_same(call)] = f"{results[-1]}. The same sum again changes nothing: put this right first" if refused else ", ".join(dict.fromkeys(re.findall(r"^\[\d+\]", results[-1], re.M))) or "above"
            except Exception:
                log.exception("a step failed: %s", name)
                self.down = True
                results.append(f"{name}: this did not work.")
        self.idle = 0 if new else self.idle + 1
        if searching:
            self.searched += 1
            self.stale = 0 if len(self.found.hits) > before else self.stale + 1
        if over and self.sent_back < BACK:  # sent back: a place not looked into in another way, a sum that was refused, a measure not checked
            left = [f"done: not yet. Nothing was found for {name}: {_clean(question)} Open the pages of its own papers where this must stand, or use exact_words."
                    for name, question in self.missing.values()] if self.may_search() else []
            left += [f"done: not yet. For {name} it depends on {_clean(detail)}. Ask rules what the papers mean by it or how they decide it, then take the case that fits what the person said."
                     for name, detail in self.depends.values()] if self.may_search() else []
            left += ["done: not yet. Put the refused sum right, or leave it out if no sum is needed."] if any(r.startswith("RESULT sum: refused") for r in results) else []
            left += self._unchecked() if not left else []
            left += [f"done: not yet. Still open on your list: {_clean(thing)}. Look it up or work it out; mark it not_there only after looking in two ways. No page prints a total: add its parts with sum." for thing in self._open_lines()][:3]
            left = [line for line in left if line not in self.told]
            self.told |= set(left)
            over, self.sent_back = not left, self.sent_back + bool(left)
            results += left
        self.stuck = any(r.startswith(("RESULT sum: refused", "done: not yet")) for r in results)
        self.log.append(f"PLAN {_clean(given['plan'])}\n" + "\n".join(results))
        return not over and self.idle < 2

    def _keep_list(self, lines: Sequence[Mapping[str, Any]]) -> None:
        """The list as it stands now. A line that the model dropped comes back as open."""
        named = [{**line, "thing": f"{line['place'].strip()}: {line['thing'].strip()}" if line.get("place", "").strip() and line["place"].strip().lower() not in line["thing"].lower() else line["thing"]} for line in lines]
        now = {line["thing"].strip().lower(): line for line in named if line["thing"].strip()}
        lost = [line for line in self.list if line["thing"].strip().lower() not in now and line["state"] == "open"] if len(now) < len(self.list) else []
        self.list = [*now.values(), *lost][:10] if now else self.list

    def _open_lines(self) -> list[str]:
        """Lines that are open, or marked as done without anything that stands behind them."""
        out = []
        for line in self.list:
            behind = [hit for hit in map(self.found.get, line["sources"]) if hit is not None]
            given_up = line["state"] == "not_there" and "sum" in self.task.needs and TOTAL.search(line["thing"]) and bool(self.found.quotes)  # no page prints it: it is made from its parts
            if line["state"] == "open" or given_up or (line["state"] == "found" and not behind) or (line["state"] == "worked_out" and not any(hit.origin == "sum" for hit in behind)):
                out.append(line["thing"])
        return out

    def list_words(self) -> str:
        return "\n".join(f"{n}. {_clean(line['thing'])}: {line['state']}{' ' + ' '.join(f'[{s}]' for s in line['sources']) if line['sources'] else ''}" for n, line in enumerate(self.list, 1))

    def _told(self, quote: Part, parts: Sequence[Part]) -> bool:
        """Is this proven point in the answer? The same page is not enough: one row can hold the height and the gaps."""
        key = quote.source.origin, quote.source.piece
        same = [part for part in parts if any((page.origin, page.piece) == key for page in (part.source, *part.based_on))]
        return bool(same) and _figures(quote.text) - _figures(self.task.said) <= set().union(*(_figures(part.text) for part in same))

    def left_out(self, parts: Sequence[Part]) -> list[tuple[str, int, Part]]:
        """Lines of the list that are proven and that the written answer says nothing about, with their source and the point itself."""
        out = []
        for line in self.list:
            behind = [n for n in line["sources"] if n in self.found.quotes]
            points = [(n, max(self.found.quotes[n], key=lambda quote: fuzz.token_set_ratio(line["thing"].lower(), quote.text.lower()))) for n in behind]
            if line["state"] in ("found", "worked_out") and points and not any(self._told(quote, parts) for _, quote in points):
                out.append((line["thing"], *points[0]))
        return out

    def _unchecked(self) -> list[str]:
        """What a sum or a check still lacks: no sum at all, or a measure of the person that was held against nothing."""
        if not self.found.quotes:
            return []
        if "check" in self.task.needs:
            told = [f"{figure} {'/'.join(sorted(units))}" for figure, units in units_of(self.task.question).items()
                    if figure not in self.put_in and float(figure) not in (self.facts.get("plot"), self.facts.get("road"))]
            if told:
                return [f"done: not yet. These measures of the person were held against no limit: {', '.join(told)}. Work out the limit where it is a share or a ratio of the plot "
                        "(floor_area, ground_cover), then use is_enough or is_within for each. Look a limit up if it is missing."]
        if "sum" in self.task.needs and not any(hit.origin == "sum" for hit in self.found.hits):
            return ["done: not yet. The question asks for a worked-out figure: use sum for it. If a figure for it is missing, look that up."]
        return self._not_in_total()

    def _not_in_total(self) -> list[str]:
        """Amounts that were proven and that stand neither in the total nor in a figure it was made from."""
        if not self.total:
            return []
        summed = set().union(*(_amounts(hit.body) for hit in self.found.hits if hit.origin == "sum"))
        lacking = {amount: _clean(quote.text)[:160] for number, quotes in self.found.quotes.items() if self.found.hits[number - 1].origin != "sum"
                   for quote in quotes for amount in _asked_for(quote.words, quote.source) & _asked_for(quote.text, quote.source) if amount not in self.total | summed}
        if not lacking:
            return []
        return ["done: not yet. The total leaves out these proven amounts: " + "; ".join(f"{amount:,.0f} ({words})" for amount, words in list(lacking.items())[:4])
                + ". Make the total again with every one that this person must pay too. One that is not for this case stays out: name it in the answer."]

    def after_opening(self, first: Callable[[], Looked] | None) -> None:
        """What the quick look at the whole question found, and which papers there are to open."""
        here = self.task.here
        if first is not None:
            looked = first()
            lines = [f"RESULT of a first look at the whole question ({here.name if here else 'office files'}):"]
            lines += [f"it depends on {_clean(looked.detail)}"] if looked.detail else []
            self.log.append("\n".join([*lines, *(map(self._point, looked.parts) if looked.parts else ["nothing found that answers it"])]))
        self.shelves = [f"==== PAPERS for {place.name}\n{self.shelf_list(place)}"
                        for place in {place.id: place for place in [*(place for _, place in self.task.places), here] if place is not None}.values()]

    def _place(self, name: str) -> Place | None:
        here, wanted = self.task.here, name.strip().lower()
        for said, place in self.task.places:
            if said.lower() == wanted:
                return place
        if here is not None and wanted in ("", here.name.lower(), here.not_held.lower()):
            return here
        return self.agent.known_place(name) if name.strip() else None

    def _wanted(self, call: Mapping[str, Any]) -> tuple[dict[str, Place | None], list[str]]:
        """The places of one look-up by name, and the names that are too many for it."""
        names = list(dict.fromkeys(n for one in call["places"] for n in (self.agent.held if one.strip().lower() in ALL else [one])))
        spoken = self._spoken_of(call["question"])
        names = spoken if spoken and not set(names) <= set(spoken) else names  # "in Aizawl" is asked in Aizawl only, whatever else the call lists
        return {name: self._place(name) for name in names[:self.agent.limits.places]}, names[self.agent.limits.places:]

    def _spoken_of(self, question: str) -> list[str]:
        """The places that the question itself names; a state only when none of its towns is named."""
        known = dict.fromkeys([*(name for name, _ in self.task.places), *self.agent.held])
        named = {name: self._place(name) for name in known if re.search(rf"(?<!\w){re.escape(name)}(?!\w)", question, re.I)}
        above = {place.name if place.not_held else place.state for place in named.values() if place is not None}
        return [name for name, place in named.items() if place is None or place.not_held or place.name not in above]

    def _look_ahead(self, calls: Sequence[Mapping[str, Any]]) -> None:
        """All look-ups of one step side by side. Towns without a paper of their own share the look-up in the rules of their state."""
        jobs = {_key(place, call["question"]): (place, call["question"], call.get("rule_words", "")) for call in calls for place in self._wanted(call)[0].values() if place is not None}
        jobs = {key: job for key, job in list(jobs.items())[:self.agent.limits.looks] if key not in self.looked}
        with ThreadPoolExecutor(self.agent.at_once) as pool:
            self.looked.update(zip(jobs, pool.map(lambda job: self._one(*job), jobs.values()), strict=True))

    def _rules(self, call: Mapping[str, Any]) -> str:
        places, left = self._wanted(call)
        self.skipped = list(dict.fromkeys([*self.skipped, *left]))
        known = [(name, place) for name, place in places.items() if place is not None]
        again = [name for name, _ in known if (name.lower(), call["question"].strip().lower()) in self.asked]
        if known and len(again) == len(known):
            return "RESULT rules: this was already asked, word for word. See above, or look in another way."
        self.asked |= {(name.lower(), call["question"].strip().lower()) for name, _ in known}
        self.trail.append(f"{call['question']} ({', '.join(places)})")
        lines = [f"RESULT rules: {_clean(call['question'])}"]
        for name, place in places.items():
            if place is not None and place.id in self.unsettled:
                self.depends.pop(place.id, None)
            if place is None:
                lines.append(f"{name}: we hold no papers for {name}")
                continue
            got = self.looked.get(_key(place, call["question"]))
            name += f" (no paper of its own; rules of {place.name} that count in such towns)" if place.not_held else ""
            if got is None:
                lines.append(f"{name}: this could not be looked up now.")
            elif not got.parts:
                near = "; ".join(dict.fromkeys(f"{hit.heading or hit.paper}, page {hit.page}" for hit in got.hits[:4]))
                lines.append(f"{name}: nothing found that answers this." + (f" The reader noted: {_clean(got.noted)}." if got.noted else "")
                             + (f" Nearest: {_clean(near)}. If the note speaks of this thing in another way, ask again in that way." if near else ""))
                self.missing.setdefault(place.id, (place.not_held or place.name, call["question"]))
            else:
                lines.append(f"{name}:" + (f" it depends on {_clean(got.detail)}" if got.detail else ""))
                if got.detail:
                    self.depends[place.id] = (place.not_held or place.name, got.detail)
                lines += [self._point(part, place.not_held or place.name) for part in got.parts]
        lines += [f"NOT LOOKED AT, too many at once: {', '.join(left)}. Ask for them in another call."] if left else []
        self.skipped = [name for name in self.skipped if name not in places]
        return "\n".join(lines)

    def _one(self, place: Place, question: str, rule_words: str = "") -> Looked | None:
        if self.agent.clock() - self.started > self.agent.limits.seconds:
            return None
        try:
            return self.task.look_up(place, question, rule_words)
        except NoAnswer:
            self.down = True
            return None

    def _point(self, part: Part, looked_for: str = "") -> str:
        number, row = self.found.add(part.source, part), part.words.strip().startswith("|")
        names = self.found.found_for.setdefault(number, [])
        names += [looked_for] if looked_for and looked_for not in names else []
        top = f"\n  table: {_clean(table_top(part.source.body)[:QUOTE])}" if row else ""
        return (f'{_head(number, part.source, names)}{top}\n  words: "{_clean((meant(part.words, part.source.body) if row else part.shown or part.words)[:QUOTE])}"\n  means: {_clean(part.text)}'
                + (" (hard to read in the scan)" if part.unclear else "") + "".join(f"\n  counts only for: {_clean(words)[:120]}. The person did not say so" for kind, words in part.only_if if kind != "other"))

    def _papers(self, call: Mapping[str, Any]) -> str:
        place = self._place(call["place"])
        if place is None:
            return f"RESULT papers: we hold no papers for {call['place']}"
        return f"RESULT papers for {place.name}{f' (nothing of its own for {place.not_held})' if place.not_held else ''}:\n" + self.shelf_list(place)

    def shelf_list(self, place: Place) -> str:
        papers = self.agent.shelf.papers(self.task.seal, place.id, self.task.day)
        for paper in papers:
            known = self.found.papers.get(paper.number)
            if known is None or (paper.counts and not known[0].counts):  # a paper of the state may count in one asked town and not in the other
                self.found.papers[paper.number] = (paper, place.id)
        self.trail.append(f"papers of {place.name}")
        useful = [p for p in papers if p.counts] + [p for p in papers if not p.counts][:6]
        lines = [f"paper {p.number}: {_clean(p.title[:120])}, {p.of_place}, {p.dated or 'no date'}, pages {p.first} to {p.last}: "
                 + ("counts today" if p.counts else f"DOES NOT COUNT: {_clean(p.words[:100])}") for p in useful[:30]]
        return "\n".join(lines) or "none"

    def _known_paper(self, number: int) -> tuple[Paper, int] | str:
        known = self.found.papers.get(number)
        if known is None:
            return f"there is no paper {number} in what you were shown"
        return known if known[0].counts else f"paper {number} does not count: {known[0].words}"

    def _contents(self, call: Mapping[str, Any]) -> str:
        known = self._known_paper(call["paper"])
        if isinstance(known, str):
            return f"RESULT contents: {known}"
        self.trail.append(f"contents of {known[0].title}")
        lines = [f"page {h.page}: {_clean(h.text[:90])}" for h in self.agent.shelf.contents(self.task.seal, call["paper"])]
        return f"RESULT contents of paper {call['paper']}:\n" + ("\n".join(lines[:90]) or "no headings were read")

    def _open_pages(self, call: Mapping[str, Any]) -> str:
        known = self._known_paper(call["paper"])
        if isinstance(known, str):
            return f"RESULT open_pages: {known}"
        paper, place = known
        first, last = max(call["first"], paper.first), min(max(call["last"], call["first"]), paper.last)
        self.trail.append(f"{paper.title}, pages {first} to {min(last, first + MOST_PAGES - 1)}")
        self.missing = {at: what for at, what in self.missing.items() if at != place}
        self.depends = {at: what for at, what in self.depends.items() if at != place}
        return "RESULT open_pages:\n" + self._show(self.agent.shelf.pages(self.task.seal, call["paper"], first, last, place, self.task.day))

    def _exact_words(self, call: Mapping[str, Any]) -> str:
        place, words = self._place(call["place"]), [w for w in call["words"] if len(w.strip()) > 1]
        if place is None or not words:
            return f"RESULT exact_words: we hold no papers for {call['place']}" if words else "RESULT exact_words: which words?"
        self.trail.append(f"the words {', '.join(words)} ({place.name})")
        self.missing = {at: what for at, what in self.missing.items() if at != place.id}
        self.depends = {at: what for at, what in self.depends.items() if at != place.id}
        return "RESULT exact_words:\n" + self._show(self.agent.shelf.words(self.task.seal, place.id, words, self.task.day)[:8])

    def _office(self, call: Mapping[str, Any]) -> str:
        assert self.task.office is not None
        self.trail.append(f"office files: {call['question']}")
        return "RESULT office:\n" + self._show(list(self.task.office(call["question"], ()))[:6])

    def _show(self, hits: Sequence[Hit]) -> str:
        lines, room = [], 9000
        for n, hit in enumerate(hits):
            body = self._body(hit)
            if room < weight(body):
                lines.append(f"({len(hits) - n} more passages there; ask for fewer pages)")
                break
            room -= weight(body)
            lines.append(f"{_head(self.found.add(hit), hit)}\n{body}")
        return "\n".join(lines) or "nothing"

    def _body(self, hit: Hit) -> str:
        """A passage as the model sees it: a long table with its headings and the rows that fit, and always said when something is left out."""
        body = shorten_table(hit.body, OPENED, self.facts, self.about)
        cut = "" if len(body) >= len(hit.body) or "left out here" in body else " (this passage goes on)"
        return _clean(f"{hit.above}\n{body}{cut}".strip())

    def _sum(self, call: Mapping[str, Any]) -> str:
        try:
            done = calculate(call, self.found.get, self.task.said)
        except CannotSum as problem:
            return f"RESULT sum: refused. {problem}"
        hit = done.as_hit(len(self.found.hits) + 1)
        number = self.found.add(hit, Part(done.line, done.line, hit))
        self.checked |= call["kind"] in ("is_enough", "is_within")
        if call["kind"] == "total" and call.get("unit") == "rs":
            self.total = _amounts(" ".join(f"rs {given['value']}" for given in call["inputs"])) | _amounts(done.line)
        self.fed |= {f"[{given['source']}]" for given in call["inputs"] if given["source"]}
        self.put_in |= {f"{float(given['value'].replace(',', '')):g}" for given in call["inputs"] if not given["source"] and re.fullmatch(r"\d[\d,]*(?:\.\d+)?", given["value"])}
        self.found.based_on[number] = self.found.pages_of(done.sources)
        self.trail.append(done.line)
        return f"RESULT sum:\n[{number}] {done.line}"

    # ---- what the model sees
    def prompt(self) -> str:
        task = self.task
        here = task.here.not_held or task.here.name if task.here else "not said"
        top = [f"Question: {task.question}", *([f"In English: {task.english}"] if task.english and task.english != task.question else []), f"Places asked about: {', '.join(name for name, _ in task.places)}" if task.places else f"The person works in: {here}",
               f"Day asked for: {task.day or 'today'}", *([] if task.places else [f"Places we hold papers for: {', '.join(self.agent.held)}"])]
        steps, room = [], STEP_WINDOW
        for text in reversed(self.log):  # the newest steps in full, older ones shortened
            shown = text if weight(text) <= room else text[:600] + "\n(shortened; its sources keep their numbers)"
            room -= min(weight(text), room)
            steps.append(shown)
        lines = [*([] if self.opening or self.settled() else self.shelves), *(f"==== STEP {n}\n{text}" for n, text in enumerate(reversed(steps), 1))]
        lines += [f"==== YOUR LIST SO FAR, bring it up to date\n{self.list_words()}"] if self.list else []
        if self.opening:
            lines.append("==== This is the first step: only look-ups. One call for every single thing the person wants to know, with every place asked about in the same call and no place name inside the question. "
                         "Every measure of a design that is to be checked is one such thing, and so is every rate or share that a sum needs. Never ask for the same thing twice. "
                         "Put into each question what the person said about the building: use, plot, floor area, road, height, floors.")
        elif self.settled():
            lines.append("==== Every look-up above found an answer, and each one was checked against its page. Do not confirm them. What is left: work out every amount that is asked for "
                         "with sum, compare, look up with rules what was not asked yet, or done.")
        elif not self.may_search():
            lines.append("==== The searching is over. Only sum and done are left.")
        return "\n".join([*top, *lines])
