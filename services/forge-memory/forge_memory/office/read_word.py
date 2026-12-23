"""Word files: paragraphs and tables in the order they stand in. Pages are the ones Word itself marked when the file was last saved."""

from __future__ import annotations

import io
from collections.abc import Iterator

from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.oxml import parse_xml
from docx.oxml.ns import qn
from docx.package import Package

from .readers import Budget, Page, Read, Table, Unreadable, finish
from .words import is_old_font, is_rubbish, join_runs, tidy

P, TBL, TR, TC, T, TAB, BR, R = (qn(f"w:{name}") for name in ("p", "tbl", "tr", "tc", "t", "tab", "br", "r"))
MARK = qn("w:lastRenderedPageBreak")
NOT_SHOWN = {qn("w:del"), qn("w:moveFrom"), qn("w:instrText"), "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"}
BREAK = "\f"


def _root(part: object) -> object:
    return part.element if hasattr(part, "element") else parse_xml(part.blob)


def _style_fonts(main: object) -> dict[str | None, str]:
    """Font of each style, with what it takes over from the style below it. None: where nothing is said."""
    try:
        styles = _root(main.part_related_by(RT.STYLES))
    except KeyError:
        return {}
    own, below, fonts = {}, {}, {}
    for style in styles.iter(qn("w:style")):
        name = style.get(qn("w:styleId"))
        own[name], based = _font(style.find(qn("w:rPr"))), style.find(qn("w:basedOn"))
        below[name] = based.get(qn("w:val")) if based is not None else None
        if style.get(qn("w:default")) in ("1", "true") and style.get(qn("w:type")) == "paragraph":
            below[None] = name
    base = next((font for found in styles.iter(qn("w:rPrDefault")) if (font := _font(found.find(qn("w:rPr"))))), "")
    for name in [*own, None]:
        at, seen = name, set()
        while at not in seen and not own.get(at) and below.get(at):
            seen.add(at)
            at = below[at]
        fonts[name] = own.get(at) or base
    return fonts


def _font(properties: object) -> str:
    fonts = properties.find(qn("w:rFonts")) if properties is not None else None
    return (fonts.get(qn("w:ascii")) or fonts.get(qn("w:hAnsi")) or "") if fonts is not None else ""


class _Word:
    def __init__(self, root: object, fonts: dict[str | None, str]) -> None:
        self.fonts = fonts
        # Where Word left its own page marks they count alone: beside a break typed by hand it sets a mark too.
        self.marked = next(root.iter(MARK), None) is not None

    def runs(self, node: object, font: str) -> Iterator[tuple[str, bool]]:
        for child in node:
            tag = child.tag
            if tag in NOT_SHOWN or not isinstance(tag, str):
                continue
            if tag == T:
                yield child.text or "", is_old_font(font)
            elif tag == TAB and node.tag == R:
                yield " ", False
            elif tag == MARK or (tag == BR and child.get(qn("w:type")) == "page"):
                if (tag == MARK) == self.marked:
                    yield BREAK, False
            elif tag == BR:
                yield "\n", False
            elif tag == R:
                own = child.find(qn("w:rPr"))
                style = own.find(qn("w:rStyle")) if own is not None else None
                yield from self.runs(child, _font(own) or (self.fonts.get(style.get(qn("w:val"))) if style is not None else "") or font)
            elif tag == P:
                yield "\n", False
                yield from self.runs(child, self.style_font(child))
            else:
                yield from self.runs(child, font)

    def style_font(self, paragraph: object) -> str:
        style = paragraph.find(f"{qn('w:pPr')}/{qn('w:pStyle')}")
        return self.fonts.get(style.get(qn("w:val")) if style is not None else None) or self.fonts.get(None, "")

    def text(self, node: object) -> str:
        return join_runs(self.runs(node, self.style_font(node) if node.tag == P else self.fonts.get(None, "")))

    def rows(self, table: object) -> Iterator[tuple[list[str], int]]:
        """(cells, pages turned inside the row). A cell over several columns keeps its width, so columns stay under their heading."""
        for row in table.iter(TR):
            if row.getparent() is not table and row.getparent().getparent() is not table:
                continue  # a row of a table inside a cell: its words are in that cell
            cells, turned = [], 0
            for cell in row.iter(TC):
                if next((up for up in cell.iterancestors(TR)), None) is not row:
                    continue
                span, down = cell.find(f"{qn('w:tcPr')}/{qn('w:gridSpan')}"), cell.find(f"{qn('w:tcPr')}/{qn('w:vMerge')}")
                text = self.text(cell)
                turned = max(turned, text.count(BREAK))
                goes_on = down is not None and down.get(qn("w:val")) != "restart"
                wide = min(int(span.get(qn("w:val")) or 1), 60) if span is not None else 1
                cells += ["" if goes_on else " ".join(tidy(text).split()), *[""] * (wide - 1)]
            yield cells, turned


def blocks(body: object) -> Iterator[object]:
    """Paragraphs and tables from the top, also those inside a frame of a form."""
    for child in body:
        if child.tag in (P, TBL):
            yield child
        elif child.tag in (qn("w:sdt"), qn("w:sdtContent"), qn("w:ins"), qn("w:smartTag"), qn("w:customXml")):
            yield from blocks(child)


class _Pages:
    """Collects text and tables page by page."""

    def __init__(self, budget: Budget) -> None:
        self.budget, self.n, self.lines, self.pages, self.tables = budget, 1, [], [], []

    def add(self, text: str) -> None:
        first, *more = text.split(BREAK)
        self.lines.append(first)
        for part in more:
            self.turn()
            self.lines.append(part)

    def so_far(self) -> str:
        return tidy("\n".join(self.lines))

    def turn(self) -> None:
        text = self.so_far()
        has_table = any(table.page == self.n for table in self.tables)
        self.pages.append(Page(self.n, "typed" if text or has_table else "empty", self.budget.take(text)))
        self.n, self.lines = self.n + 1, []

    def table(self, header: list[str], rows: list[list[str]]) -> None:
        text = self.so_far()
        self.lines = [text] if text else []
        self.budget.chars += sum(len(cell) for row in rows for cell in row)
        self.tables.append(Table(self.n, len(text), "", tuple(header), tuple(tuple(row) for row in rows)))


def _add_table(word: _Word, node: object, pages: _Pages) -> None:
    """The heading row is repeated on each page the table runs over. A frame of one row or one column is only a way to place text."""
    rows = list(word.rows(node))
    if len(rows) > pages.budget.limits.rows:
        pages.budget.note("only the first rows of a very long table were kept")
        rows = rows[: pages.budget.limits.rows]
    wide = max((len(cells) for cells, _ in rows), default=0)
    if len(rows) < 2 or wide < 2:
        pages.add("\n".join(cell for cells, _ in rows for cell in cells if cell))
        for _ in range(sum(turned for _, turned in rows)):
            pages.turn()
        return
    header, part = [*rows[0][0], *[""] * (wide - len(rows[0][0]))], []
    for n, (cells, turned) in enumerate(rows):
        if n and any(cells):
            part.append([*cells, *[""] * (wide - len(cells))])
        if turned:
            if part:
                pages.table(header, part)
            part = []
            for _ in range(turned):
                pages.turn()
    if part:
        pages.table(header, part)


def read_word(data: bytes, budget: Budget) -> Read:
    try:
        main = Package.open(io.BytesIO(data)).main_document_part
        root = _root(main)
    except (KeyError, ValueError, SyntaxError):  # SyntaxError: what the XML reader calls a broken file
        raise Unreadable("damaged", "the file is broken") from None
    word, pages = _Word(root, _style_fonts(main)), _Pages(budget)
    body = root.find(qn("w:body"))
    for node in blocks(body if body is not None else []):
        if budget.spent() or pages.n > budget.limits.pages:
            break
        if node.tag == P:
            pages.add(word.text(node))
        else:
            _add_table(word, node, pages)
    pages.turn()
    while len(pages.pages) > 1 and pages.pages[-1].kind == "empty":
        pages.pages.pop()
    done = [Page(page.n, "picture") if is_rubbish(page.text) else page for page in pages.pages]
    has_picture = next(root.iter("{http://schemas.openxmlformats.org/drawingml/2006/main}blip"), None) is not None
    if has_picture and all(page.kind == "empty" for page in done):
        done = [Page(1, "picture")]
    return finish(done, pages.tables, budget)
