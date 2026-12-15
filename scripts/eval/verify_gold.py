"""Code check of gold test items (RC7): every quote must be on the cited page,
and every expected figure must be in its quote.

  python verify_gold.py --items drafts/up.jsonl --pack registry-pack.json --cache <dir with <id>.pdf> --survey bylaws-survey.jsonl --out checked/up.jsonl

For each item, writes `code_check` = one of:
  verified        every quote found on its page (text layer) and the figure is in a quote
  quotes_ok_derived  quotes found; the answer is worked out from them (a calculation,
                  yes/no, comparison or sentence): the blind labellers check it
  scan            the page has no usable text layer (survey route ocr/convert/empty):
                  the quote cannot be checked by code; the blind labellers decide
  quote_missing   a quote is not on its page (the item is rejected)
  value_missing   the expected figure is in no quote (the item is rejected)
  file_missing    the cited file is not in the cache
  no_evidence     an answerable item without evidence (rejected)
Items whose expected behaviour is abstain or clarify need no figure.

Matching: NFC, Devanagari digits to ASCII, whitespace collapsed, case folded,
then exact containment, else the best window of the page with a character
similarity of at least 0.90 (difflib), so a PDF's broken line joins and
hyphenation do not reject a true quote. Prints counts only.
"""
from __future__ import annotations

import argparse
import collections
import difflib
import json
import os
import re
import sys
import unicodedata

DEVA_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")


def norm(s: str) -> str:
    s = unicodedata.normalize("NFC", s or "").translate(DEVA_DIGITS)
    s = s.replace("­", "").replace("‌", "").replace("‍", "")
    s = re.sub(r"[‐‑‒–—]", "-", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip().casefold()


def squash(s: str) -> str:
    """Letters and digits only: for PDFs whose text layer drops spaces or adds them inside words."""
    return re.sub(r"[^\w]", "", norm(s))


def found(quote: str, page_text: str, threshold: float = 0.90) -> bool:
    q, p = norm(quote), norm(page_text)
    if not q:
        return False
    if q in p:
        return True
    qs, ps = squash(quote), squash(page_text)
    if qs and qs in ps:
        return True
    if len(qs) < 12:
        return False
    # Best window of the squashed page against the squashed quote.
    n = len(qs)
    best = 0.0
    sm = difflib.SequenceMatcher(autojunk=False)
    sm.set_seq2(qs)
    step = max(1, n // 4)
    for i in range(0, max(1, len(ps) - n + 1), step):
        sm.set_seq1(ps[i:i + n])
        if sm.real_quick_ratio() < threshold:
            continue
        r = sm.ratio()
        best = max(best, r)
        if best >= threshold:
            return True
    return False


def value_in(value: str, quotes: list[str]) -> bool:
    v = norm(value)
    if not v:
        return False
    nums = re.findall(r"\d+(?:\.\d+)?", v)
    joined = " ".join(norm(q) for q in quotes)
    if v in joined:
        return True
    # "2.0" printed as "2", "1.50" as "1.5": compare numbers as numbers.
    qnums = {float(x) for x in re.findall(r"\d+(?:\.\d+)?", joined)}
    return bool(nums) and all(float(n) in qnums for n in nums)


DERIVED_CATEGORIES = {"numeric_compute", "comparison", "multi_hop", "text_rule"}


def derived(it: dict) -> bool:
    """The expected answer is worked out from the quotes, not printed in one."""
    exp = it.get("expected") or {}
    return bool(exp.get("computed")) or it.get("type") in ("text", "boolean") or it.get("category") in DERIVED_CATEGORIES


def schema_v2_check(path: str, legacy_ok: bool = False) -> int:
    """--schema-v2: every item against gold schema v2 (scripts/eval/gold_v2.py); prints counts, exit 1 on any violation."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from gold_v2 import violations
    counts = collections.Counter()
    bad = 0
    with open(path, encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            v = violations(json.loads(line), legacy_ok=legacy_ok)
            counts.update(c for c, _ in v)
            bad += bool(v)
    print(json.dumps({"items_with_violations": bad, "by_rule": dict(sorted(counts.items()))}))
    return 1 if bad else 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--items", required=True)
    ap.add_argument("--schema-v2", action="store_true", help="only check the items against gold schema v2 (no PDFs needed)")
    ap.add_argument("--by-dev", action="store_true", help="with --schema-v2: BY-DEV v1.1, v1 labelling provenance accepted")
    ap.add_argument("--pack")
    ap.add_argument("--cache")
    ap.add_argument("--survey")
    ap.add_argument("--out")
    a = ap.parse_args()
    if a.schema_v2:
        return schema_v2_check(a.items, legacy_ok=a.by_dev)
    if not (a.pack and a.cache and a.survey and a.out):
        ap.error("--pack, --cache, --survey and --out are required without --schema-v2")
    import fitz  # PyMuPDF

    pack = json.load(open(a.pack, encoding="utf-8"))
    by_name: dict[str, list[str]] = collections.defaultdict(list)
    for r in pack:
        by_name[r["fileName"]].append(r["id"])
    routes: dict[str, dict[int, str]] = {}
    for line in open(a.survey, encoding="utf-8"):
        d = json.loads(line)
        routes[d.get("docId") or ""] = {p["p"]: p["r"] for p in (d.get("pages") or [])}

    docs: dict[str, object] = {}

    def page_text(doc_id: str, page: int) -> str | None:
        path = os.path.join(a.cache, f"{doc_id}.pdf")
        if not os.path.exists(path):
            return None
        if doc_id not in docs:
            docs[doc_id] = fitz.open(path)
        d = docs[doc_id]
        if page < 1 or page > d.page_count:
            return ""
        return d[page - 1].get_text()

    counts = collections.Counter()
    with open(a.out, "w", encoding="utf-8") as out:
        for line in open(a.items, encoding="utf-8"):
            line = line.strip()
            if not line:
                continue
            it = json.loads(line)
            behaviour = it.get("expected_behaviour") or ("answer" if it.get("type") in ("numeric", "text") else None)
            ev = it.get("evidence") or []
            result, detail = "verified", []
            if behaviour == "answer" and not ev:
                result = "no_evidence"
            quotes = []
            for e in ev:
                ids = by_name.get(e.get("file", ""), [])
                doc_id = next((i for i in ids if os.path.exists(os.path.join(a.cache, f"{i}.pdf"))), None)
                if not doc_id:
                    result = "file_missing"
                    detail.append(f"{e.get('file')}: not cached")
                    continue
                route = routes.get(doc_id, {}).get(int(e.get("page", 0)), "keep")
                text = page_text(doc_id, int(e.get("page", 0)))
                if route != "keep" or not (text or "").strip():
                    if result == "verified":
                        result = "scan"
                    detail.append(f"p{e.get('page')}: {route}")
                    quotes.append(e.get("quote", ""))
                    continue
                if found(e.get("quote", ""), text):
                    quotes.append(e.get("quote", ""))
                else:
                    result = "quote_missing"
                    detail.append(f"p{e.get('page')}: quote not on page")
            exp = (it.get("expected") or {}).get("value")
            if result in ("verified", "scan") and behaviour == "answer" and exp and not value_in(exp, quotes):
                if derived(it):
                    # A calculation, a yes/no, a comparison or a sentence: the
                    # quotes hold the inputs, not the answer; the blind
                    # labellers check the working.
                    result = "quotes_ok_derived" if result == "verified" else "scan"
                    detail.append("answer derived from the quotes")
                else:
                    result = "value_missing"
                    detail.append(f"value {exp!r} not in quotes")
            it["code_check"] = result
            if detail:
                it["code_check_detail"] = detail
            counts[result] += 1
            out.write(json.dumps(it, ensure_ascii=False) + "\n")
    print(json.dumps(dict(counts)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
