"""First pages of one file as forge-ingest reads them, for the bylaws source
watcher (scripts/bylaws-watch): text layer kept, Kruti Dev converted, scans
and broken pages OCR'd. Writes nothing (no Qdrant, no state, no NAS): the
file is in quarantine and its text only feeds a registry proposal.

    python -m forge_ingest extract --file quarantine/ab/ab12....pdf --pages 4
    -> {"pages": 4, "page_count": 37, "routes": {"1": "ocr", ...}, "text": "..."}
"""
from __future__ import annotations

from . import ocr, pdf, triage
from .pipeline import ocr_lang_for, triage_pages

MAX_PAGES = 10


def first_pages(settings, path: str, pages: int = 4, ocr_fn=None) -> dict:
    """Text of the first `pages` pages (at most MAX_PAGES). `ocr_fn(img, lang, cmd)` for tests."""
    pages = max(1, min(int(pages), MAX_PAGES))
    run_ocr = ocr_fn or ocr.ocr_image
    doc = pdf.open_pdf(path)
    try:
        n = len(doc)
        read = [pdf.read_page(doc, i) for i in range(min(n, pages))]
        _fonts, routes, texts, _rec = triage_pages(read)
        lang = ocr_lang_for(settings, [], read)
        out = []
        for p in read:
            i = p.index
            if routes.get(i) == triage.OCR:
                img = pdf.render_gray(doc, i, settings.ocr_dpi)
                text = run_ocr(img, lang, settings.tesseract_cmd).text
            else:
                text = texts.get(i, "")  # an empty page: no text, no image
            out.append(text.strip())
        return {"pages": len(read), "page_count": n, "routes": {str(k + 1): v for k, v in routes.items()}, "text": "\n\n".join(out)}
    finally:
        doc.close()
