"""What is a heading, what is a row and what is neither, whatever the reader called it."""

from __future__ import annotations

import re
from collections.abc import Collection, Sequence
from dataclasses import replace

from ..filled import only_labels
from .seen import Seen
from .title import CAPTION
from .words import parts

MOST_HEADS = 5
LETTERS = re.compile(r"[^\W\d_]{2}|[^\W\d_]\d")
VALUE = re.compile(r"^\W*\d[\d.,]*\s*(?:%|m\.?|mt?rs?\.?|met(?:er|re)s?|sq\.? ?m\S*(?: ?m\S*)?|ft\.?|cm\.?|मी\S*|वर्ग ?मी\S*)?\W*$", re.I)
YEAR = re.compile(r"^(?:19|20)\d\d(?: ?- ?\d\d(?:\d\d)?)?$")
UNIT = re.compile(r"^\W*(?:in )?(?:rs\.?|₹|%|m|mt?rs?|met(?:er|re)s?|sq\.? ?m\S*(?: ?m\S*)?|nos?\.?)\W*$", re.I)
SERIAL = re.compile(r"^\W*(?:s(?:e?r|l)?|serial|क्र(?:म(?:ांक)?)?|अनु ?क्र(?:मांक)?)\W*(?:n ?o\b|number|सं|$|\W*$)", re.I)
SUM = re.compile(r"^(\W*\w{1,2}\W*?)\s*=\s*[\d\w()+*/x×÷ -]+$")  # "(5) = (2)+(3)"
OWN_NUMBER = re.compile(r"^(.*\S)\s*\((\d{1,2})\)$", re.S)
SECTION = re.compile(r"^\W*(?:[a-z]|\d{1,2}|[ivx]+)\W*[.)]", re.I)
LISTED = re.compile(r"^\W*(\d{1,2})\s*([.)])\s*[^\W\d]")
IN_FIGURES = 0.6  # share of the later cells below a wide heading that are values
DEEP = "the headings may go on below"
CUT = "the first line may be the rest of a cut row"
NAMELESS = "the last column has values and no heading"
LONG = 4  # columns; fewer numbers in a row may be values
NOTE = re.compile(r"^\W*(?:notes?|n\.?b|foot ?notes?|explanation|टिप्पणी|नोट|स्पष्टीकरण)\b\W", re.I)


def _bare(cell: str) -> bool:
    """A figure, alone or with its unit: a value and never a heading, unless it is a year."""
    return bool(VALUE.match(cell.strip())) and not YEAR.match(cell.strip())


def _stacked(table: Seen, r: int) -> bool:
    """Row r still belongs to the headings: it stands below a wide heading that is not divided yet, or only says the units."""
    above, own, said = table.groups[r - 1], table.groups[r], [cell.strip() for cell in table.rows[r]]
    if len(set(own)) == 1 or any(_bare(cell) for cell in said):
        return False
    corner = not said[0] or own[0] in {line[0] for line in table.groups[:r]} or not any(line[0].strip() for line in table.rows[:r])
    if not corner:
        return False
    if all(not cell or UNIT.match(cell) for cell in said[1:]) and any(said[1:]):
        return True
    wide = [number for number in dict.fromkeys(above) if 1 < above.count(number) < table.width]
    return any(LETTERS.search(said[c]) for number in wide for c in range(table.width) if above[c] == number and own[c] != number)


def _numbers_columns(cells: Sequence[str], numbers: Sequence[int]) -> bool:
    """Bare letters may be the names of zones, so letters count only in brackets."""
    own = [cell.strip() for cell, _ in {number: (cell, number) for cell, number in zip(cells, numbers, strict=True)}.values()]
    own = [found[1].strip() if (found := SUM.match(cell)) else cell for cell in own]
    said = [cell for cell in own if cell]
    if len(said) < len(own) and (len(said) < 3 or not all(cell.startswith("(") for cell in said)):
        return False
    if len(own) == len(numbers) >= LONG and all(cell.strip("()").isdigit() for cell in own):  # they go on from another part of the table
        first = int(own[0].strip("()"))
        if [int(cell.strip("()")) for cell in own] == list(range(first, first + len(own))):
            return True
    return len(said) >= 2 and only_labels(said) and all(not cell.isalpha() for cell in said)


def _divides(table: Seen, r: int, above: int) -> list[int]:
    """Columns below a wide heading of row above that row r parts."""
    top, own = table.groups[above], table.groups[r]
    wide = {number for number in top if 1 < top.count(number) < table.width}
    return [c for c in range(table.width) if top[c] in wide and own.count(own[c]) < top.count(top[c])]


def _deeper(table: Seen, heads: int, gone: set[int]) -> tuple[int, str]:
    """Headings the reader took for rows: wide words below the headings, and the words that part them, when the rows below have figures there."""
    last = max((r for r in range(heads) if r not in gone), default=None)
    r, sure = heads, heads
    while last is not None and r < min(len(table.rows) - 1, MOST_HEADS + 2):
        if _numbers_columns(table.rows[r], table.groups[r]):
            gone.add(r)
            r += 1
            sure = r if sure == r - 1 else sure
            continue
        said, own = [cell.strip() for cell in table.rows[r]], table.groups[r]
        if len(set(own)) == 1 or any(_bare(cell) or cell in "-–—" and cell for cell in said):
            break
        wide = any(1 < own.count(number) < table.width for number in own) and any(1 < table.groups[last].count(n) < table.width for n in table.groups[last])
        columns = _divides(table, r, last)
        below = [line[c].strip() for line in table.rows[r + 1:] for c in columns if line[c].strip()]
        values = bool(below) and sum(_bare(cell) or cell in "-–—" for cell in below) >= IN_FIGURES * len(below)
        if not wide and not (columns and values and all(LETTERS.search(said[c]) for c in columns)):
            break
        last, r = r, r + 1
        if not wide:
            sure = r
    after = [r for r in range(sure, len(table.rows)) if r not in gone]
    top = max((r for r in range(sure) if r not in gone), default=None)
    numbered = any(top is not None and top < r <= sure for r in gone)
    open_below = top is not None and after and not numbered and any(LETTERS.search(table.rows[after[0]][c]) and not _bare(table.rows[after[0]][c]) for c in _divides(table, after[0], top))
    return sure, DEEP if open_below else ""


def cut_row(table: Seen, heads: int, gone: Collection[int] = ()) -> bool:
    """The one line above the rows is empty in most columns that are full below: it may be the rest of a row from the page before, and no heading."""
    left = [r for r in range(len(table.rows)) if r not in gone]
    if len(left) < 3 or sum(r < heads for r in left) > 1:
        return False
    first, below = table.rows[left[0]], [table.rows[r] for r in left[1:]]
    empty = sum(not first[c].strip() and all(line[c].strip() for line in below) for c in range(table.width))
    return empty > table.width / 2


def _own_numbers(table: Seen, last: int) -> tuple[str, ...] | None:
    """ "Date (2)": the headings carry the numbers of the columns."""
    found = [OWN_NUMBER.match(cell.strip()) for cell in table.rows[last]]
    if table.width < 3 or not all(found):
        return None
    numbers = [int(one[2]) for one in found]
    return tuple(one[1].strip() for one in found) if numbers == list(range(numbers[0], numbers[0] + len(numbers))) else None


def _line_over_all(table: Seen, heads: int, gone: set[int]) -> tuple[Seen, bool]:
    """A line across all headings names the table or says when it holds; it is no part of each heading. One that heads only the first section stays."""
    line = table.rows[0][0].strip()
    if heads < 2 or 0 in gone or not line or len(set(table.groups[0])) > 1 or table.width < 2:
        return table, False
    later = [table.rows[r][0].strip() for r in range(heads, len(table.rows)) if len(set(table.groups[r])) == 1]
    if SECTION.match(line) and any(SECTION.match(cell) for cell in later):
        return table, False
    if any(set(parts(line)) <= set(parts(said)) for said in (table.title, table.only_for)):
        return table, True
    if not table.title or CAPTION.match(line):
        return replace(table, title=" ".join(filter(None, (table.title, line)))), True
    return replace(table, only_for="; ".join(filter(None, (table.only_for, line)))), True


def _counts_on(table: Seen, r: int) -> bool:
    """ "1) Food" with "2) Cloth" further down in the same column: the first of several sections and no heading of the column."""
    for c, cell in enumerate(table.rows[r]):
        found = LISTED.match(cell)
        if found and any((later := LISTED.match(line[c])) and later[2] == found[2] and int(later[1]) == int(found[1]) + 1 for line in table.rows[r + 1:]):
            return True
    return False


def _right_heads(table: Seen) -> tuple[int, set[int]]:
    """How many rows are headings, and which of them are none. A first row with values is no heading. Blank headings over one line that goes
    across the whole table give way to that line."""
    heads = next((r for r in range(table.heads) if _counts_on(table, r)), table.heads)
    if heads == 1 and any(_bare(cell) for cell in table.rows[0][1:]):
        return 0, {0} if table.width > 2 and _numbers_columns(table.rows[0], table.groups[0]) else set()
    if heads and len(table.rows) > heads + 1 and not any(cell.strip() for line in table.rows[:heads] for cell in line):
        line = {cell.strip() for cell in table.rows[heads]}
        if table.width > 1 and len(line) == 1 and line != {""}:
            return heads + 1, set(range(heads))
    first = 0
    if heads == 0 and len(table.rows) > 2 and table.title and {text for cell in table.rows[0] for text in parts(cell)} <= set(parts(table.title)) and len(set(table.groups[0])) < table.width:
        first = 1  # the title again
    if heads == 0 and SERIAL.match(table.rows[first][0].strip()) and not any(_bare(cell) for cell in table.rows[first]):
        return first + 1, set(range(first))
    return heads, set(range(first))


def shaped(table: Seen) -> tuple[Seen, tuple[int, ...]]:
    """The table without rows that are none (column numbers, headings printed again, notes), and which of its old rows were kept."""
    heads, gone = _right_heads(table)
    while 0 < heads < min(len(table.rows) - 1, MOST_HEADS) and _stacked(table, heads):
        heads += 1
    table, over = _line_over_all(table, heads, gone)
    if over:
        gone.add(0)
    heads, doubt = _deeper(table, heads, gone) if heads else (heads, "")
    said = [[parts(cell) for cell in line] for line in table.rows]
    after_heading = heads > 0
    r = 0
    while r < len(table.rows):
        if heads and r >= heads and said[r:r + heads] == said[:heads]:
            gone |= set(range(r, r + heads))
            r, after_heading = r + heads, True
            continue
        numbers = _numbers_columns(table.rows[r], table.groups[r])
        if numbers and (r < heads or (after_heading and r - 1 in {heads - 1, *gone})):
            gone.add(r)
        elif r >= heads:
            after_heading = False
        r += 1
    notes = []
    for r in reversed(range(heads, len(table.rows))):
        text = {cell.strip() for cell in table.rows[r]} - {""}
        if len(text) != 1 or not NOTE.match(next(iter(text))):
            break
        gone.add(r)
        notes.insert(0, next(iter(text)))
    if cut_row(table, heads, gone):
        if table.goes_on:
            heads, doubt = 0, ""
        else:
            doubt = doubt or CUT
    named = [r for r in range(heads) if r not in gone]
    if not doubt and any(cell.strip() for r in named for cell in table.rows[r]) and not any(table.rows[r][-1].strip() for r in named) and any(
            line[-1].strip() for r, line in enumerate(table.rows) if r >= heads and r not in gone and len(set(table.groups[r])) > 1):
        doubt = NAMELESS
    last = max(named, default=None)
    if last is not None and (bare := _own_numbers(table, last)):
        table = replace(table, rows=(*table.rows[:last], bare, *table.rows[last + 1:]))
    kept = tuple(r for r in range(len(table.rows)) if r not in gone)
    if not kept:
        return table, tuple(range(len(table.rows)))
    return replace(table, rows=tuple(table.rows[r] for r in kept), group=tuple(table.groups[r] for r in kept), heads=sum(r < heads for r in kept), doubt=table.doubt or doubt,
                   notes=tuple(dict.fromkeys((*table.notes, *notes)))), kept
