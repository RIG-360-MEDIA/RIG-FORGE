"""Blind labelling packets for gold items (RC7), and the comparison after.

  python label_pack.py pack    --items checked/nor.jsonl --pack registry-pack.json --out labels/nor-task.jsonl
  python label_pack.py compare --items checked/nor.jsonl --labels labels/nor-A.jsonl --out labels/nor-compare.jsonl

pack: one line per ANSWERABLE item that passed the code check (verified,
quotes_ok_derived, scan): the question, the case and the source pages (the
evidence pages and the older version's page, in a shuffled order, each with
its registry facts). Never the expected answer, the category or which source
is current.

compare: the writer's gold against a blind label. Agreement = same behaviour
and, for answers, the same figure (numbers compared as numbers) or, for a
text answer, the labeller's value contained in the writer's answer or the
reverse. Writes per item agree / disagree with both labels, and prints
agreement counts.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys

OK = {"verified", "quotes_ok_derived", "scan"}


def answerable(it: dict) -> bool:
    b = it.get("expected_behaviour") or ("answer" if it.get("type") in ("numeric", "text", "boolean") else None)
    return b == "answer"


def nums(s: str) -> list[float]:
    s = (s or "").translate(str.maketrans("०१२३४५६७८९", "0123456789"))
    s = re.sub(r"(?<=\d),(?=\d{2,3}\b)", "", s)   # 2,400 and 1,00,000 are one number
    return [float(x) for x in re.findall(r"\d+(?:\.\d+)?", s)]


def same(gold: dict, lab: dict) -> bool:
    gb = gold.get("expected_behaviour") or "answer"
    if (lab.get("behaviour") or "") != gb:
        return False
    if gb != "answer":
        return True
    exp = gold.get("expected") or {}
    # Text and yes/no items carry their answer in expected.answer.
    gv = str(exp.get("value") or exp.get("answer") or "")
    lv = str(lab.get("value") or "")
    a, b = gv.strip().lower(), lv.strip().lower()
    yn = lambda s: (re.match(r"^(yes|no|हाँ|नहीं)\b", s) or [None])[0]
    kind = gold.get("type") or ""
    # Yes/no decides only a yes/no item, and figures only a numeric one: text
    # answers "Not permitted within 10 km" and "Permitted beyond 10 km" share
    # the figure and mean the opposite (red team 9 Dec).
    if kind == "boolean" and (yn(a) or yn(b)):
        return yn(a) == yn(b)
    gn, ln = nums(gv), nums(lv)
    if kind == "numeric" and gn and ln:
        return set(gn) == set(ln) or set(ln) <= set(gn) or set(gn) <= set(ln)
    # Text: only the same words agree. A substring or the same first word made
    # "not permitted" agree with "permitted" (red team 9 Dec); every other
    # text pair goes to the adjudicator.
    norm = lambda s: " ".join(re.findall(r"[\w.%]+", s))
    return bool(a and b) and norm(a) == norm(b)


def cmd_pack(a) -> int:
    reg = {r["fileName"]: r for r in json.load(open(a.pack, encoding="utf-8"))}
    n = 0
    with open(a.out, "w", encoding="utf-8") as out:
        for line in open(a.items, encoding="utf-8"):
            it = json.loads(line)
            if it.get("code_check") not in OK or not answerable(it):
                continue
            pages: dict[str, set[int]] = {}
            for e in it.get("evidence") or []:
                pages.setdefault(e["file"], set()).add(int(e["page"]))
            old = it.get("older_source") or {}
            if old.get("file") and old.get("page"):
                pages.setdefault(old["file"], set()).add(int(old["page"]))
            srcs = []
            for f, ps in pages.items():
                r = reg.get(f, {})
                srcs.append({"file": f, "cacheId": r.get("id"), "pages": sorted(ps),
                             "registry": {k: r.get(k) for k in ("docType", "status", "effectiveFrom", "year", "state", "city", "authority")}})
            # Shuffle by a stable hash so the current source is not always first.
            srcs.sort(key=lambda s: hashlib.sha1((it["id"] + s["file"]).encode()).hexdigest())
            out.write(json.dumps({"id": it["id"], "question": it["question"], "case": it.get("case") or {}, "sources": srcs}, ensure_ascii=False) + "\n")
            n += 1
    print(json.dumps({"items": n}))
    return 0


def cmd_compare(a) -> int:
    gold = {json.loads(l)["id"]: json.loads(l) for l in open(a.items, encoding="utf-8") if l.strip()}
    labs = {json.loads(l)["id"]: json.loads(l) for l in open(a.labels, encoding="utf-8") if l.strip()}
    counts = {"agree": 0, "disagree": 0, "unlabelled": 0}
    with open(a.out, "w", encoding="utf-8") as out:
        for i, lab in labs.items():
            g = gold.get(i)
            if not g:
                continue
            ok = same(g, lab)
            counts["agree" if ok else "disagree"] += 1
            out.write(json.dumps({"id": i, "agree": ok, "gold": {"behaviour": g.get("expected_behaviour") or "answer", "value": (g.get("expected") or {}).get("value") or (g.get("expected") or {}).get("answer"),
                                  "file": (g.get("source") or {}).get("file"), "page": (g.get("source") or {}).get("page")},
                                  "label": lab}, ensure_ascii=False) + "\n")
        for i, g in gold.items():
            if i not in labs and g.get("code_check") in OK and answerable(g):
                counts["unlabelled"] += 1
    print(json.dumps(counts))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("pack")
    p.add_argument("--items", required=True)
    p.add_argument("--pack", required=True)
    p.add_argument("--out", required=True)
    c = sub.add_parser("compare")
    c.add_argument("--items", required=True)
    c.add_argument("--labels", required=True)
    c.add_argument("--out", required=True)
    a = ap.parse_args()
    return cmd_pack(a) if a.cmd == "pack" else cmd_compare(a)


if __name__ == "__main__":
    sys.exit(main())
