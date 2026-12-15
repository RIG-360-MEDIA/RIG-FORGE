"""Numbers on a page: normalise, extract, compare and score (plan ST3.02.04,
ST3.03.03; TH-14(c)).

A wrong digit is the error that hurts users (a wrong FAR, a wrong setback),
so numbers are compared exactly after normalisation:
  - Devanagari digits are the same digits ("१५००" == "1500");
  - thousands separators, Western ("1,500") and Indian ("1,50,000"), go;
  - "1.50" == "1.5" and "3.0" == "3" (same value);
  - a token made of digits plus look-alike letters ("t500", "S00", "20i7")
    is NOT a number: it is a suspect reading, counted wrong by the scorer and
    flagged as a conflict by the reconciler;
  - ranges ("501-1000", "1001 to 2000", "५०१–१०००") need both ends.
Standard library only.
"""
from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation

_DEVA_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
_D = "[0-9०-९]"
_NUM_BODY = rf"(?:{_D}{{1,2}}(?:,{_D}{{2}})+,{_D}{{3}}|{_D}{{1,3}}(?:,{_D}{{3}})+|{_D}+)(?:\.{_D}+)?"
# Look-alike letters OCR confuses with digits: t/l/I/i -> 1, O/o -> 0, S/s -> 5, B -> 8, Z -> 2.
LOOKALIKES = "tlIiOoSsBZ"
_LETTER = r"A-Za-zऀ-ॣ॰-ॿ"
NUMBER = re.compile(rf"(?<![{_LETTER}0-9०-९.])({_NUM_BODY})(?![0-9०-९{LOOKALIKES}])")
RANGE = re.compile(rf"(?<![{_LETTER}0-9०-९.])({_NUM_BODY})\s*(?:-|–|—|to|से)\s*({_NUM_BODY})(?![0-9०-९])")
_TOKEN = re.compile(rf"[0-9०-९{LOOKALIKES}A-Za-z]+")


def normalise(token: str) -> str:
    """Canonical string of one number token ("1,50,000" -> "150000", "1.50" -> "1.5")."""
    t = (token or "").translate(_DEVA_DIGITS).replace(",", "").strip()
    try:
        d = Decimal(t)
    except InvalidOperation:
        return t
    s = format(d.normalize(), "f")
    return s if s != "-0" else "0"


def numbers(text: str) -> list:
    """Normalised numbers in reading order."""
    return [normalise(m.group(1)) for m in NUMBER.finditer(text or "")]


def ranges(text: str) -> list:
    """(low, high) pairs, normalised."""
    return [(normalise(m.group(1)), normalise(m.group(2))) for m in RANGE.finditer(text or "")]


def suspects(text: str) -> list:
    """Tokens that look like a number misread with letters: only digits and
    look-alike letters, at least two real digits and at least one look-alike."""
    out = []
    for m in _TOKEN.finditer((text or "").translate(_DEVA_DIGITS)):
        tok = m.group(0)
        n_dig = sum(ch.isdigit() for ch in tok)
        n_look = sum(ch in LOOKALIKES for ch in tok)
        if n_dig >= 2 and n_look >= 1 and n_dig + n_look == len(tok):
            out.append(tok)
    return out


def count(text: str) -> int:
    return len(numbers(text))


def score_numbers(expected: list, hypothesis_text: str) -> tuple:
    """(correct, total): each expected number (multiset) found exactly in the
    hypothesis. A look-alike reading such as "t500" is not "1500": wrong."""
    have = Counter(numbers(hypothesis_text))
    correct = 0
    for e in expected:
        k = normalise(str(e))
        if have[k] > 0:
            have[k] -= 1
            correct += 1
    return correct, len(expected)


def score_ranges(expected: list, hypothesis_text: str) -> tuple:
    """(correct, total) for ranges; both ends must match."""
    have = Counter(ranges(hypothesis_text))
    correct = 0
    for lo, hi in expected:
        k = (normalise(str(lo)), normalise(str(hi)))
        if have[k] > 0:
            have[k] -= 1
            correct += 1
    return correct, len(expected)


@dataclass(frozen=True)
class DigitDiff:
    only_a: tuple
    only_b: tuple
    suspects_a: tuple
    suspects_b: tuple
    compared: int

    @property
    def conflicts(self) -> int:
        return len(self.only_a) + len(self.only_b) + len(self.suspects_a) + len(self.suspects_b)


def _minus(a: list, b: list) -> tuple:
    left = Counter(b)
    out = []
    for x in a:
        if left[x] > 0:
            left[x] -= 1
        else:
            out.append(x)
    return tuple(out)


def compare(a_text: str, b_text: str) -> DigitDiff:
    """Two readings of the same page or region: the numbers each has that the
    other lacks (multiset), and the look-alike tokens in each."""
    a, b = numbers(a_text), numbers(b_text)
    return DigitDiff(_minus(a, b), _minus(b, a), tuple(suspects(a_text)), tuple(suspects(b_text)), max(len(a), len(b)))
