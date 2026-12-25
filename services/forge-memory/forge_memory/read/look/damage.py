"""The damage check of a stored table. Every finding is said in plain words with its place; an empty list means nothing was found.
The table alone tells of crowded cells, broken figures, bad headings and impossible values. Lost rows and figures only the words of the page can tell."""

from __future__ import annotations

import re
from collections.abc import Sequence

from .decide import NO_TABLE, PICTURE_ONLY, Decision
from .join import heads_in_one
from .judge import Verdict
from .seen import Seen
from .words import parts, plain

NUM = r"\d+(?:,\d{2,3})*(?:\.\d+)?"
CROWDED = re.compile(rf"^{NUM}(?: {NUM})+$")
WHOLE = re.compile(r"^\d{1,3}(?: \d{3})+(?:\.\d+)?$")  # 1 000 printed with a gap
BROKEN = (re.compile(r"\d\.\d+ \d$"), re.compile(r"(?<![^\W\d])[oOlI]\.\d"), re.compile(r"\d\.[oO](?!\w)|\d[oO]\d"), re.compile(r"\d\.\.\d"), re.compile(r"\d \.\d|\d\. \d+$"))
SHARE = re.compile(r"cover(?:ed|age)|ground cover|open space|landscap", re.I)
YEAR = re.compile(r"^(?:19|20)\d\d(?:-\d\d(?:\d\d)?)?$")
LETTER = re.compile(r"[^\W\d_]{2}")
MOST_NAMED = 6


def _cells(table: Seen) -> list[tuple[int, int, str]]:
    """Each cell below the headings once, a merged one at its first place."""
    done: set[int] = set()
    out = []
    for r in range(table.heads, len(table.rows)):
        for c, cell in enumerate(table.rows[r]):
            if (number := table.groups[r][c]) not in done:
                done.add(number)
                out.append((r - table.heads + 1, c, cell.strip()))
    return out


def _broken(cell: str) -> str:
    said = " ".join(plain(cell).split()) if cell else ""
    if any(one.search(said) for one in BROKEN):
        return "broken figure"
    if CROWDED.match(said) and not WHOLE.match(said):
        return "several figures in one cell"
    return ""


def _headings(table: Seen) -> list[str]:
    if not table.heads:
        return ["the table has no headings"]
    out = []
    own = [[table.rows[r][c].strip() for r in range(table.heads)] for c in range(table.width)]
    body = table.rows[table.heads:]
    with_figures = [c for c in range(table.width) if any(parts(row[c]) and parts(row[c])[0][0].isdigit() for row in body)]
    bare = [c for c in with_figures if not any(own[c]) and c]
    if bare:
        out.append(f"no heading over the figures of column {', '.join(str(c + 1) for c in bare)}")
    said = [text for column in own[1:] for text in column if text]
    numbers = [text for text in said if not LETTER.search(text) and any(ch.isdigit() for ch in text) and not YEAR.match(text) and not re.match(r"^\(?\d{1,2}\)?$", text)]
    if said and len(numbers) > len(said) / 2:
        out.append("the headings are figures: a row was taken for them")
    return out


def _values(table: Seen, cells: list[tuple[int, int, str]]) -> list[str]:
    out = []
    for c in range(table.width):
        head = " ".join(table.rows[r][c] for r in range(table.heads))
        if SHARE.search(head) and "%" in head:
            out += [f"row {r}: {cell} % of the plot is not possible" for r, at, cell in cells if at == c and re.fullmatch(NUM, cell) and float(cell.replace(",", "")) > 100]
    return out


def _torn(table: Seen) -> list[str]:
    body = table.rows[table.heads:]
    if not body or not table.width:
        return []
    first = body[0]
    text = next((cell.strip() for cell in first if cell.strip()), "")
    return ["torn: the first row goes on from the page before"] if not first[0].strip() and text[:1].islower() else []


def damage(table: Seen, verdict: Verdict | None = None) -> list[str]:
    """verdict: the table against the words of its page, when they are known."""
    cells = _cells(table)
    found = [(r, c, what, cell) for r, c, cell in cells if (what := _broken(cell))]
    out = [f"{what} at row {r}, column {c + 1}: {cell[:40]}" for r, c, what, cell in found[:MOST_NAMED]]
    out += _headings(table) + _values(table, cells) + _torn(table)
    if verdict:
        if verdict.lost:
            out.append("figures of the page that are in no cell: " + ", ".join(verdict.lost[:12]))
        if verdict.text_lost:
            out.append("lines of the page that are in no cell")
        if verdict.doubts:
            out.append(f"{len(verdict.doubts)} cells with a figure that does not stand there on the page")
        if verdict.crossed:
            out.append("rows that lie in each other")
        if verdict.blank:
            out.append(f"{len(verdict.blank)} blank cells that may belong to a merged one")
    return out


def unlike(first: Seen, good: Seen) -> list[str]:
    """What the first reading has otherwise than a better one that two readers agree on."""
    body, there = first.rows[first.heads:], good.rows[good.heads:]
    if first.width != good.width:
        return [f"{first.width} columns, the page has {good.width}"]
    if len(body) != len(there):
        return [f"{len(body)} rows, the page has {len(there)}"]
    cells = [(r, c, own, other) for r, (line, right) in enumerate(zip(body, there, strict=True), 1) for c, (own, other) in enumerate(zip(line, right, strict=True), 1) if parts(own) != parts(other)]
    out = [f"row {r}, column {c}: {own[:30] or 'blank'} is {other[:30] or 'blank'}" for r, c, own, other in cells[:MOST_NAMED]]
    heads = [[parts(text) for text in heads_in_one(table)] for table in (first, good)]
    if heads[0] != heads[1]:
        out.append("other headings than the page")
    return out


def faults(first: Sequence[Seen], decision: Decision, verdict: Verdict | None = None) -> list[str]:
    """The damage of a stored table, once it was read a second time. first: the pieces in which it is stored. A mere doubt is no fault: it is said by the state."""
    if decision.state == NO_TABLE:
        return [decision.why or "running text, no table"]
    if len(first) > 1:
        return [f"torn in {len(first)} pieces"]
    if not first:
        return ["the stored text holds no table"]
    if decision.state != PICTURE_ONLY and decision.table:
        return unlike(first[0], decision.table)
    return damage(first[0], verdict) or [f"not borne out by a second reading: {decision.why}"]
