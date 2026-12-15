"""Build the scorer-defect fixtures from the 13 Dec measurement audit (plan ST0.03.01).

  python build_audit_fixtures.py --verdicts sample-verdicts.csv --rows <9 Dec run b rows.jsonl>
      --judge-index key.jsonl --judge-verdicts verdicts.jsonl --gold gold.jsonl --variants variants.jsonl
      --out tests/unit/eval-fixtures [--extra id,id]

One JSON file per audited item, `audit-90/<n>-<id>.json`: the gold item, the
system answer the 9 Dec run wrote, the 9 Dec judge verdict (run b, or null
when that row was not judged), the recorded outcome, the audited verdict, and
the defect ids the audit lists for that item. `--extra` ids (items the plan
names that are not among the 90, e.g. the Hindi twin of #41) go to `extra/`.

Every id must be a BY-DEV id (the 695 gold items + 358 variants): asserted.
No holdout item exists on a builder machine, so none can enter; the
manifest records the source file hashes.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import sys

# Audit section 5 (scorer and gold defects), by audited item number.
DEFECTS: dict[str, list[int]] = {
    "S1": [3, 7, 9, 10, 13, 16, 18, 19, 20, 21, 22, 24, 27, 32, 33, 35, 38, 40, 34],
    "S2": [3, 7, 9, 10, 13, 16, 18, 21, 22, 33, 35, 38, 40],
    "S3": [57, 4, 25, 29],
    "S4": [11],
    "S5": [34],
    "S6": [55],
    "S7": [51],
    "S8": [53],
    "S9": [73],
    "S10": [19, 20, 27],
    "G1": [84, 25],
    "G2": [87, 90, 25],
    "G3": [66, 45, 79, 44, 56, 78],
    "G4": [6, 31, 54, 64, 73, 45, 55],
    "G5": [53, 2, 20, 27, 46],
    "G6": [12, 36, 49, 84],
}
EXTRA_DEFECTS = {"ukb-uk-ver-luc-agri-to-commercial--hi": ["S4"]}
ITEM_KEYS = ("id", "type", "category", "language", "question", "expected_behaviour", "expected", "variant_of", "missing", "trap", "source", "evidence")


def jl(path: str) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def sha(path: str) -> str:
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def fixture(n: str, item: dict, row: dict, judge: dict | None, audit: dict | None, defects: list[str]) -> dict:
    return {
        "n": n,
        "id": item["id"],
        "split": "BY-DEV",
        "item": {k: item[k] for k in ITEM_KEYS if k in item},
        "row": {k: row.get(k) for k in ("answer", "error", "numeric", "outcome", "answerFrom", "figuresNotInCited") if k in row},
        "judge_20261209": judge,
        "audit": audit,
        "defects": defects,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    for k in ("verdicts", "rows", "judge-index", "judge-verdicts", "gold", "variants", "out"):
        ap.add_argument(f"--{k}", required=True)
    ap.add_argument("--extra", default=",".join(EXTRA_DEFECTS))
    a = ap.parse_args()

    gold = {g["id"]: g for g in jl(a.gold) + jl(a.variants)}
    rows: dict[str, dict] = {}
    for r in jl(a.rows):
        rows.setdefault(r["id"], r)      # the first row of an id counts (eval-compare rule)
    index = {k["key"]: k for k in jl(a.judge_index)}
    judge: dict[str, dict] = {}
    for v in jl(a.judge_verdicts):
        k = index.get(v.get("key"))
        if k and k["run"] == "b":
            judge[k["id"]] = {"verdict": v["verdict"], "reason": v.get("reason")}
    with open(a.verdicts, encoding="utf-8") as f:
        sample = list(csv.DictReader(f))
    mine_col = [c for c in sample[0] if c.startswith("mine")][0]

    by_n: dict[int, list[str]] = {}
    for d, ns in DEFECTS.items():
        for n in ns:
            by_n.setdefault(n, []).append(d)

    sources = {"sample_verdicts": a.verdicts, "run_rows": a.rows, "judge_index": a.judge_index, "judge_verdicts": a.judge_verdicts, "gold": a.gold, "variants": a.variants}
    manifest = {"source_sha256": {name: sha(path) for name, path in sources.items()},
                "audit_90": [], "extra": [], "skipped": []}
    os.makedirs(os.path.join(a.out, "audit-90"), exist_ok=True)
    os.makedirs(os.path.join(a.out, "extra"), exist_ok=True)
    for s in sample:
        n, iid = s["n"], s["id"]
        assert iid in gold, f"{iid} is not a BY-DEV id"
        if iid not in rows:
            manifest["skipped"].append({"n": n, "id": iid, "reason": "no row"})
            continue
        audit = {"recorded": s["recorded"], "judge": s["judge"] or None, "scorer_numeric": s["scorer_numeric"] or None, "verdict": s[mine_col]}
        fx = fixture(n, gold[iid], rows[iid], judge.get(iid), audit, sorted(by_n.get(int(n), []), key=lambda d: (d[0], int(d[1:]))))
        assert (fx["judge_20261209"] or {}).get("verdict") == audit["judge"], f"#{n}: judge join differs from the audit"
        name = f"{int(n):02d}-{iid}.json"
        with open(os.path.join(a.out, "audit-90", name), "w", encoding="utf-8", newline="\n") as f:
            json.dump(fx, f, ensure_ascii=False, indent=1)
            f.write("\n")
        manifest["audit_90"].append(name)
    for iid in [x for x in a.extra.split(",") if x]:
        assert iid in gold and iid in rows, iid
        fx = fixture("extra", gold[iid], rows[iid], judge.get(iid), None, EXTRA_DEFECTS.get(iid, []))
        with open(os.path.join(a.out, "extra", f"{iid}.json"), "w", encoding="utf-8", newline="\n") as f:
            json.dump(fx, f, ensure_ascii=False, indent=1)
            f.write("\n")
        manifest["extra"].append(f"{iid}.json")
    with open(os.path.join(a.out, "fixtures-manifest.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(manifest, f, indent=1)
        f.write("\n")
    print(json.dumps({"audit_90": len(manifest["audit_90"]), "extra": len(manifest["extra"]), "skipped": manifest["skipped"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
