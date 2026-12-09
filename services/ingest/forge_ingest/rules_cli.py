"""Rules extraction runs (gap D1): tables in, verified rule candidates out.

  python -m forge_ingest.rules_cli qdrant --collection bylaws__e5__struct__20261208 \
      --doc-id <RagDocument.id> --pdf <local copy of the PDF> --out rules.jsonl
  python -m forge_ingest.rules_cli dump --dump chunks.jsonl --pdf file.pdf --out rules.jsonl
  python -m forge_ingest.rules_cli pdf --pdf file.pdf --doc-id <id> --out rules.jsonl

Tables come from a versioned collection's "table" chunks (the new pipeline's
row- and header-aware tables, read only), or from running the pipeline's own
layout step on a PDF (no OCR, no embedding, nothing written to Qdrant).
Every candidate is checked against the PDF's text layer (rules_verify.py).
Output: one JSON line per candidate, with the verdict; a summary on stderr.
"""
from __future__ import annotations

import argparse
import json
import math
import re
import os
import sys
from collections import Counter
from dataclasses import asdict

from . import pdf as P
from .rules_extract import EXTRACTOR_VERSION, TableIn, band_literal, claim_rows, extract, single_table_only
from .rules_verify import verify_merged, VERIFIER_VERSION, Verdict, verify


def parse_markdown(text: str) -> tuple:
    """A "table" chunk -> (caption, header rows, body rows)."""
    caption, header, body, seen_sep = [], [], [], False
    for line in text.splitlines():
        s = line.strip()
        if not s.startswith("|"):
            if not header and not body:
                caption.append(s)
            continue
        cells = [c.strip() for c in s.strip("|").split("|")]
        if all(set(c) <= set("-: ") and c for c in cells):
            seen_sep = True
            continue
        (body if seen_sep else header).append(cells)
    return " ".join(caption).strip(), header, body


def tables_from_chunks(chunks: list, document_id: str) -> list:
    """Group a document's "table" chunks by table id (a long table is cut into
    pieces, each with the header repeated) into TableIn."""
    groups: dict = {}
    for ch in chunks:
        if ch.get("kind") == "table" and ch.get("tableId"):
            groups.setdefault(ch["tableId"], []).append(ch)
    out = []
    for tid, pieces in groups.items():
        pieces.sort(key=lambda c: c.get("chunkIndex") or 0)
        caption, header, rows = "", [], []
        for k, ch in enumerate(pieces):
            cap, h, b = parse_markdown(ch.get("text") or "")
            if k == 0:
                caption, header = cap, h
            rows.extend(b)
        first = pieces[0]
        out.append(TableIn(document_id, first.get("fileName") or "", int(first.get("page") or 0),
                           int(first.get("pageEnd") or first.get("page") or 0), caption,
                           list(first.get("clausePath") or []), header, rows, tid))
    return merge_continuations(out)


def _hkey(header: list) -> list:
    return [[re.sub(r"\W+", "", c).lower() for c in h] for h in header if any(re.sub(r"\W+", "", c) for c in h)]


def merge_continuations(tables: list) -> list:
    """A table with no caption that starts on the page after another one ends,
    with the same header, is that table continued (the pipeline's stitching
    misses some): one logical table, so its rows keep the caption and the
    section above them."""
    tables = sorted(tables, key=lambda t: (t.page_start, t.table_id))
    out: list = []
    for t in tables:
        prev = out[-1] if out else None
        if (prev is not None and not t.caption.strip() and prev.page_end <= t.page_start <= prev.page_end + 1
                and _hkey(t.header) and _hkey(t.header)[-1:] == _hkey(prev.header)[-1:]):
            prev.rows.extend(t.rows)
            prev.page_end = max(prev.page_end, t.page_end)
            continue
        out.append(t)
    return out


def tables_from_pdf(path: str, document_id: str, file_name: str = "") -> list:
    """Run the pipeline's triage + layout + stitching on a PDF (no OCR)."""
    from . import chunk as C
    from . import layout as L
    from . import pipeline as PL
    from .config import Settings

    s = Settings()
    PL.OCR_WORKERS = 1
    audit = {"timings": {}, "languages": ["en"]}
    real_ocr = PL.ocr.ocr_image
    # No OCR here: a scanned page gives an empty, failed result and is dropped
    # (its rows could not be checked against a text layer anyway).
    PL.ocr.ocr_image = lambda *a, **k: PL.ocr.OcrResult("", 0.0, "skipped-in-rules-run", 0)
    try:
        blocks = PL.process_pdf(s, path, audit)
    finally:
        PL.ocr.ocr_image = real_ocr
    fails = audit.get("layout_failures") or []
    if fails:
        # The pipeline falls back to plain text when layout fails: no tables.
        print(json.dumps({"layout_failures": len(fails), "first": fails[0]}), file=sys.stderr)
    out, headings, n = [], [], 0
    for b in blocks:
        if b.kind == L.HEADING:
            headings = (headings + [b.text.strip()])[-3:]
        if b.kind != L.TABLE:
            continue
        n += 1
        header, body = C._header_for(b.table)
        out.append(TableIn(document_id, file_name or os.path.basename(path), b.table.page_start, b.table.page_end,
                           b.table.caption, list(headings), header, body, f"t{n}", list(b.table.issues)))
    return out


def record(c, v) -> dict:
    d = asdict(c)
    d["plotAreaRange"] = band_literal(c.plot_area)
    d["roadWidthRange"] = band_literal(c.road_width)
    for k in ("plot_area", "road_width"):
        d[k] = None if d[k] is None else [None if isinstance(x, float) and math.isinf(x) else x for x in d[k]]
    d.update(verified=v.ok, verify_reason=v.reason, verified_page=v.page, verified_lines=v.lines,
             extractor=EXTRACTOR_VERSION, verifier=VERIFIER_VERSION)
    return d


def run(tables: list, pdf_path: str, out_path: str) -> dict:
    doc = P.open_pdf(pdf_path)
    pages: dict = {}
    stats = Counter()
    try:
        with open(out_path, "w", encoding="utf-8") as f:
            cands, claims, rows_claimed = [], {}, {}
            for t in tables:
                got, skips = extract(t)
                cands.extend(got)
                for key, n in claim_rows(t).items():
                    claims.setdefault(key, set()).add(t.table_id)
                    rows_claimed[(t.table_id, key)] = n
                for k, n in skips.items():
                    stats["skip:" + k] += n
            labels: dict = {}
            for c in cands:
                labels.setdefault(c.table_id, []).append(c.sub_use)
            for c, single, why in single_table_only(cands, claims, rows_claimed):
                stats["candidates"] += 1
                if single:
                    for pg in range(c.page_start, c.page_end + 1):
                        if pg not in pages and 0 < pg <= len(doc):
                            pages[pg] = P.read_page(doc, pg - 1)
                    v = verify(c, pages)
                    if not v.ok and v.reason == "row_not_on_page":
                        v = verify_merged(c, pages, labels.get(c.table_id, []))
                else:
                    v = Verdict(False, why)
                stats["verified" if v.ok else "unverified:" + v.reason] += 1
                f.write(json.dumps(record(c, v), ensure_ascii=False) + "\n")
    finally:
        doc.close()
    stats["tables"] = len(tables)
    return dict(stats)


def scroll_chunks(collection: str, document_id: str) -> list:
    from .config import Settings
    from .store import Qdrant

    s = Settings()
    qd = Qdrant(s.qdrant_url, s.qdrant_key_file)
    out, offset = [], None
    while True:
        body = {"limit": 256, "with_payload": True, "with_vector": False,
                "filter": {"must": [{"key": "docId", "match": {"value": document_id}}, {"key": "kind", "match": {"value": "table"}}]}}
        if offset:
            body["offset"] = offset
        res = qd.call("POST", f"/collections/{collection}/points/scroll", body)["result"]
        out.extend(p["payload"] for p in res["points"])
        offset = res.get("next_page_offset")
        if not offset:
            return out


def main(argv=None):
    p = argparse.ArgumentParser(prog="forge_ingest.rules_cli")
    sub = p.add_subparsers(dest="cmd", required=True)
    q = sub.add_parser("qdrant")
    q.add_argument("--collection", required=True)
    d = sub.add_parser("dump")
    d.add_argument("--dump", required=True)
    f = sub.add_parser("pdf")
    f.add_argument("--save-tables", default="", help="also write the tables (JSON lines) to re-run without layout")
    t = sub.add_parser("tables")
    t.add_argument("--tables", required=True)
    f.add_argument("--file-name", default="", help="the registry file name (the local copy may be renamed)")
    for a in (q, d, f, t):
        a.add_argument("--pdf", required=True)
        a.add_argument("--out", required=True)
        a.add_argument("--doc-id", required=a not in (d, t))
    a = p.parse_args(argv)
    if a.cmd == "qdrant":
        tables = tables_from_chunks(scroll_chunks(a.collection, a.doc_id), a.doc_id)
    elif a.cmd == "dump":
        with open(a.dump, encoding="utf-8") as fh:
            chunks = [json.loads(line) for line in fh if line.strip()]
        doc_id = a.doc_id or next((c.get("docId") for c in chunks if c.get("docId")), "")
        tables = tables_from_chunks(chunks, doc_id)
    elif a.cmd == "tables":
        with open(a.tables, encoding="utf-8") as fh:
            tables = [TableIn(**json.loads(line)) for line in fh if line.strip()]
    else:
        tables = tables_from_pdf(a.pdf, a.doc_id, a.file_name)
        if a.save_tables:
            with open(a.save_tables, "w", encoding="utf-8") as fh:
                for tb in tables:
                    fh.write(json.dumps(asdict(tb), ensure_ascii=False) + "\n")
    stats = run(tables, a.pdf, a.out)
    print(json.dumps(stats, sort_keys=True), file=sys.stderr)


if __name__ == "__main__":
    main()
