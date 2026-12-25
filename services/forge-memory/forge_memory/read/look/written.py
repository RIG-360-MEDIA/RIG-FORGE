"""What a picture model writes about a page, turned into tables. It writes plain HTML tables because merged cells can be said in it exactly."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from html.parser import HTMLParser

from .seen import Rows, Seen

MOST_ROWS, MOST_COLUMNS = 400, 60
EMPTY = {"", "-", "none", "no", "nil", "n/a", "na", "not given", "not stated"}

ASK = """You copy tables from a page of an Indian building rule book. Look at the picture and write down EVERY table on it, from top to bottom.

For each table write exactly this:
<<<TABLE
CONTINUES: yes or no (yes only when the table began on an earlier page: it stands at the top of the page without its own title and headings)
TITLE: the title or the sentence directly above the table that says what it is about, copied; - when there is none
ONLY FOR: the condition under which the whole table counts (a use, a zone, a scheme, a plot size), copied from the title, the sentence above or the section heading on this page; - when there is none
UNIT: the unit of the figures when the title or a heading says it, copied; - when there is none
<table> ... </table>
NOTES: every note or explanation directly under the table that belongs to it, each on its own line, copied; - when there is none
TABLE>>>

Rules for the table:
- Plain HTML with <tr>, <th> for heading cells and <td> for all other cells. Use rowspan and colspan exactly where the page has merged cells. Every printed row is one <tr>.
- Copy letter by letter in the language and script of the page. Do not translate, correct, round, calculate or leave out anything. Keep decimal points, minus signs, signs like < > %, and units inside cells.
- Several lines in one cell stay in this one cell. Figures of different rows never go into one cell, even when no line is drawn between the rows.
- An empty cell stays empty. A figure or word that you cannot read for certain is written as [?]. Never guess.
- Lists of paragraphs, forms to fill in, and page headers are not tables.
When the page has no table write only: NO TABLE
Write nothing else."""


@dataclass
class _Cell:
    head: bool
    down: int
    across: int
    words: list[str] = field(default_factory=list)


class _Rows(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: list[list[_Cell]] = []
        self.cell: _Cell | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "tr":
            self.rows.append([])
            self.cell = None
        elif tag in ("td", "th"):
            if not self.rows:
                self.rows.append([])
            more = dict(attrs)
            self.cell = _Cell(tag == "th", _span(more.get("rowspan"), MOST_ROWS), _span(more.get("colspan"), MOST_COLUMNS))
            self.rows[-1].append(self.cell)
        elif tag == "br" and self.cell:
            self.cell.words.append(" ")

    def handle_endtag(self, tag: str) -> None:
        if tag in ("td", "th", "tr"):
            self.cell = None

    def handle_data(self, data: str) -> None:
        if self.cell:
            self.cell.words.append(data)


def _span(value: str | None, most: int) -> int:
    return min(int(value), most) if value and value.isdigit() and int(value) > 0 else 1


def _width(lines: list[list[_Cell]]) -> int:
    """How many columns the first row with cells of its own only has."""
    taken: dict[int, int] = {}
    widest = 0
    for r, line in enumerate(lines):
        widest = max(widest, sum(cell.across for cell in line) + taken.get(r, 0))
        for cell in line:
            for down in range(1, cell.down):
                taken[r + down] = taken.get(r + down, 0) + cell.across
    return widest


def _reach_down(places: dict[tuple[int, int], tuple[str, int]], r: int, missing: int, width: int) -> None:
    """A row with too few cells below merged ones that end just above it: the reader counted one row too few, and they reach this row too."""
    ended = [c for c in range(width) if (r, c) not in places and (r - 1, c) in places and r > 1 and places.get((r - 2, c), ("", -1))[1] == places[r - 1, c][1]]
    if 0 < missing <= len(ended):
        for c in ended[:missing]:
            places[r, c] = places[r - 1, c]


def _heading(line: list[_Cell]) -> bool:
    """The reader marks headings, but often not the cell in the corner. A mark on the first cell alone is the name of a row."""
    said = [cell for cell in line if "".join(cell.words).strip()]
    marked = [cell for cell in said if cell.head]
    return all(cell.head for cell in line) or (any(cell.head for cell in line[1:]) and 2 * len(marked) >= len(said))


def rows_of(html: str) -> tuple[Rows, int, tuple[tuple[int, ...], ...]]:
    """Every row as wide as the table, merged cells written into each place they cover; how many rows at the top are headings; which places are one cell."""
    parser = _Rows()
    parser.feed(re.sub(r"<(?![/a-zA-Z!])", "&lt;", html))  # "< 100" in a cell is no tag
    places: dict[tuple[int, int], tuple[str, int]] = {}
    number = 0
    lines = [line for line in parser.rows if line]
    wide = _width(lines)
    for r, line in enumerate(lines):
        _reach_down(places, r, wide - sum(cell.across for cell in line) - sum((r, c) in places for c in range(wide)), wide)
        c = 0
        for cell in line:
            while (r, c) in places:
                c += 1
            text = " ".join("".join(cell.words).split())
            for down in range(min(cell.down, len(lines) - r)):  # a span never makes a row that was not written
                for across in range(cell.across):
                    places.setdefault((r + down, c + across), (text, number))
            c, number = c + cell.across, number + 1
    width = max((c for _, c in places), default=-1) + 1
    rows = tuple(tuple(places.get((r, c), ("", 0))[0] for c in range(width)) for r in range(len(lines)))
    group = tuple(tuple(places[r, c][1] if (r, c) in places else number + r * width + c for c in range(width)) for r in range(len(lines)))
    heads = 0
    while heads < len(lines) and _heading(lines[heads]):
        heads += 1
    return rows, heads if heads < len(lines) else int(len(lines) > 1), group


def _said(block: str, name: str) -> str:
    found = re.search(rf"^{name}:[ \t]*(.*)$", block, re.M)
    text = " ".join(found[1].split()) if found else ""
    return "" if text.lower().strip(". ") in EMPTY else text


def tables_of(answer: str, reader: str, page: int) -> list[Seen]:
    """Raises ValueError when the answer is cut off or has another shape: half a table must never look like a whole one."""
    if re.fullmatch(r"\W*NO TABLES?\W*", answer.strip(), re.I):
        return []
    blocks = re.findall(r"<<<TABLE(.*?)TABLE>>>", answer, re.S)
    if not blocks or answer.count("<<<TABLE") != len(blocks):
        raise ValueError("the answer is cut off or has another shape")
    out = []
    for block in blocks:
        html = re.search(r"<table.*?</table>", block, re.S | re.I)
        if html is None:
            raise ValueError("a table without its cells")
        rows, heads, group = rows_of(html[0])
        if not rows:
            continue
        under = block[html.end():].split("NOTES:", 1)
        notes = [" ".join(line.split()) for line in (under[1] if len(under) == 2 else "").splitlines()]
        out.append(Seen(reader, page, rows, heads, _said(block, "TITLE"), _said(block, "ONLY FOR"), _said(block, "UNIT"),
                        tuple(note for note in notes if note.lower().strip(". ") not in EMPTY), _said(block, "CONTINUES").lower().startswith("yes"), group=group))
    return out
