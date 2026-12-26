"""One paper file to blocks with page and box. Typed pages keep their own text; scans are read by a scan reader."""

from __future__ import annotations

import os
import re
import tempfile
import time
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path

from forge_ingest import convert, layout, pdf, pipeline, tables, triage
from forge_ingest.layout import Block

from . import scrambled
from .numbers import inside, mark
from .scan import CellCheck, ScanPage, join, read_scans

READER, READER_VERSION = "forge-pages", "5"
WINDOW = 12  # pages given to the layout reader at once
PAUSE = 20.0  # seconds before a window is tried again on a card that had no room
HEADING_ONLY = 700  # typed letters; with a large picture on the page, fewer than this are only its heading or footer
PICTURE = 0.25  # share of the page a picture must cover to hold the text itself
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


def _letters(text: str) -> int:
    return len(re.sub(r"\W", "", text or ""))


def photographed(page: pdf.PageData) -> bool:
    """A typed heading or footer around a photographed text: a common shape in official papers."""
    return page.image_coverage >= PICTURE and _letters(page.text) < HEADING_ONLY


def read_pdf(file: Path, *, threads: int = 8, scan_languages: str = "hin+eng", scan_workers: int = 6) -> Paper:
    if triage.DICTIONARY != "wordfreq":
        raise RuntimeError("the word list (wordfreq) is not installed: without it good typed pages look like rubbish and are read from their picture")
    problems: list[str] = []
    doc = pdf.open_pdf(str(file))
    try:
        data = [pdf.read_page(doc, i) for i in range(len(doc))]
        fonts, routes, texts, _ = pipeline.triage_pages(data)
        routes = {i: triage.OCR if route == triage.EMPTY and pdf.has_ink(doc, i) else route for i, route in routes.items()}
        scans = [i for i, route in routes.items() if route == triage.OCR]
        around = [i for i, route in routes.items() if route in (triage.KEEP, triage.CONVERT) and photographed(data[i])]
        read = read_scans(doc, sorted([*scans, *around]), scan_languages, scan_workers, problems)
        for i in around:  # the typed words stay when the picture says no more than they do: a photo, a stamp, a background
            if i in read and _letters(read[i].text) < 1.3 * _letters(data[i].text):
                del read[i]
        loose = scrambled.pages_of({i: data[i].text for i, route in routes.items() if route == triage.KEEP and i not in read})
        seen = read_scans(doc, sorted(loose), scan_languages, scan_workers, [])
        clean = {i: page for i, page in seen.items() if not page.turned and scrambled.better(page.text, data[i].text)}
        texts |= {i: scrambled.with_typed(page.text, data[i].text) for i, page in clean.items()}
        problems += [f"page {i + 1}: a large picture beside typed words was not read" for i, route in routes.items()
                     if i not in read and route in (triage.KEEP, triage.CONVERT) and data[i].image_coverage >= PICTURE]
        sizes = {i: (data[i].width, data[i].height) for i in read}
    finally:
        doc.close()
    typed = [i for i, route in routes.items() if i not in read and route in (triage.KEEP, triage.CONVERT)]
    blocks = _typed(file, typed, data, fonts, routes, texts, threads, problems, clean) + _scanned(file, read, sizes, scan_languages, threads, problems)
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


def _typed(file: Path, typed: list[int], data: list, fonts: set, routes: dict, texts: dict, threads: int, problems: list[str],
           clean: dict[int, ScanPage]) -> list[Block]:
    """clean: pages whose Hindi letters came apart, as a reader sees them."""
    pictures = scrambled.Clean(clean)
    fixed = {i for i in typed if routes[i] == triage.CONVERT}

    def fixed_text(page_no: int, box: object, height: float, own: str) -> str:
        if page_no - 1 in fixed and box is not None:
            return convert.text_in_box(data[page_no - 1], fonts, layout._bl_box(box, height)) or own
        if page_no - 1 in pictures and box is not None and own.strip():
            page = data[page_no - 1]
            return pictures.words(page_no - 1, layout._bl_box(box, height), (page.width, page.height), own)
        return own

    def cell_text(cell: object, page_no: int, height: float) -> str:
        return fixed_text(page_no, getattr(cell, "bbox", None), height, cell.text or "")

    def item_text(item: object, page_no: int, height: float) -> str:
        return fixed_text(page_no, item.prov[0].bbox if item.prov else None, height, layout.own_text(item))

    try:
        return _laid_out(file, typed, lambda i: texts.get(i, ""), cell_text, item_text, threads, problems)
    finally:
        pictures.close()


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
                text = layout.own_text(item)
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
        turned = order[n].turned

        def home(box: tuple, of: tuple[float, float] = drawn[n], to: tuple[float, float] = sizes[i], turn: int = turned) -> tuple:
            return _home(box, of, to, turn)

        moved = replace(block, page=i + 1, bbox=home(block.bbox))
        if block.table is not None:
            shift = i - n
            moved.table = replace(block.table, page_start=block.table.page_start + shift, page_end=block.table.page_end + shift,
                                  boxes=[(page + shift, home(box)) for page, box in block.table.boxes])
        back.append(moved)
    return back


def _share(box: object, size: tuple[float, float]) -> tuple[float, float, float, float]:
    """A box of the layout reader as shares of the page, counted from the top left."""
    top = box.to_top_left_origin(size[1])
    return top.l / size[0], top.t / size[1], top.r / size[0], top.b / size[1]


def _home(box: tuple, drawn: tuple[float, float], real: tuple[float, float], turned: int) -> tuple:
    """A box on the picture that was read, as a box on the real page. A turned picture is turned back. Heights count from the bottom."""
    if len(box) != 4:
        return box

    def point(x: float, y: float) -> tuple[float, float]:
        x, y = x / drawn[0], y / drawn[1]
        x, y = {0: (x, y), 180: (1 - x, 1 - y), 90: (y, 1 - x), 270: (1 - y, x)}[turned]
        return x * real[0], y * real[1]

    (x0, y0), (x1, y1) = point(box[0], box[1]), point(box[2], box[3])
    low, high = min(y0, y1), max(y0, y1)
    return (min(x0, x1), low, max(x0, x1), high) if box[1] <= box[3] else (min(x0, x1), high, max(x0, x1), low)


def _give_back() -> None:
    """The layout reader keeps every byte of the graphics card it ever touched. Others work there too, and a full card makes all of them crawl."""
    if os.environ.get("FORGE_LAYOUT_DEVICE", "cpu") != "cpu":
        import torch

        torch.cuda.empty_cache()


def _window(file: str, first: int, last: int, threads: int) -> object:
    try:
        return layout.convert_pdf_window(file, first, last, threads)
    except Exception:  # on a shared card there may have been no room just now; a page must not lose its tables for that
        if os.environ.get("FORGE_LAYOUT_DEVICE", "cpu") == "cpu":
            raise
        _give_back()
        time.sleep(PAUSE)
        return layout.convert_pdf_window(file, first, last, threads)
    finally:
        _give_back()


def _laid_out(file: Path, wanted: list[int], plain: Callable[[int], str], cell_text: Callable | None, item_text: Callable | None,
              threads: int, problems: list[str]) -> list[Block]:
    blocks: list[Block] = []
    for run in pipeline._runs(wanted, WINDOW):
        try:
            doc = _window(str(file), run[0] + 1, run[-1] + 1, threads)
            found = [block for block in layout.blocks_from_doc(doc, cell_text, item_text) if block.page - 1 in run]
        except Exception as problem:  # the pages keep their plain text, and the reason is kept with the reading
            problems.append(f"{file.name} pages {run[0] + 1}-{run[-1] + 1}: layout failed ({type(problem).__name__}), plain text used")
            found = []
        blocks.extend(found)
        empty = [i for i in run if not any(block.page - 1 == i for block in found)]
        for i in empty:
            blocks.extend(layout.text_blocks(plain(i), i + 1))
    return blocks
