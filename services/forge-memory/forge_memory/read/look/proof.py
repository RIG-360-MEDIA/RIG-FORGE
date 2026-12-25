"""Does a table stand on its page exactly as it was written down? Asked of the words of the page and their places, not of another model.

Column by column the words of the page, from top to bottom, must be the words of the cells, from top to bottom. That finds figures that
are not on the page and figures that were left out. Then the rows are laid over the page: each must end before the next one begins, else a
figure stands in the wrong row. A table that passes has every figure in the row and the column where the page has it."""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from difflib import SequenceMatcher
from statistics import median

from .columns import sides_of
from .seen import Seen
from .tidy import merged, without_empty
from .words import PART, Box, Word, figure, hull, parts, plain, within

THOUSANDS = re.compile(r"[1-9]\d{0,2}(?:\d{3})* \d{3}(?:\.\d+)?")
LOOSE_SIDE = 0.03  # share of the page a word of a wide cell may stand outside its columns
STROKES = str.maketrans("il|", "111")
LONG = 6  # words of a cell that surely has several lines
NARROW = 0.75  # of the letter height: "1 000" has a smaller gap than two figures of two columns
TOUCH = 0.55  # of the letter height: so far two rows may reach into each other (letters below the line, a crooked page)
WORDS_FOUND = 0.93  # share of the words (not figures) that must be found; figures must all be found
WORDS_LOST = 0.08
STEEPEST = 0.05
CUT = 0.12  # of the letter height, between two parts of one figure
APART = 2.0  # of the letter height
AROUND = 0.05  # share of the page: so much of a table may lie outside the frame of the layout reader
LABELS = {*"abcdefghijklmnopqrstuvwxyz", *(str(n) for n in range(1, 41)), "ii", "iii", "iv", "vi", "vii", "viii", "ix", "xi", "xii"}


@dataclass(frozen=True)
class Token:
    text: str
    box: Box

    @property
    def is_figure(self) -> bool:
        return self.text[0].isdigit()

    @property
    def height(self) -> float:
        return self.box[3] - self.box[1]

    @property
    def middle(self) -> tuple[float, float]:
        return (self.box[0] + self.box[2]) / 2, (self.box[1] + self.box[3]) / 2


@dataclass(frozen=True)
class Proof:
    """strange: figures of the table that the page does not have there. lost: figures of the page that the table does not have.
    spread: cells below the headings that are said to count for several rows; their place is proved, but not how far they reach.
    crossed: pairs of rows that lie in each other. squeezed: cells (row, column) that hold figures of several rows or columns."""

    strange: tuple[str, ...] = ()
    lost: tuple[str, ...] = ()
    crossed: tuple[tuple[int, int], ...] = ()
    squeezed: tuple[tuple[int, int], ...] = ()
    words_found: float = 0.0
    places: tuple[tuple[int, Box], ...] = ()  # number of the cell -> where it stands
    lost_words: int = 0
    words: int = 0
    spread: tuple[tuple[int, int], ...] = ()
    doubts: tuple[tuple[int, int], ...] = ()  # row and column of each cell with a figure that was not found, the first place of a merged one
    lost_at: tuple[tuple[str, Box], ...] = ()
    lost_text_at: tuple[tuple[str, Box], ...] = ()
    pressed: tuple[int, ...] = ()  # columns that hold two columns of the page

    @property
    def good(self) -> bool:
        return bool(self.places) and not (self.strange or self.lost or self.crossed or self.squeezed or self.pressed or self.text_lost) and self.words_found >= WORDS_FOUND

    @property
    def text_lost(self) -> bool:
        """Words of the page that are in no cell: a few are specks and stamps, more are a row or a line that was left out."""
        return self.lost_words > max(3, WORDS_LOST * self.words)


@dataclass(frozen=True)
class _Cell:
    number: int
    rows: tuple[int, int]
    columns: tuple[int, int]
    said: tuple[str, ...]

    @property
    def spot(self) -> tuple[int, int]:
        return self.rows[0], self.columns[0]

    @property
    def one_column(self) -> bool:
        return self.columns[0] == self.columns[1]


def tokens_of(words: Sequence[Word]) -> list[Token]:
    out: list[Token] = []
    for word in words:
        text = plain(word.text)
        if out and text in ("2", "3") and out[-1].text in ("m", "mt", "mtr", "ft", "cm", "km") and _raised(out[-1].box, word.box):
            continue
        left, top, right, bottom = word.box
        step = (right - left) / max(1, len(text))
        for m in PART.finditer(text):
            token = Token(figure(m[0]) if m[0][0] in "0123456789" else m[0].lower(), (left + step * m.start(), top, left + step * m.end(), bottom))
            if out and THOUSANDS.fullmatch(f"{out[-1].text} {token.text}") and _joined((out[-1], token)):  # "1 000" printed with a gap
                before = out.pop()
                token = Token(before.text + token.text, hull([before.box, token.box]))
            elif out and m.start() == 0 and out[-1].is_figure and token.is_figure and "." not in token.text and _level(out[-1], token) and -0.3 * token.height < token.box[0] - out[-1].box[2] < CUT * token.height:
                before = out.pop()  # the scan reader cut one figure in two
                token = Token(before.text + token.text, hull([before.box, token.box]))
            out.append(token)
    return out


def _level(a: Token, b: Token) -> bool:
    return abs(a.middle[1] - b.middle[1]) < 0.3 * a.height


def _raised(letter: Box, small: Box) -> bool:
    """The small 2 of "m2", printed as a word of its own."""
    return small[3] - small[1] < 0.8 * (letter[3] - letter[1]) + 0.002 and small[1] < letter[1] + 0.002 and 0 <= small[0] - letter[2] + 0.002 < 0.02


def _cells(table: Seen) -> list[_Cell]:
    spots: dict[int, list[tuple[int, int]]] = {}
    for r, line in enumerate(table.groups):
        for c, number in enumerate(line):
            spots.setdefault(number, []).append((r, c))
    out = []
    for number, places in spots.items():
        said = tuple(parts(table.rows[places[0][0]][places[0][1]]))
        if said:
            out.append(_Cell(number, (min(r for r, _ in places), max(r for r, _ in places)), (min(c for _, c in places), max(c for _, c in places)), said))
    return out


def _lines(tokens: Sequence[Token], slope: float = 0.0) -> list[Token]:
    """In reading order: line by line, each from left to right."""
    todo = sorted(tokens, key=lambda t: t.middle[1] - slope * t.middle[0])
    lines: list[list[Token]] = []
    for token in todo:
        at = token.middle[1] - slope * token.middle[0]
        if lines:
            last = median(t.middle[1] - slope * t.middle[0] for t in lines[-1])
            if at - last <= 0.5 * max(token.height, median(t.height for t in lines[-1])):
                lines[-1].append(token)
                continue
        lines.append([token])
    return [token for line in lines for token in sorted(line, key=lambda t: t.box[0])]


def _starts(stream: Sequence[Token]) -> dict[str, list[int]]:
    out: dict[str, list[int]] = {}
    for n, token in enumerate(stream):
        out.setdefault(token.text[0], []).append(n)
    return out


def _runs(said: Sequence[str], stream: Sequence[Token], starts: dict[str, list[int]]) -> list[list[Token]]:
    """Every place where the words of a cell stand one after the other. Words may be cut differently: "upto" and "up to"."""
    whole, out = "".join(said), []
    for first in starts.get(whole[0], ()):
        rest, at = whole, first
        while rest and at < len(stream) and rest.startswith(stream[at].text):
            rest, at = rest[len(stream[at].text):], at + 1
        if not rest:
            out.append(list(stream[first:at]))
    return out


def _sides(cells: Sequence[_Cell], page: Sequence[Token], sure: dict[int, Box], width: int) -> list[float] | None:
    """Only the part of the page between the first sure cell and the last is asked, so other text above and below does not disturb."""
    wanted = [Counter(text for one in cells if one.columns == (c, c) for text in one.said) for c in range(width)]
    if sure:
        top, bottom = min(b[1] for b in sure.values()), max(b[3] for b in sure.values())
        page = [t for t in page if top - 0.002 <= t.middle[1] <= bottom + 0.002]
    return sides_of(wanted, [(t.text, t.box[0], t.box[2]) for t in page])


def _slope(cells: Sequence[_Cell], found: dict[int, Box]) -> float:
    """How crooked the page is, from cells of one line that stand in one row."""
    rows: dict[int, list[Box]] = {}
    for one in cells:
        if one.number in found and one.rows[0] == one.rows[1]:
            rows.setdefault(one.rows[0], []).append(found[one.number])
    slopes = []
    for boxes in rows.values():
        flat = sorted(b for b in boxes if b[3] - b[1] <= 1.3 * min(x[3] - x[1] for x in boxes))
        if len(flat) > 1 and flat[-1][0] - flat[0][0] > 0.1:
            slopes.append((flat[-1][1] + flat[-1][3] - flat[0][1] - flat[0][3]) / (flat[-1][0] + flat[-1][2] - flat[0][0] - flat[0][2]))
    return max(-STEEPEST, min(STEEPEST, median(slopes))) if len(slopes) > 2 else 0.0


def _joined(tokens: Sequence[Token]) -> bool:
    """Parts of one figure stand close together on one line."""
    return all(b.box[0] - a.box[2] <= NARROW * max(a.height, b.height) and abs(a.middle[1] - b.middle[1]) < 0.5 * a.height for a, b in zip(tokens, tokens[1:], strict=False)
               if a.is_figure and b.is_figure)


def _recut(said: Sequence[tuple[int, str]], page: Sequence[Token]) -> list[list[Token]] | None:
    """Words cut differently: "upto" and "up to". Each one gets the parts that begin in it. None when the letters are not the same."""
    if not said or not page or "".join(text for _, text in said) != "".join(t.text for t in page):
        return None
    out: list[list[Token]] = []
    at, ahead = 0, 0  # letters of the page that were taken already for the next words
    for _, text in said:
        own: list[Token] = []
        while ahead < len(text):
            own.append(page[at])
            ahead += len(page[at].text)
            at += 1
        ahead -= len(text)
        if text[0].isdigit() and (not own or ahead or not (_joined(own) or THOUSANDS.fullmatch(" ".join(t.text for t in own))) or not all(t.is_figure for t in own)):
            return None
        out.append(own)
    return out


def _look(texts: Iterable[str]) -> str | None:
    """Roman numbers: a scan reader takes I for 1. Only for whole words of strokes; None when there is anything else."""
    whole = [text.translate(STROKES) for text in texts]
    return " ".join(whole) if all(set(text) == {"1"} for text in whole) else None


def _match(cells: Sequence[_Cell], page: Sequence[Token]) -> tuple[dict[int, list[Token]], list[tuple[int, str]], list[Token]]:
    """One column from top to bottom. Returns the words of each cell on the page, the ones not found, and the words of the page nobody wanted."""
    said = [(one.number, text) for one in cells for text in one.said]
    got: dict[int, list[Token]] = {}
    strange, lost = [], []
    for what, a, b, c, d in SequenceMatcher(None, [text for _, text in said], [t.text for t in page], autojunk=False).get_opcodes():
        if what == "equal":
            for (number, _), token in zip(said[a:b], page[c:d], strict=True):
                got.setdefault(number, []).append(token)
        elif (cut := _recut(said[a:b], page[c:d])) is not None:
            for (number, _), tokens in zip(said[a:b], cut, strict=True):
                got.setdefault(number, []).extend(tokens)
        elif b - a == d - c and (strokes := _look(text for _, text in said[a:b])) and strokes == _look(t.text for t in page[c:d]):
            for (number, _), token in zip(said[a:b], page[c:d], strict=True):
                got.setdefault(number, []).append(token)
        else:
            strange += said[a:b]
            lost += page[c:d]
    return got, strange, lost


def _squeezed(tokens: Sequence[Token], said: Sequence[str]) -> bool:
    """A cell of figures only that takes them from several lines, or from places far apart on one line."""
    if len(tokens) < 2 or not all(text[0].isdigit() for text in said) or len(said) < 2:
        return False
    return any(abs(a.middle[1] - b.middle[1]) > 0.8 * a.height or b.box[0] - a.box[2] > 2 * a.height for a, b in zip(tokens, tokens[1:], strict=False))


def _reaching(table: Seen, cells: Sequence[_Cell]) -> list[_Cell]:
    """A cell may reach into the empty places above and below it: readers often write a merged cell once and leave the rest empty."""
    out = []
    for one in cells:
        first, last = one.rows
        columns = range(one.columns[0], one.columns[1] + 1)
        while first > 0 and not any(table.rows[first - 1][c].strip() for c in columns):
            first -= 1
        while last + 1 < len(table.rows) and not any(table.rows[last + 1][c].strip() for c in columns):
            last += 1
        out.append(replace(one, rows=(first, last)))
    return out


def _pressed(cells: Sequence[_Cell], got: dict[int, list[Token]], heads: int) -> tuple[int, ...]:
    """Columns whose cells stand in two strips of the page with clear space between them: two columns pressed into one."""
    out = []
    for c in sorted({one.columns[0] for one in cells if one.one_column}):
        spans = sorted((min(t.box[0] for t in run), max(t.box[2] for t in run), max(t.height for t in run))
                       for one in cells if one.columns == (c, c) and one.rows[0] >= heads and (run := got.get(one.number)))
        end = spans[0][1] if spans else 0.0
        for left, right, height in spans:
            if left - end > APART * height:
                out.append(c)
                break
            end = max(end, right)
    return tuple(out)


def _crossed(cells: Sequence[_Cell], places: dict[int, Box], rows: int, slope: float, height: float) -> list[tuple[int, int]]:
    def level(box: Box) -> tuple[float, float]:
        return box[1] - slope * (box[0] + box[2]) / 2, box[3] - slope * (box[0] + box[2]) / 2

    spans: dict[int, tuple[float, float]] = {}
    for one in cells:
        if one.number in places and one.rows[0] == one.rows[1]:
            top, bottom = level(places[one.number])
            old = spans.get(one.rows[0], (top, bottom))
            spans[one.rows[0]] = (min(old[0], top), max(old[1], bottom))
    lines = [r for r in range(rows) if r in spans]
    out = [(a, b) for a, b in zip(lines, lines[1:], strict=False) if spans[b][0] < spans[a][1] - TOUCH * height]
    for one in cells:
        if one.number not in places or one.rows[0] == one.rows[1]:
            continue
        top, bottom = level(places[one.number])
        above, below = [r for r in lines if r < one.rows[0]], [r for r in lines if r > one.rows[1]]
        if above and top < spans[above[-1]][1] - TOUCH * height:
            out.append((above[-1], one.rows[0]))
        if below and bottom > spans[below[0]][0] + TOUCH * height:
            out.append((one.rows[1], below[0]))
    return out


def alike(table: Seen, sources: Sequence[Sequence[Word]]) -> Seen:
    """The table without empty columns, and what the page prints once written as one cell."""
    streams = [(stream, _starts(stream)) for words in sources for page in (tokens_of(words),) for stream in (page, _lines(page))]

    bags = [Counter(token.text for token in stream) for stream, _ in streams]

    def printed(said: tuple[str, ...]) -> int:
        counts = [n for stream, starts in streams if (n := len(_runs(said, stream, starts)))]
        most = max(counts, default=0)
        if most == 1 and len(said) >= LONG:  # two long cells side by side: their lines lie between each other, and the run is seen once by chance
            most = max(min(bag[text] // times for text, times in Counter(said).items()) for bag in bags)
        return max(most, min(1, len(counts)))

    return without_empty(merged(without_empty(table), printed))


def prove(table: Seen, words: Sequence[Word]) -> Proof:
    near = words if not table.box else within(words, _around(table.box))
    return lay(alike(table, [near]), words)


def _around(box: Box) -> Box:
    return box[0] - AROUND, box[1] - AROUND, box[2] + AROUND, box[3] + AROUND


def lay(table: Seen, words: Sequence[Word]) -> Proof:
    """table.box is where the layout reader saw the table. It may have cut a row off, so a table that fails there is laid over a wider part of the page."""
    if not table.box:
        return _lay(table, words)
    near = _lay(table, within(words, table.box, 0.006))
    if near.good:
        return near
    far = _lay(table, within(words, _around(table.box)))
    return far if far.good or (len(far.strange), len(far.lost)) < (len(near.strange), len(near.lost)) else near


def _lay(table: Seen, words: Sequence[Word]) -> Proof:
    page = tokens_of(words)
    streams = [(stream, _starts(stream)) for stream in (page, _lines(page))]
    cells = _cells(table)
    figures = [text for one in cells for text in one.said if text[0].isdigit()]
    unseen = tuple(sorted(one.spot for one in cells if any(text[0].isdigit() for text in one.said)))
    if not cells or not page:
        return Proof(strange=tuple(figures) or ("no words",), doubts=unseen)
    runs: dict[int, list[list[Token]]] = {}
    for stream, starts in streams:
        for one in cells:
            for run in _runs(one.said, stream, starts):
                if all({id(t) for t in run} != {id(t) for t in old} for old in runs.setdefault(one.number, [])):
                    runs[one.number].append(run)
    sure = {number: hull([t.box for t in found[0]]) for number, found in runs.items() if len(found) == 1}
    slope = _slope(cells, sure)
    sides = _sides(cells, page, sure, table.width)
    if sides is None:
        return Proof(strange=tuple(figures) or ("no columns",), doubts=unseen)
    return _columns(table, cells, page, runs, [0.0, *sides, 1.0], slope)


def _wide(cells: Sequence[_Cell], runs: dict[int, list[list[Token]]], sides: Sequence[float], sure_rows: dict[int, float]) -> dict[int, list[Token]]:
    """Cells over several columns are looked for first, so their words are in nobody's way."""
    out: dict[int, list[Token]] = {}
    used: set[int] = set()
    for one in (cell for cell in cells if not cell.one_column):
        left, right = sides[one.columns[0]], sides[one.columns[1] + 1]
        fits = [run for run in runs.get(one.number, []) if left - 0.01 <= (min(t.box[0] for t in run) + max(t.box[2] for t in run)) / 2 <= right + 0.01 and all(left - LOOSE_SIDE <= t.middle[0] <= right + LOOSE_SIDE for t in run) and not used & {id(t) for t in run}]
        near = sure_rows.get(one.rows[0])
        if fits:
            best = min(fits, key=lambda run: abs(run[0].middle[1] - near)) if near is not None else fits[0]
            out[one.number] = best
            used |= {id(t) for t in best}
    return out


def _blocks(wide: Sequence[_Cell], got: dict[int, list[Token]], cells: Sequence[_Cell], page: Sequence[Token], sides: Sequence[float], slope: float) -> dict[int, list[Token]]:
    """Cells over several columns with several lines, beside others of the same kind: their words stand between their own columns, line by line."""
    out: dict[int, list[Token]] = {}
    for one in wide:
        taken = {id(t) for run in (*got.values(), *out.values()) for t in run}
        inside = _lines([t for t in page if id(t) not in taken and sides[one.columns[0]] <= t.middle[0] < sides[one.columns[1] + 1]], slope)
        fits = _runs(one.said, inside, _starts(inside))
        if len(fits) == 1 and sum(other.said == one.said and other.columns == one.columns for other in cells) == 1:
            out[one.number] = fits[0]
    return out


def _columns(table: Seen, cells: Sequence[_Cell], page: Sequence[Token], runs: dict[int, list[list[Token]]], sides: Sequence[float], slope: float) -> Proof:
    sure_rows: dict[int, float] = {}
    for one in cells:
        if one.one_column and len(runs.get(one.number, [])) == 1:
            sure_rows.setdefault(one.rows[0], runs[one.number][0][0].middle[1])
    got = _wide(cells, runs, sides, sure_rows)
    got |= _blocks([one for one in cells if not one.one_column and one.number not in got and one.rows[0] >= table.heads], got, cells, page, sides, slope)
    used = {id(t) for run in got.values() for t in run}
    for one in cells:  # whole phrases that stand on the page once, in their column: also headings that run upwards
        found = runs.get(one.number, [])
        if one.one_column and len(found) == 1 and len(found[0]) > 1 and not used & {id(t) for t in found[0]}:
            if all(sides[one.columns[0]] <= t.middle[0] < sides[one.columns[0] + 1] for t in found[0]):
                got[one.number] = found[0]
                used |= {id(t) for t in found[0]}
    strange = [(one.number, text) for one in cells if not one.one_column and one.number not in got for text in one.said]
    lost: list[Token] = []
    left = [t for t in page if id(t) not in used]
    for c in range(table.width):
        own = sorted((one for one in cells if one.columns == (c, c) and one.number not in got), key=lambda one: one.rows[0])
        there = _lines([t for t in left if sides[c] <= t.middle[0] < sides[c + 1]], slope)
        found, missing, spare = _match(own, there)
        got |= found
        strange += missing
        lost += spare
    if got:  # the page has other words above and below: only what lies between the first cell and the last, or where the layout reader saw the table
        top, bottom = min(t.box[1] for run in got.values() for t in run), max(t.box[3] for run in got.values() for t in run)
        if table.box:
            top, bottom = min(top, table.box[1]), max(bottom, table.box[3])
        lost = [t for t in lost if top <= t.middle[1] <= bottom]
    lost = _pardoned(table, lost, slope)
    places = {number: hull([t.box for t in run]) for number, run in got.items() if run}
    height = median(t.height for t in page)
    where = {one.number: one.spot for one in cells}
    said = {one.number: one.said for one in cells}
    adrift = {one.spot for one in cells if one.one_column and len(one.said) >= 2 and not got.get(one.number) and runs.get(one.number)}  # its words stand on the page, but in no place that fits its column
    squeezed = [where[number] for number, run in got.items() if _squeezed(run, said[number])]
    words = sum(1 for one in cells for text in one.said if not text[0].isdigit())
    missing_words = sum(1 for _, text in strange if not text[0].isdigit())
    return Proof(tuple(text for _, text in strange if text[0].isdigit()), tuple(t.text for t in lost if t.is_figure), tuple(_crossed(_reaching(table, cells), places, len(table.rows), slope, height)),
                 tuple(sorted(squeezed)), 1 - missing_words / words if words else 1.0, tuple(places.items()), sum(not t.is_figure and len(t.text) > 1 for t in lost), words,
                 tuple(where[one.number] for one in cells if one.rows[0] < one.rows[1] and one.rows[0] >= table.heads),
                 tuple(sorted({where[number] for number, text in strange if text[0].isdigit()} | adrift)), tuple((t.text, t.box) for t in lost if t.is_figure),
                 tuple((t.text, t.box) for t in lost if not t.is_figure and len(t.text) > 1),
                 _pressed(cells, got, table.heads))


def _pardoned(table: Seen, lost: list[Token], slope: float) -> list[Token]:
    """What the title, the condition or a note says may stand inside the frame, and a line "(1) (2) (3)" that only numbers the columns may be left out."""
    around = set(parts(" ".join((table.title, table.only_for, table.unit, *table.notes))))
    lost = [t for t in lost if t.text not in around]
    lines: dict[int, list[Token]] = defaultdict(list)
    height = median(t.height for t in lost) if lost else 1.0
    for token in _lines(lost, slope):
        lines[round((token.middle[1] - slope * token.middle[0]) / max(height, 1e-6))].append(token)
    labels = {id(t) for line in lines.values() if len(line) > 1 and len(line) >= table.width - 1 and all(t.text in LABELS for t in line)
              and [t.text for t in line] == sorted({t.text for t in line}, key=lambda x: (len(x), x)) for t in line}
    return [t for t in lost if id(t) not in labels]


__all__ = ["Proof", "Token", "alike", "lay", "prove", "tokens_of"]
