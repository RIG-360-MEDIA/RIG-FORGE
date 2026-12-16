"""Validation report over a folder of *.forge.json (+ optional page overlays for eyeballing).

  python -m forge_ingest.forge_doc.report --forge-dir <dir> --out <report.md> [--render doc_id:page ... --pdf-dir D --png-dir P]
"""
from __future__ import annotations

import argparse
import collections
import glob
import json
import os

from .schema import anchors_outside, validate_document

_COL = {"heading": (0.8, 0, 0), "paragraph": (0, 0.4, 0.9), "list_item": (0, 0.6, 0.2), "table": (0.9, 0.4, 0),
        "caption": (0.5, 0, 0.7), "figure": (0.5, 0.5, 0.5), "page_header": (0.6, 0.6, 0), "page_footer": (0.6, 0.6, 0),
        "footnote": (0.3, 0.3, 0.3)}


def backward_jumps(page: dict) -> int:
    """Count consecutive block pairs that jump UP the page by > 25% of its height without moving right by
    >= 20% of its width (a new column legitimately jumps up and right)."""
    n, bl = 0, [b for b in page["blocks"] if b["type"] not in ("page_header", "page_footer")]
    for a, b in zip(bl, bl[1:]):
        up = a["bbox"][1] - b["bbox"][1] > 0.25 * page["height"]
        right = b["bbox"][0] - a["bbox"][0] >= 0.2 * page["width"]
        n += bool(up and not right)
    return n


def analyse(forge_dir: str) -> dict:
    A = collections.Counter()
    by_reader = collections.defaultdict(collections.Counter)
    reasons, bad_docs, types = collections.Counter(), [], collections.Counter()
    for f in sorted(glob.glob(os.path.join(forge_dir, "*.forge.json"))):
        d = json.load(open(f, encoding="utf-8"))
        errs, oob = validate_document(d), anchors_outside(d)
        A["docs"] += 1
        A["docs_valid"] += not errs
        A["blocks"] += sum(len(p["blocks"]) for p in d["pages"])
        A["blocks_outside"] += len(oob)
        if errs:
            bad_docs.append((d["doc_id"], errs[:2]))
        for p in d["pages"]:
            q, r = p["quality"], p["reader"]
            A["pages"] += 1
            by_reader[r]["pages"] += 1
            by_reader[r]["needs_retry"] += q["needs_retry"]
            by_reader[r]["parse_error"] += bool(q["parse_error"])
            by_reader[r]["garbled"] += q["garbled"]
            by_reader[r]["dup_removed"] += q["duplicated_lines_removed"]
            by_reader[r]["backward_jump_pages"] += backward_jumps(p) > 0
            by_reader[r]["blocks"] += len(p["blocks"])
            reasons.update(q["retry_reasons"])
            types.update(b["type"] for b in p["blocks"])
            A["tables"] += sum(b["type"] == "table" for b in p["blocks"])
    return {"totals": A, "by_reader": by_reader, "reasons": reasons, "bad_docs": bad_docs, "types": types}


def markdown(r: dict, extra: str = "") -> str:
    A, BR = r["totals"], r["by_reader"]
    pct = lambda a, b: f"{100 * a / b:.1f}%" if b else "n/a"
    ocr = BR["ocr-dots"]
    L = ["# Step 4 validation report (Forge Documents)", "",
         f"- documents: {A['docs']}; schema-valid: {A['docs_valid']} ({pct(A['docs_valid'], A['docs'])})",
         f"- pages: {A['pages']}; blocks: {A['blocks']}; tables: {A['tables']}",
         f"- anchors outside page bounds (tolerance 2 pt): {A['blocks_outside']} of {A['blocks']} blocks ({pct(A['blocks_outside'], A['blocks'])})",
         f"- OCR pages with parse errors: {ocr['parse_error']} of {ocr['pages']} ({pct(ocr['parse_error'], ocr['pages'])}); all flagged needs_retry",
         "", "| reader | pages | blocks | needs_retry | parse_error | garbled | dup lines removed | pages with backward reading-order jump |",
         "|---|---|---|---|---|---|---|---|"]
    for k in ("textlayer", "kruti", "ocr-dots", "none"):
        b = BR[k]
        L.append(f"| {k} | {b['pages']} | {b['blocks']} | {b['needs_retry']} | {b['parse_error']} | {b['garbled']} | {b['dup_removed']} | {b['backward_jump_pages']} ({pct(b['backward_jump_pages'], b['pages'])}) |")
    L += ["", "needs_retry reasons: " + ", ".join(f"{k}={v}" for k, v in r["reasons"].most_common()),
          "", "block types: " + ", ".join(f"{k}={v}" for k, v in r["types"].most_common())]
    if r["bad_docs"]:
        L += ["", "SCHEMA FAILURES:"] + [f"- {d}: {e}" for d, e in r["bad_docs"]]
    return "\n".join(L) + "\n" + extra


def render_overlay(forge_path: str, pdf_path: str, page_no: int, png_out: str, dpi: int = 100) -> None:
    import fitz
    d = json.load(open(forge_path, encoding="utf-8"))
    pg = next(p for p in d["pages"] if p["page"] == page_no)
    doc = fitz.open(pdf_path)
    page = doc[page_no - 1]
    for b in pg["blocks"]:
        c = _COL.get(b["type"], (0, 0, 0))
        page.draw_rect(fitz.Rect(*b["bbox"]), color=c, width=1)
        page.insert_text((b["bbox"][0] + 1, b["bbox"][1] + 7), f"{b['reading_order']}:{b['type']}", fontsize=6, color=c)
    page.get_pixmap(dpi=dpi).save(png_out)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--forge-dir", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--render", nargs="*", default=[])
    ap.add_argument("--pdf-dir")
    ap.add_argument("--png-dir")
    a = ap.parse_args(argv)
    open(a.out, "w", encoding="utf-8").write(markdown(analyse(a.forge_dir)))
    for spec in a.render:
        doc_id, page = spec.split(":")
        os.makedirs(a.png_dir, exist_ok=True)
        render_overlay(os.path.join(a.forge_dir, f"{doc_id}.forge.json"), os.path.join(a.pdf_dir, doc_id + ".pdf"),
                       int(page), os.path.join(a.png_dir, f"{doc_id}_p{page}_overlay.png"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
