"""Read-only: print the text of the first pages of cached registry PDFs.

    python -I scripts/registry-review/pdf_pages.py <cache dir> <id> [--pages 1-3] [--chars 6000]

For the registry review: the cache is filled by nas-pages.ts. Each page is
printed under a "=== page N ===" header so evidence quotes can cite the page.
Pages with no text layer are reported as such (scanned; no OCR here).
"""
import glob
import os
import sys

import fitz  # PyMuPDF


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    args = sys.argv[1:]
    if len(args) < 2:
        raise SystemExit(__doc__)
    cache, doc_id = args[0], args[1]
    pages = "1-3"
    chars = 6000
    if "--pages" in args:
        pages = args[args.index("--pages") + 1]
    if "--chars" in args:
        chars = int(args[args.index("--chars") + 1])
    first, _, last = pages.partition("-")
    lo, hi = int(first), int(last or first)
    found = [p for p in glob.glob(os.path.join(cache, doc_id + ".*")) if not p.endswith(".jsonl")]
    if not found:
        raise SystemExit(f"{doc_id}: not in the cache (download failed or too large)")
    path = found[0]
    if not path.lower().endswith(".pdf"):
        raise SystemExit(f"{doc_id}: not a PDF ({os.path.basename(path)})")
    with fitz.open(path) as doc:
        print(f"[{doc_id}] {doc.page_count} pages")
        for n in range(lo, min(hi, doc.page_count) + 1):
            text = doc[n - 1].get_text().strip()
            print(f"=== page {n} ===")
            print(text[:chars] if text else "(no text layer: scanned page)")


if __name__ == "__main__":
    main()
