"""Builder: dots.ocr page record -> Forge Document page.

Record = the JSON written by run_ocr.py: {pdf, page, dpi, cells:[{bbox,category,text}], parse_error, raw}.
bbox is in pixels of the render at `dpi` (200); converted here to PDF points = px * 72 / dpi.
"""
from __future__ import annotations

import json
import re

from . import quality as Q
from .tables import parse_table, table_plain_text

_MAP = {"Title": ("heading", 1), "Section-header": ("heading", 2), "Text": ("paragraph", None),
        "List-item": ("list_item", None), "Caption": ("caption", None), "Footnote": ("footnote", None),
        "Page-header": ("page_header", None), "Page-footer": ("page_footer", None),
        "Picture": ("figure", None), "Formula": ("paragraph", None), "Table": ("table", None)}
_BBOX_OBJ = re.compile(r'\{\s*"bbox"')


def salvage_cells(raw: str) -> list:
    """Recover complete cell objects from truncated/invalid JSON (runaway generation)."""
    dec, out, i = json.JSONDecoder(), [], 0
    for m in _BBOX_OBJ.finditer(raw or ""):
        if m.start() < i:
            continue
        try:
            obj, end = dec.raw_decode(raw, m.start())
        except ValueError:
            continue
        if isinstance(obj, dict) and "category" in obj:
            out.append(obj)
            i = end
    return out


def to_pt(bbox, dpi: float) -> list:
    f = 72.0 / dpi
    x0, y0, x1, y1 = (float(v) * f for v in bbox)
    return [round(min(x0, x1), 2), round(min(y0, y1), 2), round(max(x0, x1), 2), round(max(y0, y1), 2)]


def _clamp(b, w, h):
    return [round(max(0.0, min(b[0], w)), 2), round(max(0.0, min(b[1], h)), 2),
            round(max(0.0, min(b[2], w)), 2), round(max(0.0, min(b[3], h)), 2)]


def build_page(doc_id: str, rec: dict, width: float, height: float, size_estimated: bool = False) -> dict:
    dpi = float(rec.get("dpi") or 200)
    q, notes = Q.new_quality(), []
    cells, perr = rec.get("cells"), rec.get("parse_error")
    if cells is None:
        cells = salvage_cells(rec.get("raw") or "")
        q["parse_error"] = perr or "no-cells"
        notes.append(f"salvaged {len(cells)} complete cells from invalid JSON")
    if size_estimated:
        notes.append("page size estimated from cell boxes (PDF not available)")
    blocks, removed, alltext, n, prev = [], 0, [], 0, None
    for c in cells:
        cat, bb = c.get("category"), c.get("bbox")
        if cat not in _MAP or not bb or len(bb) != 4:
            notes.append(f"skipped cell category={cat!r}")
            continue
        typ, level = _MAP[cat]
        text = (c.get("text") or "").strip()
        if typ != "figure" and not text:
            continue
        if Q.is_runaway(text):
            q["retry_reasons"].append("runaway-cell")
        pt = _clamp(to_pt(bb, dpi), width, height)
        key = (typ, text, tuple(pt))
        if prev == key:
            removed += 1
            continue
        prev = key
        blk = {"id": f"{doc_id}:p{rec['page']:04d}:b{n:03d}", "type": typ, "text": text, "bbox": pt,
               "reading_order": n, "level": level, "confidence": None,
               "anchor": {"pdf": doc_id, "page": rec["page"], "bbox": pt},
               "source": {"category": cat, "unit": "px", "dpi": dpi, "bbox": [round(float(v), 1) for v in bb]}}
        if typ == "table":
            t = parse_table(text)
            if not (t["header_rows"] or t["body_rows"]):
                notes.append("table cells not parseable; kept as text")
                blk["type"] = "paragraph"
            else:
                blk["table"], blk["text"] = t, table_plain_text(t)
        n += 1
        blocks.append(blk)
        alltext.append(blk["text"])
    q["duplicated_lines_removed"] = removed
    q["notes"] = notes
    body = "\n".join(alltext)
    if q["parse_error"]:
        q["retry_reasons"].append("parse_error")
    if not blocks and not q["parse_error"]:
        q["retry_reasons"].append("no-text-cells")
    Q.finish(q, body)
    return {"page": rec["page"], "width": width, "height": height, "reader": "ocr-dots", "blocks": blocks, "quality": q}
