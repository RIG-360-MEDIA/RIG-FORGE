"""Checks on every part of an answer. A part that fails is thrown away; it is never repaired by guessing."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from rapidfuzz import fuzz

from ..read.numbers import UNCLEAR, numbers
from ..search.found import Hit
from .measures import column_units, facts_of, misfit, table_top, units_of

SAME = 90
# "page 4" or "rule 5" in an answer is a pointer, not a figure that needs proof.
POINTER = re.compile(r"\b(?:page|rule|clause|table|byelaw|bye-law|regulation|section|पन्ना|पृष्ठ|नियम|तालिका)\s*(?:no\.?\s*)?\d+(?:[.()]\w+\)?)*", re.I)
NOT = re.compile(r"\b(?:not|no|unless|except|without|neither|nor|prohibited|नहीं|नही|न|बिना|सिवाय|छोड़कर)\b|(?<=\s)(?:नहीं|नही|न|बिना)(?=\s)", re.I)
LINK = re.compile(r"https?:|www\.|\]\(|<\w+", re.I)
NUMBER_WORDS = {
    "one": "1", "two": "2", "three": "3", "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9", "ten": "10", "twelve": "12",
    "fifteen": "15", "twenty": "20", "thirty": "30", "sixty": "60", "ninety": "90", "एक": "1", "दो": "2", "तीन": "3", "चार": "4", "पाँच": "5",
    "पांच": "5", "छह": "6", "सात": "7", "आठ": "8", "नौ": "9", "दस": "10", "half": "0.5", "one-third": "1/3",
}


@dataclass(frozen=True)
class Part:
    text: str
    words: str
    source: Hit
    unclear: bool = False
    based_on: tuple[Hit, ...] = ()  # for a sum: the pages its figures come from
    shown: str = ""  # the whole sentence or row of the page that holds the words


def _plain(text: str) -> str:
    return re.sub(r"[^\w.]+|(?<!\d)\.|\.(?!\d)|_+", " ", text.lower()).strip()


def _figures(text: str) -> set[str]:
    """All figures as plain values: 3, 3.0 and 3.00 are the same."""
    out = set()
    for number in numbers(text):
        try:
            out.add(f"{float(number.replace(',', '.')):g}")
        except ValueError:
            out.add(number)
    return out | {NUMBER_WORDS[w] for w in re.findall(r"[\w-]+", text.lower()) if w in NUMBER_WORDS}


def _found(words: str, body: str) -> tuple[int, int] | None:
    """Where these words stand in the plain text of the page. Small slips are allowed, other figures are not."""
    wanted, there = _plain(words), _plain(body)
    if len(wanted) < 4:
        return None
    if wanted in there:
        return there.index(wanted), there.index(wanted) + len(wanted)
    if len(there) < len(wanted):
        return None
    match = fuzz.partial_ratio_alignment(wanted, there, score_cutoff=SAME)
    if match is None or not _figures(words) <= _figures(there[max(0, match.dest_start - 6):match.dest_end + 6]):
        return None
    return match.dest_start, match.dest_end


def quoted(words: str, body: str) -> str | None:
    """The words, if the page really holds them, or nothing."""
    return words if _found(words, body) is not None else None


def _sentences(body: str) -> list[str]:
    """A table row or a sentence at a time. A dot inside a figure, a clause number or a short form ends no sentence."""
    out: list[str] = []
    for line in body.split("\n"):
        out += [line] if line.startswith("|") else re.split(r"(?<=[^\W\d_]{3}[.;।])\s+|(?<=\bm\.)\s+(?=[A-Z])|(?<=\d\.)\s+(?=[A-Z][a-z])", line)
    return [s for s in out if s.strip()]


def whole(words: str, body: str) -> str:
    """The sentences or rows of the page that the words come from, as the page has them."""
    at = _found(words, body)
    if at is None:
        return words
    taken, place = [], 0
    there = _plain(body)
    for sentence in _sentences(body):
        plain = _plain(sentence)
        start = there.find(plain, place)
        if start < 0 or not plain:
            continue
        place = start + len(plain)
        if start < at[1] and place > at[0]:
            taken.append(sentence.strip())
    return " ".join(taken)[:900] or words


def nots(text: str) -> int:
    return len(NOT.findall(text))


def _wrong_unit(text: str, words: str, source: Hit, said: str) -> str:
    """A figure keeps its unit: 3 m on the page is never 3 ft in the answer."""
    there = units_of(words)
    if words.strip().startswith("|"):
        there = {**column_units(words, table_top(source.body)), **there}
    asked = units_of(said)
    for figure, units in units_of(text).items():
        real = there.get(figure, set()) | asked.get(figure, set())
        if real and not units & real:
            return f"{figure} is in {' or '.join(sorted(real))}, not in {' or '.join(sorted(units))}"
    return ""


def _other_place(text: str, source: Hit, sources: Sequence[Hit]) -> str:
    """The name of another place in a point that is proven by this source."""
    own = source.of_place.lower()
    names = {hit.of_place for hit in sources if hit.of_place and hit.origin == "law"}
    return next((name for name in sorted(names) if own and name.lower() not in own and own not in name.lower() and name.lower() in text.lower()
                 and own not in text.lower()), "")


def check(raw: Sequence[dict[str, Any]], sources: Sequence[Hit], question: str) -> tuple[list[Part], list[str]]:
    """The parts that hold, and for the others what is wrong with them."""
    good, wrong, facts = [], [], facts_of(question)
    for part in raw:
        text, words, number = part["text"].strip(), part["words"].strip(), part["source"]
        if not text:
            continue
        if not 1 <= number <= len(sources):
            wrong.append(f'"{text[:80]}": there is no source {number}.')
            continue
        source = sources[number - 1]
        if quoted(words, source.body) is None:
            wrong.append(f'"{text[:80]}": the words "{words[:80]}" do not stand in source {number}. Copy them exactly.')
            continue
        words = source.body if source.kind == "sum" else words  # the whole line of a sum is made by code
        problem = _untrue(text, words, source, sources, question, facts)
        if problem:
            wrong.append(f'"{text[:80]}": {problem}.')
            continue
        said, proof = _figures(POINTER.sub(" ", text)), _figures(words)
        backed = proof | _figures(question) | (_figures(table_top(source.body)) if source.kind == "table" else set())
        missing = sorted(said - backed)
        if missing:
            wrong.append(f'"{text[:80]}": the figure {", ".join(missing)} is not in the words you copied.')
            continue
        if said and proof and not said & proof:  # a figure from the question alone proves nothing
            wrong.append(f'"{text[:80]}": none of its figures is in the words you copied.')
            continue
        good.append(Part(text, words, source, UNCLEAR.strip() in words or _unclear_nearby(words, source.body), shown=whole(words, source.body)))
    return good, wrong


def _untrue(text: str, words: str, source: Hit, sources: Sequence[Hit], said: str, facts: dict[str, float]) -> str:
    """What code can see is wrong although the words stand on the page."""
    if LINK.search(text):
        return "no links in an answer"
    if source.kind == "sum":
        return ""
    at = _found(words, source.body)
    if at is not None and nots(_plain(source.body)[at[0]:at[1]]) > nots(_plain(words)):
        return "the page says not (or except) there, and you left it out. Copy the whole sentence"
    unit = _wrong_unit(text, words, source, said)
    if unit:
        return unit
    other = _other_place(text, source, sources)
    if other:
        return f"source {sources.index(source) + 1} is a rule of {source.of_place}, not of {other}"
    if misfit(words, table_top(source.body), facts):
        return "this row of the table is for another plot size, road or height than the person has. Take the row that fits"
    return ""


def _unclear_nearby(words: str, body: str) -> bool:
    """Was a figure in these words marked as unclear on the page, even if the model left the mark out?"""
    marked = {f for m in re.finditer(r"([\d.,]+)(?: or [^|\n]{1,40}?)?" + re.escape(UNCLEAR), body) for f in _figures(m.group(0))}
    return bool(marked & _figures(words)) and any(_plain(line) and fuzz.partial_ratio(_plain(words), _plain(line)) >= SAME
                                                  for line in body.split("\n") if UNCLEAR in line)
