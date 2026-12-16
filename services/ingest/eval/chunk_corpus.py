"""OFFLINE: run the meaning chunker over the cached PDFs. No embedding, no index.

For each cached PDF with a text layer (and the Kruti-font PDFs, converted with
step0/kruti/kruti_convert.py) write, under OUT/<doc id>/:
  chunks.jsonl   the meaning chunks (text, context header, page, kind, parent)
  tables.jsonl   the tables as parsed (columns, rows, page): the reference for
                 the table-row measurements
  pages.json     the text fed to the control chunker (one string per page)

  python chunk_corpus.py [--workers 10] [--only ID ...]

PyMuPDF is used here ONLY to read the PDFs (offline evaluation); the product
reads with pdfium + Docling and feeds the same Blocks to meaning_chunks.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys
import time
import traceback
from multiprocessing import Pool

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
STEP0 = "D:/dev/_output/rig-forge/2026-12-16/step0"
sys.path.insert(0, STEP0 + "/kruti")
REG = "D:/dev/_output/rig-forge/2026-12-08/registry-review/work"
OUT = STEP0 + "/step5/corpus"

from forge_ingest import meaning_adapters as A  # noqa: E402
from forge_ingest import meaning_chunks as M  # noqa: E402


def load_meta() -> dict:
    meta: dict = {}
    for f in glob.glob(REG + "/batch-b*.json") + [REG + "/states-dump.json"]:
        for x in json.load(open(f, encoding="utf-8")):
            if isinstance(x, dict) and "id" in x:
                meta[x["id"]] = x
    return meta


def doc_meta(doc_id: str, row: dict) -> M.Meta:
    title = row.get("title") or ""
    if not title or M.is_garbled(title):
        title = os.path.splitext(row.get("fileName") or "")[0].replace("-", " ").replace("_", " ")
    return M.Meta(doc_id, row.get("fileName") or doc_id + ".pdf", row.get("jurisdictionState") or "", row.get("authority") or "", title)


VARIANTS = {
    "rows": M.Config(),
    "groups": M.Config(row_group_chars=600),
}


def read_doc(doc_id: str, kruti_ids: set) -> list:
    """Slow stage: PDF -> Blocks (cached as blocks.pkl); also pages.json and tables.jsonl."""
    import pickle
    import fitz
    import kruti_convert as KC
    out_dir = f"{OUT}/{doc_id}"
    if os.path.exists(out_dir + "/read.done"):
        return pickle.load(open(out_dir + "/blocks.pkl", "rb"))
    os.makedirs(out_dir, exist_ok=True)
    doc = fitz.open(f"{REG}/cache/{doc_id}.pdf")
    fonts = KC.legacy_fonts(doc) if doc_id in kruti_ids else set()
    blocks, pages, tables = [], [], []
    for i, page in enumerate(doc):
        pf = set()
        if fonts:
            spans = {s["font"] for b in page.get_text("dict")["blocks"] if b.get("type") == 0 for l in b["lines"] for s in l["spans"]}
            pf = fonts & spans
        if pf:
            text = KC.dedup_lines(KC.page_text(page, pf))
            bl = A.blocks_from_fitz_page(page, i + 1, text_override=text)
        else:
            text = page.get_text()
            bl = A.blocks_from_fitz_page(page, i + 1)
        pages.append(text)
        blocks.extend(bl)
    for b in blocks:
        if b.table is not None:
            tables.append({"page": b.table.page_start, "ncols": b.table.ncols, "header_rows": b.table.header_rows, "rows": b.table.rows})
    with open(out_dir + "/tables.jsonl", "w", encoding="utf-8") as f:
        for t in tables:
            f.write(json.dumps(t, ensure_ascii=False) + "\n")
    json.dump(pages, open(out_dir + "/pages.json", "w", encoding="utf-8"), ensure_ascii=False)
    pickle.dump(blocks, open(out_dir + "/blocks.pkl", "wb"))
    json.dump({"pages": len(doc), "kruti_pages": sum(1 for _ in range(0))}, open(out_dir + "/read.json", "w"))
    open(out_dir + "/read.done", "w").write(str(len(doc)))
    return blocks


def chunk_doc(doc_id: str, row: dict, blocks: list, variant: str) -> dict:
    out_dir = f"{OUT}/{doc_id}"
    res = M.chunk_blocks(blocks, doc_meta(doc_id, row), VARIANTS[variant])
    with open(f"{out_dir}/chunks.{variant}.jsonl", "w", encoding="utf-8") as f:
        for c in res.chunks:
            d = {k: getattr(c, k) for k in ("chunk_id", "kind", "text", "context_header", "page", "page_end", "number", "heading",
                                            "parent_id", "table_id", "row_index", "row_end", "columns", "caption", "lang", "overlap_chars", "part",
                                            "header_missing", "row_split")}
            f.write(json.dumps(d, ensure_ascii=False) + "\n")
    json.dump({k: len(v["text"]) for k, v in res.parents.items()}, open(f"{out_dir}/parents.{variant}.json", "w"))
    open(f"{out_dir}/chunk.{variant}.done", "w").write("1")
    return res.stats()


def run_doc(args) -> dict:
    doc_id, row, kruti_ids, variants = args
    t0 = time.time()
    try:
        blocks = read_doc(doc_id, kruti_ids)
        stats = {}
        for v in variants:
            stats[v] = chunk_doc(doc_id, row, blocks, v)
        return {"doc": doc_id, "sec": round(time.time() - t0, 1), "stats": stats}
    except Exception:
        return {"doc": doc_id, "error": traceback.format_exc()[-600:]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=10)
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--variants", nargs="*", default=list(VARIANTS))
    ap.add_argument("--rechunk", action="store_true", help="chunk only docs whose blocks are cached")
    a = ap.parse_args()
    probe = json.load(open(STEP0 + "/step5/cache-probe.json"))
    kruti_ids = {x["doc"] for x in json.load(open(STEP0 + "/kruti/docs-coverage.json"))}
    meta = load_meta()
    todo = [(d, meta.get(d, {}), kruti_ids, a.variants) for d, n, ch, sz in probe if n > 0 and (ch >= 150 or d in kruti_ids)]
    if a.rechunk:
        todo = [t for t in todo if os.path.exists(f"{OUT}/{t[0]}/read.done")]
    if a.only:
        todo = [t for t in todo if t[0] in a.only]
    # documents that hold gold evidence first (their coverage is what is scored), then by size
    gold_files = set()
    for l in open(STEP0 + "/rescore/corrected-gold.jsonl", encoding="utf-8"):
        r = json.loads(l)
        if r.get("scored"):
            gold_files.update(e["file"] for e in r.get("evidence") or [])
    todo.sort(key=lambda t: (t[1].get("fileName") not in gold_files, os.path.getsize(f"{REG}/cache/{t[0]}.pdf")))
    os.makedirs(OUT, exist_ok=True)
    log = open(OUT + "/run.log", "a", encoding="utf-8")
    with Pool(a.workers) as p:
        for r in p.imap_unordered(run_doc, todo):
            log.write(json.dumps(r, ensure_ascii=False) + "\n")
            log.flush()
    print("done", len(todo))


if __name__ == "__main__":
    main()
