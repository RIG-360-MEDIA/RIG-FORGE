"""Units, ranges in table rows, and the measures a person gave. Read by code, so that no model decides which row counts."""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Mapping, Sequence
from itertools import pairwise

from ..read.letters import whole_words
from ..read.numbers import NUMBER, PLAIN

UNIT_WORDS: list[tuple[str, str]] = [  # the longer names first
    ("sqm", r"sq\.?\s*m(?:t|tr|eter|etre)?s?\b\.?|sqm\b|square\s*met(?:re|er)s?\b|m2\b|m²|वर्ग\s*मी(?:टर|0|\.)?|व\.?\s*मी\.?|varg\s*met(?:er|re)"),
    ("sqft", r"sq\.?\s*f(?:ee)?t\b\.?|sft\b|square\s*f(?:ee|oo)t\b|वर्ग\s*फ(?:ी|ु|़ी|़ु)ट"),
    ("gaj", r"gaj\b|gaz\b|sq\.?\s*y(?:ar)?ds?\b\.?|square\s*yards?\b|वर्ग\s*गज|गज"),
    ("bigha", r"bighas?\b|beeghas?\b|बीघा"), ("katha", r"k(?:atha|attha)s?\b|cott?ahs?\b|कट्ठा|कठ्ठा"), ("marla", r"marlas?\b|मरला"), ("kanal", r"kanals?\b|कनाल"),
    ("percent", r"%|per\s?cent\b|प्रतिशत"), ("hectare", r"hect(?:are|or)?s?\b\.?|ha\b\.?|ह[ेै]क्ट[ेै]?यर|ह[ेै]क्टर"), ("acre", r"acres?\b|एकड़"),
    ("mm", r"mm\b|millimet(?:re|er)s?\b"), ("cm", r"cms?\b|centimet(?:re|er)s?\b|से\.?\s*मी\.?"),
    ("month", r"months?\b|माह|महीन[ेा]|mahin[ea]\b"), ("day", r"days?\b|दिन|din\b"), ("year", r"years?\b|yrs?\b|वर्ष|साल|saal\b"),
    ("ft", r"f(?:ee|oo)?t\b\.?|'(?!\w)|’(?!\w)|फ(?:ी|ु|़ी|़ु)ट"),
    ("cum", r"cu\.?\s*m\b|cum\b|cubic\s*met(?:re|er)s?\b"), ("m", r"m\b\.?|mts?\b\.?|mtrs?\b\.?|met(?:re|er)s?\b|मी(?:टर|0|\.)?"),
]
_UNIT = [(name, re.compile(r"\s*[-)]?\s*(?:" + words + ")", re.I)) for name, words in UNIT_WORDS]
_ON = re.compile(r"\s*(?:to|and|or|by|से|[-–x×])\s*", re.I)
_MONEY = re.compile(r"(?:\brs\.?|₹|\binr|रु\.?|रुपये)\s*$", re.I)
_MONEY_IN = re.compile(r"\brs\b|₹|\binr\b|rupees|रु|\bfees?\b|\bcharges?\b|\brates?\b|शुल्क|दर\b", re.I)
_PER_AREA = re.compile(r"\s*(?:/[-–=])?\s*(?:\([^()|]{3,60}\))?\s*(?:rs\.?|rupees|rupa?ye|रुपये|रु\.?)?\s*(?:(?:for\s+)?(?:each|every)|per|/|प्रति|har)\s*(?:(sq\.?\s*m|square\s*met|वर्ग\s*मी)|sq\.?\s*f|square\s*f|वर्ग\s*फ)", re.I)
METRES = {"m": 1.0, "cm": 0.01, "mm": 0.001, "ft": 0.3048}
SQUARE = {"sqm": 1.0, "sqft": 0.09290304, "gaj": 0.83612736, "acre": 4046.8564224, "hectare": 10000.0}
SUBJECT = {"plot": re.compile(r"plot|site|of land|zame+n|jame+n|ज़मीन|जमीन|भूख|प्लॉट", re.I), "road": re.compile(r"road|street|means of access|sadak|rasta|सड़क|सड़क|मार्ग|रास्त", re.I),
           "height": re.compile(r"height|high|tall|oonch|unch|ऊँचा|ऊंचा|ऊँची|ऊंची", re.I)}
_BUILT = re.compile(r"built|floor|cover|carpet|construct|निर्मित|तल", re.I)
_AREA = re.compile(r"\barea\b|क्षेत्रफल", re.I)
COUNTRY_UNITS = ("bigha", "katha", "marla", "kanal")  # not the same size everywhere (regions.py)
COMMON = {"plot", "area", "building", "buildings", "above", "than", "more", "less", "what", "minimum", "maximum", "required", "allowed", "with", "from", "that",
          "this", "shall", "much", "many"}
_LIMIT_COLUMN = re.compile(r"max|permis|allow|अधिकतम", re.I)
_UP_TO = re.compile(r"not\s+exceeding|not\s+more\s+than|up\s?to|less\s+than|below|under|within|तक|से\s*कम|[≤<]", re.I)
_ABOVE = re.compile(r"above|exceed|more\s+than|over|beyond|greater|से\s*(?:अधिक|ऊपर|ज़्यादा|ज्यादा)|[≥>]", re.I)


_AND_ABOVE = re.compile(r"\b(?:and|or|&)\s+(?:above|over|more)|(?:not|no)\s+less\s+than|(?:और|या|एवं|व)\s+(?:उससे\s+)?(?:अधिक|ऊपर)|≥|>=", re.I)


def _value(text: str) -> float:
    """-1 for what is no single figure, as "1.2.3" or two figures with only a comma between them ("2.3,4.7")."""
    try:
        return float(re.sub(r",(?=\d{2,3}(?:\D|$))", "", text).replace(",", "."))
    except ValueError:
        return -1.0


def bare_amounts(text: str) -> set[float]:
    """Figures written like money (1,000 and more, with a comma) that stand without any unit, as in a table of fees."""
    plain = text.translate(PLAIN)
    return {value for start, end, value, unit in _measures(text) if not unit and value >= 1000 and "," in plain[start:end]}


def _measures(text: str) -> list[tuple[int, int, float, str]]:
    """Every figure: where it starts and ends, its value, and the unit that stands with it."""
    plain = text.translate(PLAIN)
    found: list[tuple[int, int, float, str]] = []
    for match in NUMBER.finditer(plain):
        rest, unit = plain[match.end():match.end() + 100], ""  # "11/- (Rupees Eleven only) per sq.ft."
        rate = _PER_AREA.match(rest)
        if rate:  # "300 per sq ft" is money, also where no Rs stands before it
            unit = "rs per sqm" if rate.group(1) else "rs per sqft"
        elif _MONEY.search(plain[max(0, match.start() - 8):match.start()]):
            unit = "rs"
        else:
            unit = next((name for name, words in _UNIT if words.match(rest)), "")
        found.append((match.start(), match.end(), _value(match.group()), unit))
    for n in range(len(found) - 2, -1, -1):  # "3 to 4 m": the first figure has the unit of the second
        start, end, value, unit = found[n]
        if not unit and _ON.fullmatch(plain[end:found[n + 1][0]]):
            found[n] = (start, end, value, found[n + 1][3])
    return found


def units_of(text: str) -> dict[str, set[str]]:
    """Figure (as plain text) to the units it stands with. A figure without a unit is left out."""
    out: dict[str, set[str]] = {}
    for _, _, value, unit in _measures(text):
        if unit:
            out.setdefault(f"{value:g}", set()).add(unit)
    return out


def parse_range(cell: str) -> tuple[float, float] | None:
    """"Above 100 and up to 200" as (100, 200). None when the cell is no range."""
    figures = _measures(cell)
    if not figures or len(figures) > 2 or len({unit for *_, unit in figures if unit}) > 1:
        return None
    values = [value for _, _, value, _ in figures]
    if len(values) == 2:
        return (values[0], values[1]) if values[0] < values[1] else None
    if _UP_TO.search(cell):
        return 0, values[0]
    return (values[0], float("inf")) if _ABOVE.search(cell) else None


def facts_of(said: str) -> dict[str, float]:
    """Plot size in square metres, road width and height in metres, as far as the person named them once and clearly."""
    text, seen = said.translate(PLAIN), {}
    for start, end, value, unit in _measures(said):
        size = value * (SQUARE.get(unit) or METRES.get(unit) or 0)
        if not size:
            continue
        before, after = text[max(0, start - 30):start], text[end:end + 36]
        near = {name: min([len(before) - m.end() for m in words.finditer(before)] + [m.start() for m in words.finditer(after)], default=99)
                for name, words in SUBJECT.items()}
        if unit in SQUARE:
            built = min([len(before) - m.end() for m in _BUILT.finditer(before)] + [m.start() for m in _BUILT.finditer(after)], default=99)
            what = "plot" if near["plot"] <= built and near["plot"] < 99 else ""
        else:
            what = min(("road", "height"), key=near.__getitem__)
            what = what if near[what] < 99 else ""
        if what:
            seen.setdefault(what, set()).add(round(size, 2))
    return {what: values.pop() for what, values in seen.items() if len(values) == 1}


_WIDE = re.compile(r"wide|width|broad|front|chau[dr]|choud|चौड", re.I)
_DEEP = re.compile(r"deep|depth|long|length|gehr|gahr|lamb|गहर|लंब|लम्ब", re.I)
_BY = re.compile(r"\D{0,12}?(?:x|×|\*|\bby\b)\s*", re.I)


def plot_from_sides(said: str) -> float | None:
    """"The plot is 10 m wide and 14 m deep" in square metres. None when the person named the size, or when it is not clear."""
    if "plot" in facts_of(said):
        return None
    plain, sizes = said.translate(PLAIN), []
    lengths = [(start, end, value * METRES[unit]) for start, end, value, unit in _measures(said) if unit in METRES]
    for (start, end, one), (then, last, two) in pairwise(lengths):
        before, between, after = plain[max(0, start - 40):start], plain[end:then], plain[last:last + 30]
        if min(one, two) < 3 or not SUBJECT["plot"].search(f"{before} {after}"):
            continue
        behind = [(_WIDE, _DEEP), (_DEEP, _WIDE)]
        named = any(a.search(between) and b.search(after[:18]) or a.search(before[-16:]) and b.search(between) for a, b in behind)
        sizes += [round(one * two, 2)] if named or _BY.fullmatch(between) else []
    return sizes[0] if len(set(sizes)) == 1 else None


def _cells(row: str) -> list[str]:
    return [cell.strip() for cell in row.strip().strip("|").split("|")]


def _columns(top: str) -> list[str]:
    """The heading of every column, over all heading lines."""
    lines = [_cells(line) for line in top.split("\n") if line.startswith("|") and not re.fullmatch(r"[|\s:-]+", line)]
    return [" ".join(line[n] for line in lines if n < len(line)) for n in range(max((len(line) for line in lines), default=0))]


_DITTO = re.compile(r"\W*(?:do|ditto|वही)\W*|[\"'”“〃]+", re.I)


def filled_rows(body: str) -> list[tuple[str, list[str]]]:
    """Every table row with its cells as they are meant: an empty cell at the start and a "-do-" stand for the cell above."""
    out: list[tuple[str, list[str]]] = []
    above: list[str] = []
    for line in body.split("\n"):
        if not line.startswith("|") or re.fullmatch(r"[|\s:-]+", line):
            above = above if line.startswith("|") else []
            continue
        own = _cells(line)
        above = [above[n] if n < len(above) and above[n] and (_DITTO.fullmatch(cell) or not any(own[:n + 1])) else cell for n, cell in enumerate(own)]
        out.append((line, above))
    return out


def meant(row: str, body: str) -> str:
    """The row as a reader understands it, with the names that stand only in a row above."""
    cells = next((cells for line, cells in filled_rows(body) if line.strip() == row.strip()), None)
    return row if cells is None or cells == _cells(row) else "| " + " | ".join(cells) + " |"


TINY = 100  # no height and no open space of a building is below 100 mm: where a heading says so, metres are meant


_ANY_UNIT = re.compile("|".join(f"(?P<{name}>{words})" for name, words in UNIT_WORDS), re.I)


def _units_named(title: str) -> list[str]:
    """The units a heading names, in their order: "Area (sq m) Width (m) Height (m)". "above 500 sq m" is a measure, not the unit of the column."""
    plain, found, at = title.translate(PLAIN), [], 0
    while at < len(plain):
        match = _ANY_UNIT.match(plain, at) if at == 0 or not re.match(r"[\w.]", plain[at - 1]) else None
        if match is None or not match[0]:
            at += 1
            continue
        if not re.search(r"\d[\s)-]*$", plain[:at]):
            found.append(str(match.lastgroup))
        at = match.end()
    return found


def column_units(row: str, top: str) -> dict[str, set[str]]:
    """The units that the column headings give to the figures of a row.
    When several columns were pressed into one cell, its figures take the units of the heading in turn; where they can not be told apart, every one of them may be meant."""
    out: dict[str, set[str]] = {}
    cells, titles = _cells(row), _columns(top)
    if len(cells) > 2 and cells[0] and not any(cells[1:]):  # the whole row was pressed into its first cell: any column may be the one of a figure
        every = {unit for title in titles for unit in _units_named(title)}
        return {f"{value:g}": {own} if own else set(every) for _, _, value, own in _measures(cells[0]) if own or every}
    for cell, title in zip(cells, titles, strict=False):
        rate = _PER_AREA.search(title) if _MONEY_IN.search(title) else None
        if rate:  # "rate in Rs. per sq. m" is money, not an area
            for _, _, value, own in _measures(cell):
                if not own:
                    out.setdefault(f"{value:g}", set()).update({"rs", "rs per sqm" if rate.group(1) else "rs per sqft"})
            continue
        named, figures = _units_named(title), _measures(cell)
        in_turn = len(set(named)) > 1 and len(figures) > 1 and len(figures) % len(named) == 0
        for n, (_, _, value, own) in enumerate(figures):
            units = {named[n % len(named)]} if in_turn else set(named)
            if not own and units:
                out.setdefault(f"{value:g}", set()).update(units | ({"m"} if units == {"mm"} and value < TINY else set()))
            elif own == "m" and _AREA.search(title):  # papers often print "5.0m" under "floor area" and mean square metres
                out.setdefault(f"{value:g}", set()).add("sqm")
    return out


def titles_of(figure: str, row: str, top: str) -> list[str]:
    """The headings of the columns in which this figure stands in the row."""
    return [title for cell, title in zip(_cells(row), _columns(top), strict=False) if figure in {f"{value:g}" for _, _, value, _ in _measures(cell)}]


def chosen_by(figure_titles: Sequence[str], row: str, top: str) -> list[str]:
    """The headings that belong to a figure: its own column's, and those of the columns by which the row is chosen ("Height of the building including TDR floor")."""
    return [*figure_titles, *(title for cell, title in zip(_cells(row)[:4], _columns(top), strict=False) if parse_range(cell) and title not in figure_titles)]


def _row_facts(row: str, top: str, facts: Mapping[str, float]) -> list[bool]:
    """For every range in the row that speaks of something the person told us: does it hold?"""
    out = []
    for cell, title in zip(_cells(row)[:4], _columns(top), strict=False):
        held = parse_range(cell)
        what = next((name for name, words in SUBJECT.items() if words.search(title)), "")
        if held is None or what not in facts or (_LIMIT_COLUMN.search(title)) or (what == "plot" and re.search(r"width|depth|frontage|चौड़ाई", title, re.I)):
            continue
        if {unit for *_, unit in _measures(f"{cell} 1 {title}") if unit} & set(COUNTRY_UNITS) or set(_units_named(title)) & set(COUNTRY_UNITS) and what == "plot":
            continue  # "2.5 katha" can not be held against square metres
        units = {unit for *_, unit in _measures(cell) if unit} or set().union(*column_units(row, top).values()) & (set(SQUARE) if what == "plot" else set(METRES))
        factor = (SQUARE if what == "plot" else METRES).get(next(iter(units), ""), 1.0) if len(units) < 2 else 1.0
        over = 0.01 if held[0] and _ABOVE.search(cell) and not _AND_ABOVE.search(cell) else -0.01  # "above 150 to 225" is not for a plot of 150
        out.append(held[0] * factor + over <= facts[what] <= held[1] * factor + 0.01)
    return out


def misfit(row: str, top: str, facts: Mapping[str, float]) -> bool:
    """Is this row clearly for another plot, road or height than the person's?"""
    return row.strip().startswith("|") and not all(_row_facts(row, top, facts))


def table_top(body: str) -> str:
    lines, top = [line for line in body.split("\n") if line.startswith("|")], []
    for line in lines:
        if re.fullmatch(r"[|\s:-]+", line):
            break
        top.append(line)
    return "\n".join(top)


def shorten_table(body: str, room: int, facts: Mapping[str, float], about: str = "") -> str:
    """A long table keeps its headings, the rows that speak of the thing asked for, and those that fit the person's measures; what is left out is said."""
    if len(body) <= room:
        return body
    lines = body.split("\n")
    ruler = next((n for n, line in enumerate(lines) if re.fullmatch(r"[|\s:-]+", line) and "|" in line), None)
    if ruler is None:
        return body[:room]
    head, rows, top = lines[:ruler + 1], lines[ruler + 1:], table_top(body)
    shared = _speaks_of(about, rows)
    fitting = {n for n, row in enumerate(rows) if any(_row_facts(row, top, facts)) and not misfit(row, top, facts)}
    fits = sorted((n for n in range(len(rows)) if shared[n] or n in fitting), key=lambda n: (-shared[n] - 2 * (n in fitting), n))
    kept: set[int] = set()
    left = room - sum(len(line) + 1 for line in head)
    for n in _in_turn(fits, len(rows)):
        if len(rows[n]) + 1 > left:
            break
        left -= len(rows[n]) + 1
        kept.add(n)
    out = len(rows) - len(kept)
    return "\n".join([*head, *(rows[n] for n in sorted(kept)), *([f"({out} rows are left out here)"] if out else [])])


def _speaks_of(about: str, rows: Sequence[str]) -> list[float]:
    """How much each row speaks of the thing asked for. A word that stands in nearly every row says nothing, a label at the start says most."""
    asked, words = _words(about), [_words(row) for row in rows]
    often = Counter(word for row in words for word in row & asked)
    labels = [_words(" ".join(cell for cell in _cells(row)[:3] if len(cell) <= 60)) for row in rows]
    return [round(sum(min(1.5, math.log(len(rows) / often[word])) * (5 if word in label else 1) for word in row & asked), 3) for row, label in zip(words, labels, strict=True)]


def _words(text: str) -> set[str]:
    text = re.sub(r"\bset[\s-]+backs?\b", "setback", text.lower())
    return {word for word in whole_words(text, 4) if word not in COMMON}


def weight(text: str) -> int:
    """Letters as our model counts them: Hindi letters take about twice the room."""
    return len(text) + sum("\u0900" <= letter <= "\u097f" for letter in text)


def _in_turn(first: Sequence[int], count: int) -> list[int]:
    return [*first, *(n for n in range(count) if n not in set(first))]
