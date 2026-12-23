"""One paper file to blocks with page and box. Typed pages keep their own text; scans are read by a scan reader."""

from __future__ import annotations

import tempfile
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path

from forge_ingest import convert, layout, pdf, pipeline, tables, triage
from forge_ingest.layout import Block

from .numbers import inside, mark
from .scan import CellCheck, ScanPage, join, read_scans

READER, READER_VERSION = "forge-pages", "2"
WINDOW = 12  # pages given to the layout reader at once
HOW = {triage.KEEP: "text", triage.CONVERT: "font_fixed", triage.OCR: "scan_read"}


@dataclass(frozen=True)
class Page:
    n: int
    how: str  # text | font_fixed | scan_read | not_read
    text: str
    score: float | None = None


@dataclass(frozen=True)
class Paper:
    pages: tuple[Page, ...]
    blocks: tuple[Block, ...]
    problems: tuple[str, ...]


def read_pdf(file: Path, *, threads: int = 8, scan_languages: str = "hin+eng", scan_workers: int = 6) -> Paper:
    problems: list[str] = []
    doc = pdf.open_pdf(str(file))
    try:
        data = [pdf.read_page(doc, i) for i in range(len(doc))]
        fonts, routes, texts, _ = pipeline.triage_pages(data)
        scans = [i for i, route in routes.items() if route == triage.OCR]
        read = read_scans(doc, scans, scan_languages, scan_workers, problems)
        sizes = {i: (data[i].width, data[i].height) for i in read}
    finally:
        doc.close()
    typed = [i for i, route in routes.items() if route in (triage.KEEP, triage.CONVERT)]
    blocks = _typed(file, typed, data, fonts, routes, texts, threads, problems) + _scanned(file, read, sizes, scan_languages, threads, problems)
    pages = []
    for i in range(len(data)):
        if i in read:
            result = read[i]
            pages.append(Page(i + 1, "scan_read", result.text, result.score))
        elif routes[i] in (triage.KEEP, triage.CONVERT):
            pages.append(Page(i + 1, HOW[routes[i]], texts.get(i, "")))
        else:
            pages.append(Page(i + 1, "not_read" if routes[i] == triage.OCR else "text", ""))
    order = {id(block): n for n, block in enumerate(blocks)}
    blocks.sort(key=lambda block: (block.page, order[id(block)]))
    blocks, _ = tables.stitch(blocks)
    return Paper(tuple(pages), tuple(blocks), tuple(problems))


def _typed(file: Path, typed: list[int], data: list, fonts: set, routes: dict, texts: dict, threads: int, problems: list[str]) -> list[Block]:
    fixed = {i for i in typed if routes[i] == triage.CONVERT}

    def fixed_text(page_no: int, box: object, height: float, own: str) -> str:
        if page_no - 1 in fixed and box is not None:
            return convert.text_in_box(data[page_no - 1], fonts, layout._bl_box(box, height)) or own
        return own

    def cell_text(cell: object, page_no: int, height: float) -> str:
        return fixed_text(page_no, getattr(cell, "bbox", None), height, cell.text or "")

    def item_text(item: object, page_no: int, height: float) -> str:
        return fixed_text(page_no, item.prov[0].bbox if item.prov else None, height, getattr(item, "text", "") or "")

    return _laid_out(file, typed, lambda i: texts.get(i, ""), cell_text, item_text, threads, problems)


def _scanned(paper: Path, read: dict[int, ScanPage], sizes: dict[int, tuple[float, float]], languages: str, threads: int,
             problems: list[str]) -> list[Block]:
    """The layout reader sees the scans as a typed file of their own; pages and boxes are then put back to the real paper."""
    if not read:
        return []
    order = [read[i] for i in sorted(read)]
    with tempfile.TemporaryDirectory(prefix="forge-scan-") as folder:
        file = Path(folder) / "scans.pdf"
        drawn = join(order, file)
        doc = pdf.open_pdf(str(paper))
        try:
            look = CellCheck(doc, languages)

            def cell_text(cell: object, page_no: int, height: float) -> str:
                text, box = cell.text or "", getattr(cell, "bbox", None)
                return look(order[page_no - 1], _share(box, drawn[page_no - 1]), text) if box is not None and text else text

            def item_text(item: object, page_no: int, height: float) -> str:
                text = getattr(item, "text", "") or ""
                if not item.prov:
                    return text
                return mark(text, inside(order[page_no - 1].second, _share(item.prov[0].bbox, drawn[page_no - 1])))

            blocks = _laid_out(file, list(range(len(order))), lambda n: order[n].text, cell_text, item_text, threads, problems)
        finally:
            doc.close()
    back = []
    for block in blocks:
        n = block.page - 1
        i = order[n].index
        x, y = sizes[i][0] / drawn[n][0], sizes[i][1] / drawn[n][1]
        moved = replace(block, page=i + 1, bbox=_scaled(block.bbox, x, y))
        if block.table is not None:
            shift = i - n
            moved.table = replace(block.table, page_start=block.table.page_start + shift, page_end=block.table.page_end + shift,
                                  boxes=[(page + shift, _scaled(box, x, y)) for page, box in block.table.boxes])
        back.append(moved)
    return back


def _share(box: object, size: tuple[float, float]) -> tuple[float, float, float, float]:
    """A box of the layout reader as shares of the page, counted from the top left."""
    top = box.to_top_left_origin(size[1])
    return top.l / size[0], top.t / size[1], top.r / size[0], top.b / size[1]


def _scaled(box: tuple, x: float, y: float) -> tuple:
    return (box[0] * x, box[1] * y, box[2] * x, box[3] * y) if len(box) == 4 else box


def _laid_out(file: Path, wanted: list[int], plain: Callable[[int], str], cell_text: Callable | None, item_text: Callable | None,
              threads: int, problems: list[str]) -> list[Block]:
    blocks: list[Block] = []
    for run in pipeline._runs(wanted, WINDOW):
        try:
            doc = layout.convert_pdf_window(str(file), run[0] + 1, run[-1] + 1, threads)
            found = [block for block in layout.blocks_from_doc(doc, cell_text, item_text) if block.page - 1 in run]
        except Exception as problem:  # the pages keep their plain text, and the reason is kept with the reading
            problems.append(f"{file.name} pages {run[0] + 1}-{run[-1] + 1}: layout failed ({type(problem).__name__}), plain text used")
            found = []
        blocks.extend(found)
        empty = [i for i in run if not any(block.page - 1 == i for block in found)]
        for i in empty:
            blocks.extend(layout.text_blocks(plain(i), i + 1))
    return blocks
