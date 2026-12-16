"""Runner: build Forge Documents for (a) every PDF with dots.ocr output in the mirror, (b) the Kruti files,
(c) N text-layer PDFs; validate each; write <out>/<doc_id>.forge.json + manifest.json.

  python -m forge_ingest.forge_doc.run --mirror <ocr-mirror> --pdf-dir <cache> --out <dir> \
      --kruti-json <docs-coverage.json> --textlayer 20 [--only <doc_id> ...]

Re-run after the OCR finishes (and after sync_ocr_mirror) to rebuild; output is deterministic.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed

from . import build
from .schema import anchors_outside, validate_document


def ocr_stems(mirror: str) -> list:
    d = os.path.join(mirror, "out")
    return sorted(x for x in os.listdir(d) if os.path.isdir(os.path.join(d, x))) if os.path.isdir(d) else []


def pick_textlayer(pdf_dir: str, exclude: set, n: int, max_pages: int = 80) -> list:
    """Deterministic spread over eligible text-layer PDFs (>= 3 pages, <= max_pages, text on >= 90% of pages)."""
    import fitz
    cand = []
    for f in sorted(os.listdir(pdf_dir)):
        stem = f[:-4]
        if not f.endswith(".pdf") or stem in exclude:
            continue
        try:
            d = fitz.open(os.path.join(pdf_dir, f))
            if not 3 <= len(d) <= max_pages:
                continue
            ok = sum(len(d[i].get_text("text").strip()) >= 200 for i in range(len(d)))
            if ok / len(d) >= 0.9:
                cand.append(stem)
        except Exception:
            continue
    step = max(1, len(cand) // max(n, 1))
    return cand[::step][:n]


def build_one(stem: str, pdf_dir: str, mirror: str, out: str, group: str) -> dict:
    t = time.time()
    pdf = os.path.join(pdf_dir, stem + ".pdf")
    doc = build.build_document(stem, pdf if os.path.exists(pdf) else None, build.load_ocr_records(mirror, stem))
    errs = validate_document(doc)
    oob = anchors_outside(doc)
    path = build.write_document(doc, out)
    return {"doc_id": stem, "group": group, "path": os.path.basename(path), "pages": doc["page_count"],
            "readers": doc["stats"]["readers"], "pages_needing_retry": doc["stats"]["pages_needing_retry"],
            "schema_errors": errs, "anchors_outside": len(oob), "seconds": round(time.time() - t, 1),
            "blocks": sum(len(p["blocks"]) for p in doc["pages"])}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mirror", required=True)
    ap.add_argument("--pdf-dir", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--kruti-json")
    ap.add_argument("--textlayer", type=int, default=0)
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args(argv)
    ocr = ocr_stems(a.mirror)
    kruti = [d["doc"] for d in json.load(open(a.kruti_json, encoding="utf-8"))] if a.kruti_json else []
    jobs = [(s, "ocr") for s in ocr] + [(s, "kruti") for s in kruti if s not in ocr]
    if a.textlayer:
        jobs += [(s, "textlayer") for s in pick_textlayer(a.pdf_dir, set(ocr) | set(kruti), a.textlayer)]
    if a.only:
        jobs = [j for j in jobs if j[0] in a.only]
    rows = []
    with ProcessPoolExecutor(max_workers=a.jobs) as ex:
        futs = {ex.submit(build_one, s, a.pdf_dir, a.mirror, a.out, g): (s, g) for s, g in jobs}
        for fu in as_completed(futs):
            stem, g = futs[fu]
            try:
                rows.append(fu.result())
            except Exception as e:  # keep going; record the failure explicitly
                rows.append({"doc_id": stem, "group": g, "error": f"{type(e).__name__}: {e}"[:300]})
            print(stem, g, rows[-1].get("pages"), rows[-1].get("readers") or rows[-1].get("error"), flush=True)
    rows.sort(key=lambda r: r["doc_id"])
    with open(os.path.join(a.out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
