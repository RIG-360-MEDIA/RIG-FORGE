"""Command line.

  python -m forge_ingest run --manifest m.json --corpus bylaws --day 20261208 [--limit N] [--match TEXT] [--shard k/n] [--dry]
  python -m forge_ingest summary --collection C
  python -m forge_ingest report --collection C --out DIR [--manifest m.json]
  python -m forge_ingest ocr-check --collection C --pages 40 --out DIR
  python -m forge_ingest gate --collection C --baseline trijya_bylaws_e5 --cases cases.json --out DIR
  python -m forge_ingest promote --collection C --alias bylaws_live --gate DIR/gate-C.json
  python -m forge_ingest rollback --alias bylaws_live
  python -m forge_ingest page-quality --manifest m.json --corpus bylaws [--sql out.sql]
  python -m forge_ingest reread --corpus bylaws [--first PATH ...] [--limit-docs N]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

from . import PARSER_VERSION
from . import chunk as C
from . import pipeline, store
from .config import Settings


def _work(settings: Settings, collection: str) -> str:
    d = os.path.join(settings.work_dir, collection)
    os.makedirs(d, exist_ok=True)
    return d


def cmd_run(a, s: Settings):
    manifest = json.load(open(a.manifest, encoding="utf-8"))
    docs = manifest["documents"]
    if a.match:
        docs = [d for d in docs if a.match.lower() in d["path"].lower()]
    if a.limit:
        docs = docs[: a.limit]
    k, n = (int(x) for x in a.shard.split("/"))
    docs = [d for i, d in enumerate(docs) if i % n == k]
    collection = store.collection_name(a.corpus, C.CHUNKER_NAME, a.day)
    work = _work(s, collection)
    state = pipeline.State(os.path.join(work, "state.db"))
    qd = store.Qdrant(s.qdrant_url, s.qdrant_key_file)
    if not a.dry:
        qd.ensure_versioned(collection, s.embed_dim)
    emb = store.Embedder(s, pipeline.log)
    pipeline.log(f"run {collection}: {len(docs)} documents (dry={a.dry}) parser={PARSER_VERSION}")
    name = ("audit-dry" if a.dry else "audit") + (f"-{k}of{n}" if n > 1 else "") + ".jsonl"
    with open(os.path.join(work, name), "a", encoding="utf-8") as audit:
        for k, meta in enumerate(docs, 1):
            if os.path.exists(os.path.join(work, "STOP")):
                pipeline.log("STOP file found: stopping between documents")
                break
            prev = state.get(meta["server"], meta["path"])
            if prev and prev[1] in ("done", "skipped", "duplicate") and not a.dry and not a.redo:
                continue
            # A near duplicate stays skipped while the copy it points at is read.
            if prev and prev[1] == "near_duplicate" and not a.dry and not a.redo:
                ref = state.db.execute("SELECT error FROM files WHERE server=? AND path=?", (meta["server"], meta["path"])).fetchone()
                if state.fingerprints.canonical_done(ref[0] if ref else ""):
                    continue
            res = pipeline.run_file(s, meta, collection, qd, emb, state, audit, dry=a.dry)
            pipeline.log(f"[{k}/{len(docs)}] {res['status']} {meta['path']} pages={res.get('page_count')} "
                         f"chunks={res.get('chunks')} t={res['timings'].get('total')}s {res.get('error', '')}")
    if not a.dry and n == 1:
        whole = not a.match and not a.limit
        cmd_summary(argparse.Namespace(collection=collection, manifest_documents=len(manifest["documents"]) if whole else None), s)


def cmd_triage(a, s: Settings):
    """Routes for one file without writing anything (ops and debugging)."""
    from collections import Counter

    from . import convert, pdf, triage

    tmp, sha, size, mime = pipeline.fetch(s, a.server, a.path, os.path.join(s.work_dir, "tmp"))
    try:
        doc = pdf.open_pdf(tmp)
        pages = [pdf.read_page(doc, i) for i in range(len(doc))]
        doc.close()
    finally:
        os.unlink(tmp)
    named = {sp.font for p in pages for sp in p.spans if sp.font and triage.LEGACY_FONT.search(sp.font)}
    kf = convert.legacy_fonts_for(pages, named, convert.kruti_fonts(pages))
    fonts = Counter(sp.font for p in pages for sp in p.spans)
    routes = Counter()
    for p in pages:
        route, why = triage.decide(triage.page_metrics(p, kf))
        routes[(route, why.split("(")[0].strip())] += 1
    print(json.dumps({"pages": len(pages), "kruti_fonts": sorted(kf), "fonts": fonts.most_common(8),
                      "routes": [[k[0], k[1], v] for k, v in routes.most_common()]}, ensure_ascii=False))


def cmd_survey(a, s: Settings):
    """Triage-only pass over a manifest: page routes for every file, written
    to work/<corpus>-survey.jsonl (deduplicated by SHA-256 in the report)."""
    manifest = json.load(open(a.manifest, encoding="utf-8"))
    path = os.path.join(s.work_dir, f"{manifest['corpus']}-survey.jsonl")
    seen = set()
    if os.path.exists(path):
        seen = {(r["server"], r["path"]) for r in map(json.loads, open(path, encoding="utf-8")) if r.get("status") == "done"}
    with open(path, "a", encoding="utf-8") as out:
        for k, meta in enumerate(manifest["documents"], 1):
            if (meta["server"], meta["path"]) in seen:
                continue
            r = pipeline.triage_file(s, meta, out)
            pipeline.log(f"[{k}/{len(manifest['documents'])}] {r['status']} {meta['path']} pages={r.get('page_count')}")


def cmd_page_quality(a, s: Settings):
    """Triage v2 over a manifest: one page_quality row per page of every PDF
    (work/page_quality.db), then the pages without a row (must be none) and
    the route distribution. Reads only; --sql writes the Postgres load script."""
    from . import page_quality as PQ

    manifest = json.load(open(a.manifest, encoding="utf-8"))
    pq = PQ.PageQualityStore(os.path.join(s.work_dir, "page_quality.db"), s.org)
    missing = []
    for k, meta in enumerate(manifest["documents"], 1):
        tmp = None
        try:
            tmp, sha, _, mime = pipeline.fetch(s, meta["server"], meta["path"], os.path.join(s.work_dir, "tmp"))
            if mime != "application/pdf":
                continue
            rows = PQ.rows_for_pdf(tmp, corpus=a.corpus, server=meta["server"], path=meta["path"], doc_id=meta.get("id"), sha256=sha)
            pq.upsert(rows)
            gap = pq.missing_pages(a.corpus, meta["server"], meta["path"], len(rows))
            missing += [f"{meta['server']}:{meta['path']}#{p}" for p in gap]
            pipeline.log(f"[{k}/{len(manifest['documents'])}] {len(rows)} pages {meta['path']}")
        except Exception as e:  # recorded, the walk goes on; the file has no rows and is listed
            missing.append(f"{meta['server']}:{meta['path']}#all ({type(e).__name__}: {str(e)[:120]})")
        finally:
            if tmp and os.path.exists(tmp):
                os.unlink(tmp)
    if a.sql:
        with open(a.sql, "w", encoding="utf-8") as f:
            f.write(PQ.to_sql(pq.rows(), s.org))
    print(json.dumps({"routes": pq.route_distribution(a.corpus), "pages_without_row": missing}, ensure_ascii=False))
    return 1 if missing else 0


def cmd_reread(a, s: Settings):
    """Re-read OCR / CONVERT pages from page_quality.db into work/reread/
    staging (plan ST3.03.04). Engines by the E1 decision (FORGE_OCR_ROUTING)."""
    from . import ocr_engines as E
    from . import page_quality as PQ
    from . import pdf, reread

    pq = PQ.PageQualityStore(os.path.join(s.work_dir, "page_quality.db"), s.org)
    by_doc = {}
    for server, path, page, route in pq.pages_to_reread(a.corpus):
        by_doc.setdefault((server, path), []).append(reread.RereadPage(page, route))
    first = set(a.first or [])
    order = sorted(by_doc, key=lambda k: (k[1] not in first, k))
    docs = [reread.RereadDoc(sv, pth, by_doc[(sv, pth)], a.corpus) for sv, pth in order][: a.limit_docs or None]
    routing = E.load_routing(os.environ.get("FORGE_OCR_ROUTING") or None)
    engines = {}

    def engine_for(doc, p):
        name = E.engine_for(p.route, p.stratum, routing)
        if name not in engines:
            engines[name] = E.build_engine(name, tesseract_cmd=s.tesseract_cmd, lang=s.ocr_lang)
        return engines[name]

    files = {}

    def render(doc, page):
        import io

        if doc.path not in files:
            for old in files.values():
                old[1].close()
                os.unlink(old[0])
            files.clear()
            tmp, _, _, _ = pipeline.fetch(s, doc.server, doc.path, os.path.join(s.work_dir, "tmp"))
            files[doc.path] = (tmp, pdf.open_pdf(tmp))
        buf = io.BytesIO()
        pdf.render_gray(files[doc.path][1], page - 1, s.ocr_dpi).save(buf, format="PNG")
        return buf.getvalue()

    w = os.path.join(s.work_dir, "reread")
    os.makedirs(w, exist_ok=True)
    job = reread.Job(state=reread.RereadState(os.path.join(w, "state.db")), sink=reread.SqliteStagingSink(os.path.join(w, "staging.db")),
                     engine_for=engine_for, render=render, lock_path=os.path.join(w, "reread.lock"),
                     slot_lock_path=os.path.expanduser(os.environ.get("FORGE_T7_SLOT_LOCK", "~/forge-ingest/t7-slot.lock")),
                     quality_store=pq, log=pipeline.log)
    try:
        print(json.dumps(job.run(docs)))
    finally:
        for tmp, d in files.values():
            d.close()
            os.unlink(tmp)


def cmd_summary(a, s: Settings):
    work = _work(s, a.collection)
    state = pipeline.State(os.path.join(work, "state.db"))
    qd = store.Qdrant(s.qdrant_url, s.qdrant_key_file)
    info = qd.info(a.collection)
    version = qd.call("GET", "/").get("version")
    summary = {
        "collection": a.collection, "embedder": s.embed_model, "dims": s.embed_dim, "queryPrefix": "query: ",
        "passagePrefix": s.passage_prefix, "chunker": C.CHUNKER_VERSION, "parserVersion": PARSER_VERSION,
        "qdrantVersion": version, "points": qd.count(a.collection), "expectedPoints": state.total_chunks(),
        "files": state.counts(), "manifestDocuments": getattr(a, "manifest_documents", None), "status": info.get("status"), "builtAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
    }
    with open(os.path.join(work, "build.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=1)
    print(json.dumps(summary))


def main(argv=None):
    p = argparse.ArgumentParser(prog="forge_ingest")
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--manifest", required=True)
    r.add_argument("--corpus", required=True)
    r.add_argument("--day", required=True)
    r.add_argument("--limit", type=int, default=0)
    r.add_argument("--match", default="")
    r.add_argument("--dry", action="store_true")
    r.add_argument("--redo", action="store_true")
    r.add_argument("--shard", default="0/1", help="k/n: this process takes documents i with i %% n == k")
    sv = sub.add_parser("survey")
    sv.add_argument("--manifest", required=True)
    sr = sub.add_parser("survey-report")
    sr.add_argument("--corpus", required=True)
    sr.add_argument("--out", required=True)
    tg = sub.add_parser("triage")
    tg.add_argument("--server", required=True)
    tg.add_argument("--path", required=True)
    sm = sub.add_parser("summary")
    sm.add_argument("--collection", required=True)
    rp = sub.add_parser("report")
    rp.add_argument("--collection", required=True)
    rp.add_argument("--out", required=True)
    oc = sub.add_parser("ocr-check")
    oc.add_argument("--collection", default="")
    oc.add_argument("--survey", default="", help="corpus name: take pages from its survey instead of a build")
    oc.add_argument("--pages", type=int, default=40)
    oc.add_argument("--out", required=True)
    g = sub.add_parser("gate")
    g.add_argument("--collection", required=True)
    g.add_argument("--baseline", required=True)
    g.add_argument("--cases", required=True)
    g.add_argument("--out", required=True)
    pr = sub.add_parser("promote")
    pr.add_argument("--collection", required=True)
    pr.add_argument("--alias", required=True)
    pr.add_argument("--gate", required=True)
    pr.add_argument("--no-snapshot", action="store_true")
    rb = sub.add_parser("rollback")
    rb.add_argument("--alias", required=True)
    pqp = sub.add_parser("page-quality")
    pqp.add_argument("--manifest", required=True)
    pqp.add_argument("--corpus", required=True)
    pqp.add_argument("--sql", default="")
    rr = sub.add_parser("reread")
    rr.add_argument("--corpus", required=True)
    rr.add_argument("--first", nargs="*", help="document paths read first (e.g. the Uttarakhand three)")
    rr.add_argument("--limit-docs", type=int, default=0)
    a = p.parse_args(argv)
    s = Settings()
    if a.cmd == "run":
        return cmd_run(a, s)
    if a.cmd == "survey":
        return cmd_survey(a, s)
    if a.cmd == "survey-report":
        from . import report
        return report.survey(s, a.corpus, a.out)
    if a.cmd == "triage":
        return cmd_triage(a, s)
    if a.cmd == "summary":
        return cmd_summary(a, s)
    if a.cmd == "page-quality":
        return cmd_page_quality(a, s)
    if a.cmd == "reread":
        return cmd_reread(a, s)
    if a.cmd == "report":
        from . import report
        return report.write(s, a.collection, a.out)
    if a.cmd == "ocr-check":
        from . import report
        return report.ocr_check(s, a.collection, a.pages, a.out, survey_corpus=a.survey)
    from . import promote
    if a.cmd == "gate":
        return promote.gate(s, a.collection, a.baseline, a.cases, a.out)
    if a.cmd == "promote":
        return promote.promote(s, a.collection, a.alias, a.gate, snapshot=not a.no_snapshot)
    if a.cmd == "rollback":
        return promote.rollback(s, a.alias)


if __name__ == "__main__":
    sys.exit(main())
