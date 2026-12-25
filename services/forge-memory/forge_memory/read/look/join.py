"""The halves of a table that runs over several pages, put together again."""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import replace

from .seen import Seen
from .title import CAPTION
from .words import parts

AGAIN = {"contd", "continued", "cont", "concld", "table"}
KNOWN = 0.6  # share of the words of a title that stood on the page before
VALUE = re.compile(r"^\W*\d[\d.,]*\W*(?:%|m|mts?|mtrs?|sq\.?\s?m\S*)?\W*$", re.I)
ONLY_THERE = "a line over the table stands only on the later page"
FULL = 0.8  # share of the rows in which a column has words
FIGURE_ALONE = re.compile(r"^\W*\d[\d.,/ ]*\W*$")
OPEN_END = re.compile(r"(?:\b(?:in|of|or|and|to|by|for|the|a|an|with|as|at|on|than|from|per|shall|be|is|are)|[,;(/&-])$", re.I)


def _said(line: Sequence[str]) -> list[list[str]]:
    return [parts(cell) for cell in line]


def own_rows(first: Seen, table: Seen) -> int:
    """How many rows at the top of a later page only repeat the headings."""
    again = [_said(line) for line in first.rows[:first.heads]]
    if again and [_said(line) for line in table.rows[:len(again)]] == again:
        return len(again)
    return 0


def _values(line: Sequence[str]) -> bool:
    """A row with values at the top of a page is no heading, even when the reader took it for one."""
    return any(VALUE.match(cell.strip()) for cell in line)


def _another(first: Seen, half: Seen, drop: int) -> bool:
    """The later page brings a title or headings of its own: another table begins there."""
    known = {text for cell in (first.title, first.only_for, first.intro, *(cell for line in first.rows[:first.heads] for cell in line)) for text in parts(cell)}
    if half.page == first.page:  # its own lines stay as rows, and nothing is lost
        known |= {text for line in half.rows for cell in line for text in parts(cell)}
    title = [text for text in parts(half.title) if text not in AGAIN]
    caption = CAPTION.match(half.title)
    if any(text not in known and text not in AGAIN for text in [*(parts(caption[0]) if caption else []), *(text for text in title if text[0].isdigit())]):
        return True
    if title and sum(text in known for text in title) < KNOWN * len(title):
        return True
    if not half.heads or drop or not first.heads:
        return False
    return any(any(cell.strip() for cell in line) and not _values(line) for line in half.rows[:half.heads])


def _keys(first: Seen, half: Seen, rows: Sequence[int]) -> tuple[set[int], set[int]]:
    """Columns in which every row has words of its own, and columns whose cells often stand for several rows.
    The first row after the page turn is left out: it is the one in question."""
    own, shared = set(), set()
    lines = [(table.rows[r], table.groups[r], table.groups[r - 1] if r > start else None) for table, start, all_ in
             ((first, first.heads, range(first.heads, len(first.rows))), (half, rows[0] if rows else 0, rows[1:])) for r in all_]
    if len(lines) < 2:
        return own, shared
    for c in range(first.width):
        if any(before is not None and before[c] == number[c] and line[c].strip() for line, number, before in lines):
            shared.add(c)
        elif sum(bool(line[c].strip()) for line, _, _ in lines) >= FULL * len(lines) and len({line[c] for line, _, _ in lines}) > 1:
            own.add(c)
    return own, shared


def _own_blanks(first: Seen, half: Seen, drop: int, c: int) -> bool:
    """Away from the page turn the table has blank cells of their own in this column."""
    return any(not line[c].strip() for line in first.rows[first.heads:]) or any(
        half.groups[r][c] != half.groups[r - 1][c] and not half.rows[r][c].strip() and any(line[c].strip() for line in half.rows[drop:r]) for r in range(drop + 1, len(half.rows)))


def _goes_on(before: str, after: str) -> bool:
    """The words after the page turn are the rest of a sentence."""
    first = next((ch for ch in after if ch.isalpha()), "")
    return bool(before.strip()) and (first.islower() and after.strip()[0].isalpha() or bool(OPEN_END.search(before.strip())))


def _turn(rows: list[list[str]], groups: list[list[int]], first: Seen, half: Seen, drop: int) -> tuple[dict[int, int], set[tuple[int, int]]]:
    """Puts the rows of a later page below those of the pages before. Returns where each of its rows went, and the cells that stay in question."""
    most = max(n for line in groups for n in line) + 1
    lines, numbers = [list(line) for line in half.rows[drop:]], [[n + most for n in line] for line in half.groups[drop:]]
    where, unsure = {drop + n: len(rows) + n for n in range(len(lines))}, set()
    if not lines or len(rows) <= first.heads:
        rows += lines
        groups += numbers
        return where, unsure
    own, shared = _keys(first, half, range(drop, len(half.rows)))
    last, top, line = rows[-1], lines[0], numbers[0]
    said = [c for c, cell in enumerate(top) if cell.strip()]
    blank = [c for c in range(first.width) if not top[c].strip() and last[c].strip()]
    rest = bool(said) and all(last[c].strip() for c in said) and len(said) < first.width
    same_row = rest and (any(c in own for c in blank) or (bool(blank) and not any(c in shared for c in blank) and all(_goes_on(last[c], top[c]) for c in said)))
    if same_row:
        for c in said:
            whole, number = f"{last[c]} {top[c]}", groups[-1][c]
            if FIGURE_ALONE.match(last[c].strip()) and FIGURE_ALONE.match(top[c].strip()):
                unsure.add((len(rows) - 1, c))  # one figure cut in two, or two figures: the page does not say
            for r, before in enumerate(groups):
                for k, n in enumerate(before):
                    if n == number:
                        rows[r][k] = whole
            for r, below in enumerate(numbers[1:], 1):  # the cell goes on below the first row of the page
                if below[c] == line[c]:
                    lines[r][c], below[c] = whole, number
        lines, numbers = lines[1:], numbers[1:]
        where = {drop: len(rows) - 1} | {drop + n + 1: len(rows) + n for n in range(len(lines))}
    start = len(rows)
    for c in range(first.width):
        run = next((n for n, cells in enumerate(lines) if cells[c].strip()), len(lines))
        if run and last[c].strip() and run <= len(lines):  # blank from the top of the page: the merged cell above goes on
            for r in range(run):
                if c in shared or same_row and numbers[r][c] == line[c]:
                    lines[r][c], numbers[r][c] = rows[-1][c], groups[-1][c]
                elif not same_row or not _own_blanks(first, half, drop, c):
                    unsure.add((start + r, c))
        elif not run and not same_row and c in shared and _goes_on(last[c], top[c]):
            whole, number, below = f"{last[c]} {top[c]}", groups[-1][c], numbers[0][c]
            for r, before in enumerate(groups):
                if before[c] == number:
                    rows[r][c] = whole
            for r, cells in enumerate(numbers):
                if cells[c] == below:
                    lines[r][c], cells[c] = whole, number
    rows += lines
    groups += numbers
    return where, unsure


def together(halves: Sequence[Seen]) -> tuple[Seen, list[dict[int, int]]] | None:
    """halves: in the order of the pages. None when they do not fit: other columns, or a later one with headings of its own.
    Also told: for each half, which of its rows became which row of the whole."""
    first, *rest = halves
    rows, groups, notes = [list(line) for line in first.rows], [list(line) for line in first.groups], list(first.notes)
    where, unsure, lost = [{r: r for r in range(len(rows))}], set(first.unsure), []
    for half in rest:
        if half.width != first.width:
            return None
        drop = own_rows(first, half)
        if _another(first, half, drop):
            return None
        kept = (first.title, first.only_for, *(cell for line in half.rows[drop:] for cell in line))
        if set(parts(half.only_for)) - {text for cell in kept for text in parts(cell)}:
            lost.append(half.only_for)
        moved, more = _turn(rows, groups, first, half, drop)
        where.append(moved)
        unsure |= more
        notes += half.notes
    return replace(first, rows=tuple(map(tuple, rows)), group=tuple(map(tuple, groups)), notes=tuple(dict.fromkeys(notes)), box=first.box if not rest else None,
                   unsure=tuple(sorted(unsure)), doubt=first.doubt or (f"{ONLY_THERE}: {lost[0]}" if lost else "")), where


def joined(halves: Sequence[Seen]) -> Seen | None:
    whole = together(halves)
    return whole[0] if whole else None


def heads_in_one(table: Seen) -> tuple[str, ...]:
    """ "Persons > Male": stacked headings from top to bottom, each said once."""
    return tuple(" > ".join(dict.fromkeys(line[c].strip() for line in table.rows[:table.heads] if line[c].strip())) for c in range(table.width))
