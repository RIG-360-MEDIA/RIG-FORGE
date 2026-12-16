"""Builder: PDF text-layer page (PyMuPDF dict blocks) -> Forge Document page, for textlayer and kruti readers.

PyMuPDF is AGPL: used here OFFLINE for data building only (same note as the Step 5 adapters); the
product reader stays Docling/pdfium. A Kruti page is the same walk with legacy-font spans converted.
"""
from __future__ import annotations

import re
import statistics

from . import kruti as KR
from . import quality as Q

_LIST = re.compile(r"^\s*(?:\(\s*[a-zA-Z0-9]{1,4}\s*\)|[a-zA-Z0-9]{1,3}\)|[\u2022\u25aa\u25cf\u25cb\u2013\-*]\s)")
_CAPTION = re.compile(r"^\s*(table|figure|fig\.|annexure|plate)\s*[\dA-Za-z]", re.I)
_PAGENO = re.compile(r"^\s*(page\s*)?\d{1,4}(\s*(of|/)\s*\d{1,4})?\s*$", re.I)


def _line_text(line: dict, fonts: set, counters: dict) -> str:
    parts, run = [], []
    for sp in line["spans"]:
        if sp["font"] in fonts:
            run.append(sp["text"])
            continue
        if run:
            parts.append(_conv("".join(run), counters))
            run = []
        parts.append(sp["text"])
    if run:
        parts.append(_conv("".join(run), counters))
    return KR.fix_signs("".join(parts)) if fonts else "".join(parts)


def _conv(s: str, counters: dict) -> str:
    counters["curly"] += sum(s.count(c) for c in KR.CURLY)
    return KR.to_unicode(s)


def _bold(sp) -> bool:
    return bool(sp["flags"] & 16) or "bold" in sp["font"].lower()


def _letters(s: str) -> int:
    return len(re.findall(r"[^\W\d_]", s))


def _lines(page, td: dict, fonts: set, counters: dict) -> list:
    """-> [{text, bbox, size, bold, bi}] in reading order; image blocks as {'image': bbox}."""
    out = []
    for bi, b in enumerate(td["blocks"]):
        for ln in b.get("lines", []):
            txt = _line_text(ln, fonts, counters).strip()
            if not txt:
                continue
            sp = [s for s in ln["spans"] if s["text"].strip()]
            chars = sum(len(s["text"]) for s in sp) or 1
            out.append({"text": txt, "bbox": list(ln["bbox"]), "bi": bi,
                        "size": sum(s["size"] * len(s["text"]) for s in sp) / chars,
                        "bold": sum(len(s["text"]) for s in sp if _bold(s)) / chars > 0.6})
    for k, im in enumerate(page.get_image_info()):  # bbox only, no pixel decode
        bb = list(im["bbox"])
        if bb[2] - bb[0] >= 40 and bb[3] - bb[1] >= 40:
            out.append({"image": bb, "bi": 10_000 + k})
    return out


def _dedupe(lines: list) -> tuple:
    """Faux-bold PDFs print each line 2-4 times, sometimes interleaved: drop a line equal to one of the
    previous 4 text lines when its box overlaps/near-touches that one. Only lines with >= 4 letters."""
    kept, removed = [], 0
    for l in lines:
        if "image" not in l and _letters(l["text"]) >= 4:
            hit = False
            for p in kept[-4:]:
                if "image" in p or p["text"] != l["text"]:
                    continue
                h = max(p["bbox"][3] - p["bbox"][1], 1.0)
                if abs(p["bbox"][1] - l["bbox"][1]) <= h and abs(p["bbox"][0] - l["bbox"][0]) <= 3 * h:
                    hit = True
                    break
            if hit:
                removed += 1
                continue
        kept.append(l)
    return kept, removed


def _group(lines: list) -> list:
    """Group consecutive lines of one PyMuPDF block into paragraphs; a list-marker line starts a new one."""
    groups, cur = [], None
    for l in lines:
        if "image" in l:
            groups.append({"image": l["image"]})
            cur = None
            continue
        new = cur is None or cur["bi"] != l["bi"] or bool(_LIST.match(l["text"])) or \
            abs(cur["size"] - l["size"]) > 0.6
        if new:
            cur = {"bi": l["bi"], "size": l["size"], "bold": l["bold"], "bbox": list(l["bbox"]), "lines": [l["text"]]}
            groups.append(cur)
        else:
            cur["lines"].append(l["text"])
            cur["bold"] = cur["bold"] and l["bold"]  # heading only if EVERY line is bold
            cur["bbox"] = [min(cur["bbox"][0], l["bbox"][0]), min(cur["bbox"][1], l["bbox"][1]),
                           max(cur["bbox"][2], l["bbox"][2]), max(cur["bbox"][3], l["bbox"][3])]
    return groups


def _join(lines: list) -> str:
    out = ""
    for t in lines:
        out = t if not out else (out[:-1] + t if out.endswith("-") and t[:1].islower() else out + " " + t)
    return out


def _classify(g, body: float, w: float, h: float):
    text = _join(g["lines"])
    x0, y0, x1, y1 = g["bbox"]
    if (y1 < 0.08 * h or y0 > 0.90 * h) and (len(text) < 130 or _PAGENO.match(text)):
        return ("page_header" if y1 < 0.5 * h else "page_footer"), None, text
    if _LIST.match(text):
        return "list_item", None, text
    if _CAPTION.match(text) and len(text) < 300:
        return "caption", None, text
    ratio = g["size"] / body if body else 1
    short = len(text) < 140 and not text.rstrip().endswith((".", ";", ","))
    if short and (ratio >= 1.12 or (g["bold"] and _letters(text) >= 3) or (text.isupper() and _letters(text) >= 4)):
        return "heading", (1 if ratio >= 1.5 else 2 if ratio >= 1.2 else 3), text
    return "paragraph", None, text


def _tables(page, counters: dict) -> list:
    """Ruled/aligned tables via PyMuPDF find_tables; rejected when degenerate."""
    try:
        found = page.find_tables().tables
    except Exception as e:
        counters["notes"].append(f"find_tables failed: {type(e).__name__}")
        return []
    res = []
    for t in found:
        rows = t.extract()
        if len(rows) < 2 or t.col_count < 2:
            continue
        cells = []
        for r, row in enumerate(t.rows):
            cells.append([{"text": re.sub(r"\s+", " ", (rows[r][c] or "")).strip() if c < len(rows[r]) else "",
                           "bbox": [round(v, 2) for v in cb] if cb else None} for c, cb in enumerate(row.cells)])
        if sum(1 for r in cells for c in r if c["text"]) < 4:
            continue
        hdr = 1 if all(c["text"] for c in cells[0]) else 0
        res.append({"bbox": [round(v, 2) for v in t.bbox],
                    "table": {"header_rows": cells[:hdr], "body_rows": cells[hdr:], "n_cols": t.col_count,
                              "header_inferred": True}})
    return res


def _inside(b, t) -> bool:
    cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
    return t[0] - 1 <= cx <= t[2] + 1 and t[1] - 1 <= cy <= t[3] + 1


def build_page(doc_id: str, page, fonts: set, reader: str, td: dict = None) -> dict:
    """fonts = legacy fonts on this page to convert (empty for textlayer); td = KR.text_dict(page) if already parsed."""
    td = td or KR.text_dict(page)
    pno, w, h = page.number + 1, round(page.rect.width, 2), round(page.rect.height, 2)
    counters = {"curly": 0, "notes": []}
    lines, removed = _dedupe(_lines(page, td, fonts, counters))
    tables = [] if fonts else _tables(page, counters)
    sizes = [l["size"] for l in lines if "image" not in l for _ in range(min(len(l["text"]), 200))]
    body = statistics.median(sizes) if sizes else 0
    items = []
    for g in _group([l for l in lines if "image" in l or not any(_inside(l["bbox"], t["bbox"]) for t in tables)]):
        if "image" not in g:
            typ, lvl, text = _classify(g, body, w, h)
            items.append((typ, lvl, text, g["bbox"], None))
    extra = [("table", None, "", t["bbox"], t["table"]) for t in tables] + \
            [("figure", None, "", l["image"], None) for l in lines if "image" in l]
    for it in sorted(extra, key=lambda e: e[3][1]):  # text keeps content-stream order; tables/figures slot in by y
        at = next((i for i, o in enumerate(items) if o[3][1] > it[3][1] + 1), len(items))
        items.insert(at, it)
    rank = {"page_header": 0, "page_footer": 2}  # running headers first, footers last, body in stream order
    items.sort(key=lambda it: rank.get(it[0], 1))
    blocks, text_all = [], []
    for n, (typ, lvl, text, bb, tb) in enumerate(items):
        bb = [round(max(0.0, min(bb[0], w)), 2), round(max(0.0, min(bb[1], h)), 2),
              round(max(0.0, min(bb[2], w)), 2), round(max(0.0, min(bb[3], h)), 2)]
        blk = {"id": f"{doc_id}:p{pno:04d}:b{n:03d}", "type": typ, "text": text, "bbox": bb, "reading_order": n,
               "level": lvl, "confidence": 1.0 if reader == "textlayer" else None,
               "anchor": {"pdf": doc_id, "page": pno, "bbox": bb}}
        if tb:
            blk["table"] = tb
            blk["text"] = "\n".join(" | ".join(c["text"] for c in r) for r in tb["header_rows"] + tb["body_rows"])
        blocks.append(blk)
        text_all.append(blk["text"])
    q = Q.new_quality()
    q["duplicated_lines_removed"] = removed
    q["notes"] = counters["notes"]
    if counters["curly"]:
        q["notes"].append(f"curly-quotes-in-legacy-runs={counters['curly']}")
    body_text = "\n".join(text_all)
    q["garbled"] = bool(body_text) and (KR.looks_garbled(body_text))
    return {"page": pno, "width": w, "height": h, "reader": reader, "blocks": blocks, "quality": Q.finish(q, body_text)}
