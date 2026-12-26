"""The name of a group is printed once, with its first item: "Shops: a) street floor", and below it "b) upper floor". Alone the later items have no meaning."""

from __future__ import annotations

import re
from dataclasses import replace

from .seen import Seen

ROMAN = ("i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii")
LETTERS = tuple("abcdefghijklmnopqrstuvwxyz")
MARK = re.compile(r"(?<![\w)\]])(\(?)([a-z]|[ivx]{1,4})\)(?=\s|$)", re.I)
MOST = 14  # words of a name


def _next(series: tuple[str, ...], mark: str) -> str:
    place = series.index(mark) + 1
    return series[place] if place < len(series) else ""


def _begins(text: str) -> tuple[str, str, tuple[str, ...], str] | None:
    """Name, bracket, kind of marks and last mark of a cell that names a group and has its first item."""
    first = next(iter(MARK.finditer(text)), None)
    if first is None or first[2].lower() not in ("a", "i"):
        return None
    name = text[:first.start()].strip()
    if not re.search(r"[^\W\d_]{3}", name) or len(name.split()) > MOST or name.endswith("."):
        return None
    series = LETTERS if first[2].lower() == "a" else ROMAN
    return name, first[1], series, _last(text[first.end():], first[1], series, first[2].lower())


def _last(text: str, bracket: str, series: tuple[str, ...], mark: str) -> str:
    """Several items may stand in one cell."""
    for found in MARK.finditer(text):
        if found[1] == bracket and found[2].lower() == _next(series, mark):
            mark = found[2].lower()
    return mark


def with_group_names(table: Seen) -> Seen:
    """Each later item gets the name of its group, as long as the marks go on without a gap."""
    rows, groups = [list(line) for line in table.rows], table.groups
    for c in range(table.width):
        group, before = None, None
        for r in range(table.heads, len(rows)):
            text, number = rows[r][c].strip(), groups[r][c]
            if number == before:
                rows[r][c] = rows[r - 1][c]
                continue
            before = number
            begun = _begins(text)
            if begun or group is None:
                group = begun
                continue
            name, bracket, series, mark = group
            rest = text[len(name):].strip() if text.startswith(name) else text
            found = MARK.match(rest)
            if not found or found[1] != bracket or found[2].lower() != _next(series, mark):
                group = None
                continue
            rows[r][c] = f"{name} {rest}"
            group = name, bracket, series, _last(rest[found.end():], bracket, series, found[2].lower())
    # a cell may cover several columns: every place of it says the same
    said = {groups[r][c]: rows[r][c] for r in range(len(rows)) for c in reversed(range(table.width))}
    return replace(table, rows=tuple(tuple(said[number] for number in line) for line in groups))
