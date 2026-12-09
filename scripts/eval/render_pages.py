"""Render the pages a labelling task cites to PNG images and text files, so a
labeller with only a file reader can see them (RC7).

  python render_pages.py --task labels/up-task.jsonl --cache <dir with <id>.pdf> --out labels/pages [--dpi 130]

Writes <out>/<cacheId>-p<page>.png and .txt for every (source, page) in the
task, skipping files already there, and adds each source's `images` and
`texts` paths to a copy of the task: <task stem>-pages.jsonl. Prints counts.
"""
from __future__ import annotations

import argparse
import json
import os
import sys


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", required=True)
    ap.add_argument("--cache", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--dpi", type=int, default=130)
    a = ap.parse_args()
    import fitz  # PyMuPDF

    os.makedirs(a.out, exist_ok=True)
    rendered = skipped = missing = 0
    items = [json.loads(l) for l in open(a.task, encoding="utf-8") if l.strip()]
    for it in items:
        for s in it["sources"]:
            s["images"], s["texts"] = [], []
            pdf = os.path.join(a.cache, f"{s.get('cacheId')}.pdf")
            if not s.get("cacheId") or not os.path.exists(pdf):
                missing += 1
                continue
            doc = fitz.open(pdf)
            for p in s["pages"]:
                if p < 1 or p > doc.page_count:
                    continue
                png = os.path.join(a.out, f"{s['cacheId']}-p{p}.png")
                txt = os.path.join(a.out, f"{s['cacheId']}-p{p}.txt")
                if not os.path.exists(png):
                    page = doc[p - 1]
                    page.get_pixmap(dpi=a.dpi).save(png)
                    open(txt, "w", encoding="utf-8").write(page.get_text() or "(no text layer: read the image)")
                    rendered += 1
                else:
                    skipped += 1
                s["images"].append(os.path.abspath(png))
                s["texts"].append(os.path.abspath(txt))
            doc.close()
    stem = os.path.splitext(a.task)[0]
    with open(f"{stem}-pages.jsonl", "w", encoding="utf-8") as out:
        for it in items:
            out.write(json.dumps(it, ensure_ascii=False) + "\n")
    print(json.dumps({"rendered": rendered, "already": skipped, "missing_files": missing, "task": f"{stem}-pages.jsonl"}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
