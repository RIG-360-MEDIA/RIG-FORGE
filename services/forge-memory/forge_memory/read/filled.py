"""Fill the merged cells of every table of a library from the lines on its page (see lines.py). Can be run again at any time."""

from __future__ import annotations

import argparse
import logging
import os
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, replace

from ..config import Settings
from ..db import login
from .lines import DPI, Grid, Rows, cells_of, fill, goes_on, grid_of, join, written

LABELS = (tuple("abcdefghijklmnopqrstuvwxyz"), tuple(str(n) for n in range(1, 27)), ("i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"))
WORD = re.compile(r"[^\W_]+")
log = logging.getLogger("forge.read.filled")
WAY, SPREAD = "drawn lines 1", "spread 1"
FIGURES = re.compile(r"\d[\d.,]*(?: \d[\d.,]*)+")
LONG = 160  # letters
LARGEST = 60_000  # as in the database
BETWEEN = 3  # a page number or a running title may lie between the two halves of a table


@dataclass(frozen=True)
class Part:
    """One saved piece of a table. spots: page and box, in points from the bottom left."""

    piece: int
    seq: int
    body: str
    spots: tuple[tuple[int, tuple[float, float, float, float]], ...]


@dataclass(frozen=True)
class Whole:
    """A table as the layout reader saw it, put together again from its parts."""

    parts: tuple[Part, ...]
    headings: Rows
    rows: Rows
    grids: tuple[Grid, ...]
    typed: tuple[Rows | None, ...] = ()  # per page the words of every drawn cell, straight from a typed page


def tables_of(parts: Sequence[Part]) -> list[list[Part]]:
    """Long tables are saved in several pieces with the same places on the page."""
    out: list[list[Part]] = []
    for part in sorted(parts, key=lambda one: one.seq):
        if out and out[-1][-1].spots == part.spots and out[-1][-1].seq + 1 == part.seq:
            out[-1].append(part)
        else:
            out.append([part])
    return out


def _whole(parts: Sequence[Part], grids: Sequence[Grid | None], typed: Sequence[Rows | None] = ()) -> Whole | None:
    read = [cells_of(part.body) for part in parts]
    if any(grid is None for grid in grids) or not grids or any(not rows for _, _, rows in read):
        return None
    headings = read[0][2][:read[0][1]]
    rows = [row for _, count, all_rows in read for row in all_rows[count:]]
    return Whole(tuple(parts), headings, rows, tuple(grid for grid in grids if grid), tuple(typed))


def _per_page(whole: Whole) -> list[Rows] | None:
    """The rows of each page. A heading that is printed again on the next page was dropped when the table was read."""
    sizes, rows, heads = [grid.size[0] for grid in whole.grids], [*whole.headings, *whole.rows], len(whole.headings)
    if sum(sizes) == len(rows) + (len(sizes) - 1) * heads:
        again = heads
    elif sum(sizes) == len(rows):
        again = 0
    else:
        return None
    out, at = [], 0
    for n, size in enumerate(sizes):
        own = size if n == 0 else size - again
        out.append([*(whole.headings if n and again else []), *rows[at:at + own]])
        at += own
    return out


def only_labels(cells: Sequence[str]) -> bool:
    """"(A) (B) (C)" or "1 2 3" in this very order: a row that numbers the columns, never one with figures. An empty row counts too."""
    said = [re.sub(r"\W", "", cell).lower() for cell in cells]
    return not any(said) or (len(said) > 1 and any(tuple(said) == labels[:len(said)] for labels in LABELS))


def _same_words(read: Sequence[Sequence[str]], page: Sequence[Sequence[str]]) -> bool:
    """Every figure and every word that was read stands on the page, and the page has next to nothing more. Words may be cut differently at the end of a line.
    Some old Hindi fonts keep 7.5 as "7-5" in the file, so figures are compared with their point."""
    if _figures(cell for row in read for cell in row) - _figures(cell for row in page for cell in row):
        return False
    words, there = ({word for word in _words_of(rows) if len(word) > 1 or word.isdigit()} for rows in (read, page))
    lines = "".join("".join(WORD.findall(cell)).lower() + " " for row in page for cell in row)
    missing = {word for word in words - there if any(map(str.isdigit, word)) or word not in lines}
    return bool(words) and not missing and len(there - words) <= max(2, len(there) // 20)


def _words_of(rows: Iterable[Sequence[str]]) -> set[str]:
    return {word.lower() for row in rows for cell in row for word in WORD.findall(cell)}


def _from_page(whole: Whole) -> Whole | None:
    """The table as the page itself has it, when its cells hold the very words that were read. Then the number of rows may differ: the page is right."""
    if not whole.typed or any(rows is None for rows in whole.typed):
        return None
    pages = [rows for rows in whole.typed if rows]
    if (len(pages) != len(whole.grids) or len({len(row) for rows in pages for row in rows}) != 1
            or not _same_words([*whole.headings, *whole.rows], [row for rows in pages for row in rows])):
        return None
    heads, wanted = 0, {word for word in _words_of(whole.headings) & _words_of(pages[0]) if len(word) > 1}
    while heads < len(pages[0]) and wanted - _words_of(pages[0][:heads]):
        heads += 1
    if heads > len(whole.headings) + 1 or (wanted and heads >= len(pages[0]) and len(pages) == 1):
        return None
    rows = [*pages[0][heads:], *(row for one in pages[1:] for row in (one[heads:] if heads and one[:heads] == pages[0][:heads] else one))]
    return replace(whole, headings=pages[0][:heads], rows=rows)


@dataclass
class _Last:
    """The table before, in case the next one is its rest."""

    whole: Whole
    headings: Rows
    rows: Rows
    above: str
    carried: bool
    of_last_page: int  # how many of its rows stand on its last page


def _goes_on_in(last: _Last | None, whole: Whole) -> bool:
    """Only the page break lies between the two (and perhaps a page number), the columns stand at the same places, and the second one has no beginning of its own."""
    if last is None:
        return False
    before, now = last.whole.parts[-1], whole.parts[0]
    return (0 < now.seq - before.seq <= BETWEEN and now.spots[0][0] == before.spots[-1][0] + 1 and goes_on(last.whole.grids[-1], whole.grids[0])
            and (any(whole.grids[0].open_top) or not whole.headings))


def _filled(whole: Whole) -> tuple[Whole, list[Rows]] | None:
    own = _from_page(whole)
    if own is not None:
        return own, [rows for rows in own.typed if rows]
    pages = _per_page(whole)
    filled = [fill(rows, grid) for rows, grid in zip(pages, whole.grids, strict=True)] if pages else [None]
    return None if any(rows is None for rows in filled) else (whole, [rows for rows in filled if rows is not None])


def mended(wholes: Sequence[Whole | None]) -> dict[int, str]:
    """The new words of every piece that changes. wholes: the tables of one paper in order; None where one can not be used."""
    done: dict[int, str] = {}
    last: _Last | None = None
    for given in wholes:
        got = _filled(given) if given else None
        if got is None:
            last = None
            continue
        whole, kept = got
        for n in range(1, len(kept)):
            if goes_on(whole.grids[n - 1], whole.grids[n]) and not whole.headings:
                kept[n - 1], kept[n] = join(kept[n - 1], whole.grids[n - 1], kept[n], whole.grids[n])
        heads, above = len(whole.headings), cells_of(whole.parts[0].body)[0]
        flat = [*kept[0], *(row for rows in kept[1:] for row in (rows[heads:] if heads and rows[:heads] == kept[0][:heads] else rows))]
        now = _Last(whole, flat[:heads], flat[heads:], above, False, len(kept[-1]))
        if last and _goes_on_in(last, whole):
            first, tail = len(kept[0]), min(last.of_last_page, len(last.rows))
            old, new = join(last.rows[-tail:], _tail(last.whole.grids[-1], tail), flat[:first], whole.grids[0])
            last.rows[-tail:] = old
            done |= _parts(last.whole, last.headings, last.rows, last.above, last.carried)
            now = _Last(whole, last.headings, [*new, *flat[first:]], above.strip() or last.above, True, len(kept[-1]))
        done |= _parts(now.whole, now.headings, now.rows, now.above, now.carried)
        last = now
    return done


def _tail(grid: Grid, rows: int) -> Grid:
    """The last rows of a grid, without the headings above them."""
    return grid.without(set(range(grid.size[0] - rows)))


def _figures(bodies: Iterable[str]) -> set[str]:
    whole = "\n".join(re.sub(r"\bColumn \d+\b", "", body) for body in bodies)
    return set(re.findall(r"\d+(?:\.\d+)?", re.sub(r"(?<=\d) ?\. ?(?=\d)", ".", whole)))


def _long_once(rows: Rows) -> Rows:
    """A whole paragraph in a merged cell stands once in a piece; short texts and figures stand in every row."""
    def again(r: int, c: int) -> bool:
        text = rows[r][c]
        return len(text) > LONG and ((r > 0 and rows[r - 1][c] == text) or (c > 0 and rows[r][c - 1] == text))

    return [["" if again(r, c) else text for c, text in enumerate(row)] for r, row in enumerate(rows)]


def _parts(whole: Whole, headings: Rows, rows: Rows, above: str, carried: bool) -> dict[int, str]:
    read = [cells_of(part.body) for part in whole.parts]
    sizes = [len(all_rows) - count + (count if carried and n == 0 else 0) for n, (_, count, all_rows) in enumerate(read)]
    at, seen, out = 0, 0, {}
    for part, (own_above, _, _), size in zip(whole.parts, read, sizes, strict=True):
        seen += size
        end = len(rows) if seen == sum(sizes) else round(len(rows) * seen / sum(sizes))  # the page may have more or fewer rows than were read
        if end == at:
            continue
        new = written(own_above if own_above.strip() or not carried else above, headings, _long_once(rows[at:end]))
        at = end
        if new != part.body and len(new) <= LARGEST:
            out[part.piece] = new
    lost = _figures(part.body for part in whole.parts) - _figures(out.get(part.piece, part.body) for part in whole.parts)
    return {} if lost else out  # not one figure may go missing: then the table stays as it was


def spread(body: str) -> str | None:
    """A row that has all its figures in one cell beside empty ones: "| | | 500 1000 2000 | " over three columns. When there are exactly as many
    figures as columns they are put one into each, in their order. None when the table has no such row."""
    lines, changed, inside = body.split("\n"), False, False
    for n, line in enumerate(lines):
        if not line.startswith("|"):
            continue
        cells = [cell.strip() for cell in re.split(r"(?<!\\)\|", line)[1:-1]]
        if all(re.fullmatch(r":?-{2,}:?", cell) for cell in cells):
            inside = True
            continue
        crowded = [c for c, cell in enumerate(cells) if FIGURES.fullmatch(cell)]
        if not inside or len(crowded) != 1:
            continue
        first = last = crowded[0]
        while first > 0 and not cells[first - 1]:
            first -= 1
        while last + 1 < len(cells) and not cells[last + 1]:
            last += 1
        figures = cells[crowded[0]].split()
        if first > 0 and len(figures) == last - first + 1:
            lines[n], changed = "| " + " | ".join([*cells[:first], *figures, *cells[last + 1:]]) + " |", True
    return "\n".join(lines) if changed else None


def _look(job: tuple[str, list[Part]]) -> tuple[dict[int, str], Counter[str]]:
    """One paper, in a process of its own: the PDF library is not made for two threads."""
    import pypdfium2 as pdfium

    file, parts = job
    count: Counter[str] = Counter()
    try:
        doc = pdfium.PdfDocument(file)
    except (pdfium.PdfiumError, OSError):
        return {}, Counter({"paper not opened": 1})
    pictures: dict[int, tuple[object, float]] = {}
    wholes: list[Whole | None] = []
    try:
        for table in tables_of(parts):
            grids: list[Grid | None] = []
            typed: list[Rows | None] = []
            for page, box in table[0].spots:
                if page not in pictures:
                    pictures = {page: _picture(doc, page)}  # only the last page is kept: tables come in the order of the pages
                grey, height = pictures[page]
                k = DPI / 72
                grid = grid_of(grey, (box[0] * k, (height - box[3]) * k, box[2] * k, (height - box[1]) * k))
                grid, said = _typed(doc[page - 1], grid) if grid else (None, None)
                grids.append(grid if grid and grid.group else None)
                typed.append(said)
            whole = _whole(table, grids, typed)
            usable = whole is not None and (_per_page(whole) is not None or _from_page(whole) is not None)
            count["no lines" if None in grids else "other number of rows" if not usable else "looked at"] += 1
            wholes.append(whole)
    finally:
        doc.close()
    return mended(wholes), count


def _typed(sheet: object, grid: Grid) -> tuple[Grid, Rows | None]:
    """The words of every drawn cell of a typed page, without the rows that only number the columns. A scan gives no words."""
    words, height, k = sheet.get_textpage(), sheet.get_height(), 72 / DPI
    rows, columns = grid.size
    corners: dict[int, list[int]] = {}
    for r, line in enumerate(grid.group):
        for c, number in enumerate(line):
            corners.setdefault(number, [r, c, r, c])[2:] = [r, c]
    try:
        said = {number: " ".join(words.get_text_bounded(grid.xs[c] * k + 1, height - grid.ys[r2 + 1] * k + 1, grid.xs[c2 + 1] * k - 1, height - grid.ys[r] * k - 1).replace("\x02", "-").split()).replace("|", "/")
                for number, (r, c, r2, c2) in corners.items()}
    finally:
        words.close()
    if sum(map(bool, said.values())) < rows:
        return grid, None
    labels = {r for r, line in enumerate(grid.group) if all(corners[n][0] == corners[n][2] for n in line) and only_labels([said[n] for n in dict.fromkeys(line)])}
    kept = grid.without(labels)
    return kept, [[said[number] for number in line] for line in kept.group]


def _picture(doc: object, page: int) -> tuple[object, float]:
    sheet = doc[page - 1]
    grey = sheet.render(scale=DPI / 72, grayscale=True).to_numpy()
    return (grey[:, :, 0] if grey.ndim == 3 else grey), sheet.get_height()


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database")
    parser.add_argument("--workers", type=int, default=max(1, min(6, (os.cpu_count() or 2) // 4)))
    parser.add_argument("--paper", help="only papers whose fingerprint starts with this")
    args = parser.parse_args(argv)
    settings = Settings.from_env()
    with login(settings, args.database, "worker", autocommit=True) as con:
        rows = con.execute(
            "SELECT o.place, p.id, p.seq, p.body, (SELECT json_agg(json_build_array(l.page, l.box) ORDER BY l.page, l.id) FROM piece_place l WHERE l.piece_id = p.id) "
            "FROM piece p JOIN reading r ON r.id = p.reading_id AND r.live JOIN original o ON o.hash = r.hash "
            "WHERE p.kind = 'table' AND o.media = 'pdf' AND r.hash LIKE %s ORDER BY o.hash, p.seq", ((args.paper or "") + "%",)).fetchall()
        papers: dict[str, list[Part]] = {}
        for place, piece, seq, body, spots in rows:
            if spots and all(box and len(box) == 4 for _, box in spots):
                papers.setdefault(place, []).append(Part(piece, seq, body, tuple((page, tuple(float(v) for v in box)) for page, box in spots)))
        total: Counter[str] = Counter()
        with ProcessPoolExecutor(args.workers) as pool:
            for n, (parts, (done, count)) in enumerate(zip(papers.values(), pool.map(_look, papers.items(), chunksize=1), strict=True), 1):
                total += count
                loose = {part.piece: body for part in parts if part.piece not in done and (body := spread(part.body))}
                total["figures spread"] += len(loose)
                con.execute("DELETE FROM filled_table WHERE piece_id = ANY(%s)", ([part.piece for part in parts if part.piece not in done and part.piece not in loose],))  # from an older run
                total["pieces filled"] += len(done)
                for piece, body, way in [*((*one, WAY) for one in done.items()), *((*one, SPREAD) for one in loose.items())]:
                    con.execute("INSERT INTO filled_table (piece_id, body, way) VALUES (%s, %s, %s) ON CONFLICT (piece_id) DO UPDATE SET body = excluded.body, way = excluded.way, at = now()",
                                (piece, body, way))
                if n % 100 == 0:
                    print(f"{n} of {len(papers)} papers {dict(total)}", flush=True)
    print(f"FILLED {len(papers)} papers, {len(rows)} pieces: {dict(total)}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
