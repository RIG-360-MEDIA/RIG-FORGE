"""Layout and tables with Docling (pinned in requirements.lock), gap E7.

Docling reads through pdfium (PyPdfiumDocumentBackend), the same engine as
triage, with its own OCR off: scanned pages are OCR'd by ocr.py and never
reach Docling. Born-digital tables use the PDF's own text (cell matching on),
which beat OCR text for table cells in R05 (GriTSCon 0.965 vs 0.88).

Output is a flat list of Blocks in reading order; tables keep their grid and
header rows. Cross-page stitching is in tables.py (Docling has none).
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field

HEADING, TEXT, LIST, TABLE, CAPTION, FOOTNOTE = "heading", "text", "list", "table", "caption", "footnote"
_SKIP = {"page_header", "page_footer", "picture", "chart", "form", "key_value_region", "empty_value"}
_KIND = {
    "title": HEADING, "section_header": HEADING, "text": TEXT, "paragraph": TEXT, "reference": TEXT, "code": TEXT,
    "formula": TEXT, "list_item": LIST, "caption": CAPTION, "footnote": FOOTNOTE, "checkbox_selected": TEXT,
    "checkbox_unselected": TEXT, "document_index": TEXT,
}


@dataclass
class Table:
    page_start: int  # 1-based
    page_end: int
    rows: list  # list[list[str]], header rows first
    header_rows: int
    ncols: int
    caption: str = ""
    pieces: int = 1
    boxes: list = field(default_factory=list)  # (page, (x0, y0, x1, y1)) per piece
    issues: list = field(default_factory=list)
    stitched_headers_dropped: int = 0

    @property
    def header(self) -> list:
        return self.rows[: self.header_rows]

    @property
    def body(self) -> list:
        return self.rows[self.header_rows:]


@dataclass
class Block:
    kind: str
    page: int  # 1-based
    text: str
    bbox: tuple = ()  # PDF coordinates, bottom-left origin
    level: int = 0
    table: Table | None = None


_CONVERTERS: dict = {}


def converter(threads: int):
    """One Docling converter per thread count (models load once)."""
    if threads in _CONVERTERS:
        return _CONVERTERS[threads]
    from docling.backend.pypdfium2_backend import PyPdfiumDocumentBackend
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import AcceleratorOptions, PdfPipelineOptions, TableFormerMode
    from docling.document_converter import DocumentConverter, PdfFormatOption

    opts = PdfPipelineOptions()
    opts.do_ocr = False
    opts.do_table_structure = True
    opts.table_structure_options.mode = TableFormerMode.ACCURATE
    opts.table_structure_options.do_cell_matching = True
    opts.generate_page_images = False
    opts.generate_picture_images = False
    # The processor, unless the caller has a graphics card to itself: the same model, only faster.
    opts.accelerator_options = AcceleratorOptions(num_threads=threads, device=os.environ.get("FORGE_LAYOUT_DEVICE", "cpu"))
    opts.document_timeout = 900
    conv = DocumentConverter(
        format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts, backend=PyPdfiumDocumentBackend)}
    )
    _CONVERTERS[threads] = conv
    return conv


def _bl_box(bbox, page_height: float) -> tuple:
    if bbox is None:
        return ()
    try:
        b = bbox.to_bottom_left_origin(page_height)
        return (float(b.l), float(min(b.b, b.t)), float(b.r), float(max(b.b, b.t)))
    except Exception:
        return ()


def _label(item) -> str:
    lab = getattr(item, "label", "")
    return str(getattr(lab, "value", lab))


def own_text(item) -> str:
    """The words of an item as they are printed, with the number of a list item in front ("24. Height of buildings").

    Docling cuts the printed number of a list item off and keeps it apart (item.marker); item.orig is the text of
    the page before the cut. Only what stands in orig is given back: a number Docling counted itself stays out,
    and so do bullets and dashes."""
    text = getattr(item, "text", "") or ""
    marker = (getattr(item, "marker", "") or "").strip()
    printed = (getattr(item, "orig", "") or "").strip()
    if not any(c.isalnum() for c in marker) or not printed.startswith(marker):
        return text
    behind = printed[len(marker):].strip()
    return printed if behind and behind == text.strip() else text


def _table(item, doc, page_no: int, page_height: float, cell_text) -> Table:
    grid = item.data.grid
    rows, header_rows = [], 0
    for r, row in enumerate(grid):
        cells = []
        for cell in row:
            txt = cell_text(cell, page_no, page_height)
            cells.append(" ".join(txt.split()))
        rows.append(cells)
        if r == header_rows and any(getattr(c, "column_header", False) for c in row):
            header_rows += 1
    ncols = max((len(r) for r in rows), default=0)
    rows = [r + [""] * (ncols - len(r)) for r in rows]
    try:
        caption = item.caption_text(doc) or ""
    except Exception:
        caption = ""
    prov = item.prov[0] if item.prov else None
    box = _bl_box(prov.bbox, page_height) if prov else ()
    return Table(page_no, page_no, rows, header_rows, ncols, caption.strip(), 1, [(page_no, box)])


def blocks_from_doc(doc, cell_text=None, item_text=None) -> list:
    """Docling document -> Blocks. cell_text(cell, page, height) and
    item_text(item, page, height) may override text (Kruti pages)."""
    def default_cell(cell, page_no, height):
        return cell.text or ""

    def default_item(item, page_no, height):
        return own_text(item)

    cell_text = cell_text or default_cell
    item_text = item_text or default_item
    out = []
    for item, level in doc.iterate_items():
        label = _label(item)
        if label in _SKIP:
            continue
        prov = item.prov[0] if getattr(item, "prov", None) else None
        page_no = prov.page_no if prov else 1
        page = doc.pages.get(page_no) if hasattr(doc, "pages") and doc.pages else None
        height = float(page.size.height) if page is not None else 0.0
        if label in ("table", "document_index") and hasattr(item, "data") and getattr(item.data, "grid", None):
            t = _table(item, doc, page_no, height, cell_text)
            if t.ncols and t.rows:
                out.append(Block(TABLE, page_no, "", t.boxes[0][1], level, t))
            continue
        kind = _KIND.get(label)
        if kind is None:
            continue
        text = " ".join((item_text(item, page_no, height) or "").split())
        if not text:
            continue
        out.append(Block(kind, page_no, text, _bl_box(prov.bbox, height) if prov else (), level))
    return out


def convert_pdf_window(path: str, first: int, last: int, threads: int):
    """Docling over pages first..last (1-based, inclusive)."""
    res = converter(threads).convert(path, page_range=(first, last), raises_on_error=True)
    return res.document


def convert_office(path: str):
    """XLSX / DOCX / PPTX / HTML through Docling's native backends."""
    from docling.document_converter import DocumentConverter

    return DocumentConverter().convert(path, raises_on_error=True).document


def text_blocks(text: str, page_no: int) -> list:
    """Paragraph blocks from plain text (OCR output, or a page Docling failed on)."""
    out = []
    for para in text.replace("\r\n", "\n").split("\n\n"):
        p = " ".join(para.split()) if "\n" not in para.strip() else "\n".join(" ".join(l.split()) for l in para.strip().split("\n"))
        if p.strip():
            out.append(Block(TEXT, page_no, p.strip()))
    return out
