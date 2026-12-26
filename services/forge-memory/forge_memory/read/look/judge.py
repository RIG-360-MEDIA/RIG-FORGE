"""One table of one reader against everything that is known about the words of its page. What can not be proved is named cell by cell."""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, replace

from .near import cells_at, outside
from .proof import AROUND, WORDS_FOUND, Proof, alike, lay
from .seen import Seen
from .words import Box, Word, parts, within

SAME_PLACE = 0.012  # share of the page
HEADING = 6  # words
LINE = 2  # words left out at one cell that make a line


@dataclass(frozen=True)
class Verdict:
    """table: as it was judged. doubts: cells (row, column) with a figure that no source has in that place, or that may hold several figures.
    lost: figures of the page that are in no cell. spread: cells said to count for several rows, which the words of a page can not prove."""

    table: Seen
    doubts: tuple[tuple[int, int], ...]
    lost: tuple[str, ...]
    crossed: tuple[tuple[int, int], ...]
    spread: tuple[tuple[int, int], ...]
    words_found: float
    text_lost: bool = False  # words of the page that are in no cell
    places: tuple[tuple[int, Box], ...] = ()  # number of the cell -> where it stands on the page
    squeezed: tuple[tuple[int, int], ...] = ()  # those of the doubts whose words are all there, but in several lines or columns
    blank: tuple[tuple[int, int], ...] = ()  # empty cells that may belong to a cell above or below
    outside: int = 0  # figures and words left out that stand beyond all rows or all columns: there may be a whole row that the reader overlooked
    beside: tuple[tuple[int, int], ...] = ()  # cells that lie where the page has a figure or a line of words the table left out
    heard: frozenset[str] = frozenset()  # all words and figures that any source has on this part of the page

    @property
    def sure(self) -> bool:
        """Every figure in its place, and every merged cell with a figure as far as the lines let it reach."""
        return self.proved and not self.spread

    @property
    def proved(self) -> bool:
        return bool(self.table.rows) and not (self.doubts or self.lost or self.crossed or self.text_lost) and self.words_found >= WORDS_FOUND


def _near(a: Box, b: Box) -> bool:
    return abs(a[0] + a[2] - b[0] - b[2]) < 2 * SAME_PLACE and abs(a[1] + a[3] - b[1] - b[3]) < 2 * SAME_PLACE


Left = tuple[tuple[str, Box], ...]


def _in_all(lefts: Sequence[Left]) -> Left:
    """What was left out counts when every source has it there; a stamp or a speck is often seen by one reader only."""
    first, *others = lefts
    return tuple((text, box) for text, box in first if all(any(text == said and _near(box, there) for said, there in other) for other in others))


def _beside(table: Seen, places: dict[int, Box], figures: Left, words: Left) -> set[tuple[int, int]]:
    """One word is a speck or a slip of a scan reader; two at the same cell are a line that is missing there."""
    near = Counter(next(iter(cells_at(table, places, [box])), None) for _, box in words)
    return cells_at(table, places, [box for _, box in figures]) | {spot for spot, times in near.items() if spot and times >= LINE}


def _headed(table: Seen, places: dict[int, Box], left_out: Left, printed: Sequence[Word]) -> Seen:
    """A blank heading in whose place the page has a word or two: the reader left them out."""
    said: dict[int, list[Word]] = {}
    for _, box in left_out:
        word = next((one for one in printed if one.box[0] - 0.001 <= (box[0] + box[2]) / 2 <= one.box[2] + 0.001 and one.box[1] <= (box[1] + box[3]) / 2 <= one.box[3]), None)
        if word is None:
            continue
        for r, c in cells_at(table, places, [box]):
            if r < table.heads and not table.rows[r][c].strip():
                some = said.setdefault(table.groups[r][c], [])
                if word not in some:
                    some.append(word)
    if not said:
        return table
    fresh = {number: " ".join(one.text for one in sorted(some, key=lambda one: (round(one.box[1], 2), one.box[0]))) for number, some in said.items() if len(some) <= HEADING}
    return replace(table, rows=tuple(tuple(fresh.get(number, cell) for cell, number in zip(line, numbers, strict=True)) for line, numbers in zip(table.rows, table.groups, strict=True)))


def _missing_in_file(table: Seen, proof: Proof) -> set[tuple[int, int]]:
    """Cells beside which the file has a figure that they do not say. Pieces that make up the figure of the cell ("1", "00" for 1.00) are no other figure."""
    at: dict[tuple[int, int], list[tuple[str, Box]]] = {}
    for text, box in proof.lost_at:
        for spot in cells_at(table, dict(proof.places), [box]):
            at.setdefault(spot, []).append((text, box))

    def digits(text: str) -> str:
        return "".join(ch for ch in text if ch.isdigit())
    out = set()
    for (r, c), pieces in at.items():
        lines: list[list[tuple[str, Box]]] = []
        for piece in sorted(pieces, key=lambda one: one[1][1]):
            if lines and piece[1][1] < (lines[-1][0][1][1] + lines[-1][0][1][3]) / 2:
                lines[-1].append(piece)
            else:
                lines.append([piece])
        for line in lines:
            said = digits("".join(text for text, _ in sorted(line, key=lambda one: one[1][0])))
            if not said or said not in digits(table.rows[r][c]):
                out.add((r, c))
    return out


def judge(table: Seen, sources: Sequence[Sequence[Word]], *, typed: bool = False) -> Verdict:
    """typed: the first source is what is typed in the file; a figure that stands there needs no second witness."""
    if table.box:
        left, top, right, bottom = table.box
        near: Sequence[Sequence[Word]] = [within(words, (left - AROUND, top - AROUND, right + AROUND, bottom + AROUND)) for words in sources]
    else:
        near = sources
    table = alike(table, [words for words in near if words])
    heard = frozenset(text for words in near for text in parts(" ".join(word.text for word in words)))
    proofs = [lay(table, words) for words in near if words] or [lay(table, [])]
    of_file = proofs[0] if typed and near and near[0] and proofs[0].words_found >= WORDS_FOUND and not proofs[0].good else None
    in_file = _missing_in_file(table, of_file) if of_file else set()
    good = next((one for one in proofs if one.good), None)
    if good:
        table = _headed(table, dict(good.places), _in_all([one.lost_text_at for one in proofs]), next((words for words in near if words), []))
        return Verdict(table, (), (), (), good.spread, good.words_found, places=good.places, beside=tuple(sorted(in_file)), heard=heard)
    if len(proofs) > 1:  # a source that has hardly any figure of the table in its place says nothing about it: a bad text layer behind a scan
        most = min(len(one.doubts) for one in proofs)
        proofs = [one for one in proofs if len(one.doubts) <= max(2 * most, 3)] or proofs
    doubts = set.intersection(*(set(one.doubts) for one in proofs)) | set.intersection(*(set(one.squeezed) for one in proofs))
    squeezed = set.intersection(*(set(one.squeezed) for one in proofs)) - set.intersection(*(set(one.doubts) for one in proofs))
    pressed = set.intersection(*(set(one.pressed) for one in proofs))
    doubts |= {(r, c) for c in pressed for r in range(table.heads, len(table.rows)) if table.rows[r][c].strip()}
    crossed = set.intersection(*(set(one.crossed) for one in proofs))
    lost, words = _in_all([one.lost_at for one in proofs]), _in_all([one.lost_text_at for one in proofs])
    table = _headed(table, dict(proofs[0].places), words, next((words for words in near if words), []))
    beside = _beside(table, dict(proofs[0].places), lost, words)
    return Verdict(table, tuple(sorted(doubts)), tuple(text for text, _ in lost), tuple(sorted(crossed)), proofs[0].spread, max(one.words_found for one in proofs),
                   all(one.text_lost for one in proofs), proofs[0].places, outside=outside(table, dict(proofs[0].places), [box for _, box in (*lost, *words)]), beside=tuple(sorted(beside | in_file)), squeezed=tuple(sorted(squeezed)), heard=heard)


def without_doubts(verdict: Verdict, mark: str = "[?]") -> Seen:
    """The table with a mark in the place of each doubt, for a reader who may only use what is sure."""
    marked = {verdict.table.groups[r][c] for r, c in verdict.doubts}
    rows = tuple(tuple(mark if number in marked else cell for cell, number in zip(line, numbers, strict=True))
                 for line, numbers in zip(verdict.table.rows, verdict.table.groups, strict=True))
    return replace(verdict.table, rows=rows)
