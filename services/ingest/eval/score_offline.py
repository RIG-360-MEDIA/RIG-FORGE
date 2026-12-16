"""OFFLINE scoring of three chunkings against the corrected gold (no embeddings).

Arms (same documents, same gold units):
  A  current production chunks (oracle/chunks.jsonl of 13 Dec: 93,265 chunks,
     1,200 chars + 150 overlap, own extraction), restricted to the documents
     that are in the corpus.
  B  control: the old algorithm (lib/rag/chunk.ts chunkText, ported) run on the
     SAME text this corpus run read, so B vs C isolates the chunking and A vs B
     the text source. F-08 (< 40 letters dropped) applied as in production.
  C  meaning chunks (this step).

Metrics
  (a) target coverage: share of gold quotes fully inside ONE chunk. Strict =
      normalised quote is a substring of the normalised chunk text; fuzzy =
      rapidfuzz partial_ratio >= 88 (the resolver's rule).
  (b) table-row integrity: share of parsed table rows (sample) whose cells all
      sit in ONE chunk (strict: contiguous and in order; loose: all cells,
      any order), and with the column header in that chunk.
  (c) chunk count and size distribution.
  (d) share of gold targets that sit in a table row (a parsed row on the cited
      page matches the quote) and are inside one chunk that also holds the
      column header.
Caveat printed with the results: the table reference is the same parse the
chunker used, so (b)/(d) for C measure the chunker, not the table parser.
"""
from __future__ import annotations

import collections
import glob
import json
import os
import random
import re
import statistics
import sys
import unicodedata

from rapidfuzz import fuzz, process

STEP0 = "D:/dev/_output/rig-forge/2026-12-16/step0"
REG = "D:/dev/_output/rig-forge/2026-12-08/registry-review/work"
CORPUS = STEP0 + "/step5/corpus"
VARIANT = os.environ.get("MV", "rows")
ONLY = set(os.environ.get("DOCS", "").split()) or None
PROD = "D:/dev/_output/rig-forge/2026-12-13/diagnosis/oracle/chunks.jsonl"
GOLD = STEP0 + "/rescore/corrected-gold.jsonl"
OUT = STEP0 + "/step5"
THRESH = 88.0


def norm(s):
    out = []
    for ch in unicodedata.normalize("NFKC", s or "").lower():
        cat = unicodedata.category(ch)
        if cat == "Nd":
            out.append(str(unicodedata.digit(ch, 0)))
        elif cat[0] in "LNM":
            out.append(ch)
    return "".join(out)


def letters(s):
    return sum(1 for ch in s if unicodedata.category(ch)[0] in "LM")


# -- the old algorithm (lib/rag/chunk.ts chunkText), ported -------------------

def old_chunk_text(text, target=1200, overlap=150):
    clean = unicodedata.normalize("NFC", text).replace("\r\n", "\n").strip()
    if not clean:
        return []
    paras = [p.strip() for p in re.split(r"\n{2,}", clean) if p.strip()]
    pieces = []
    for p in paras:
        if len(p) <= target:
            pieces.append(p)
            continue
        i = 0
        while i < len(p):
            end = min(len(p), i + target)
            pieces.append(p[i:end])
            if end >= len(p):
                break
            nxt = end - overlap
            i = nxt if nxt > i else end
    chunks, buf = [], ""
    for piece in pieces:
        cand = f"{buf}\n\n{piece}" if buf else piece
        if len(cand) > target and buf:
            chunks.append(buf)
            buf = buf[max(0, len(buf) - overlap):] + "\n\n" + piece
        else:
            buf = cand
    if buf.strip():
        chunks.append(buf.strip())
    return chunks


# -- data ---------------------------------------------------------------------

def load_meta():
    meta = {}
    for f in glob.glob(REG + "/batch-b*.json") + [REG + "/states-dump.json"]:
        for x in json.load(open(f, encoding="utf-8")):
            if isinstance(x, dict) and "id" in x:
                meta[x["id"]] = x
    return meta


def load_arms(doc_ids, meta):
    names = {meta.get(d, {}).get("fileName") for d in doc_ids}
    prod = collections.defaultdict(list)
    for l in open(PROD, encoding="utf-8"):
        r = json.loads(l)
        if r["fileName"] in names:
            prod[r["fileName"]].append(r["text"])
    arms = {"A": {}, "B": {}, "C": {}}
    for d in doc_ids:
        dd = f"{CORPUS}/{d}"
        c = [json.loads(l) for l in open(f"{dd}/chunks.{VARIANT}.jsonl", encoding="utf-8")]
        arms["C"][d] = [(x["text"], x) for x in c]
        pages = json.load(open(dd + "/pages.json", encoding="utf-8"))
        b = [t for t in old_chunk_text("\n\n".join(pages)) if letters(t) >= 40]
        arms["B"][d] = [(t, None) for t in b]
    for d in doc_ids:
        fn = meta.get(d, {}).get("fileName")
        arms["A"][d] = [(t, None) for t in prod.get(fn, [])]
    return arms


def contained(qn, chunks):
    """(strict, fuzzy) hit lists of chunk indexes. Fuzzy runs only when no chunk
    holds the quote exactly, as one C++ loop with a cutoff."""
    strict = [i for i, (t, _) in enumerate(chunks) if qn in t["n"]]
    if strict:
        return strict, strict
    need = 0.85 * len(qn)
    idx = [i for i, (t, _) in enumerate(chunks) if len(t["n"]) >= need]
    hits = process.extract(qn, [chunks[i][0]["n"] for i in idx], scorer=fuzz.partial_ratio, score_cutoff=THRESH, limit=None)
    return [], sorted(idx[h[2]] for h in hits)


def prep(arms):
    for a in arms.values():
        for d, ch in a.items():
            a[d] = [({"n": norm(t)}, x) if False else ({"n": norm(t), "t": t}, x) for t, x in ch]
    return arms


def pct(a, b):
    return round(100 * a / b, 1) if b else None


def dist(sizes):
    if not sizes:
        return {}
    s = sorted(sizes)
    q = lambda p: s[min(len(s) - 1, int(len(s) * p))]
    return {"n": len(s), "mean": round(statistics.mean(s)), "p10": q(0.1), "p50": q(0.5), "p90": q(0.9), "max": s[-1], "min": s[0],
            "share_lt100": pct(sum(1 for x in s if x < 100), len(s)), "share_gt1500": pct(sum(1 for x in s if x > 1500), len(s))}


def main():
    meta = load_meta()
    kruti = {x["doc"] for x in json.load(open(STEP0 + "/kruti/docs-coverage.json"))}
    done = [os.path.basename(p) for p in glob.glob(CORPUS + "/*") if os.path.exists(f"{p}/chunk.{VARIANT}.done") and (ONLY is None or os.path.basename(p) in ONLY)]
    arms = prep(load_arms(done, meta))
    byname = collections.defaultdict(list)
    for d in done:
        byname[meta.get(d, {}).get("fileName")].append(d)
    # gold units
    units = {}
    for l in open(GOLD, encoding="utf-8"):
        r = json.loads(l)
        if not r.get("scored"):
            continue
        for e in r.get("evidence") or []:
            if e.get("quote") and e["file"] in byname:
                units[(e["file"], norm(e["quote"]))] = e
    tables = {d: [json.loads(l) for l in open(f"{CORPUS}/{d}/tables.jsonl", encoding="utf-8")] for d in done}

    # table reference: parsed rows by doc/page, with their header cells
    def rows_of(d):
        for t in tables[d]:
            hr = t["header_rows"] or (1 if len(t["rows"]) >= 2 and sum(ch.isalpha() for ch in " ".join(t["rows"][0])) >= 3 else 0)
            hdr = [norm(c) for r in t["rows"][:hr] for c in r if norm(c)]
            for r in t["rows"][hr:]:
                cells = [norm(c) for c in r if norm(c)]
                if len(cells) >= 2:
                    yield t["page"], cells, hdr

    rows_by_page = {d: collections.defaultdict(list) for d in done}
    for d in done:
        for pg, cells, hdr in rows_of(d):
            rows_by_page[d][pg].append(("".join(cells), cells, hdr))

    per_unit, cov = [], collections.defaultdict(lambda: collections.Counter())
    for (fname, qn), e in units.items():
        if len(qn) < 4:
            continue
        docs = byname[fname]
        is_k = any(d in kruti for d in docs)
        page = int(e.get("page") or 0)
        # table target: a parsed row on the cited page matches the quote
        tt = None
        for d in docs:
            for rn, cells, hdr in rows_by_page[d].get(page, []):
                if qn in rn or rn in qn and len(rn) >= 0.5 * len(qn) or (len(rn) >= 8 and fuzz.partial_ratio(qn, rn) >= THRESH):
                    tt = hdr
                    break
            if tt is not None:
                break
        rec = {"file": fname, "page": page, "kind": e.get("kind"), "kruti": is_k, "qlen": len(qn), "table_target": tt is not None}
        for arm in "ABC":
            sh, fh, hh = 0, 0, 0
            for d in docs:
                ch = arms[arm][d]
                s, f = contained(qn, ch)
                sh += bool(s)
                fh += bool(f)
                if tt is not None and f:
                    hh += any(all(h in ch[i][0]["n"] for h in tt) for i in f) if tt else 0
            rec[arm] = {"strict": bool(sh), "fuzzy": bool(fh), "with_header": bool(hh) if tt is not None else None}
        # why C misses: the quote is nowhere in C's text (text lost or read differently)
        # vs split across two or more C chunks vs present in one chunk
        if not rec["C"]["fuzzy"]:
            allc = "".join(t["n"] for d in docs for t, _ in arms["C"][d])
            allb = "".join(t["n"] for d in docs for t, _ in arms["B"][d])
            has = lambda hay: qn in hay or (len(hay) < 400000 and fuzz.partial_ratio(qn, hay) >= THRESH)
            rec["C_miss"] = "split_across_chunks" if has(allc) else "not_in_C_text"
            rec["C_miss_B_has_text"] = bool(has(allb))
            rec["quote"] = e.get("quote", "")[:160]
        per_unit.append(rec)

    # table-row integrity on a sample of parsed rows
    rnd = random.Random(20261216)
    allrows = [(d, pg, cells, hdr) for d in done for pg, rs in rows_by_page[d].items() for _, cells, hdr in rs]
    sample = rnd.sample(allrows, min(1500, len(allrows)))
    integ = {a: collections.Counter() for a in "ABC"}
    for d, pg, cells, hdr in sample:
        joined = "".join(cells)
        fn = meta.get(d, {}).get("fileName")
        for arm in "ABC":
            docs = [d] if arm != "A" else byname[fn]
            hit_s = hit_l = hit_h = False
            for dd in docs:
                for t, _ in arms[arm][dd]:
                    n = t["n"]
                    if joined in n:
                        hit_s = hit_l = True
                        hit_h = hit_h or all(h in n for h in hdr)
                    elif not hit_l and all(c in n for c in cells):
                        hit_l = True
                        hit_h = hit_h or all(h in n for h in hdr)
                if hit_s and hit_h:
                    break
            integ[arm]["n"] += 1
            integ[arm]["strict"] += hit_s
            integ[arm]["loose"] += hit_l
            integ[arm]["with_header"] += (hit_s or hit_l) and hit_h

    res = {"documents": len(done), "kruti_documents": len([d for d in done if d in kruti]), "gold_units_in_corpus": len(per_unit)}
    def agg(f):
        out = {}
        for arm in "ABC":
            sel = [u for u in per_unit if f(u)]
            out[arm] = {"n": len(sel), "strict": pct(sum(u[arm]["strict"] for u in sel), len(sel)), "fuzzy": pct(sum(u[arm]["fuzzy"] for u in sel), len(sel))}
        return out
    res["coverage_all"] = agg(lambda u: True)
    res["coverage_text_docs"] = agg(lambda u: not u["kruti"])
    res["coverage_kruti_docs"] = agg(lambda u: u["kruti"])
    for k in ("table_row", "sentence"):
        res[f"coverage_kind_{k}"] = agg(lambda u, k=k: u["kind"] == k)
    res["coverage_table_targets"] = agg(lambda u: u["table_target"])
    res["coverage_non_table_targets"] = agg(lambda u: not u["table_target"])
    tt = [u for u in per_unit if u["table_target"]]
    res["d_table_targets"] = {arm: {"n": len(tt), "in_one_chunk_fuzzy": pct(sum(u[arm]["fuzzy"] for u in tt), len(tt)),
                                    "in_one_chunk_with_header": pct(sum(bool(u[arm]["with_header"]) for u in tt), len(tt))} for arm in "ABC"}
    res["b_table_row_integrity"] = {arm: {"rows_sampled": integ[arm]["n"], "strict_one_chunk": pct(integ[arm]["strict"], integ[arm]["n"]),
                                          "loose_one_chunk": pct(integ[arm]["loose"], integ[arm]["n"]),
                                          "one_chunk_with_header": pct(integ[arm]["with_header"], integ[arm]["n"])} for arm in "ABC"}
    res["c_sizes_chars"] = {arm: dist([len(t["t"]) for d in done for t, _ in arms[arm][d]]) for arm in "ABC"}
    kinds = collections.Counter(x["kind"] for d in done for _, x in arms["C"][d])
    res["c_kinds"] = dict(kinds)
    res["c_with_embed_header_extra_chars_mean"] = round(statistics.mean(len(x["context_header"]) for d in done for _, x in arms["C"][d]))
    miss = [u for u in per_unit if "C_miss" in u]
    res["c_misses"] = {"n": len(miss), "split_across_chunks": sum(u["C_miss"] == "split_across_chunks" for u in miss),
                       "not_in_C_text": sum(u["C_miss"] == "not_in_C_text" for u in miss),
                       "not_in_C_text_but_in_B_text": sum(u["C_miss"] == "not_in_C_text" and u["C_miss_B_has_text"] for u in miss),
                       "not_in_C_text_and_not_in_B_text": sum(u["C_miss"] == "not_in_C_text" and not u["C_miss_B_has_text"] for u in miss)}
    # lost vs kept
    lost = [u for u in per_unit if u["A"]["fuzzy"] and not u["C"]["fuzzy"]]
    gain = [u for u in per_unit if u["C"]["fuzzy"] and not u["A"]["fuzzy"]]
    res["units_in_A_not_C"] = len(lost)
    res["units_in_C_not_A"] = len(gain)
    res["units_in_B_not_C"] = len([u for u in per_unit if u["B"]["fuzzy"] and not u["C"]["fuzzy"]])
    res["units_in_C_not_B"] = len([u for u in per_unit if u["C"]["fuzzy"] and not u["B"]["fuzzy"]])
    json.dump(res, open(f"{OUT}/offline-results.{VARIANT}.json", "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    with open(f"{OUT}/per-unit.{VARIANT}.jsonl", "w", encoding="utf-8") as f:
        for u in per_unit:
            f.write(json.dumps(u, ensure_ascii=False) + "\n")
    print(json.dumps(res, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
