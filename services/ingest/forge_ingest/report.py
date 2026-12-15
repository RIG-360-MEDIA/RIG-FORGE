"""Page-quality report (gap E2 "page-quality report per file"; plan G3
validation) and the OCR sanity check (CER on pages whose text is known)."""
from __future__ import annotations

import csv
import json
import os
import random
import re
import statistics as st
from collections import Counter

from . import ocr, pdf, pipeline, struct_v2
from .tables import rows_floor
from .config import Settings

ROUTES = ("keep", "convert", "ocr", "ocr_failed", "ocr_no_text", "empty", "id_page", "office")


def _records(s: Settings, collection: str) -> list:
    import glob

    last = {}
    files = sorted(glob.glob(os.path.join(s.work_dir, collection, "audit.jsonl")) + glob.glob(os.path.join(s.work_dir, collection, "audit-*of*.jsonl")))
    for path in files:
        with open(path, encoding="utf-8") as f:
            for line in f:
                r = json.loads(line)
                prev = last.get((r["server"], r["path"]))
                if prev is None or prev["status"] != "done" or r["status"] == "done":
                    last[(r["server"], r["path"])] = r
    return list(last.values())


def _q(vals: list, p: float):
    if not vals:
        return None
    vals = sorted(vals)
    return vals[min(len(vals) - 1, int(p * len(vals)))]


def _still_issue(issue: str) -> bool:
    """rows_missing was tightened after the first files (wrapped cells): apply
    today's rule to issues recorded by older runs."""
    m = re.match(r"rows_missing: (\d+) rows for (\d+) text lines", issue)
    if not m:
        return True
    rows, lines = int(m.group(1)), int(m.group(2))
    return lines >= 12 and rows < rows_floor(lines)


def summarise(recs: list) -> dict:
    status = Counter(r["status"] for r in recs)
    routes, reasons = Counter(), Counter()
    with_text, garbage, scans = 0, 0, 0
    ocr_conf, ocr_cat, repeats, conv_cer = [], 0, 0, []
    tables_found = tables_multi = 0
    failing = []
    chunks = Counter()
    timing = Counter()
    for r in recs:
        for k, v in (r.get("chunks") or {}).items():
            chunks[k] += v
        for k, v in (r.get("timings") or {}).items():
            timing[k] += v
        for p in r.get("pages") or []:
            routes[p["r"]] += 1
            reasons[(p["r"], p["why"].split(":")[0].split("(")[0].strip())] += 1
            m = p.get("m") or {}
            scan = m.get("image_coverage", 0) >= 0.7 and m.get("invisible_share", 0) >= 0.5
            scans += 1 if scan or (m.get("chars", 0) < 20 and p["r"] in ("ocr", "ocr_failed", "ocr_no_text")) else 0
            if m.get("chars", 0) >= 20 and not scan:
                with_text += 1  # a visible text layer of its own
                if p["r"] not in ("keep", "id_page"):
                    garbage += 1
            o = p.get("ocr")
            if o:
                ocr_conf.append(o["conf"])
                ocr_cat += 1 if o.get("catastrophic") else 0
                repeats += o.get("repeats_cut", 0)
            if "convert_vs_ocr_cer" in p:
                conv_cer.append(p["convert_vs_ocr_cer"])
        for t in r.get("tables") or []:
            t = {**t, "issues": [i for i in t["issues"] if _still_issue(i)]}  # validators as of today
            tables_found += 1
            tables_multi += 1 if t["pieces"] > 1 else 0
            if t["issues"]:
                failing.append({"server": r["server"], "path": r["path"], **t})
    pages = sum(routes.values())
    return {
        "files": dict(status), "pages": pages, "routes": dict(routes),
        "route_share": {k: round(v / max(1, pages), 4) for k, v in routes.items()},
        "top_reasons": [{"route": k[0], "reason": k[1], "pages": v} for k, v in reasons.most_common(15)],
        "garbage_text_layer_rate": round(garbage / max(1, with_text), 4),
        "pages_with_own_text_layer": with_text, "scanned_pages": scans,
        "unreadable_after_pipeline_rate": round(routes.get("ocr_failed", 0) / max(1, pages), 4),
        "ocr": {"pages": len(ocr_conf), "conf_median": _q(ocr_conf, 0.5), "conf_p10": _q(ocr_conf, 0.1),
                "catastrophic": ocr_cat, "repeat_lines_cut": repeats},
        "convert_vs_ocr_cer": {"sampled": len(conv_cer), "median": _q(conv_cer, 0.5), "p90": _q(conv_cer, 0.9)},
        "tables": {"found": tables_found, "multi_page_stitched": tables_multi, "failed_validation": len(failing)},
        "chunks": dict(chunks), "seconds": {k: round(v) for k, v in timing.items()},
        "failing_tables": failing,
        # struct v2 (plan S2.06): clause paths, header-less rows, garbled prefixes, review queue
        **({"struct": struct_v2.sum_stats(r.get("struct") for r in recs),
            "table_review_rows": sum(len(r.get("table_review") or []) for r in recs)} if any(r.get("struct") for r in recs) else {}),
        "failed_files": [{"path": r["path"], "error": r.get("error")} for r in recs if r["status"] == "failed"],
    }


def write(s: Settings, collection: str, out: str) -> int:
    os.makedirs(out, exist_ok=True)
    recs = _records(s, collection)
    summ = summarise(recs)
    failing = summ.pop("failing_tables")
    with open(os.path.join(out, "page-quality.json"), "w", encoding="utf-8") as f:
        json.dump({"collection": collection, **summ}, f, indent=1, ensure_ascii=False)
    with open(os.path.join(out, "tables-review.json"), "w", encoding="utf-8") as f:
        json.dump(failing, f, indent=1, ensure_ascii=False)
    with open(os.path.join(out, "per-file.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["server", "path", "status", "pages", *ROUTES, "tables", "tables_failed", "chunks", "seconds", "error"])
        for r in sorted(recs, key=lambda r: r["path"]):
            rc = Counter(p["r"] for p in r.get("pages") or [])
            tabs = r.get("tables") or []
            w.writerow([r["server"], r["path"], r["status"], r.get("page_count"), *[rc.get(k, 0) for k in ROUTES],
                        len(tabs), sum(1 for t in tabs if t["issues"]), sum((r.get("chunks") or {}).values()),
                        (r.get("timings") or {}).get("total"), r.get("error", "")])
    if "struct" in summ:  # build-report-clause-stats.json (ST2.06.01/02/03 evidence)
        with open(os.path.join(out, "build-report-clause-stats.json"), "w", encoding="utf-8") as f:
            json.dump({"collection": collection, **summ["struct"], "table_review_rows": summ["table_review_rows"]}, f, indent=1, ensure_ascii=False)
        with open(os.path.join(out, "table-review.jsonl"), "w", encoding="utf-8") as f:
            for r in recs:
                for row in r.get("table_review") or []:
                    f.write(json.dumps(row, ensure_ascii=False) + "\n")
    with open(os.path.join(out, "page-quality.md"), "w", encoding="utf-8") as f:
        f.write(_markdown(collection, summ, failing))
    print(json.dumps({k: summ[k] for k in ("files", "pages", "route_share", "garbage_text_layer_rate", "tables", "chunks")}, ensure_ascii=False))
    return 0


def _markdown(collection: str, s: dict, failing: list) -> str:
    pages = s["pages"] or 1
    lines = [f"# Page-quality report: {collection}", "",
             f"Files: {s['files']}. Pages: {s['pages']}.", "", "## Pages per route", "", "| Route | Pages | Share |", "|---|---|---|"]
    for k, v in sorted(s["routes"].items(), key=lambda kv: -kv[1]):
        lines.append(f"| {k} | {v} | {v / pages:.1%} |")
    lines += ["", f"- Garbage text-layer rate: **{s['garbage_text_layer_rate']:.1%}** of the {s['pages_with_own_text_layer']} pages with a visible text layer of their own could not be kept as is (legacy font, broken Unicode, not language); {s['scanned_pages']} scanned pages are counted apart",
              f"- Unreadable after the pipeline (OCR failed, not indexed, listed for review): **{s['unreadable_after_pipeline_rate']:.1%}**",
              f"- OCR: {s['ocr']}", f"- Kruti conversion vs OCR sample (CER): {s['convert_vs_ocr_cer']}",
              f"- Tables: {s['tables']}", f"- Chunks: {s['chunks']}", f"- Seconds by step (sum over files): {s['seconds']}", "",
              "## Top reasons", "", "| Route | Reason | Pages |", "|---|---|---|"]
    lines += [f"| {r['route']} | {r['reason']} | {r['pages']} |" for r in s["top_reasons"]]
    issues = Counter(i.split(":")[0] for t in failing for i in t["issues"])
    lines += ["", "## Tables failing validation (full list: tables-review.json)", "", f"By issue: {dict(issues)}", ""]
    lines += [f"- {t['path'].rsplit('/', 1)[-1]} p.{t['pages'][0]}-{t['pages'][1]} ({t['rows']}x{t['cols']}, {t['pieces']} piece(s)): {'; '.join(t['issues'][:3])}"
              for t in failing[:25]]
    if s["failed_files"]:
        lines += ["", "## Failed files", ""] + [f"- {x['path']}: {x['error']}" for x in s["failed_files"]]
    return "\n".join(lines) + "\n"


def ocr_check(s: Settings, collection: str, n: int, out: str, survey_corpus: str = "") -> int:
    """CER of Tesseract (hin+eng, the production settings) against pages whose
    text is known, rendered and OCR'd: Unicode Hindi pages, Kruti pages
    (reference = our conversion, so this also measures how far conversion and
    OCR agree) and English pages, a third each. Reading-order differences inflate CER, so word recall (share of
    the text layer's words found in the OCR) is reported as well."""
    if survey_corpus:  # pages from the triage-only survey of the whole corpus
        path = os.path.join(s.work_dir, f"{survey_corpus}-survey.jsonl")
        recs = [r for r in map(json.loads, open(path, encoding="utf-8")) if r.get("status") == "done"]
    else:
        recs = [r for r in _records(s, collection) if r["status"] == "done" and r.get("mime") == "application/pdf"]
    hindi, english, kruti = [], [], []
    for r in recs:
        for p in r.get("pages") or []:
            m = p.get("m") or {}
            if p["r"] == "convert" and m.get("chars", 0) >= 200:
                kruti.append((r, p["p"]))
                continue
            if p["r"] != "keep" or m.get("chars", 0) < 200:
                continue
            if m.get("deva_share", 0) >= 0.3:
                hindi.append((r, p["p"]))
            elif m.get("deva_share", 0) < 0.05 and m.get("dict_hit", 0) >= 0.4 and m.get("chars", 0) >= 300:
                english.append((r, p["p"]))
    rnd = random.Random(20261208)
    third = max(1, n // 3)
    picked = {"hi": rnd.sample(hindi, min(len(hindi), third)), "hi-kruti": rnd.sample(kruti, min(len(kruti), third))}
    picked["en"] = rnd.sample(english, min(len(english), n - len(picked["hi"]) - len(picked["hi-kruti"])))
    rows = []
    for script, items in picked.items():
        for r, page_no in items:
            tmp, *_ = pipeline.fetch(s, r["server"], r["path"], os.path.join(s.work_dir, "tmp"))
            try:
                doc = pdf.open_pdf(tmp)
                try:
                    if script == "hi-kruti":  # reference: our own Kruti conversion
                        pages = [pdf.read_page(doc, i) for i in range(len(doc))]
                        _, _, texts, _ = pipeline.triage_pages(pages)
                        ref = texts.get(page_no - 1, "")
                    else:
                        ref = pdf.read_page(doc, page_no - 1).text
                    res = ocr.ocr_image(pdf.render_gray(doc, page_no - 1, s.ocr_dpi), s.ocr_lang, s.tesseract_cmd)
                finally:
                    doc.close()
            finally:
                os.unlink(tmp)
            ref_words = set(ref.split())
            recall = len(ref_words & set(res.text.split())) / max(1, len(ref_words))
            rows.append({"path": r["path"], "page": page_no, "script": script,
                         "cer": round(ocr.cer(ref, res.text), 4), "word_recall": round(recall, 4), "conf": res.confidence})
    out_rows = {}
    for script in ("hi", "hi-kruti", "en"):
        sub = [x for x in rows if x["script"] == script]
        if sub:
            cers = [x["cer"] for x in sub]
            out_rows[script] = {"pages": len(sub), "cer_median": round(st.median(cers), 4), "cer_p90": _q(cers, 0.9),
                                "catastrophic_cer_over_0.3": sum(1 for c in cers if c > 0.3),
                                "word_recall_median": round(st.median(x["word_recall"] for x in sub), 4)}
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "ocr-check.json"), "w", encoding="utf-8") as f:
        json.dump({"engine": f"tesseract {s.ocr_lang} @ {s.ocr_dpi} dpi (best of plain/clean)", "summary": out_rows, "pages": rows},
                  f, indent=1, ensure_ascii=False)
    print(json.dumps(out_rows))
    return 0


def survey(s: Settings, corpus: str, out: str) -> int:
    """Page routes for the whole corpus from the triage-only survey (one
    record per distinct file content: copies with the same SHA-256 count once)."""
    path = os.path.join(s.work_dir, f"{corpus}-survey.jsonl")
    recs, by_sha, dups = {}, set(), 0
    for line in open(path, encoding="utf-8"):
        r = json.loads(line)
        recs[(r["server"], r["path"])] = r
    unique = []
    for r in recs.values():
        sha = r.get("sha256")
        if r.get("status") == "done" and sha in by_sha:
            dups += 1
            continue
        by_sha.add(sha)
        unique.append(r)
    summ = summarise(unique)
    summ.pop("failing_tables")
    fonts = Counter(f for r in unique for f in (r.get("kruti_fonts") or []))
    legacy_docs = sum(1 for r in unique if any(p["r"] == "convert" or "legacy" in p["why"] for p in r.get("pages") or []))
    summ.update({"documents_listed": len(recs), "duplicate_copies": dups, "documents_with_legacy_font_pages": legacy_docs,
                 "not_pdf": [r["path"] for r in unique if r.get("status") == "not_pdf"],
                 "kruti_font_names": fonts.most_common(10)})
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "survey-page-routes.json"), "w", encoding="utf-8") as f:
        json.dump({"corpus": corpus, "mode": "triage only (no OCR / layout)", **summ}, f, indent=1, ensure_ascii=False)
    with open(os.path.join(out, "survey-per-file.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["server", "path", "status", "pages", *ROUTES, "duplicate_of_listed"])
        for r in sorted(recs.values(), key=lambda r: r["path"]):
            rc = Counter(p["r"] for p in r.get("pages") or [])
            w.writerow([r["server"], r["path"], r["status"], r.get("page_count"), *[rc.get(k, 0) for k in ROUTES], r not in unique])
    print(json.dumps({k: summ[k] for k in ("files", "pages", "routes", "garbage_text_layer_rate", "documents_listed", "duplicate_copies")}, ensure_ascii=False))
    return 0
