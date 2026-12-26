"""One step of a table: "above 100 and up to 200 sq m". Its two ends, whether each end belongs to it, and whether the steps of one table fit together without a hole or an overlap.

The ends are kept the way PostgreSQL keeps a numrange (manual 8.17): a number and "belongs to it" or not. numrange has no fixed smallest step, so a table that goes "up to 100",
"101 to 200" leaves 100.5 out. That is no fault of the table; but no ready figure is given for 100.5 either, and the question goes the usual way."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from decimal import Decimal
from itertools import pairwise

from ..answer.measures import COUNTRY_UNITS, METRES, SQUARE, UNIT_WORDS, _units_named
from ..read.numbers import PLAIN, UNCLEAR

FIGURE = re.compile(r"\d+(?:[.,]\d+)*")
GROUPED = re.compile(r"\d{1,3}(?:,\d{2})*,\d{3}(?:\.\d+)?|\d+(?:\.\d+)?")  # 1,50,000 and 150,000; "2,00" is a slip of the printer
_ANY_UNIT = "|".join(f"(?:{words})" for _, words in UNIT_WORDS)
UNITS = re.compile(rf"(?<![^\W\d_])(?:{_ANY_UNIT})", re.I)
_U = rf"[\s)]*(?:{_ANY_UNIT}|storeys?|stories|floors?|मंज़?िल)?[\s.)]*"
_FILL = r"[\s:(\-–.]*(?:(?:a|an|the|height|width|size|area|of|plots?|roads?)\s+){0,3}$"
# In English the word stands before the figure ...
BEFORE = (
    ("high", True, re.compile(r"(?:up\s?-?to|not\s+(?:exceeding|more\s+than|above|over|exceed)|(?:does|do|shall)\s+not\s+exceed|within|maximum|max\.?|≤|<=)" + _FILL, re.I)),
    ("low", True, re.compile(r"(?:not\s+(?:less|smaller|narrower|lower)\s+than|not\s+below|at\s?least|minimum|min\.?|from|≥|>=)" + _FILL, re.I)),
    ("low", False, re.compile(r"(?:above|over|exceeding|exceeds?|more\s?than|greater\s?than|beyond|(?:larg|bigg|high|wid)er\s+than|after|>)" + _FILL, re.I)),
    ("high", False, re.compile(r"(?:below|under|less\s?than|(?:small|narrow|low)er\s+than|<)" + _FILL, re.I)),
)
# ... or behind it, as always in Hindi. "9 and below 15": the word belongs to the next figure, so with one behind it must be closed off.
AFTER = (
    ("low", True, re.compile(rf"^{_U}(?:and|&|or)\s*(?:above|more|over|upwards?|onwards?|wider|higher|bigger|larger)\b(?!\s*(?:up\s?to\s*)?\d)", re.I)),
    ("high", True, re.compile(rf"^{_U}(?:and|&|or)\s*(?:below|less|under|lower|smaller)\b(?!\s*\d)", re.I)),
    ("low", True, re.compile(rf"^{_U}(?:या|अथवा|और|व|एवं)\s*(?:उससे|उस\s+से|इससे)?\s*(?:अधिक|ऊपर|ज़्यादा|ज्यादा|बड़\S+)", re.I)),
    ("high", False, re.compile(rf"^{_U}से\s*(?:कम|नीचे|छोट\S+)(?!\s*(?:नहीं|न\b))", re.I)),
    ("low", True, re.compile(rf"^{_U}से\s*कम\s*(?:नहीं|न\b)", re.I)),
    ("high", True, re.compile(rf"^{_U}से\s*अधिक\s*(?:नहीं|न\b)", re.I)),
    ("low", False, re.compile(rf"^{_U}से\s*(?:अधिक|ऊपर|ज़्यादा|ज्यादा|बड़\S+)", re.I)),
    ("high", True, re.compile(rf"^{_U}(?:तक|पर्यन्त)", re.I)),
    ("low", True, re.compile(rf"^{_U}(?:onwards?|upwards?|\+(?!\s*\d))", re.I)),
)
_NAMES = re.compile(
    r"\b(?:plots?|sites?|areas?|size|of|the|in|on|for|a|an|and|or|to|but|from|between|with|having|is|are|be|does|do|shall|not|than|roads?|streets?|width|wide|height|heights?|high|tall|buildings?|"
    r"metres?|meters?|storeys?|stories|floors?|each|any|abutting|facing|upto|up|above|below|over|under|more|less|greater|larger|smaller|bigger|wider|narrower|higher|lower|exceeding|exceeds?|"
    r"maximum|minimum|max|min|at|least|within|beyond|onwards?|upwards?|sl|no|land|front|existing road|right|way|row|category|ha|sq|mt|mts|mtr|mtrs|m|sqm|sqmt|sqmts|metre)\b"
    r"|(?<![\u0900-\u097f])(?:से|तक|अधिक|कम|और|एवं|व|या|किन्तु|परन्तु|परंतु|लेकिन|ऊपर|नीचे|क्षेत्रफल|भूखण्ड|भूखंड|भूखण्डों|भूखंडों|प्लॉट|के|का|की|में|वाले|वाली|चौड़ी|चौड़ाई|सड़क|मार्ग|ऊँचाई|ऊंचाई|भवन|भवनों|नहीं|न|मी0|मी|वर्ग|मीटर|उससे|इससे|अथवा|बड़े|छोटे)(?![\u0900-\u097f])", re.I)


@dataclass(frozen=True)
class Step:
    """low, high: in the unit of the page; None is open. with_low, with_high: does the end itself belong to it? None: the page does not say ("100 to 200")."""

    low: Decimal | None
    high: Decimal | None
    with_low: bool | None = None
    with_high: bool | None = None
    unit: str = ""
    words: str = ""
    left: str = ""  # words in the cell that say something else besides
    grain: Decimal = Decimal(1)  # the size of the last printed digit

    def holds(self, value: Decimal) -> bool:
        return ((self.low is None or value > self.low or value == self.low and self.with_low is not False)
                and (self.high is None or value < self.high or value == self.high and self.with_high is not False))


def plain(text: str) -> str:
    return " ".join(text.translate(PLAIN).split())


def number(text: str) -> Decimal | None:
    return Decimal(text.replace(",", "")) if GROUPED.fullmatch(text) else None


def _without_other_unit(text: str) -> str:
    """ "Up to 100 sq m (1076 sq ft)": the same measure twice."""
    outside = _units_named(re.sub(r"\d", " ", re.sub(r"\([^)]*\)", " ", text)))
    return re.sub(r"\(([^)]*\d[^)]*)\)", lambda m: m[0] if not outside or not _units_named(re.sub(r"\d", " ", m[1])) or set(_units_named(re.sub(r"\d", " ", m[1]))) & set(outside) else " ", text)


def step_of(text: str, cue: str = "") -> Step | None:
    """The step a cell or a heading names; None when it names none, or none that is clear. cue: words of the heading that count for a bare figure ("Height, up to")."""
    if UNCLEAR.strip() in text:
        return None
    words = _without_other_unit(plain(text))
    found = list(FIGURE.finditer(words))
    if not 1 <= len(found) <= 2:
        return None
    values = [number(one[0]) for one in found]
    if None in values:
        return None
    said = [_role(words, found, n) for n in range(len(found))]
    cue = re.sub(r"\([^)]*\)", " ", cue).strip()
    if len(found) == 1:
        role = said[0] or (_role(f"{cue} {words}", [m for m in FIGURE.finditer(f"{cue} {words}")][-1:], 0) if cue and not re.search(r"\d", cue) else None)
        if role is None:
            return None
        ends = (values[0], None, role[1], None) if role[0] == "low" else (None, values[0], None, role[1])
    else:
        low, high = said[0] or ("low", None), said[1] or ("high", None)
        joined = words[found[0].end():found[1].start()]
        if low[0] != "low" or high[0] != "high" or values[0] >= values[1] or (said == [None, None] and not re.search(r"\bto\b|\band\b|[-–—]|से|\bupto\b", joined, re.I)):
            return None
        ends = values[0], values[1], low[1], high[1]
    units = _units(words)
    if len(units) > 1:
        return None
    return Step(*ends, next(iter(units), ""), " ".join(text.split()), _left(words), max(map(_digit, values)))


def _role(words: str, found: Sequence[re.Match[str]], n: int) -> tuple[str, bool] | None:
    start = found[n - 1].end() if n else 0
    before, behind = words[start:found[n].start()], words[found[n].end():]
    for role, itself, cue in BEFORE:
        if cue.search(before):
            return role, itself
    return next(((role, itself) for role, itself, cue in AFTER if cue.search(behind)), None)


def _units(words: str) -> set[str]:
    from ..answer.measures import _measures

    return {unit for *_, unit in _measures(words) if unit}


def _left(words: str) -> str:
    text = UNITS.sub(" ", FIGURE.sub(" ", words))
    return " ".join(re.findall(r"[^\W\d_]{2,}|[^\W\d_](?=\W*\Z)", _NAMES.sub(" ", text)))


KNOWN = {"plot": (SQUARE, "sqm"), "road": (METRES, "m"), "height": (METRES, "m"), "width": (METRES, "m"), "depth": (METRES, "m")}
STOREYS = re.compile(r"stor(?:e?y|ies|eys)|floors?|मंज़?िल", re.I)


def in_base(step: Step, what: str, heading: str) -> tuple[Step | None, str]:
    """The step in sq m or m, and the reason when that can not be said for sure. heading: every word above the cell that may name the unit."""
    if what == "floors":
        return step, ""
    known, _ = KNOWN[what]
    named = {unit for unit in _units_named(plain(heading)) if unit in known or unit in COUNTRY_UNITS}
    unit = step.unit
    if what == "plot" and unit == "m" and "sqm" in named:  # "60 m" under "(sq m)" means square metres
        unit = "sqm"
    if not unit:
        unit = next(iter(named)) if len(named) == 1 else ""
    if unit in COUNTRY_UNITS:
        return None, "a land measure that is not the same size everywhere"
    if unit not in known:
        return None, "the unit of its case is not said"
    factor = Decimal(str(known[unit]))
    return replace(step, low=None if step.low is None else step.low * factor, high=None if step.high is None else step.high * factor, unit="", grain=step.grain * factor), ""


def _digit(value: Decimal) -> Decimal:
    """The size of the last printed digit, at most 1."""
    return min(Decimal(1), Decimal(1).scaleb(value.as_tuple().exponent)) if isinstance(value.as_tuple().exponent, int) else Decimal(1)


def follow_on(steps: Sequence[Step | None]) -> list[Step | None]:
    """ "Up to 10", "up to 15", "up to 18" one under the other are steps that follow each other, not nested ones; so are "above 10", "above 15"."""
    there = [one for one in steps if one is not None]
    ups = [one.high for one in there if one.low is None and one.high is not None]
    downs = [one.low for one in there if one.high is None and one.low is not None]
    out = list(steps)
    if len(ups) == len(there) > 1 and all(a < b for a, b in pairwise(ups)):
        last: Step | None = None
        for n, one in enumerate(out):
            if one is not None:
                out[n] = one if last is None else replace(one, low=last.high, with_low=not last.with_high)
                last = one
    elif len(downs) == len(there) > 1 and all(a < b for a, b in pairwise(downs)):
        after: Step | None = None
        for n in range(len(out) - 1, -1, -1):
            one = out[n]
            if one is not None:
                out[n] = one if after is None else replace(one, high=after.low, with_high=not after.with_low)
                after = one
    return out


def settled(steps: Sequence[Step]) -> list[Step]:
    """Which step does the shared end belong to? Where one side says it, the other takes the rest. Where neither says it ("100 to 200", "200 to 300") or both claim it,
    exactly 200 belongs to none of them: a ready figure is only given where the page is clear."""
    out = list(steps)
    for i, one in enumerate(out):
        for j, two in enumerate(out):
            if i == j or one.high is None or two.low is None or one.high != two.low:
                continue
            mine, theirs = out[i].with_high, out[j].with_low
            if mine is None and theirs is None or mine and theirs:
                mine, theirs = False, False
            elif mine is None:
                mine = not theirs
            elif theirs is None:
                theirs = not mine
            out[i], out[j] = replace(out[i], with_high=mine), replace(out[j], with_low=theirs)
    return [replace(one, with_low=one.with_low is not False, with_high=one.with_high is not False) for one in out]


def misfits(steps: Sequence[Step]) -> dict[int, str]:
    """The numbers of the steps between which there is a hole or an overlap. A hole no wider than the last printed digit (14.99 then 15, 100 then 101) is how papers write a step."""
    order = sorted(set(range(len(steps))), key=lambda n: (steps[n].low is not None, steps[n].low or 0, steps[n].high is None, steps[n].high or 0))
    out: dict[int, str] = {}
    seen: dict[tuple[Decimal | None, Decimal | None], int] = {}
    line = [n for n in order if seen.setdefault((steps[n].low, steps[n].high), n) == n]  # the same step in several rows is one step
    for a, b in pairwise(line):
        one, two = steps[a], steps[b]
        wrong = ""
        if one.high is None or two.low is None or two.low < one.high:
            wrong = "its step overlaps another one"
        elif two.low - one.high > max(one.grain, two.grain):
            wrong = "there is a hole between its step and the next one"
        if wrong:
            same = {(steps[n].low, steps[n].high) for n in (a, b)}
            out |= {n: wrong for n in range(len(steps)) if (steps[n].low, steps[n].high) in same}
    return out


def _plain(value: Decimal | None) -> str:
    return "" if value is None else format(value.normalize(), "f")


def as_range(step: Step) -> str:
    """In the words of PostgreSQL: "(100,200]"."""
    return (f"{'[' if step.low is not None and step.with_low is not False else '('}{_plain(step.low)},"
            f"{_plain(step.high)}{']' if step.high is not None and step.with_high is not False else ')'}")


def shared(one: Step, two: Step) -> Step | None:
    """What two steps have in common: the title says "plots above 100", the row "up to 200"."""
    low, with_low = max(((s.low, s.with_low) for s in (one, two) if s.low is not None), key=lambda e: (e[0], e[1] is False), default=(None, None))
    high, with_high = min(((s.high, s.with_high) for s in (one, two) if s.high is not None), key=lambda e: (e[0], e[1] is not False), default=(None, None))
    if low is not None and high is not None and low >= high:
        return None
    return Step(low, high, with_low, with_high, one.unit, f"{one.words}; {two.words}", " ".join(filter(None, (one.left, two.left))))
