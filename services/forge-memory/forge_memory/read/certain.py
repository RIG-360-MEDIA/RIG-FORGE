"""Is a change certainly tied to its rule? Only when the changing paper itself cites the number or the date of the parent rule, and the spot is proven too.
A wrong tie puts a wrong change beside a rule, so every other tie is shown as "may belong to"."""

from __future__ import annotations

import re
from collections.abc import Collection, Mapping, Sequence
from datetime import date

from .anchors import Anchors, Place
from .days import DAY, day_of, printed
from .labels import Label, tidy

NUMBERED = re.compile(r"\b(?:G\.?\s?O\.?\s?\(?[A-Z][a-z]*\.?\)?\s?)?No\.?s?\W{0,3}([\w./()&-]*\d[\w./()&-]*)", re.I)
IN_PART = re.compile(r"\b(chapter|part|annexure|appendix|schedule|अध्याय|भाग|परिशिष्ट|अनुसूची)\W{0,4}([ivxlc]{1,6}|\d{1,3}|[a-z])\b(?!\s*of\s+the\s+Act)", re.I)
KIND = {"अध्याय": "chapter", "भाग": "part", "परिशिष्ट": "appendix", "अनुसूची": "schedule"}
SISTER = {"appendix": "annexure"}
STARTS_AGAIN = 3  # so many higher numbers before a small one: the counting has started again, and "2." is no rule 2
SURE = r"(?!\s?\(unclear\))"
HINDI_FIGURES = str.maketrans("०१२३४५६७८९", "0123456789")
BETWEEN = 14  # letters between two groups of figures of one number
SHORT_NUMBER = 5  # a number with fewer figures ("119") proves nothing without the word "No." before it


def _bare(text: str) -> str:
    return re.sub(r"[\W_]+", "", text.lower())


def _has_number(text: str, number: str) -> bool:
    """A number that the reader marked as doubtful proves nothing."""
    hit = re.search(r"\d.*", number, re.S)
    if not hit or not (figures := re.sub(r"\D", "", hit[0])):
        return False
    if len(figures) >= SHORT_NUMBER:
        spelled = r"[\W_]{0,3}".join(re.escape(part) for part in re.findall(r"\d+|[^\W\d_]+", hit[0]))
        return bool(re.search(rf"(?<!\d){spelled}(?!\d){SURE}", text, re.I))
    letters = _bare(number[:hit.start()])
    near = r"(?:no|nos|number|संख्या|क्रमांक|सं)" if letters.endswith("no") or not letters else r"[\W_]{0,3}".join(map(re.escape, letters))
    return bool(re.search(rf"(?<![^\W\d_]){near}[\W_]{{0,4}}{re.escape(hit[0].strip())}(?![\d/]){SURE}", text, re.I))


def number_stands(number: str, pages: Mapping[int, str]) -> bool:
    """Do the figures of a paper's number stand on its first four or its last two pages, in this order, close together and without a doubt of the reader?
    The words between them may differ: "Act 7 of 2012" and "ACT 07, 2012"."""
    groups = [figures.lstrip("0") or "0" for figures in re.findall(r"\d+", number.translate(HINDI_FIGURES))]
    if not groups:
        return False
    numbers = sorted(pages)
    text = "\n".join(pages[page] for page in dict.fromkeys([*numbers[:4], *numbers[-2:]])).translate(HINDI_FIGURES)
    spelled = rf"(?!\d){SURE}[^\d]{{0,{BETWEEN}}}?(?<!\d)".join(f"0*{one}" for one in groups)
    if len(groups) == 1 and len(groups[0]) < SHORT_NUMBER:
        spelled = rf"(?:\bno|\bnos|number|संख्या|क्रमांक|सं|\bact|{re.escape(_bare(number[:re.search(r'[0-9०-९]', number).start()])[-6:]) or 'no'})[\W_]{{0,6}}{spelled}"
    return bool(re.search(rf"(?<!\d){spelled}(?!\d){SURE}", text, re.I))


def cites_parent(text: str, numbers: Collection[str], days: Collection[date], own: date | None = None) -> str:
    """ "number", "date" or "": how the changing paper names the paper it changes. Its own day proves nothing."""
    if any(_has_number(text, number) for number in numbers if number):
        return "number"
    said = {day_of(hit) for hit in DAY.finditer(text) if not text[hit.end():].startswith((" (unclear)", "(unclear)"))}
    return "date" if (set(days) & said) - {own, None} else ""


def is_certain(cited: str, spot: str) -> bool:
    """spot: "words" (the quoted old words stand there), "number" (exactly one place has this number), "missing" (old words are quoted and do not stand there), else a guess."""
    return bool(cited) and spot in ("words", "number")


def own_marks(pages: Mapping[int, str], issued: Sequence[date]) -> tuple[set[str], set[date]]:
    """The numbers and days a rule prints about itself. Those of the papers it cites are left out: a change may cite them too."""
    first = dict(sorted(pages.items())[:3])
    own = [one for one in printed(first) if one.role in ("own", "gazette") and one.clear and (not issued or any(abs((one.day - day).days) <= 75 for day in issued))]
    numbers = {hit[1].strip(".,()") for one in own if one.role == "own" for hit in NUMBERED.finditer(one.words)}
    return {n for n in numbers if len(re.sub(r"\D", "", n)) >= SHORT_NUMBER and number_stands(n, first)}, {one.day for one in own} | set(issued)


def in_the_named_part(said: str, label: Label, headings: str) -> bool:
    """ "Clause 7 in Chapter II": the place found must stand in Chapter II."""
    for hit in IN_PART.finditer(said):
        kind = KIND.get(hit[1].lower(), hit[1].lower())
        if kind == label.kind or SISTER.get(kind) == label.kind:
            continue
        wanted = (SISTER.get(kind, kind), tidy("annexure", hit[2]))
        there = {(SISTER.get(k, k), tidy("annexure", one[2])) for one in IN_PART.finditer(headings) for k in [KIND.get(one[1].lower(), one[1].lower())]}
        if wanted not in there:
            return False
    return True


def starts_again(place: Place, label: Label, there: Anchors) -> bool:
    """A "2." behind the rules 5 to 23 is the second point of something, not rule 2."""
    top = re.match(r"\d+", label.number)
    if label.kind != "clause" or not top:
        return False
    higher = {one.number for one, places in there.at.items() if one.kind == "clause" and (n := re.fullmatch(r"\d{1,3}", one.number)) and int(n[0]) > int(top[0]) + 1
              for p in places if not p.inside and p.seq < place.seq}
    return len(higher) >= STARTS_AGAIN
