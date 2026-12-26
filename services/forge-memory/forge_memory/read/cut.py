"""Cut a read paper into pieces: one per numbered clause, one per table. Every piece keeps its pages and boxes."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field, replace

from forge_ingest import tables as T
from forge_ingest.layout import HEADING, TABLE, Block, Table

from .chain import Mark, contents, rules

MAX_CHARS = 1800
TABLE_ROWS, TABLE_CHARS = 40, 3500
LOST_BELOW = 0.85  # a page that kept less than this share of its words also keeps its whole text

DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
CHAPTER = re.compile(r"^\s*(chapter|part|schedule|annexure|appendix|form|अध्याय|भाग|अनुसूची|परिशिष्ट|प्रपत्र)\b[\s:.-]*\S", re.I)
NAMED = re.compile(r"^\s*(?:rule|regulation|clause|section|bye-?law|नियम|विनियम|उपविधि|धारा|खंड)\s*(?:no\.?\s*)?(\d+(?:\.\d+)*)\s*-?\s*([A-Z]{0,2})\b", re.I)
DOTTED = re.compile(r"^\s*(\d{1,3}(?:\.\d{1,3}){1,5})\.?(?:\s*-?\s*([A-Z]))?(?=[\s:.)-]|$)\s*(.*)$", re.S)
SINGLE = re.compile(r"^\s*(\d{1,3})\s*-?\s*([A-Z])?\s*[.)](?!\d)\s*(\S.*)$", re.S)
# After a number, these say that it is a measure and not a clause.
MEASURE = re.compile(
    r"^(m|mm|cm|mts?|mtrs?|met(re|er)s?|sq|sqm|ft|feet|kg|kw|kva|ha|hectares?|acres?|times|percent|per|years?|days?|litres?|lakhs?|crores?|far|"
    r"fsi|or|and|to|x|%|मीटर|मी|वर्ग|प्रतिशत|लाख|दिन|वर्ष)\b|^[%×°/]", re.I)
WORD = re.compile(r"[^\W_]{2,}")
ROW_NUMBER = re.compile(r"^\(?(\d{1,3}|[ivxl]{1,5}|[a-z])[.)]*(\s*\(?([ivxl]{1,5}|[a-z])\)\.?)?$", re.I)
COLUMN_NUMBERS = re.compile(r"^\(?[\divxa-h]{1,4}\)?\.?$", re.I)


@dataclass(frozen=True)
class Row:
    n: int  # row number in the whole table, header rows not counted
    words: str


@dataclass(frozen=True)
class Piece:
    kind: str  # clause | table | page
    body: str
    clause_key: str | None = None
    heading: str = ""
    parent: int | None = None  # place in the list
    spots: tuple[tuple[int, tuple[float, ...]], ...] = ()  # (page, box)
    rows: tuple[Row, ...] = ()
    table: Table | None = None

    @property
    def pages(self) -> list[int]:
        return sorted({page for page, _ in self.spots})


@dataclass
class _Open:
    """The clause being collected."""

    key: str | None
    title: str
    parent: int | None
    blocks: list[Block] = field(default_factory=list)


def clause_number(block: Block, starts: bool) -> tuple[str, bool] | None:
    """(key, is it certain?) of the clause that starts with this block, or nothing. starts: a bare "5." here is a rule and no point of a list."""
    text = block.text.translate(DIGITS)
    named = NAMED.match(text)
    if named:
        return _key(named.group(1), named.group(2)), True
    dotted = DOTTED.match(text)
    if dotted:
        rest = dotted.group(3).strip()
        if not rest and block.kind != HEADING:
            return None
        if MEASURE.match(rest) or (not rest and dotted.group(1).endswith(".0")):
            return None
        return _key(dotted.group(1), dotted.group(2)), True
    single = SINGLE.match(text)
    if single and not MEASURE.match(single.group(3)):
        # "5. General" starts clause 5 when it is a heading, or when it stands in the run of the rules.
        if block.kind == HEADING or starts:
            return _key(single.group(1), single.group(2)), block.kind == HEADING
    return None


def marks_of(blocks: Sequence[Block]) -> list[Mark]:
    """The numbers at the starts of the blocks, for the run of the rules through the paper."""
    out: list[Mark] = []
    for at, block in enumerate(blocks):
        text = block.text.translate(DIGITS)
        if block.kind == TABLE:
            continue
        known = len(out)
        if named := NAMED.match(text):
            out.append(Mark(at, int(named.group(1).split(".")[0]), named.group(2).lower(), "." in named.group(1), True, text[named.end():]))
        elif dotted := DOTTED.match(text):
            if clause_number(block, starts=False):
                out.append(Mark(at, int(dotted.group(1).split(".")[0]), "", True, block.kind == HEADING, dotted.group(3)))
        elif (single := SINGLE.match(text)) and not MEASURE.match(single.group(3)):
            out.append(Mark(at, int(single.group(1)), (single.group(2) or "").lower(), False, block.kind == HEADING, single.group(3)))
        if out:
            size = len(text) + (0 if len(out) > known else out[-1].size)
            out[-1] = replace(out[-1], size=size)
    return out


def _key(number: str, letter: str | None) -> str:
    return number + (f".{letter.lower()}" if letter else "")


def _short(text: str, limit: int = 90) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


class _Cutter:
    def __init__(self) -> None:
        self.pieces: list[Piece] = []
        self.chapter = ""
        self.above: list[tuple[str, str, int]] = []  # (key, title, first piece) of the clauses we are inside
        self.open = _Open(None, "", None)
        self.lead: list[Block] = []  # headings waiting for the clause they belong to

    def run(self, blocks: Iterable[Block]) -> list[Piece]:
        blocks = list(blocks)
        marks = marks_of(blocks)
        listed, rules_at = contents(marks), rules(marks)
        for at, block in enumerate(blocks):
            if block.kind == TABLE and block.table:
                self._close()
                self._table(block.table)
            elif CHAPTER.match(block.text) and (block.kind == HEADING or len(block.text) < 80):
                self._close()
                self.above, self.chapter = [], _short(block.text)
                self.open = _Open(None, "", None, [block])
            else:
                found = None if at in listed else clause_number(block, at in rules_at)
                if found:
                    self._start(found[0], block)
                else:
                    self.open.blocks.append(block)
        self._close()
        return self.pieces

    def _start(self, key: str, block: Block) -> None:
        self._close()
        while self.above and not key.startswith(self.above[-1][0] + "."):
            self.above.pop()
        parent = self.above[-1][2] if self.above else None
        self.open = _Open(key, _short(block.text), parent, [block])

    def _heading(self, own: str = "") -> str:
        return " > ".join(part for part in (self.chapter, *(title for _, title, _ in self.above), own) if part)

    def _close(self) -> None:
        now, self.open = self.open, _Open(None, "", None)
        if self.above:  # text after a table still belongs to the clause above it
            self.open = _Open(self.above[-1][0], self.above[-1][1], self.above[-1][2])
        if not now.blocks:
            return
        if now.key is None and all(CHAPTER.match(b.text) for b in now.blocks):
            return  # only a chapter title: it is in the heading of everything below it
        first = len(self.pieces)
        continued = bool(self.above) and self.above[-1][0] == now.key
        heading = self._heading("" if continued else now.title)
        for group in _groups(now.blocks):
            parent = now.parent if len(self.pieces) == first else first
            self.pieces.append(Piece("clause", "\n".join(b.text for b in group), now.key, heading, parent, _spots(group)))
        if now.key and not continued:
            self.above.append((now.key, now.title, first))
            self.open = _Open(now.key, now.title, first)

    def _table(self, table: Table) -> None:
        header, body = _header(table)
        key, parent = (self.above[-1][0], self.above[-1][2]) if self.above else (None, None)
        rows = [(n, row) for n, row in enumerate(body) if any(c.strip() for c in row)
                and not all(COLUMN_NUMBERS.match(c.strip()) for c in row if c.strip())]
        spots = tuple((page, tuple(box)) for page, box in table.boxes)
        for part in _table_parts(rows):
            said = tuple(Row(n, _row_words(table.caption, header, row)) for n, row in part)
            text = (table.caption + "\n" if table.caption else "\n") + T.markdown(table, [row for _, row in part], header)
            self.pieces.append(Piece("table", text, key, self._heading(_short(table.caption)), parent, spots, said, table))


def _header(table: Table) -> tuple[list, list]:
    if table.header_rows or len(table.rows) < 2:
        return table.header, table.body
    first = " ".join(table.rows[0])
    letters, digits = sum(c.isalpha() for c in first), sum(c.isdigit() for c in first)
    return (table.rows[:1], table.rows[1:]) if letters >= 3 and letters > 2 * digits else ([], table.rows)


def _row_words(caption: str, header: list, row: list) -> str:
    names = []
    for column in range(len(row)):
        parts = list(dict.fromkeys(line[column].strip() for line in header if column < len(line) and line[column].strip()))
        names.append(" > ".join(parts))
    cells = [f"{name} = {cell.strip()}" if name else cell.strip() for name, cell in zip(names, row, strict=True) if cell.strip()]
    return (f"{_short(caption, 100)}: " if caption else "") + "; ".join(cells)


def _table_parts(rows: Sequence[tuple[int, list]]) -> Iterable[list[tuple[int, list]]]:
    part, size = [], 0
    for n, row in rows:
        length = sum(len(c) + 3 for c in row)
        if part and (len(part) >= TABLE_ROWS or size + length > TABLE_CHARS):
            yield part
            part, size = [], 0
        part.append((n, row))
        size += length
    if part:
        yield part


def _groups(blocks: Sequence[Block]) -> Iterable[list[Block]]:
    """Whole blocks together up to the limit; a single block that is too long is split between sentences or words."""
    group, size = [], 0
    for block in (part for b in blocks for part in _split(b)):
        if group and size + len(block.text) + 1 > MAX_CHARS:
            yield group
            group, size = [], 0
        group.append(block)
        size += len(block.text) + 1
    if group:
        yield group


def _split(block: Block) -> Iterable[Block]:
    text = block.text
    while len(text) > MAX_CHARS:
        at = max(text.rfind(mark, MAX_CHARS // 2, MAX_CHARS) for mark in (". ", "; ", "। ", "\n"))
        at = at + 1 if at > 0 else text.rfind(" ", MAX_CHARS // 2, MAX_CHARS)
        at = at if at > 0 else MAX_CHARS
        yield replace(block, text=text[:at].strip())
        text = text[at:].strip()
    if text:
        yield replace(block, text=text)


def _spots(blocks: Sequence[Block]) -> tuple[tuple[int, tuple[float, ...]], ...]:
    """One box per page, drawn around all blocks of this piece on that page."""
    boxes: dict[int, tuple[float, ...]] = {}
    for block in blocks:
        box, old = tuple(block.bbox), boxes.get(block.page, ())
        if box and old:
            box = (min(box[0], old[0]), min(box[1], old[1]), max(box[2], old[2]), max(box[3], old[3]))
        boxes[block.page] = box or old
    return tuple(sorted(boxes.items()))


def cut(blocks: Iterable[Block]) -> list[Piece]:
    return _Cutter().run(blocks)


def _words(text: str) -> Counter[str]:
    return Counter(WORD.findall(text.translate(DIGITS).lower()))


def keep_lost_text(pieces: Sequence[Piece], pages: dict[int, str]) -> tuple[list[Piece], dict[int, float]]:
    """Compare every page with what was cut from it. A page that lost words is added whole, so nothing can be missed."""
    cut_words: dict[int, Counter[str]] = {}
    for piece in pieces:
        words = _words(f"{piece.heading}\n{piece.body}")
        for page in piece.pages:
            cut_words.setdefault(page, Counter()).update(words)
    done, share = list(pieces), {}
    for page, text in sorted(pages.items()):
        want = _words(text)
        total = sum(want.values())
        if total < 3:
            share[page] = 1.0
            continue
        have = cut_words.get(page, Counter())
        share[page] = round(sum(min(count, have[word]) for word, count in want.items()) / total, 3)
        if share[page] < LOST_BELOW:
            for group in _groups([Block("text", page, line.strip()) for line in text.splitlines() if line.strip()]):
                done.append(Piece("page", "\n".join(b.text for b in group), None, "", None, ((page, ()),)))
    return done, share


def cut_rows_from_body(body: str) -> list[str]:
    """The rows of a saved table piece in words again: "Plot area = 200 to 299; Front (m) = 2.5"."""
    caption, *lines = body.split("\n")
    cells = [[c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", line.strip())[1:-1]] for line in lines if line.startswith("|")]
    rule = next((n for n, row in enumerate(cells) if row and all(re.fullmatch(r":?-{2,}:?", c) for c in row)), None)
    if rule is None:
        return []
    header, rows = cells[:rule] if any(any(row) for row in cells[:rule]) else [], cells[rule + 1:]
    if len(header) == 1 and rows and is_a_row(header[0], rows[0]):
        header, rows = [], [*header, *rows]
    return [words for row in rows if (words := _row_words(caption, header, row))]


def is_a_row(titles: Sequence[str], below: Sequence[str]) -> bool:
    """The line in the place of the titles is a row of the table: it has a number of its own, as the row below has ("1.(i)", "(ii)").
    The titles stand on the page before then, and "90 sq m = 225 sq m" would be said of the wrong plot. A line that only numbers the
    columns ("(1) | (2) | (3)") is not a row."""
    one, two = titles[0].strip() if titles else "", below[0].strip() if below else ""
    if one == two or not (ROW_NUMBER.match(one) and ROW_NUMBER.match(two)) or not re.search(r"[\d(]", one):
        return False
    return not all(COLUMN_NUMBERS.match(c.strip().split(" ")[0]) for c in titles if c.strip())
