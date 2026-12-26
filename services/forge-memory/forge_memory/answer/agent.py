"""The second gear of the chat, for questions of several steps: compare places, several rules at once, sums, checks of a design.

Our own model plans, the code does the steps, counts them and ends them. What a step finds is kept outside the model's window as numbered
evidence. The final answer passes the same checks as every other one: a figure stands in the quoted words of a page, was said by the person,
or comes out of the calculator."""


from __future__ import annotations

import re
import time
from collections.abc import Callable, Sequence
from dataclasses import replace

from ..read.ask import Model, NoAnswer
from ..search.shelf import MOST_PAGES
from .check import LINK, Part, _figures, check
from .diary import note
from .evidence import _amounts, _asked_for  # noqa: F401  read by the tests
from .fits import case_of
from .measures import meant, table_top, weight
from .place import Place
from .plan import DETAILS, FINAL, FINAL_FORM, FOLLOWS, FOLLOWS_FORM, OFFICE_TOOL, PLAN  # noqa: F401
from .proof import proven
from .reading import TONGUE
from .steps import _clean, _head, _Run
from .task import CanLook, Limits, Looked, Task, Work

FINAL_WINDOW = 24000  # letters shown to the model


class Agent:
    """held: names of the places with papers. at_once: how many look-ups our model reads side by side."""

    def __init__(self, model: Model, shelf: CanLook, known_place: Callable[[str], Place | None], held: Sequence[str] = (), *, limits: Limits | None = None,
                 clock: Callable[[], float] = time.monotonic, at_once: int = 3) -> None:
        self.model, self.shelf, self.known_place, self.held = model, shelf, known_place, tuple(held)
        self.limits, self.clock, self.at_once = limits or Limits(), clock, at_once

    def work(self, task: Task, first: Callable[[], Looked] | None = None, *, opening: bool = True) -> Work:
        """first: what the fast lane proves for the whole question. It is read after the first step, so both can go on side by side.
        opening: begin with look-ups only. Not when the fast lane already looked this up and found nothing."""
        run = _Run(self, task)
        run.opening = opening
        if not opening:
            run.after_opening(first)
        system = PLAN.format(most=MOST_PAGES, office_words=" and the office's own files" if task.office else "", office_tool=OFFICE_TOOL if task.office else "")
        away = False
        for n in range(self.limits.rounds + 4):  # a few steps more than searches: sums and done
            try:
                go_on = run.step(self.model.ask(system, run.prompt(), run.form(), longest=1800))
            except NoAnswer:
                go_on, away = False, True
            if task.tell:
                task.tell(list(run.trail))
            if n == 0 and opening:
                run.after_opening(first)
            if not go_on:
                break
        if run.ask and not run.found.quotes:
            return Work(ask=run.ask, hits=run.found.hits, trail=run.trail)
        return replace(self._final(run, away or run.down), skipped=run.skipped, checked=run.checked, ask=run.ask)

    def _final(self, run: _Run, away: bool) -> Work:
        task, hits = run.task, run.found.hits
        safe = [replace(part, based_on=run.found.based_on.get(n, ())) for n, quotes in run.found.quotes.items() for part in quotes[:3]]
        if not hits:
            return Work(trail=run.trail, model_away=away)
        wanted = f"What was asked, line by line:\n{run.list_words()}\n" if run.list else ""
        asked = f"====\n{self._sources(run)}\n====\n{wanted}Language of the answer: {task.tongue}\nQuestion: {task.question}"
        case, language = case_of(task.said, f"{task.question} {task.english}"), next((key for key, tongue in TONGUE.items() if tongue == task.tongue), "en")
        try:
            raw = self.model.ask(FINAL, asked, FINAL_FORM, longest=2500)
            parts, wrong = check(raw["parts"], hits, task.said, case, language)
            note("written", question=task.question, handed=[{"piece": hit.piece, "paper": hit.file, "page": hit.page} for hit in hits], sources=self._sources(run), raw=raw, wrong=wrong)
            lacks = run.left_out(parts)
            if wrong or lacks:  # one repair, with the reasons; what was right stays
                why = ("\n\nThese parts were refused:\n" + "\n".join(wrong[:5]) if wrong else "")
                why += "\n\nYour answer left these out, write it again with all of them:\n" + "\n".join(f"{_clean(thing)} [{n}]" for thing, n, _ in lacks) if lacks else ""
                again = self.model.ask(FINAL, asked + why, FINAL_FORM, longest=2500)
                better, still = check(again["parts"], hits, task.said, case, language, last=True)
                if len(run.left_out(better)) <= len(lacks) and (len(better) > len(parts) or (len(better) == len(parts) and len(still) < len(wrong))):
                    raw, parts = again, better
        except NoAnswer:
            return Work(safe, hits=hits, trail=run.trail, model_away=True)
        if raw["parts"] and not parts:  # nothing of the answer could be proven: the points that were proven on the way are still true
            return Work(proven(self.model, safe, task.question, case) or safe[:6], hits=hits, trail=run.trail)
        parts = list({(id(p.source), p.words, frozenset(_figures(p.text)) or p.text): p for p in reversed(parts)}.values())[::-1]  # the same point twice is one
        held = proven(self.model, parts, task.question, case)
        parts = [replace(p, based_on=run.found.based_on.get(hits.index(p.source) + 1, ())) for p in [*held, *self._still_true(run, parts, held)]]
        parts = [self._with_working(part) for part in self._once(parts)] + self._untold(run, parts)
        lacking = {(quote.words, quote.text): replace(quote, based_on=run.found.based_on.get(n, ())) for _, n, quote in run.left_out(parts)}
        parts += list(lacking.values())[:6]
        still_open = [line.strip() for line in raw["open"] if line.strip() and _figures(line) <= _figures(task.said) and not LINK.search(line)]
        return Work(parts, self._short(raw["short"].strip(), parts, task), still_open, hits=hits, trail=run.trail, model_away=away)

    @staticmethod
    def _with_working(part: Part) -> Part:
        """A worked-out figure shows how it came about, so that the reader can follow it without opening anything."""
        if part.source.origin != "sum" or "=" not in part.source.body or _figures(part.source.body) <= _figures(part.text):
            return part
        return replace(part, text=f"{part.text.rstrip(' .।')} ({part.source.body.split(': ', 1)[-1].strip()}).")

    @staticmethod
    def _once(parts: Sequence[Part]) -> list[Part]:
        """The same sentence is told once, with the sum as its proof when there is one: the sum shows its pages."""
        best: dict[str, Part] = {}
        for part in parts:
            said = re.sub(r"\W+", " ", part.text.lower()).strip()
            if said not in best or (part.source.origin == "sum" and best[said].source.origin != "sum"):
                best[said] = part
        return list(best.values())

    @staticmethod
    def _still_true(run: _Run, written: Sequence[Part], held: Sequence[Part]) -> list[Part]:
        """A sentence that the second look dropped may only have said too much. What the look-up proved on that page goes out in its place."""
        kept, lost = {part.source.piece for part in held}, dict.fromkeys(part.source.piece for part in written)
        numbers = {hit.piece: n for n, hit in enumerate(run.found.hits, 1)}
        return [run.found.quotes[numbers[piece]][0] for piece in lost if piece not in kept and numbers.get(piece) in run.found.quotes]

    @staticmethod
    def _untold(run: _Run, parts: Sequence[Part]) -> list[Part]:
        """Sums that were worked out and then forgotten in the text. A sum that only fed another one is not told apart."""
        told = {part.source.body for part in parts} | {part.words for part in parts}
        sums = {hit.body: n for n, hit in enumerate(run.found.hits, 1) if hit.origin == "sum" and hit.body not in told}
        fed = " ".join(run.fed)
        ends = [n for body, n in sums.items() if f"[{n}]" not in fed]
        results = {part.source.body.rsplit("=", 1)[-1].strip() for part in parts if part.source.origin == "sum"}
        return [replace(run.found.quotes[n][0], based_on=run.found.based_on.get(n, ())) for n in ends
                if run.found.hits[n - 1].body.rsplit("=", 1)[-1].strip() not in results][-3:]

    def _sources(self, run: _Run) -> str:
        """Proven words and sums always, opened pages when the model asked for them or nothing else is there; the newest first when room is short."""
        wanted = [n for n in range(1, len(run.found.hits) + 1) if n in run.found.quotes or n in run.use] or list(range(1, len(run.found.hits) + 1))
        lines, room = {}, FINAL_WINDOW
        for number in sorted(wanted, key=lambda n: (n not in run.found.quotes, -n)):
            hit, quotes = run.found.hits[number - 1], run.found.quotes.get(number, [])
            if quotes and number not in run.use:
                top = table_top(hit.body) if any(part.words.strip().startswith("|") for part in quotes) else ""
                body = _clean("\n".join(t for t in (hit.above if hit.origin != "sum" else "", top, *dict.fromkeys(meant(part.shown or part.words, hit.body) for part in quotes),
                                          *(f"means: {part.text}" for part in quotes if hit.origin != "sum")) if t))
            else:
                body = run._body(hit)
            text = f"{_head(number, hit, run.found.found_for.get(number, ()))}\n{body.strip()}"
            if weight(text) <= room:
                room -= weight(text)
                lines[number] = text
        return "\n\n".join(lines[n] for n in sorted(lines))

    def _short(self, short: str, parts: Sequence[Part], task: Task) -> str:
        """The first sentence goes out only when its figures are proven and a second look says that it follows from the points."""
        if not short or not parts:
            return ""
        backed = _figures(task.said).union(*(_figures(f"{p.text} {p.words}") for p in parts))
        if not _figures(short) <= backed or LINK.search(short):
            return ""
        points = "\n".join(f"- {p.source.of_place + ': ' if p.source.of_place else ''}{p.text} ({p.words[:200]})" for p in parts)
        try:
            follows = self.model.ask(FOLLOWS, f"Points:\n{points}\n\nSentence: {short}", FOLLOWS_FORM, longest=20)["follows"]
        except NoAnswer:
            return ""
        return short if follows else ""
