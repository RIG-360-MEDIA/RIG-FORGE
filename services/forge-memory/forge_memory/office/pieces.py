"""A read file to pieces of about 800 to 1,500 letters. A piece never runs over the end of a page; a table repeats its heading in each piece."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass

from .listing import Entry
from .readers import Page, Read, Table

LEAST, MOST, REST = 800, 1500, 200
CELL, HEADING_LINE = 400, 500  # a wider heading is not repeated as a line: its names go in front of every value
SENTENCE = re.compile(r"(?<=[.;!?।])\s+")


@dataclass(frozen=True)
class Piece:
    kind: str  # clause | table | name
    body: str
    page: int
    sheet: str | None = None
    cells: str | None = None  # rows of the sheet, like 5:20


def heading_of(entry: Entry) -> str:
    """The file's name and its folder: words people remember."""
    folder = " / ".join(entry.folders)
    return f"{entry.name} | {folder if len(folder) <= 300 else '… ' + folder[-300:]}" if folder else entry.name


def pieces_of(entry: Entry, read: Read) -> list[Piece]:
    tables: dict[int, list[Table]] = {}
    for table in read.tables:
        tables.setdefault(table.page, []).append(table)
    found = [piece for page in read.pages for piece in _page(page, sorted(tables.get(page.n, []), key=lambda table: table.after))]
    return found or [_name_only(entry)]


def _name_only(entry: Entry) -> Piece:
    """So the file is found by its name, and nobody thinks we know what is in it."""
    return Piece("name", f"File: {entry.name}\nFolder: {' / '.join(entry.folders) or 'top'}\nOnly the name of this file is known; its content has not been read.", 1)


def _page(page: Page, tables: Sequence[Table]) -> Iterator[Piece]:
    at = 0
    for table in tables:
        yield from (Piece("clause", body, page.n, page.sheet) for body in pack(page.text[at: table.after]))
        yield from _table(table, page)
        at = max(at, table.after)
    yield from (Piece("clause", body, page.n, page.sheet) for body in pack(page.text[at:]))


def pack(text: str) -> list[str]:
    """Whole paragraphs together; only what is too long alone is cut, between lines, then sentences, then words."""
    done: list[str] = []
    now = ""
    for part, new_paragraph in _parts(text):
        if now and (len(now) + len(part) + 1 > MOST or (new_paragraph and len(now) >= LEAST)):
            done.append(now)
            now = ""
        now = f"{now}\n{part}" if now else part
    if now and done and len(now) < REST and len(done[-1]) + len(now) < MOST + REST:
        done[-1] += "\n" + now
    elif now:
        done.append(now)
    return done


def _parts(text: str) -> Iterator[tuple[str, bool]]:
    """(text, does a paragraph start here?)"""
    for paragraph in re.split(r"\n\s*\n", text):
        first = True
        for line in paragraph.split("\n"):
            for sentence in ([line] if len(line) <= LEAST else SENTENCE.split(line)):
                for part in _hard(sentence.strip()):
                    yield part, first
                    first = False


def _hard(text: str) -> Iterator[str]:
    while len(text) > MOST:
        at = text.rfind(" ", MOST // 2, MOST)
        at = at if at > 0 else MOST
        while at > 1 and unicodedata.category(text[at])[0] == "M":  # never between a letter and its sign
            at -= 1
        yield text[:at].strip()
        text = text[at:].strip()
    if text:
        yield text


def _line(cells: Iterable[str]) -> str:
    return "| " + " | ".join(cell[:CELL].replace("|", "/").replace("\n", " ") for cell in cells) + " |"


def _table(table: Table, page: Page) -> Iterator[Piece]:
    """In the same form as the tables of the rule papers: title, heading line, rule, rows."""
    wide = max((len(row) for row in (table.header, *table.rows)), default=0)
    header = [*table.header, *[""] * (wide - len(table.header))] if table.header else [f"Column {n + 1}" for n in range(wide)]
    top = f"{table.title}\n{_line(header)}\n|{'---|' * wide}"
    in_words = len(top) > HEADING_LINE + len(table.title)
    part, size, first = [], len(top), 0
    for n, row in enumerate(table.rows):
        said = _in_words(header, row) if in_words else [_line([*row, *[""] * (wide - len(row))])]
        for text in said:
            if part and size + len(text) > MOST:
                yield _table_piece(table, page, top, part, in_words, first, n - 1)
                part, size, first = [], len(top) if not in_words else len(table.title), n
            part.append(text)
            size += len(text) + 1
    if part:
        yield _table_piece(table, page, top, part, in_words, first, len(table.rows) - 1)


def _in_words(header: Sequence[str], row: Sequence[str]) -> list[str]:
    """A very wide row: "Area = 200; Rate = 40", cut where it must be."""
    return pack("; ".join(f"{name[:80]} = {cell}" if name else cell for name, cell in zip(header, row, strict=False) if cell).replace("; ", ";\n")) or []


def _table_piece(table: Table, page: Page, top: str, part: list[str], in_words: bool, first: int, last: int) -> Piece:
    cells = f"{table.numbers[first]}:{table.numbers[max(first, last)]}" if table.numbers else None
    body = "\n".join([table.title, *part] if in_words and table.title else part if in_words else [top, *part])
    return Piece("clause" if in_words else "table", body, page.n, page.sheet, cells)
