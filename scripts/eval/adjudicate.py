"""Adjudication of gold disagreements (RC7), and the accepted gold set after.

  python adjudicate.py pack   --testset DIR --out DIR
  python adjudicate.py accept --testset DIR --adj DIR --out accepted.jsonl
  python adjudicate.py pack-ids --testset DIR --ids ids.json --out DIR    (a re-check round)
  python adjudicate.py apply --adj DIR --gold accepted/gold.jsonl --variants accepted/variants.jsonl

pack: every item where the writer's gold and blind label A disagree (for a
batch with a label B on A's disagreements, B decides: writer + B agreeing is a
2-of-3 majority and the item is accepted without adjudication; where B also
disagrees, the pair is writer vs B). The writer's gold is converted to the
labeller format. Per item, which label is called "A" and which "B" is decided
by a hash of the id, so the adjudicator cannot tell which one is the writer's.
Writes items.jsonl, labels-A.jsonl, labels-B.jsonl (given to the adjudicator)
and key.jsonl (never given: which side is the writer).

accept: accepted gold = items that passed the code check and are not
answerable (not blind-labelled; kept as written), items where the writer and
a blind label agree, items adjudicated for the writer (kept), and items
adjudicated for the labeller (expected answer rewritten from that label and
marked gold_source=adjudicated; when the adjudicator found both labels mean
the same, the writer's fuller gold is kept). Items ending "unclear", and answerable items
without a label, are dropped.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from label_pack import OK, answerable  # noqa: E402

BATCHES = ("up", "nor", "wes", "sou", "eas", "uka", "ukb", "cen")


def jl(path: str) -> list[dict]:
    if not os.path.exists(path):
        return []
    return [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]


def writer_label(g: dict) -> dict:
    """The writer's gold in the labeller's format (no category, no notes)."""
    exp, src = g.get("expected") or {}, g.get("source") or {}
    ev = g.get("evidence") or []
    value = exp.get("value") if exp.get("value") is not None else exp.get("answer")
    return {
        "id": g["id"],
        "behaviour": g.get("expected_behaviour") or "answer",
        "value": "" if value is None else str(value),
        "unit": exp.get("unit") or "",
        "file": src.get("file"),
        "page": src.get("page"),
        "quote": " ".join(e.get("quote", "") for e in ev if e.get("file") == src.get("file") and e.get("page") == src.get("page")) or (ev[0].get("quote", "") if ev else ""),
        "citations": [{"file": e.get("file"), "page": e.get("page"), "quote": e.get("quote")} for e in ev],
        "confidence": "high",
        "notes": "",
    }


# Only what both labels carry, in the same form (red team 9 Dec: the writer's
# label was always "high" with empty notes, so the adjudicator could tell it).
BLIND_FIELDS = ("id", "behaviour", "value", "unit", "file", "page", "quote")


def blinded(label: dict) -> dict:
    """A label with only the fields both sources fill the same way."""
    out = {k: label.get(k) for k in BLIND_FIELDS}
    out["value"] = "" if out["value"] is None else str(out["value"]).strip()
    out["unit"] = out["unit"] or ""
    return out


def writer_is_a(item_id: str) -> bool:
    return hashlib.sha256(item_id.encode("utf-8")).digest()[0] % 2 == 0


def disagreements(ts: str, b: str) -> list[tuple[str, dict]]:
    """(id, the blind label to set against the writer) for each unresolved item."""
    lab = os.path.join(ts, "labels")
    a = {r["id"]: r for r in jl(os.path.join(lab, f"{b}-compare-A.jsonl"))}
    bb = {r["id"]: r for r in jl(os.path.join(lab, f"{b}-compare-B.jsonl"))}
    out = []
    for i, r in a.items():
        if r.get("agree"):
            continue
        if i in bb:
            if bb[i].get("agree"):
                continue          # writer + B against A: 2 of 3
            out.append((i, bb[i]["label"]))
        else:
            out.append((i, r["label"]))
    return out


def cmd_pack(a) -> int:
    os.makedirs(a.out, exist_ok=True)
    files = {k: open(os.path.join(a.out, f"{k}.jsonl"), "w", encoding="utf-8") for k in ("items", "labels-A", "labels-B", "key")}
    n = 0
    for b in BATCHES:
        gold = {g["id"]: g for g in jl(os.path.join(a.testset, "checked", f"{b}.jsonl"))}
        task = {t["id"]: t for t in jl(os.path.join(a.testset, "labels", f"{b}-task-pages.jsonl"))}
        for i, blind in disagreements(a.testset, b):
            if i not in gold or i not in task:
                continue
            w = writer_label(gold[i])
            blind = {**blind, "id": i}
            wa = writer_is_a(i)
            files["items"].write(json.dumps(task[i], ensure_ascii=False) + "\n")
            w, blind = blinded(w), blinded(blind)
            files["labels-A"].write(json.dumps(w if wa else blind, ensure_ascii=False) + "\n")
            files["labels-B"].write(json.dumps(blind if wa else w, ensure_ascii=False) + "\n")
            files["key"].write(json.dumps({"id": i, "batch": b, "writer": "A" if wa else "B"}) + "\n")
            n += 1
    for f in files.values():
        f.close()
    print(json.dumps({"disagreements": n}))
    return 0


def rewrite(g: dict, lab: dict) -> dict:
    """The gold item with its expected answer taken from the adjudicated label."""
    # The writer's required figures go with the writer's answer (independent review 9 Dec).
    exp = {k: v for k, v in (g.get("expected") or {}).items() if k not in ("value", "answer", "numbers")}
    beh = lab.get("behaviour") or "answer"
    if beh == "answer":
        exp["value" if g.get("type") == "numeric" else "answer"] = lab.get("value")
        if lab.get("unit"):
            exp["unit"] = lab["unit"]
    cites = lab.get("citations") or [{"file": lab.get("file"), "page": lab.get("page"), "quote": lab.get("quote")}]
    return {**g, "expected": exp, "expected_behaviour": beh,
            "source": {**(g.get("source") or {}), "file": lab.get("file"), "page": lab.get("page")},
            "evidence": [{"file": c.get("file"), "page": c.get("page"), "quote": c.get("quote"), "kind": "adjudicated"} for c in cites if c.get("quote")],
            "gold_source": "adjudicated", "writer_gold": {"expected": g.get("expected"), "expected_behaviour": g.get("expected_behaviour"), "source": g.get("source")}}


def decide(i: str, g: dict, key: dict, adj: dict, blind: dict) -> tuple[str, dict | None]:
    """('kept'|'rewritten'|'dropped', item)."""
    k, d = key.get(i), adj.get(i)
    if not k or not d:
        return "dropped", None
    final = str(d.get("final") or d.get("decision") or "").strip().upper()
    if final not in ("A", "B"):
        return "dropped", None
    if final == k["writer"] or d.get("same_meaning") is True:
        # Same answer in other words: the writer's fuller gold stands.
        return "kept", {**g, "gold_source": "adjudicated_writer" if final == k["writer"] else "adjudicated_same"}
    return "rewritten", rewrite(g, blind[i])


def cmd_accept(a) -> int:
    key = {r["id"]: r for r in jl(os.path.join(a.adj, "key.jsonl"))}
    adj = {r["id"]: r for r in jl(os.path.join(a.adj, "adjudicated.jsonl"))}
    lab_a = {r["id"]: r for r in jl(os.path.join(a.adj, "labels-A.jsonl"))}
    lab_b = {r["id"]: r for r in jl(os.path.join(a.adj, "labels-B.jsonl"))}
    blind = {i: (lab_b[i] if k["writer"] == "A" else lab_a[i]) for i, k in key.items()}
    counts = {"not_labelled_kept": 0, "agreed": 0, "kept": 0, "rewritten": 0, "dropped": 0, "failed_code_check": 0}
    with open(a.out, "w", encoding="utf-8") as out:
        for b in BATCHES:
            agreed = set()
            for side in ("A", "B"):
                agreed |= {r["id"] for r in jl(os.path.join(a.testset, "labels", f"{b}-compare-{side}.jsonl")) if r.get("agree")}
            for g in jl(os.path.join(a.testset, "checked", f"{b}.jsonl")):
                i = g["id"]
                if g.get("code_check") not in OK:
                    counts["failed_code_check"] += 1
                    continue
                if not answerable(g):
                    counts["not_labelled_kept"] += 1
                    item = {**g, "gold_source": "writer_unlabelled"}
                elif i in agreed:
                    counts["agreed"] += 1
                    item = {**g, "gold_source": "agreed"}
                else:
                    how, item = decide(i, g, key, adj, blind)
                    counts[how] += 1
                if item:
                    out.write(json.dumps(item, ensure_ascii=False) + "\n")
    print(json.dumps(counts))
    return 0


def cmd_pack_ids(a) -> int:
    """Pack named items (id list: [[batch, side, id], ...]) writer vs that side's blind label.

    Used for the 9 Dec re-check: text items the old comparator counted as
    agreed on a shared figure, a leading yes/no or a substring."""
    os.makedirs(a.out, exist_ok=True)
    wanted = json.load(open(a.ids, encoding="utf-8"))
    files = {k: open(os.path.join(a.out, f"{k}.jsonl"), "w", encoding="utf-8") for k in ("items", "labels-A", "labels-B", "key")}
    n, seen = 0, set()
    for b, side, i in wanted:
        if i in seen:
            continue
        gold = {g["id"]: g for g in jl(os.path.join(a.testset, "checked", f"{b}.jsonl"))}
        task = {t["id"]: t for t in jl(os.path.join(a.testset, "labels", f"{b}-task-pages.jsonl"))}
        lab = {r["id"]: r["label"] for r in jl(os.path.join(a.testset, "labels", f"{b}-compare-{side}.jsonl"))}
        if i not in gold or i not in task or i not in lab:
            continue
        seen.add(i)
        w, blind = blinded(writer_label(gold[i])), blinded({**lab[i], "id": i})
        wa = writer_is_a(i)
        files["items"].write(json.dumps(task[i], ensure_ascii=False) + "\n")
        files["labels-A"].write(json.dumps(w if wa else blind, ensure_ascii=False) + "\n")
        files["labels-B"].write(json.dumps(blind if wa else w, ensure_ascii=False) + "\n")
        files["key"].write(json.dumps({"id": i, "batch": b, "writer": "A" if wa else "B"}) + "\n")
        n += 1
    for f in files.values():
        f.close()
    print(json.dumps({"packed": n}))
    return 0


def apply_decisions(gold: list[dict], variants: list[dict], key: dict, adj: dict, blind: dict) -> tuple[list[dict], list[dict], dict]:
    """The accepted gold and variants with re-check decisions applied. Variants follow their base item."""
    counts = {"kept": 0, "rewritten": 0, "dropped": 0}
    out, changed = [], {}
    for g in gold:
        if g["id"] not in key:
            out.append(g)
            continue
        how, item = decide(g["id"], g, key, adj, blind)
        counts[how] += 1
        changed[g["id"]] = item
        if item:
            out.append(item)
    vout = []
    for v in variants:
        base = v.get("base_id") or v["id"].split("--")[0]
        if base not in changed:
            vout.append(v)
        elif changed[base] is not None:
            nb = changed[base]
            vout.append({**v, "expected": nb.get("expected"), "expected_behaviour": nb.get("expected_behaviour"), "gold_source": nb.get("gold_source")})
    counts["variants_dropped"] = len(variants) - len(vout)
    return out, vout, counts


def cmd_apply(a) -> int:
    key = {r["id"]: r for r in jl(os.path.join(a.adj, "key.jsonl"))}
    adj = {r["id"]: r for r in jl(os.path.join(a.adj, "adjudicated.jsonl"))}
    lab_a = {r["id"]: r for r in jl(os.path.join(a.adj, "labels-A.jsonl"))}
    lab_b = {r["id"]: r for r in jl(os.path.join(a.adj, "labels-B.jsonl"))}
    blind = {i: (lab_b[i] if k["writer"] == "A" else lab_a[i]) for i, k in key.items()}
    gold, variants = jl(a.gold), jl(a.variants)
    g2, v2, counts = apply_decisions(gold, variants, key, adj, blind)
    for path, rows in ((a.gold, g2), (a.variants, v2)):
        with open(path, "w", encoding="utf-8") as f:
            f.writelines(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)
    print(json.dumps({**counts, "gold": len(g2), "variants": len(v2)}))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("pack")
    p.add_argument("--testset", required=True)
    p.add_argument("--out", required=True)
    c = sub.add_parser("accept")
    c.add_argument("--testset", required=True)
    c.add_argument("--adj", required=True)
    c.add_argument("--out", required=True)
    q = sub.add_parser("pack-ids")
    q.add_argument("--testset", required=True)
    q.add_argument("--ids", required=True)
    q.add_argument("--out", required=True)
    r = sub.add_parser("apply")
    r.add_argument("--adj", required=True)
    r.add_argument("--gold", required=True)
    r.add_argument("--variants", required=True)
    a = ap.parse_args()
    return {"pack": cmd_pack, "accept": cmd_accept, "pack-ids": cmd_pack_ids, "apply": cmd_apply}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
