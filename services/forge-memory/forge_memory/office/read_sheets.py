"""Excel files: each sheet is a page, its rows are a table under their heading row. Values, never formulas."""

from __future__ import annotations

import io
import warnings
from collections.abc import Iterator
from datetime import date, datetime, time

import openpyxl

from .readers import Budget, Page, Read, Table, finish
from .words import from_old_font, is_old_font, looks_old, tidy

COLUMNS, CELL = 60, 500
LOOKED_THROUGH = 200_000  # rows of one sheet, empty ones too
TOP = 15  # the heading row stands among the first rows, under a title


def said(value: object) -> str:
    """A cell as a person reads it. 0.1 + 0.2 is 0.3, and a day without a time has no midnight."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, float):
        return format(value, ".15g")
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d" if value.time() == time() else "%Y-%m-%d %H:%M")
    if isinstance(value, (date, time)):
        return value.isoformat()
    return " ".join(tidy(str(value)[:CELL * 2]).split())[:CELL]


def _rows(sheet: object, old: bool, budget: Budget) -> Iterator[tuple[int, list[str]]]:
    """(row number, cells) of the rows that hold something."""
    kept = 0
    for n, row in enumerate(sheet.iter_rows(max_col=COLUMNS, values_only=not old), 1):
        if n > LOOKED_THROUGH or kept >= budget.limits.rows:
            budget.note("only the first rows of a very long sheet were kept")
            return
        if n % 500 == 0 and budget.spent():
            return
        cells = [_from_cell(cell) for cell in row] if old else [said(value) for value in row]
        if any(cells):
            kept += 1
            budget.chars += sum(map(len, cells))
            yield n, cells


def _from_cell(cell: object) -> str:
    text = said(cell.value)
    font = getattr(cell, "font", None)
    return from_old_font(text) if isinstance(cell.value, str) and text and font is not None and is_old_font(font.name) else text


def _heading(rows: list[tuple[int, list[str]]]) -> int:
    """Which of the first rows names the columns: the first that is nearly as wide as the table and mostly words. -1: none does."""
    top = rows[:TOP]
    wide = max(sum(map(bool, cells)) for _, cells in rows[: TOP * 4])
    for n, (_, cells) in enumerate(top):
        filled = [cell for cell in cells if cell]
        worded = sum(any(c.isalpha() for c in cell) for cell in filled)
        if len(filled) >= max(2, 0.6 * wide) and worded >= 0.6 * len(filled):
            return n
    return -1


def _narrow(rows: list[tuple[int, list[str]]]) -> list[tuple[int, list[str]]]:
    """Without columns that are empty in every row."""
    wide = max(len(cells) for _, cells in rows)
    full = [(n, [*cells, *[""] * (wide - len(cells))]) for n, cells in rows]
    used = [c for c in range(wide) if any(cells[c] for _, cells in full)]
    return [(n, [cells[c] for c in used]) for n, cells in full]


def read_sheets(data: bytes, budget: Budget) -> Read:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # the library warns with names of the file's parts
        book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True, keep_links=False)
    old = any(is_old_font(font.name) for font in getattr(book, "_fonts", []))
    pages, tables = [], []
    try:
        shown = [sheet for sheet in book.worksheets if sheet.sheet_state == "visible"]
        if len(shown) < len(book.worksheets):
            budget.note("hidden sheets were left out")
        for n, sheet in enumerate(shown, 1):
            if budget.spent():
                pages.append(Page(n, "skipped", "", tidy(sheet.title)))
                continue
            sheet.reset_dimensions()  # what a sheet says about its own size is often wrong
            rows = list(_rows(sheet, old, budget))
            pages.append(Page(n, "typed" if rows else "empty", "", tidy(sheet.title)))
            if rows:
                tables.append(_table(n, tidy(sheet.title), _narrow(rows)))
    finally:
        book.close()
    return finish(pages or [Page(1, "empty")], tables, budget)


def _table(n: int, name: str, rows: list[tuple[int, list[str]]]) -> Table:
    at = _heading(rows)
    above = " ".join(cell for _, cells in rows[: max(at, 0)] for cell in cells if cell)
    title = " - ".join(part for part in (name, above[:200]) if part)
    header = rows[at][1] if at >= 0 else []
    body = rows[at + 1:]
    if not body:  # a heading with nothing under it is itself what the sheet says
        header, body = [], rows
    if looks_old(" ".join(cell for _, cells in body[:200] for cell in cells)):
        header, body = [from_old_font(cell) for cell in header], [(r, [from_old_font(cell) for cell in cells]) for r, cells in body]
    return Table(n, 0, title, tuple(header), tuple(tuple(cells) for _, cells in body), tuple(r for r, _ in body))
