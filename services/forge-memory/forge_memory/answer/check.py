"""Checks on every part of an answer. A part that fails is thrown away; it is never repaired by guessing."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from rapidfuzz import fuzz

from ..read.numbers import UNCLEAR, numbers
from ..search.found import Hit

SAME = 90
# "page 4" or "rule 5" in an answer is a pointer, not a figure that needs proof.
POINTER = re.compile(r"\b(?:page|rule|clause|table|byelaw|bye-law|regulation|section|पन्ना|पृष्ठ|नियम|तालिका)\s*(?:no\.?\s*)?\d+(?:[.()]\w+\)?)*", re.I)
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


def quoted(words: str, body: str) -> str | None:
    """The passage of the page that these words quote, or nothing. Small slips are allowed, other figures are not."""
    wanted, there = _plain(words), _plain(body)
    if len(wanted) < 4:
        return None
    if wanted in there:
        return words
    if len(there) < len(wanted):
        return None
    match = fuzz.partial_ratio_alignment(wanted, there, score_cutoff=SAME)
    if match is None or not _figures(words) <= _figures(there[max(0, match.dest_start - 6):match.dest_end + 6]):
        return None
    return words


def _table_top(body: str) -> str:
    lines = [line for line in body.split("\n") if line.startswith("|")]
    top = []
    for line in lines:
        if re.fullmatch(r"[|\s:-]+", line):
            break
        top.append(line)
    return "\n".join(top)


def check(raw: Sequence[dict[str, Any]], sources: Sequence[Hit], question: str) -> tuple[list[Part], list[str]]:
    """The parts that hold, and for the others what is wrong with them."""
    good, wrong = [], []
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
        said, proof = _figures(POINTER.sub(" ", text)), _figures(words)
        backed = proof | _figures(question) | (_figures(_table_top(source.body)) if source.kind == "table" else set())
        missing = sorted(said - backed)
        if missing:
            wrong.append(f'"{text[:80]}": the figure {", ".join(missing)} is not in the words you copied.')
            continue
        if said and proof and not said & proof:  # a figure from the question alone proves nothing
            wrong.append(f'"{text[:80]}": none of its figures is in the words you copied.')
            continue
        good.append(Part(text, words, source, UNCLEAR.strip() in words or _unclear_nearby(words, source.body)))
    return good, wrong


def _unclear_nearby(words: str, body: str) -> bool:
    """Was a figure in these words marked as unclear on the page, even if the model left the mark out?"""
    marked = {f for m in re.finditer(r"([\d.,]+)(?: or [^|\n]{1,40}?)?" + re.escape(UNCLEAR), body) for f in _figures(m.group(0))}
    return bool(marked & _figures(words)) and any(_plain(line) and fuzz.partial_ratio(_plain(words), _plain(line)) >= SAME
                                                  for line in body.split("\n") if UNCLEAR in line)
