"""The figure in one cell, exactly as it is printed, and its unit. Nothing is put right here: "in mm" over 1.2 is seen, told and left to a person."""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from decimal import Decimal

from ..answer.measures import METRES, TINY, UNIT_WORDS, _measures, _units_named
from ..read.numbers import UNCLEAR
from .steps import FIGURE, _without_other_unit, number, plain
from .subjects import COVER, FAR, GAPS, HEIGHT, PARKING, PARKING_SHARE, SUBJECTS

NO_FIGURE = re.compile(r"[\W_]*(?:n\W*a\W*|n\W*r\W*|nil|none|not applicable|as existing|do|ditto|एन\W*आर\W*|लागू नहीं)?[\W_]*", re.I)
MARKED = re.compile(r"\*|†|‡|#|\$|[¹²³⁴⁵⁶⁷⁸⁹]|\d\s*\((?:[a-z]|[ivx]{1,4}|[\u0900-\u097f]{1,2}\.?)\)|\bnote\b|टिप्पणी", re.I)
HALVES = {"½": ".5", "¼": ".25", "¾": ".75"}
_UNITS = re.compile("|".join(f"(?:{words})" for _, words in UNIT_WORDS), re.I)
_PLAIN_WORDS = re.compile(r"\b(?:min(?:imum)?|max(?:imum)?|up\s?to|at\s+least|not\s+less\s+than|not\s+exceeding|not\s+more\s+than|only|each|both|either|on|side|sides|per\s?cent|of|the|plot|area|wide|height|"
                          r"ecs|e\.c\.s|car|cars|spaces?|floors?)\b|(?<![\u0900-\u097f])(?:न्यूनतम|अधिकतम|तक|प्रत्येक|केवल|मात्र|प्रतिशत|ओर|का|की|के|क्षेत्रफल|भूखण्ड|भूखंड|ईसीएस)(?![\u0900-\u097f])", re.I)
_FACTOR = {**{name: Decimal(str(size)) for name, size in METRES.items()}, "ecs": Decimal(1), "ratio": Decimal(1), "percent": Decimal("0.01")}
PERCENT_FROM, RATIO_UP_TO = 20, 15  # "FAR 225" means 225 per cent of the plot, "FAR 2.25" the ratio; what lies between may be either
# "1.5 ECS per 100 sq m of floor area", "ECS/100 sq m", "प्रति 100 वर्ग मी. तल क्षेत्रफल"
PER = re.compile(rf"(?:\bper\b|/|\bfor\s+(?:each|every)\b|प्रति(?!\s*शत)|प्रत्येक)\s*(?P<n>{FIGURE.pattern})?\s*(?P<what>[^/\n|;:]*)", re.I)
SHARE_OF = re.compile(r"(?:per\s?cent(?:age)?|%|प्रतिशत)\s*(?:of|का|के)?\s+(?P<what>(?:the\s+)?(?:total\s+)?(?:built|covered|floor|plot|site|carpet|निर्मित|कुल|तल)[^/|;:()]{3,60})|(?P<before>(?:कुल\s+)?(?:निर्मित|तल)\s+क्षेत्र\S*)\s+(?:का|के)", re.I)


@dataclass(frozen=True)
class Amount:
    num: Decimal
    unit: str
    printed: str
    per: Decimal | None = None
    per_what: str = ""
    why: tuple[str, ...] = ()


@dataclass(frozen=True)
class Nothing:
    """No figure. why is empty where the cell is simply empty."""

    why: str = ""


def _own_units(type_id: str) -> dict[str, str]:
    """Units that can measure this figure: our name for them -> the name in the library."""
    if type_id in (*GAPS, HEIGHT):
        return {name: name for name in METRES}
    return {"percent": "percent"}


def _named(texts: Iterable[str], known: dict[str, str]) -> str:
    """The unit from the nearest heading that names one of the right kind. Two different ones say nothing."""
    for text in texts:
        units = {unit for unit in _units_named(plain(text)) if unit in known}
        if units:
            return next(iter(units)) if len(units) == 1 else ""
    return ""


def amount_of(cell: str, type_id: str, headings: Sequence[str], column: Sequence[Decimal] = ()) -> Amount | Nothing:
    """headings: from the nearest to the farthest, for the unit. column: all figures of the same column, because "FAR 100" is only clear beside "FAR 225"."""
    if UNCLEAR.strip() in cell:
        return Nothing("the figure is not clear on the page")
    printed = " ".join(cell.split())
    text = plain(printed)
    for sign, half in HALVES.items():
        text = re.sub(rf"(\d*)\s*{sign}", lambda m, half=half: f"{m[1] or 0}{half}", text)
    if NO_FIGURE.fullmatch(text):
        return Nothing()
    if not FIGURE.search(text):
        return Nothing("words stand there instead of a figure")
    text, per, per_what = _per(_without_other_unit(text), headings) if type_id == PARKING else (_without_other_unit(text), None, "")
    found = list(FIGURE.finditer(text))
    if len(found) != 1:
        return Nothing("more than one figure stands there" if found else "words stand there instead of a figure")
    value = number(found[0][0])
    if value is None:
        return Nothing("the figure is printed in a way that can be read in two ways")
    if re.search(r"\d\s*[:/]\s*\d|\d\s*[+]|[+]\s*\d", text):
        return Nothing("a sum or a share, not a plain figure")
    if _PLAIN_WORDS.sub(" ", _UNITS.sub(" ", FIGURE.sub(" ", MARKED.sub(" ", text)))).strip(" .,;:()[]%-–—/'’\"=<>≤≥+") != "":
        return Nothing("other words stand beside the figure")
    why = ["a note belongs to the figure"] if MARKED.search(text) or any(re.search(r"\*|†|#", one) for one in headings[:1]) else []
    unit, wrong = _unit_of(value, text, type_id, headings, column)
    if wrong and not unit:
        return Nothing(wrong)
    if type_id == PARKING_SHARE:
        per_what = _share_of([printed, *headings])
    if type_id in (PARKING, PARKING_SHARE) and not per_what:
        return Nothing("it is not said of what the parking is counted")
    return Amount(value, unit, printed, per, per_what, tuple(filter(None, [*why, wrong or odd(value, unit, type_id)])))


def _unit_of(value: Decimal, text: str, type_id: str, headings: Sequence[str], column: Sequence[Decimal]) -> tuple[str, str]:
    """The unit and what is wrong with it. No unit at all: no entry."""
    known = _own_units(type_id)
    own = {unit for *_, unit in _measures(text) if unit}
    if type_id == PARKING:
        return ("", "the figure has a unit of another kind") if own - {"percent"} or "percent" in own else ("ecs", "")
    if own - set(known):
        return "", "the figure has a unit of another kind"
    unit = next(iter(own)) if own else _named(headings, known)
    if type_id == FAR:
        return _ratio(value, unit, column)
    if type_id in (COVER, PARKING_SHARE) and not unit:
        if value <= 1:
            return ("ratio", "") if value and column and max(column) <= 1 else ("percent", "it is not said whether this is a share or a percentage")
        return "percent", ""
    if not unit:
        return "", "its unit is not said"
    if unit == "mm" and value < TINY:  # the page itself is wrong here, or its heading was read wrongly: metres are meant, but that is for a person to say
        return unit, "the unit makes no sense: so few millimetres"
    return unit, ""


def _ratio(value: Decimal, unit: str, column: Sequence[Decimal]) -> tuple[str, str]:
    if unit == "percent":
        return "percent", "" if value > RATIO_UP_TO else "it is not said whether this is a ratio or a percentage"
    others = [one for one in column if one] or [value]
    if min(others) >= PERCENT_FROM:
        return "percent", ""
    if max(others) <= RATIO_UP_TO:
        return "ratio", ""
    return ("percent" if value > RATIO_UP_TO else "ratio"), "it is not said whether this is a ratio or a percentage"


def in_unit_of_its_type(value: Decimal, unit: str, type_id: str) -> Decimal:
    """So that 225 % and 2.25 are the same."""
    return value * _FACTOR[unit] / _FACTOR[SUBJECTS[type_id].unit]


def odd(value: Decimal, unit: str, type_id: str) -> str:
    """A rule that nobody writes. A gap of 0 is a rule: building on the line is allowed."""
    subject = SUBJECTS[type_id]
    size = in_unit_of_its_type(value, unit, type_id)
    if size == 0:
        return "" if type_id in GAPS else "a figure of 0"
    return "" if subject.odd_below <= size <= subject.odd_above else "a size that no rule has"


def _per(text: str, headings: Sequence[str]) -> tuple[str, Decimal | None, str]:
    """ "1 ECS per 2 flats" in the cell, or "ECS per 100 sq m of floor area" above it. The words that say of what it is counted are taken out of the cell."""
    for n, one in enumerate([text, *map(plain, headings)]):
        for hit in PER.finditer(one):
            what = " ".join(hit["what"].split()).strip(" .,()-–")
            count = number(hit["n"]) if hit["n"] else Decimal(1)
            if not re.search(r"[^\W\d_]{2}", what) or count is None or not count or FIGURE.search(what):
                continue
            rest = f"{one[:hit.start()]} " if n == 0 else text
            if n == 0 and not FIGURE.search(rest):
                continue
            return rest, count, what[:80]
    return text, None, ""


def _share_of(texts: Sequence[str]) -> str:
    for one in map(plain, texts):
        hit = SHARE_OF.search(one)
        if hit:
            return " ".join((hit["what"] or hit["before"]).split()).strip(" .,")[:80]
    return ""


def bare_values(cells: Iterable[str]) -> list[Decimal]:
    """All single figures of a column, to see whether it counts in per cent."""
    out = []
    for cell in cells:
        found = FIGURE.findall(plain(cell))
        value = number(found[0]) if len(found) == 1 else None
        if value is not None:
            out.append(value)
    return out
