"""Typed Hindi whose letters came apart: the page shows "भूखण्ड", the file says "भ ू खण्र्ड". No search finds such words. The tables and the figures beside them are exact.

So the page keeps its own tables, lines and figures, and only the words are taken from what a reader sees on the picture of the page, box by box."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping, Sequence
from difflib import SequenceMatcher
from typing import Any

import pypdfium2 as pdfium
from forge_ingest import triage

from .numbers import NUMBER, PLAIN, UNCLEAR, numbers
from .scan import ScanPage

HINDI = re.compile(r"[\u0905-\u0939]")
LATIN = re.compile(r"[A-Za-z]")
APART = re.compile(r"(?<=\d) \. (?=\d)")
AS_LETTERS = re.compile(r"[OoIl|]*")  # "5OO": the rest of a figure that the picture reader took for letters
LEAST = 80  # Hindi letters a page needs before its share says anything
SURE, SAME_FONT = 0.02, 0.005  # share of words that begin with a vowel sign, which no real word does; when one page of a paper has the first, its others have the same font
Box = tuple[float, float, float, float]


def share(text: str) -> float:
    return triage.text_stats(text)["dep_start_rate"] if len(HINDI.findall(text)) >= LEAST else 0.0


def pages_of(texts: Mapping[int, str]) -> set[int]:
    shares = {n: share(text) for n, text in texts.items()}
    return {n for n, one in shares.items() if one >= SAME_FONT} if any(one >= SURE for one in shares.values()) else set()


def better(read: str, typed: str) -> bool:
    """More real words than the file itself gives, and not much less text."""
    ours, theirs = triage.text_stats(read), triage.text_stats(typed)
    return ours["dict_hit"] > theirs["dict_hit"] and ours["letters"] >= 0.7 * theirs["letters"]


def _key(word: str) -> str:
    """The same for a word and its broken twin when only the vowel signs moved; a figure counts as itself."""
    return " ".join(numbers(word)) or "".join(c for c in unicodedata.normalize("NFD", word) if c.isalpha()) or word


def _word_for_word(read: Sequence[str], typed: Sequence[str]) -> list[str]:
    """"(iv)", "Centre" and 2.00 are exact in the file, only its Hindi is not. Latin letters read into a Hindi word are the lines of a table."""
    return [mine if HINDI.search(its) and (LATIN.search(its) or not LATIN.search(mine)) else its for mine, its in zip(read, typed, strict=True)]


def _with_figures(read: Sequence[str], typed: Sequence[str]) -> list[str]:
    """A stretch where the two differ: the words that were read, when every figure of the file has its place in them."""
    if len(read) == len(typed):
        read = _word_for_word(read, typed)
    words, exact = " ".join(read), " ".join(typed)
    ours, theirs = numbers(words), numbers(exact)
    if ours == theirs:
        return list(read)
    if theirs and len(ours) != len(theirs):
        return list(typed)
    out, last, plain = [], 0, words.translate(PLAIN)
    for n, match in enumerate(NUMBER.finditer(plain)):  # no figure in the file: what looked like one was a letter
        out += [words[last:match.start()], theirs[n] if theirs else match.group() + UNCLEAR]
        last = AS_LETTERS.match(plain, match.end()).end() if theirs else match.end()
    return ["".join(out) + words[last:]]


def with_typed(read: str, typed: str) -> str:
    """read: what the picture shows. typed: what the file says at the same place. Every figure of the result is one of the file."""
    exact = APART.sub(".", " ".join(typed.split()))
    if not HINDI.search(exact) or not read.strip():
        return exact
    ours, theirs = read.split(), exact.split()
    out: list[str] = []
    for step, start, until, begin, end in SequenceMatcher(None, [*map(_key, ours)], [*map(_key, theirs)], autojunk=False).get_opcodes():
        out += _word_for_word(ours[start:until], theirs[begin:end]) if step == "equal" else _with_figures(ours[start:until], theirs[begin:end])
    return " ".join(out)


class Clean:
    """The words of the page pictures, asked for by box."""

    def __init__(self, pages: Mapping[int, ScanPage]) -> None:
        self._docs: dict[int, Any] = {i: pdfium.PdfDocument(page.behind) for i, page in pages.items()}

    def __contains__(self, index: int) -> bool:
        return index in self._docs

    def words(self, index: int, box: Box, size: tuple[float, float], typed: str) -> str:
        """box: left, bottom, right, top in points of the real page, whose size is given."""
        page = self._docs[index][0]
        text = page.get_textpage()
        try:
            wide, high = (there / here for there, here in zip(page.get_size(), size, strict=True))
            left, right = sorted((box[0] * wide, box[2] * wide))
            low, top = sorted((box[1] * high, box[3] * high))
            return with_typed(text.get_text_bounded(left, low, right, top), typed)
        finally:
            text.close()
            page.close()

    def close(self) -> None:
        for doc in self._docs.values():
            doc.close()
