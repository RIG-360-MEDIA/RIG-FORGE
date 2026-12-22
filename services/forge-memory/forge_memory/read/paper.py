"""One paper file to blocks with page and box. Typed pages keep their own text; scans are read by a scan reader."""

from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

from forge_ingest import convert, layout, ocr, pdf, pipeline, tables, triage
from forge_ingest.layout import Block

READER, READER_VERSION = "forge-pages", "1"
WINDOW = 12  # pages given to the layout reader at once
SCAN_DPI = 300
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
        read = _read_scans(doc, scans, scan_languages, scan_workers, problems)
    finally:
        doc.close()
    typed = [i for i, route in routes.items() if route in (triage.KEEP, triage.CONVERT)]
    blocks = _layout(file, typed, data, fonts, routes, texts, threads, problems)
    pages = []
    for i in range(len(data)):
        if i in read:
            result = read[i]
            texts[i] = result.text
            blocks.extend(layout.text_blocks(result.text, i + 1))
            pages.append(Page(i + 1, "scan_read", result.text, round(result.confidence / 100, 3)))
        elif routes[i] in (triage.KEEP, triage.CONVERT):
            pages.append(Page(i + 1, HOW[routes[i]], texts.get(i, "")))
        else:
            pages.append(Page(i + 1, "not_read" if routes[i] == triage.OCR else "text", ""))
    order = {id(block): n for n, block in enumerate(blocks)}
    blocks.sort(key=lambda block: (block.page, order[id(block)]))
    blocks, _ = tables.stitch(blocks)
    return Paper(tuple(pages), tuple(blocks), tuple(problems))


def _read_scans(doc: object, pages: list[int], languages: str, workers: int, problems: list[str]) -> dict[int, ocr.OcrResult]:
    if not pages:
        return {}
    program = os.environ.get("FORGE_TESSERACT")
    if not program:
        problems.append(f"{len(pages)} scanned pages not read: no scan reader is set")
        return {}
    found: dict[int, ocr.OcrResult] = {}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for start in range(0, len(pages), workers * 2):  # the page pictures are drawn here, one at a time
            batch = pages[start:start + workers * 2]
            jobs = {i: pool.submit(ocr.ocr_image, pdf.render_gray(doc, i, SCAN_DPI), languages, program) for i in batch}
            for i, job in jobs.items():
                result = job.result()
                if result.catastrophic:
                    problems.append(f"page {i + 1}: the scan could not be read")
                else:
                    found[i] = result
    return found


def _layout(file: Path, typed: list[int], data: list, fonts: set, routes: dict, texts: dict, threads: int, problems: list[str]) -> list[Block]:
    fixed = {i for i in typed if routes[i] == triage.CONVERT}

    def fixed_text(page_no: int, box: object, height: float, own: str) -> str:
        if page_no - 1 in fixed and box is not None:
            return convert.text_in_box(data[page_no - 1], fonts, layout._bl_box(box, height)) or own
        return own

    def cell_text(cell: object, page_no: int, height: float) -> str:
        return fixed_text(page_no, getattr(cell, "bbox", None), height, cell.text or "")

    def item_text(item: object, page_no: int, height: float) -> str:
        return fixed_text(page_no, item.prov[0].bbox if item.prov else None, height, getattr(item, "text", "") or "")

    blocks: list[Block] = []
    for run in pipeline._runs(typed, WINDOW):
        try:
            found = layout.blocks_from_doc(layout.convert_pdf_window(str(file), run[0] + 1, run[-1] + 1, threads), cell_text, item_text)
            blocks.extend(block for block in found if block.page - 1 in run)
        except Exception as problem:  # the pages keep their plain text, and the reason is kept with the reading
            problems.append(f"pages {run[0] + 1}-{run[-1] + 1}: layout failed ({type(problem).__name__}), plain text used")
            for i in run:
                blocks.extend(layout.text_blocks(texts.get(i, ""), i + 1))
    return blocks
