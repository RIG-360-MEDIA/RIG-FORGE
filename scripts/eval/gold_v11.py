"""BY-DEV gold v1 -> v1.1 under schema v2 (plan ST0.03.03).

  python gold_v11.py auto   --gold gold.jsonl [--variants variants.jsonl] --out auto.jsonl
  python gold_v11.py select --items auto.jsonl --out to-label.jsonl
  python gold_v11.py apply  --items auto.jsonl --adjudicated adjudicated.jsonl --out gold-v1.1.jsonl --changelog changelog.csv --excluded excluded.jsonl
  python gold_v11.py check  --items gold-v1.1.jsonl --by-dev

auto: fills only the fields a script can fill without judgement: `overlap`
(token Jaccard question vs quotes), `wording` (base items `page`, variants
`agent-rewrite`), the unit normalised to the v2 enum (the raw string kept in
`unit_raw`), `alternatives` for a single printed figure (plus the FAR printed
x100 form, S8), behaviour `false_premise` for the false-premise category, and
`ambiguous=false` where the item is not clarify. Every change is logged.

select: one labelling task per item that still breaks a v2 rule, listing the
fields to label (G1 answer, G2 abstain evidence, G3 legal status, G4
ambiguity, G5 alternatives/parts, G6 missing parameters, S6 trap resolution).
The task holds the question, the evidence pages and the rule text; never a
system answer, a score or the old label's provenance. Two gold-labeller agents
label each task blind; gold-adjudicator settles disagreements against the page
image (eval/LABEL-GUIDE-v2.md section 2).

apply: merges the adjudicated fields, writes gold v1.1, a change log (item,
field, old, new, reason, labeller ids) and excluded.jsonl for items the
adjudicator could not make unambiguous (Q-05).

check: schema v2 violations by code; exit 1 if any. --by-dev accepts the v1
labelling provenance (writer + blind label + adjudicator) for BY-DEV only.
"""
from __future__ import annotations

import argparse
import collections
import copy
import csv
import json
import re
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gold_v2 import LEGACY_METHOD, behaviour_of, far_printed_x100, is_numeric, normalise_unit, token_overlap, violations  # noqa: E402

REGISTRY_SETTLED = ("notified", "superseded", "withdrawn")

FIELD_FOR = {
    "G1": "expected.answer", "G2": "expected.abstain_evidence | expected.library_has_nothing",
    "G3": "source.legal_status + source.legal_status_basis", "G4": "ambiguous",
    "G5": "expected.alternatives | expected.parts", "G6": "missing_parameters", "S4": "expected.unit",
    "S6": "trap_resolution",
}
NUMBER = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?)(?![\d.])")


def jl(path: str) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def write_jl(path: str, rows: list[dict]) -> None:
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


def _log(log: list, it: dict, field: str, old, new, reason: str) -> None:
    if old != new:
        log.append({"id": it["id"], "field": field, "old": json.dumps(old, ensure_ascii=False), "new": json.dumps(new, ensure_ascii=False),
                    "reason": reason, "labeller_ids": "script"})


def auto_fields(it: dict, log: list) -> dict:
    """The script-fillable v2 fields of one item (a new dict; the input is not changed)."""
    out = copy.deepcopy(it)
    exp = out.get("expected") if isinstance(out.get("expected"), dict) else None
    quotes = " ".join(e.get("quote") or "" for e in out.get("evidence") or [])
    ov = token_overlap(out.get("question") or "", quotes)
    _log(log, it, "overlap", it.get("overlap"), ov, "token Jaccard question vs quotes")
    out["overlap"] = ov
    wording = "agent-rewrite" if out.get("variant_of") else "page"
    if out.get("wording") is None:
        _log(log, it, "wording", None, wording, "v1 base items were written from the page; variants are agent rewrites")
        out["wording"] = wording
    if it.get("category") == "false_premise" and it.get("expected_behaviour") == "abstain":
        _log(log, it, "expected_behaviour", "abstain", "false_premise", "false-premise category")
        out["expected_behaviour"] = "false_premise"
    if out.get("ambiguous") is None:
        amb = behaviour_of(out) == "clarify"
        _log(log, it, "ambiguous", None, amb, "clarify items are underspecified by design (G4, G6); others are not")
        out["ambiguous"] = amb
    if behaviour_of(out) == "clarify" and not out.get("missing_parameters") and out.get("missing"):
        _log(log, it, "missing_parameters", None, out["missing"], "v1 field `missing` (G6)")
        out["missing_parameters"] = list(out["missing"])
    src = out.get("source") if isinstance(out.get("source"), dict) else None
    if src is not None and not src.get("legal_status") and src.get("status") in REGISTRY_SETTLED:
        # Registry says notified / superseded / withdrawn: recorded with basis
        # `registry`. Guidance, draft, unknown and model sources are left for
        # the labellers (G3: the audit's unsettled cases).
        _log(log, it, "source.legal_status", None, src["status"], "registry status (G3 basis registry)")
        src["legal_status"] = src["status"]
        src["legal_status_basis"] = "registry"
    if out.get("labelling") is None:
        lab = {"method": LEGACY_METHOD, "labeller_ids": ["v1-writer", "v1-blind-label"], "adjudicated": it.get("gold_source") == "adjudicated",
               "page_image_checked": True}
        _log(log, it, "labelling", None, lab, "v1 provenance: writer + one blind label (+ adjudicator), 9 Dec")
        out["labelling"] = lab
    if exp is not None and exp.get("unit") is not None:
        unit = normalise_unit(exp["unit"])
        if unit is not None and unit != exp["unit"]:
            _log(log, it, "expected.unit", exp["unit"], unit, "unit alias -> v2 enum (S4)")
            exp["unit_raw"] = exp["unit"]
            exp["unit"] = unit
    if exp is not None and is_numeric(out) and not exp.get("alternatives") and normalise_unit(exp.get("unit")) not in (None, "mixed"):
        figs = [float(x) for x in NUMBER.findall(str(exp.get("value") or ""))]
        nums = exp.get("numbers")
        if isinstance(nums, list) and len(nums) == 1:
            alts = [float(x) for x in (nums[0] if isinstance(nums[0], list) else [nums[0]])]
            _log(log, it, "expected.alternatives", None, alts, "v1 numbers list with one figure (G5)")
            exp["alternatives"] = alts
        elif nums is None and len(figs) == 1:
            alts = [figs[0]]
            if far_printed_x100(exp.get("unit_raw") or exp.get("unit"), figs[0]):
                alts.append(round(figs[0] / 100, 4))
            _log(log, it, "expected.alternatives", None, alts, "single printed figure (S8: FAR printed x100 adds /100)")
            exp["alternatives"] = alts
    if exp is not None and is_numeric(out) and not isinstance(exp.get("computed"), bool):
        computed = it.get("category") == "numeric_compute"
        _log(log, it, "expected.computed", exp.get("computed"), computed, "numeric_compute category = computed figure")
        exp["computed"] = computed
    return out


def cmd_auto(a) -> int:
    rows = jl(a.gold) + (jl(a.variants) if a.variants else [])
    log: list = []
    out = [auto_fields(it, log) for it in rows]
    write_jl(a.out, out)
    if a.changelog:
        _write_log(a.changelog, log)
    print(json.dumps({"items": len(out), "changes": len(log)}))
    return 0


def cmd_select(a) -> int:
    tasks, by_code = [], collections.Counter()
    for it in jl(a.items):
        codes = sorted({c for c, _ in violations(it, legacy_ok=True) if c in FIELD_FOR})
        if not codes:
            continue
        by_code.update(codes)
        tasks.append({
            "id": it["id"], "question": it.get("question"), "language": it.get("language"),
            "case": it.get("case"), "type": it.get("type"), "expected_behaviour": behaviour_of(it),
            "evidence": [{"file": e.get("file"), "page": e.get("page"), "quote": e.get("quote")} for e in it.get("evidence") or []],
            "fields_to_label": [{"rule": c, "field": FIELD_FOR[c]} for c in codes],
        })
    write_jl(a.out, tasks)
    print(json.dumps({"tasks": len(tasks), "by_rule": dict(sorted(by_code.items()))}))
    return 0


def _set(it: dict, dotted: str, value) -> None:
    cur = it
    keys = dotted.split(".")
    for k in keys[:-1]:
        if not isinstance(cur.get(k), dict):
            cur[k] = {}
        cur = cur[k]
    cur[keys[-1]] = value


def _get(it: dict, dotted: str):
    cur = it
    for k in dotted.split("."):
        if not isinstance(cur, dict):
            return None
        cur = cur.get(k)
    return cur


def cmd_apply(a) -> int:
    adj = {r["id"]: r for r in jl(a.adjudicated)}
    out, excluded, log = [], [], []
    for it in jl(a.items):
        r = adj.get(it["id"])
        if r is None:
            out.append(it)
            continue
        if r.get("exclude"):
            excluded.append({"id": it["id"], "reason": r.get("reason") or "not unambiguous"})
            continue
        new = copy.deepcopy(it)
        ids = r.get("labeller_ids") or []
        for field, value in (r.get("fields") or {}).items():
            old = _get(new, field)
            if old != value:
                log.append({"id": it["id"], "field": field, "old": json.dumps(old, ensure_ascii=False), "new": json.dumps(value, ensure_ascii=False),
                            "reason": r.get("reason") or "", "labeller_ids": "+".join(ids)})
                _set(new, field, value)
        new["labelling"] = {"method": "two-blind-agents+adjudicator", "labeller_ids": ids, "adjudicated": bool(r.get("adjudicated")),
                            "adjudicator_id": r.get("adjudicator_id") or "", "page_image_checked": r.get("page_image_checked") is True}
        out.append(new)
    write_jl(a.out, out)
    write_jl(a.excluded, excluded)
    _write_log(a.changelog, log)
    print(json.dumps({"items": len(out), "excluded": len(excluded), "changes": len(log)}))
    return 0


def _write_log(path: str, log: list) -> None:
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["id", "field", "old", "new", "reason", "labeller_ids"])
        w.writeheader()
        w.writerows(log)


def cmd_check(a) -> int:
    counts, bad = collections.Counter(), 0
    for it in jl(a.items):
        v = violations(it, legacy_ok=a.by_dev)
        counts.update(c for c, _ in v)
        bad += bool(v)
    print(json.dumps({"items_with_violations": bad, "by_rule": dict(sorted(counts.items()))}))
    return 1 if bad else 0


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("auto")
    p.add_argument("--gold", required=True)
    p.add_argument("--variants")
    p.add_argument("--out", required=True)
    p.add_argument("--changelog")
    p = sub.add_parser("select")
    p.add_argument("--items", required=True)
    p.add_argument("--out", required=True)
    p = sub.add_parser("apply")
    p.add_argument("--items", required=True)
    p.add_argument("--adjudicated", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--changelog", required=True)
    p.add_argument("--excluded", required=True)
    p = sub.add_parser("check")
    p.add_argument("--items", required=True)
    p.add_argument("--by-dev", action="store_true", help="BY-DEV v1.1: v1 labelling provenance is accepted (new sets never)")
    a = ap.parse_args()
    return {"auto": cmd_auto, "select": cmd_select, "apply": cmd_apply, "check": cmd_check}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
