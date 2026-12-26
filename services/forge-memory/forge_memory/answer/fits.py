"""Does this rule fit this case? The words of a rule may stand on the page and still be the rule for another building.

What a rule is made for is read from four places, the nearest first: its own row or sentence, the headings of its columns, the sentence above
the table, the headings above it, the name of the paper. It is held against what the person said. Three outcomes, all decided by code:
another case (the rule can not carry the answer), a case the person did not speak of ("if ..."), or nothing against it."""

from __future__ import annotations

import re
from unicodedata import normalize
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from ..read.letters import whole_words
from ..search.found import Hit
from ..search.schemes import of_a_scheme
from .digits import NUMBER_WORDS
from .measures import COUNTRY_UNITS, METRES, SQUARE, SUBJECT, _LIMIT_COLUMN, _cells, _columns, _measures, chosen_by, facts_of, filled_rows, meant, parse_range, table_top, titles_of
from .uses import for_uses, suits, uses_in, without_wider, zones_in

HIGH_RISE, SURELY_HIGH = 15.0, 24.0  # metres: from here some papers call a building high-rise, from there all of them
STOREY = 3.0  # a floor is never lower than this, all in all
_UNIT = (r"sq\.?\s*m(?:t|tr|eter|etre)?s?\.?|sqm|square\s*met(?:re|er)s?|m2|m²|sq\.?\s*(?:yards?|yds?)|square\s*yards?|sq\.?\s*f(?:ee)?t\.?|hect(?:are|or)?s?\.?|ha\.?|acres?|met(?:re|er)s?|mtrs?\.?|mts?\.?|m\.?|f(?:ee)?t\.?|"
         r"वर्ग\s*मी(?:टर|0|\.)?|व\.?\s*मी\.?|मी(?:टर|0|\.)?|ह[ेै]क्ट[ेै]?यर|ह[ेै]क्टर|storeys?|stories|floors?|मंज़?िल\w*")
_N = rf"(\d[\d,]*(?:\.\d+)?)\s*(?:{_UNIT})?"
_OVER = r"(?:(?:of\s+)?not\s+(?:less|smaller|narrower|lower)\s+than|above|over|exceed(?:s|ing)?|more\s+than|greater\s+than|beyond|larger\s+than|bigger\s+than|higher\s+than|wider\s+than)"
_UNDER = r"(?:up\s?to|below|under|less\s+than|not\s+(?:exceeding|more\s+than|above)|within|smaller\s+than|lower\s+than|narrower\s+than)"
RANGE = re.compile(
    rf"(?:between\s+{_N}\s+(?:and|to|-)\s+{_N}|{_OVER}\s+{_N}(?:\s*(?:and|but|,)?\s*(?:{_UNDER})\s+{_N})?|{_UNDER}\s+{_N}|{_N}\s*(?:(?:up\s*)?to|-|–|से)\s*{_N}|{_N}\s*(?:and|or)\s+(above|more|over|below|less)"
    rf"|{_N}\s*(से\s*(?:अधिक|ऊपर|ज़्यादा|ज्यादा)|तक|से\s*कम))", re.I)
# A measure is a condition only in such phrases. "The height shall not exceed 15 m" is the rule itself, no condition.
_WHO = {"plot": r"plots?|sites?|भूखण्ड\w*|भूखंड\w*|प्लॉट\w*", "road": r"roads?|streets?|means of access|सड़क\w*|सड़क\w*|मार्ग\w*", "height": r"buildings?|height|भवन\w*|ऊँचाई|ऊंचाई"}
# In Hindi the measure comes first and the thing after it: "15 मीटर से अधिक ऊँचे भवनों में".
_AFTER = {"plot": re.compile(r"\s*(?:क्षेत्रफल\s*)?(?:के|वाले|वाली)?\s*(?:\S+\s+)?(?:भूखण्ड|भूखंड|प्लॉट)"), "road": re.compile(r"\s*(?:चौड़\S*|चौड़\S*)?\s*(?:के|वाले|वाली|की)?\s*(?:सड़क|सड़क|मार्ग)"),
          "height": re.compile(r"\s*(?:(?:ऊँचे|ऊंचे|ऊँची|ऊंची)\s|(?:ऊँचाई|ऊंचाई)\s+(?:के|वाले|वाली)|(?:के|वाले|वाली)\s+(?:\S+\s+)?(?:भवन|इमारत))")}
_GROUND = re.compile(r"\bground\s*(?:\+|plus)\s*(\w+)\s*(?:(?:upper\s+)?(?:floors?|stor(?:e?ys?|ies)))?", re.I)
_LEAD = {"plot": r"(?:for|on|in(?:\s+(?:the\s+)?case\s+of)?|of|where|when|if|having|with)", "road": r"(?:for|on|in(?:\s+(?:the\s+)?case\s+of)?|where|when|if|abutting|facing|along|fronting|having|with|by)",
         "height": r"(?:for|in(?:\s+(?:the\s+)?case\s+of)?|where|when|if|having|with|of)"}
_DUTY = re.compile(r"\b(?:shall|should|must|may|will|is\s+to|are\s+to|minimum|maximum|required|होग\w*|होनी|होना)\b|न्यूनतम|अधिकतम", re.I)


@dataclass(frozen=True)
class Range:
    what: str  # plot (sq m) | road | height (m) | floors
    low: float
    high: float
    words: str

    def holds(self, value: float) -> bool:
        return self.low - 0.01 <= value <= self.high + 0.01


@dataclass(frozen=True)
class Case:
    """What the person said about the building. Empty means: not said."""

    measures: Mapping[str, float]
    uses: frozenset[str] = frozenset()
    zones: frozenset[str] = frozenset()
    floors: float | None = None
    old: bool | None = None  # True: a change to an old building, False: a new one
    words: str = ""


@dataclass(frozen=True)
class Fit:
    against: str = ""  # why this rule is for another case
    kind: str = ""  # what it differs in: plot, road, height, floors, use, zone, new_or_old, column
    decides: str = ""  # the measure that the person did not say and on which the figure hangs: other rows of the same table give other figures
    unsure: tuple[tuple[str, str], ...] = ()  # what the person did not say and the rule asks for: kind and words

    @property
    def only_if(self) -> str:
        return "; ".join(dict.fromkeys(words for _, words in self.unsure))


_FLOORS = re.compile(r"\b(?:g(?:round)?|stilt|s|b)\s*\+\s*(\d{1,2})\b|\b(\d{1,2})\s*[- ]?(?:storey(?:ed|s)?|stor(?:y|ies)|floors?|manzil(?:a|en)?)\b|(\d{1,2})\s*मंज़?िल", re.I)
_OLD = re.compile(r"\bexisting\b|\balready built\b|\bold (?:building|house|home|shop|structure)|\badditions?\b|\balterations?\b|\bextension\b|\brenovat|\bre-?construct|\bpur[aā]n[aei]\b|पुरान|मौजूदा", re.I)
_NEW = re.compile(r"\bnew (?:building|house|home|construction|shop|school|hospital|factory)|\bnay[aei]\b|\bto (?:build|construct)\b|नया|नई|नये", re.I)
FOR_OLD = re.compile(r"\b(?:existing|old)\s+(?:buildings?|structures?|constructions?)\b|\badditions?\s+(?:and|or|/)\s+alterations?\b|\bre-?construction\b|\bmodifications?\s+(?:to|of|in)\s+existing\b|पुराने भवन|विद्यमान भवन|पूर्व (?:में )?(?:से )?निर्मित", re.I)
FOR_NEW = re.compile(r"\bnew\s+(?:buildings?|constructions?|structures?)\b|नये भवन|नए भवन|नवीन भवन", re.I)
HIGH = re.compile(r"\bhigh[- ]?rise\b|\bmulti[- ]?stor(?:e?y|ied|eyed)\w*|बहुमंज़?िल\w*", re.I)
LOW = re.compile(r"\blow[- ]?rise\b|\bnon[- ]high[- ]?rise\b|\b(?:other than|except) high[- ]?rise\b", re.I)
TALL = re.compile(r"\btowers?\b|\bskyscraper|\bhigh[- ]?rise|\bmulti[- ]?stor", re.I)


def case_of(said: str, more: str = "") -> Case:
    """said: the person's own words, for the measures. more: the question in the words of the rules; only names of uses and zones are taken from there."""
    said, more = normalize("NFC", said), normalize("NFC", more)
    both = f"{said} . {more}"
    floors = [int(m[1]) + 1 if m[1] else int(m[2] or m[3]) for m in _FLOORS.finditer(re.sub(r"(\S+)(?=\s+(?:मंज़?िल|manzil))", lambda m: _count(m[1]), said))]
    old = True if _OLD.search(both) else False if _NEW.search(both) else None
    return Case(facts_of(said), without_wider(uses_in(both)), zones_in(both), float(max(floors)) if floors else None, old, both)


def _count(word: str) -> str:
    return NUMBER_WORDS.get(word.lower(), word)


def _number(text: str) -> float:
    return float(text.replace(",", ""))


def _bounds(match: re.Match[str]) -> tuple[float, float]:
    m = match.groups()
    if m[0]:
        return _number(m[0]), _number(m[1])
    if m[2]:
        return _number(m[2]), _number(m[3]) if m[3] else float("inf")
    if m[4]:
        return 0, _number(m[4])
    if m[5]:
        return _number(m[5]), _number(m[6])
    if m[7]:
        return (_number(m[7]), float("inf")) if m[8].lower() in ("above", "more", "over") else (0, _number(m[7]))
    return (0, _number(m[9])) if re.match(r"तक|से\s*कम", m[10]) else (_number(m[9]), float("inf"))


def _in_own_unit(what: str, text: str) -> float | None:
    """What the figures of this range are to be multiplied with. None when their unit is no measure of this thing."""
    units = {unit for *_, unit in _measures(text) if unit}
    known = SQUARE if what == "plot" else METRES
    if not units:
        return None
    return known[next(iter(units))] if len(units) == 1 and units <= set(known) else None


def ranges_in(text: str) -> list[Range]:
    """The measures on which a sentence or a heading makes a rule depend: "for plots above 500 sq m", "on roads up to 9 m wide", "buildings of more than 15 m in height"."""
    found = []
    text = normalize("NFC", text)
    text = _GROUND.sub(lambda m: f"{int(_count(m[1])) + 1} floors" if _count(m[1]).isdigit() else m[0], text)
    text = re.sub(r"(\S+)(?=\s+मंज़?िल)", lambda m: _count(m[1]), text)
    for match in RANGE.finditer(text):
        if re.match(r"(?:of\s+)?not\s+(?:less|smaller|narrower|lower)", match[0], re.I):
            continue  # "allowed on roads of not less than 12 m" is what is asked of the person, and the answer for everybody
        before = re.split(r"[;.](?!\d)|\n", text[:match.start()])[-1][-90:]
        after = re.split(r"[;.,](?!\d)|\n", text[match.end():])[0][:30]
        floors = re.search(r"stor(?:e?y|ies)|floors?|मंज़?िल", match[0], re.I)
        near: tuple[int, str] | None = None
        for what, who in _WHO.items():
            lead = [m for m in re.finditer(rf"\b{_LEAD[what]}\s+(?:[^\s;,|]+\s+){{0,4}}?(?:{who})\b|(?:{_WHO[what]})(?=\s+(?:area|size)?\s*$)", before, re.I)]
            if lead and not _DUTY.search(before[lead[-1].end():]) and (near is None or lead[-1].end() > near[0]):
                near = lead[-1].end(), what
        if near is None and floors and re.search(r"\b(?:buildings?|blocks?|houses?|hotels?)\s+(?:(?:of|having|with|exceeding|comprising|which have|that have)\s*)?(?:\S+\s+)?$", before, re.I):
            near = 0, "height"
        if near is None and re.search(r"[\u0900-\u097f]", match[0]):
            near = next(((0, what) for what, words in _AFTER.items() if words.match(text[match.end():match.end() + 40])), None)
            after = f"{after} ऊँचाई" if near and near[1] == "height" else after
        if near is None:
            continue
        what = "floors" if floors else "plot" if near[1] != "road" and _in_own_unit("plot", match[0]) else near[1]
        if what == "plot" and near[1] == "height" and re.search(r"built|floor|cover|carpet", f"{before} {after}", re.I):
            continue  # "buildings above 500 sq m floor area" speaks of the building, not of its plot
        if what == "height" and not re.search(r"height|high|tall|ऊँचा|ऊंचा", f"{before[-60:]} {match[0]} {after}", re.I):
            continue
        factor = 1.0 if what == "floors" else _in_own_unit(what, match[0])
        low, high = _bounds(match)
        if factor is not None and low < high:
            found.append(Range(what, low * factor, high * factor, " ".join(match[0].split())))
    return found


def _values(case: Case) -> dict[str, float]:
    return {**case.measures, **({"floors": case.floors} if case.floors else {})}


def _loose(text: str) -> list[Range]:
    """Ranges in a list that do not name their thing again: "up to 13 m high it is optional, from 13 to 30 m one lift"."""
    out = []
    for match in RANGE.finditer(normalize("NFC", text)):
        before = re.split(r"[;,](?!\d)", text[:match.start()])[-1][-40:]
        if _DUTY.search(before) or re.search(r"height|high|width|wide|ऊँचाई|ऊंचाई|चौड़ाई", before, re.I) or not any(unit in METRES for *_, unit in _measures(match[0])):
            continue
        low, high = _bounds(match)
        out += [Range("", low, high, match[0])] if low < high else []
    return out


def _against_ranges(ranges: Sequence[Range], case: Case, text: str = "") -> tuple[str, list[tuple[str, str]], str]:
    """One rule may name several ranges of one thing: only when none of them holds it is a rule for somebody else."""
    values, unsure = _values(case), []
    for what in dict.fromkeys(one.what for one in ranges):
        mine = [one for one in ranges if one.what == what]
        if what not in values:
            unsure += [(what, f"{what} {one.words}") for one in mine] if len(mine) == 1 else []
        elif not any(one.holds(values[what]) for one in (*mine, *(_loose(text) if what in ("road", "height") else ()))):
            return f"this rule is for {what} {mine[0].words}, the person has {values[what]:g}", [], what
    return "", unsure, ""


def _high(text: str, case: Case) -> tuple[str, list[tuple[str, str]]]:
    """High-rise and low-rise rules, held against the height or the floors that the person named."""
    low = bool(LOW.search(text))
    if not low and not HIGH.search(text):
        return "", []
    height = case.measures.get("height") or (case.floors * STOREY if case.floors and case.floors * STOREY >= SURELY_HIGH else None)
    top = case.measures.get("height") or (case.floors * 5 if case.floors else None)  # not even with high floors
    tall = bool(TALL.search(case.words)) and not LOW.search(case.words) or height is not None and height >= SURELY_HIGH
    small = not tall and top is not None and top < HIGH_RISE
    if (tall and not low) or (small and low):
        return "", []
    if (small and not low) or (tall and low):
        return f"this rule is for {'low-rise' if low else 'high-rise'} buildings, the person's is not", []
    return "", [("height", "low-rise buildings" if low else "high-rise buildings")]


def _column_fit(row: str, top: str, figures: Sequence[str], case: Case) -> tuple[str, list[tuple[str, str]]]:
    """A figure under "above 500 sq m" or under "Commercial" counts for these only. The other columns are looked at too: only where one fits better is this one wrong."""
    columns = _columns(top)
    titles = [title for figure in figures for title in titles_of(figure, row, top)]
    if not titles or len(columns) < 3:
        return "", []
    subject = next((what for what, words in (("plot", r"plot|site|भूख"), ("road", r"road|street|सड़क|मार्ग"), ("height", r"height|ऊँचाई|ऊंचाई")) if re.search(words, top, re.I)), "")
    held = {title: parse_range(title) if not (own := {what for what, words in SUBJECT.items() if words.search(title)}) or subject in own and len(own) == 1 else None for title in columns}
    if subject in case.measures and all(held[title] for title in titles if title in held):
        factor = _in_own_unit(subject, " ".join(columns)) or 1.0
        fits = {title for title, bounds in held.items() if bounds and bounds[0] * factor - 0.01 <= case.measures[subject] <= bounds[1] * factor + 0.01}
        if fits and not fits & set(titles):
            return f'this figure stands in the column "{titles[0][:60]}", the person\'s {subject} belongs in "{sorted(fits)[0][:60]}"', []
    named = {title: for_uses(title) for title in columns}
    if all(any(named[title]) for title in titles) and case.uses and not any(for_uses(cell)[0] for cell in _cells(row) if len(cell) <= 90):
        suited = [suits(case.uses, *named[title]) for title in titles]
        if all(one == "no" for one in suited):
            return f'this figure stands in the column "{titles[0][:60]}", which is for another use than {_said(case.uses)}', []
    return "", []


def _said(uses: frozenset[str]) -> str:
    return " or ".join(sorted(uses))


ANY_BUILDING = re.compile(r"\b(?:irrespective|regardless) of (?:the |its )?(?:use|type|occupancy)|\b(?:all|every|any)\s+(?:types? of |kinds? of |classes of )?(?:buildings?|occupanc(?:y|ies)|uses|constructions?|plots)\b"
                          r"(?!\s+(?:other|except|used|of|for|having|with|above|below|exceed|more|less|in|on|height|intended|meant|where|which|that))|सभी (?:प्रकार के )?भवन|समस्त भवन", re.I)
_HINDI_FOR = re.compile(r"((?:[^\s,;|()।]+\s+){1,5})(?:में|पर|हेतु|के लिए|के परिसर|की|के|का|को)(?=\s)")
_SUBJECT = re.compile(r"(?:^|(?<=[.;:]\s))[^.;:|]*?(?=\s(?:shall|must|should|may|will|is|are|needs?|requires?)\b)", re.I)
# "For jails and sub-stations, ...": a kind of building that is in no list of ours still is a condition.
_FRONT = re.compile(r"^\s*(?:[\d.]+|\(\w{1,4}\))?\s*(?:for|in\s+(?:the\s+)?case\s+of|in\s+respect\s+of|in)\s+((?!th(?:e|is|ese)\s+(?:purpose|above|table)|calculat|comput|each|every|all|any|such|both|other|addition|general|no case)[^,;|]{4,90}),", re.I)
EXCEPTED = re.compile(r"\b(?:except(?:ing)?|other than|excluding|provided that)\b(?=[^.;]*\d)[^.;]*", re.I)
PARKING, EVERY = re.compile(r"\bparking\b", re.I), re.compile(r"\bfor (?:every|each)\b|\bper\b", re.I)
HEADS = 3  # so many headings above a rule are read: one further up is now and then left over from an earlier chapter


def _last(lead: str) -> str:
    """The sentence that stands right above the table. What stands before it belongs to other rules."""
    lines = [line for line in lead.split("\n") if line.strip()]
    return lines[-1] if lines else ""


def _captions(source: Hit) -> list[str]:
    """The short lines that stand right above the table in the same passage: "(ii) Commercial". The rows below them count for nothing else."""
    above = [line.strip() for line in source.body.split("\n|", 1)[0].split("\n") if line.strip()]
    return [line for line in above[-2:] if len(line) <= 80 and not line.startswith("|")]


def _heads(source: Hit) -> list[str]:
    return [one for one in re.split(r"[\n>]", source.heading) if one.strip()][-HEADS:]


def _row_ranges(row: str, top: str, body: str, figures: Sequence[str], case: Case) -> tuple[list[tuple[str, str]], str]:
    """The measures that choose this row and that the person did not say, and whether other rows give another figure."""
    titles, cells, values, unsure = _columns(top), _cells(row), _values(case), []
    if any(unit in COUNTRY_UNITS for *_, unit in _measures(" ".join(titles))):
        return [], ""
    for n, (cell, title) in enumerate(zip(cells[:4], titles, strict=False)):
        if PARKING.search(title) or EVERY.search(cell):  # "Off-street parking: 1 for every 2 flats" is no width of a street
            continue
        what, held = next((name for name, words in SUBJECT.items() if words.search(title)), ""), parse_range(cell)
        if what in values or held is None or re.search(r"\d\D*[x×]\s*\d", cell, re.I) or _LIMIT_COLUMN.search(title) and n or not any(set(figures) & {f"{value:g}" for _, _, value, _ in _measures(one)} for one in cells[n + 1:]):
            continue
        if not what:  # "carpet area of the flat: 60 to 120 sqm": no measure that we read from questions, so any figure of the person that lies in it will do
            unsure += [] if any(held[0] <= value <= held[1] for _, _, value, _ in _measures(case.words)) else [("measure", f"{title} {cell}")]
            continue
        unsure.append((what, f"{what} {cell}"))
        at = [m for m, one in enumerate(cells) if m != n and set(figures) & {f"{value:g}" for _, _, value, _ in _measures(one)}]
        others = [other for _, other in filled_rows(body) if other != cells and len(other) == len(cells) and parse_range(other[n]) and other[n] != cell]
        if at and any(other[m] != cells[m] for other in others for m in at):
            return unsure, what
    return unsure, ""


def _use_of(words: str, source: Hit) -> tuple[frozenset[str], frozenset[str], str]:
    """The uses this rule is made for, from the nearest place that names any, and the words that say so."""
    rows = [meant(line, source.body) for line in words.split("\n") if line.strip().startswith("|")]
    near = [cell for row in rows for cell in _cells(row) if len(cell) <= 90 and not re.fullmatch(r"[\W\d]*", cell)]
    if not rows:  # "1.2 m, except for houses, where it is 1 m": the exception has a figure of its own, so the sentence speaks of both
        plain = EXCEPTED.sub(" ", words)
        near = [m[1] for m in re.finditer(PHRASE, plain, re.I)]
        near += [front[1]] if (front := _FRONT.match(plain)) else []
        near += [m[0][-120:] for m in _SUBJECT.finditer(plain)] + [m[1] for m in _HINDI_FOR.finditer(plain)]
    if ANY_BUILDING.search(words) and not for_uses(" ; ".join(near))[0]:
        return frozenset(), frozenset(), ""
    for text in (" ; ".join(near), *reversed(_captions(source) if rows else []), _last(source.lead)[-200:], *reversed(_heads(source))):
        rule, out = for_uses(text)
        if rule or out:
            return rule, out, " ".join(text.split())[:90]
        if ANY_BUILDING.search(text):
            break
    return frozenset(), frozenset(), ""


PHRASE = r"\b(?=((?:for|in\s+(?:the\s+)?case\s+of|in\s+respect\s+of|every|each)\s+[^,;.|()]{3,60}))"


def _plain_words(text: str) -> set[str]:
    return {word.rstrip("s") for word in whole_words(text, 4)} - {"building", "case", "other", "than", "plot", "with"}


PROVISO = re.compile(r"[:;.,]?\s*\bprovided\s+(?:also\s+|further\s+)?that\b", re.I)


def _before_proviso(told: str, figures: Sequence[str]) -> str:
    """"A lift above 10 m: Provided that a lift for EWS houses below 15 m shall not be insisted upon" is a rule for everybody, with one group let off."""
    rule = PROVISO.split(told, maxsplit=1)[0]
    return rule if rule.strip() and (not figures or any(re.search(rf"(?<![\d.]){re.escape(figure)}(?![\d.]*\d)", rule) for figure in figures)) else told


SMALL_LAW = re.compile(r"^\s*(?:parameters?|particulars|description|items?|provisions?|norms?|regulations?)\s*$", re.I)
PUT_IN = re.compile(r"\b(?:substituted|replaced|inserted|added|amended|read)\s+(?:by|with|as|after)\b", re.I)
UNNAMED = "one kind of building, which the table itself does not name"


def _of_an_unnamed_kind(source: Hit, top: str) -> bool:
    """A paper of changes prints whole small laws: "This clause is substituted by following: | Parameter | Limits |". For which buildings, only the older paper says; here the reader sees none."""
    first = next(iter(_columns(top)), "")
    near = f"{_last(source.lead)}\n{' '.join(_captions(source))}"
    return ": change of " in source.paper and bool(SMALL_LAW.match(first)) and bool(PUT_IN.search(near))


def fit(words: str, source: Hit, case: Case, figures: Sequence[str] = ()) -> Fit:
    """words: the words that prove the point, as the page has them. figures: the figures of the point."""
    if source.origin != "law" or source.kind == "sum":
        return Fit()
    row = next((line for line in words.split("\n") if line.strip().startswith("|")), "")
    top = table_top(source.body)
    unsure: list[tuple[str, str]] = []
    decides = ""
    if row and top:
        against, _ = _column_fit(meant(row, source.body), top, figures, case)
        if against:
            return Fit(against, "column")
        unsure, decides = _row_ranges(meant(row, source.body), top, source.body, figures, case)
    told, heads = words if not row else "", "\n".join(_heads(source))
    for text in (told, _last(source.lead), heads):
        against, open_, kind = _against_ranges(ranges_in(text), case, text)
        if against:
            return Fit(against, kind)
        unsure += open_
        against, open_ = _high(text, case)
        if against:
            return Fit(against, "height")
        unsure += open_
        if ANY_BUILDING.search(text):
            break  # what stands above "for all buildings" belongs to other rules
    rule, out, said_in = _use_of(words, source)
    if rule or out:
        how = suits(case.uses, rule, out)
        if how == "no":
            return Fit(f'this rule is made for "{said_in}", the person asks about: {_said(case.uses)}', "use")
        unsure += [("use", said_in)] if how == "narrower" else []
    near = f"{told}\n{_last(source.lead)}\n{heads}"
    zones = zones_in(near)
    if zones and case.zones and not zones & case.zones:
        return Fit(f"this rule is for the {' or '.join(sorted(zones))} zone, the person asks about the {' or '.join(sorted(case.zones))} zone", "zone")
    if FOR_OLD.search(near) and not FOR_NEW.search(near) and case.old is not True:
        if case.old is False:
            return Fit("this rule is for a building that is already there, the person builds a new one", "new_or_old")
        unsure.append(("new_or_old", FOR_OLD.search(near)[0]))
    full = meant(row, source.body) if row else ""
    titles = chosen_by([title for figure in figures for title in titles_of(figure, full, top)], full, top) if row and top else []
    scheme = of_a_scheme(source, f"{_last(source.lead)}\n{heads}", case.words, f"{' '.join(titles)} {' ; '.join(m[1] for m in re.finditer(PHRASE, _before_proviso(told, figures), re.I))}")
    front = _FRONT.match(told)
    if front and not unsure and not rule and len(_plain_words(front[1]) & _plain_words(case.words)) == 0:
        unsure.append(("special", front[1].strip()))
    unsure += [("scheme", scheme)] if scheme else []
    if row and top and not rule and not out and not scheme and _of_an_unnamed_kind(source, top):
        unsure.append(("scheme", UNNAMED))
    return Fit(decides=decides, unsure=tuple(dict.fromkeys(unsure)))


def says_itself(text: str, found: Fit, words: str, source: Hit, case: Case) -> str:
    """A point may name the case it speaks of. "" when it does not; "fits" when that is the person's own case; "other" when it says openly for whom else it counts."""
    mine = [one for one in ranges_in(text) if one.what == found.kind]
    values = _values(case)
    if mine:
        return "fits" if all(one.holds(values[one.what]) for one in mine if one.what in values) else "other"
    if found.kind == "use":
        named, rule = uses_in(text) - case.uses, _use_of(words, source)
        return "other" if named & (rule[0] | rule[1]) else ""
    if found.kind == "height" and (HIGH.search(text) or LOW.search(text)):
        return "other"
    return "other" if found.kind == "new_or_old" and (FOR_OLD.search(text) or re.search(r"\bexisting\b|पुरान", text, re.I)) else ""


NOT_LOW_RISK = re.compile(r"\b(?:other than|except|non)[- ]+(?:the )?low[- ]risk\b", re.I)
NEVER_LOW_RISK = 30.0  # metres; no paper of the library calls a higher building low-risk (the most is "up to 30 m")


def surely_not_low_risk(words: str, case: Case) -> bool:
    """A table "for other than low-risk buildings" is the table of a tower of 45 m."""
    return bool(NOT_LOW_RISK.search(words)) and case.measures.get("height", 0) > NEVER_LOW_RISK


def is_their_case(words: str, case: Case) -> bool:
    """A special case that the second look names, although the person spoke of exactly that: "high-rise buildings" for a tower of 34 m."""
    if surely_not_low_risk(words, case):
        return True
    against, open_, _ = _against_ranges(ranges_in(f"for {words}"), case)
    high, high_open = _high(words, case)
    rule, out = for_uses(words)
    if against or open_ or high or high_open:
        return False
    if rule or out:
        return suits(case.uses, rule, out) == "yes"
    return bool(HIGH.search(words)) or bool(ranges_in(f"for {words}"))
