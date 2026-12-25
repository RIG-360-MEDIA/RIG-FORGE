"""The list of contents knows the number of each rule. When the reader lost the number in front of "Special rules for High Rise Buildings.-", the list gives it back."""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator, Mapping

ROW = re.compile(r"(?:^|[\n|])\s*(\d{1,3}(?:\.\d{1,2}){0,2}\s?-?[A-Z]?)\s*[.):|]\s*[.|]?\s*([A-Z\"“ऀ-ॿ][^|\n]{7,160}?)[\s.…·_]*(?:\d{1,3}(?:\s*(?:-|to)\s*\d{1,3})?)?\s*(?=[|\n]|$)")
STARTS = re.compile(r"(?:^|\n|(?<=[.:;।—])\s)\s*[\"“(\[]?(?=[A-Zऀ-ॿ])")
FEWEST = 6  # rows with rising numbers make a list
LETTERS = re.compile(r"[^a-zऀ-ॿ]+")


def _letters(text: str) -> str:
    return LETTERS.sub("", text.lower())


def _top(number: str) -> tuple[int, ...]:
    return tuple(int(n) for n in re.findall(r"\d+", number))


def rows_of(text: str) -> list[tuple[str, str]]:
    """ "39. Special rules for High Rise Buildings 50" -> ("39", "Special rules for High Rise Buildings"). Only from a real list: the numbers go up."""
    rows = [(re.sub(r"\s", "", hit[1]), hit[2].strip()) for hit in ROW.finditer(text)]
    rising = sum(_top(b[0]) > _top(a[0]) for a, b in zip(rows, rows[1:], strict=False))
    return rows if len(rows) >= FEWEST and rising >= 0.8 * (len(rows) - 1) else []


def numbers_of(lists: Iterable[str]) -> dict[str, str]:
    """Letters of a title -> its number. A title that stands twice with different numbers says nothing."""
    found: dict[str, set[str]] = {}
    for text in lists:
        for number, title in rows_of(text):
            if len(letters := _letters(title)) >= 6:
                found.setdefault(letters[:60], set()).add(number)
    return {title: next(iter(numbers)) for title, numbers in found.items() if len(numbers) == 1}


def titles_found(body: str, titles: Mapping[str, str]) -> Iterator[str]:
    """Numbers of the rules whose title begins a sentence here and ends as a title does: with a point, a colon, a dash or the line."""
    for start in STARTS.finditer(body):
        line = body[start.end():start.end() + 200]
        end = re.search(r"[.:—–\n]|\s-|-\s", line)
        said = _letters(line[:end.start()] if end else line)
        if said[:60] in titles:
            yield titles[said[:60]]
