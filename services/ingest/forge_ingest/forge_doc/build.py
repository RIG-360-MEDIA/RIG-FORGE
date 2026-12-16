"""Assemble a Forge Document for one PDF: classify EVERY page (ocr-dots / kruti / textlayer / none)."""
from __future__ import annotations

import json
import os
import re
from typing import Optional

from . import dots, kruti as KR, pdfpage, quality as Q
from .schema import SCHEMA_VERSION

BUILDER = "forge-doc-builder/1"
MIN_TEXT_CHARS = 30


def load_ocr_records(mirror: str, stem: str) -> dict:
    """{page: record} for one PDF stem from <mirror>/out and (preferred, if present) <mirror>/out-retry."""
    recs = {}
    for sub in ("out", "out-retry", "out-retry2"):
        d = os.path.join(mirror, sub, stem)
        if not os.path.isdir(d):
            continue
        for f in os.listdir(d):
            if re.fullmatch(r"p\d{4}\.json", f):
                r = json.load(open(os.path.join(d, f), encoding="utf-8"))
                old = recs.get(r["page"])
                if old is None or not r.get("parse_error"):  # out-retry (read last) wins when it parsed
                    recs[r["page"]] = r
    return recs


def _chars(td: dict) -> int:
    return sum(len(s["text"].strip()) for bl in td["blocks"] for l in bl.get("lines", []) for s in l["spans"])


def _empty_page(doc_id: str, page) -> dict:
    q = Q.new_quality()
    q["retry_reasons"], q["needs_retry"] = ["needs-ocr"], True
    q["notes"].append("no text layer and no OCR output yet")
    return {"page": page.number + 1, "width": round(page.rect.width, 2), "height": round(page.rect.height, 2),
            "reader": "none", "blocks": [], "quality": q}


def build_document(doc_id: str, pdf_path: Optional[str], ocr: Optional[dict] = None, only_pages=None) -> dict:
    import fitz
    ocr = ocr or {}
    pages, src = [], {"file": os.path.basename(pdf_path) if pdf_path else None}
    if pdf_path and os.path.exists(pdf_path):
        doc = fitz.open(pdf_path)
        det = KR.detected_fonts(doc)
        for page in doc:
            pno = page.number + 1
            if only_pages and pno not in only_pages:
                continue
            if pno in ocr:
                pages.append(dots.build_page(doc_id, ocr[pno], round(page.rect.width, 2), round(page.rect.height, 2)))
                continue
            td = KR.text_dict(page)
            pf = KR.page_legacy_fonts(td, det)
            if pf:
                pages.append(pdfpage.build_page(doc_id, page, pf, "kruti", td))
            elif _chars(td) >= MIN_TEXT_CHARS:
                pages.append(pdfpage.build_page(doc_id, page, set(), "textlayer", td))
            else:
                pages.append(_empty_page(doc_id, page))
        src["pdf_pages"] = len(doc)
    else:
        for pno, r in sorted(ocr.items()):
            mx = max([c["bbox"][2] for c in (r.get("cells") or []) if c.get("bbox")] + [1.0])
            my = max([c["bbox"][3] for c in (r.get("cells") or []) if c.get("bbox")] + [1.0])
            f = 72.0 / float(r.get("dpi") or 200)
            pages.append(dots.build_page(doc_id, r, round(mx * f, 2), round(my * f, 2), size_estimated=True))
    readers = {}
    for p in pages:
        readers[p["reader"]] = readers.get(p["reader"], 0) + 1
    return {"schema_version": SCHEMA_VERSION, "doc_id": doc_id, "bbox_unit": "pt", "page_count": len(pages),
            "source": src, "pages": pages,
            "stats": {"readers": readers, "pages_needing_retry": sum(p["quality"]["needs_retry"] for p in pages),
                      "builder": BUILDER}}


def write_document(doc: dict, out_dir: str) -> str:
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f"{doc['doc_id']}.forge.json")
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)
    return path
