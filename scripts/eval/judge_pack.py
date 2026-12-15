"""Text-answer judging for eval runs (RC7): blinded packs and the verdicts after.

  python judge_pack.py pack  --gold gold.jsonl --run a=rowsA.jsonl [--run b=rowsB.jsonl] --out DIR
  python judge_pack.py merge --out DIR            (writes DIR/judge.jsonl for scripts/eval-compare.ts)

pack: every row whose answer code cannot score (text, yes/no and trap items,
and numeric items whose gold has no figure) and that did not abstain, from
every run given, shuffled together under opaque keys. The judge sees the
question, the gold answer and its source quotes, and the answer; never the
run, the model, the system's own checks or the category. key.jsonl (never
given to the judge) maps keys back to item and run.

merge: verdicts.jsonl ({"key","verdict":"correct"|"wrong"|"abstained","reason"})
joined with key.jsonl into judge.jsonl ({"id","run","verdict"}).

v2 (plan ST0.03.05; the v1 commands above are unchanged):

  python judge_pack.py pack-v2  --gold gold.jsonl --run a=rowsA.jsonl [--run b=...] --out DIR
                                [--config eval/judge.config.json] [--chain eval/configs/prod-chain.json]
  python judge_pack.py merge-v2 --out DIR

pack-v2: EVERY written answer of every run (abstentions included; only error
and empty rows are left out, and counted, because the scorer calls them
ERROR), blinded (no run name, no file name, no text only one run's code
writes) and shuffled together with the config's seed. Refuses to pack when
the judge model is not pinned, when the prompt file's SHA-256 (LF endings)
differs from JUDGE_PROMPT_SHA, or when the judge family equals a production
chain family. Writes items.jsonl (to the judge), key.jsonl (never to the
judge) and manifest.json (judge model, family, prompt SHA, counts).

merge-v2: verdicts.jsonl ({"key","verdict":<v2 class>,"stated_value","claims",
"citations_ok","reason"}) joined with key.jsonl into judge.jsonl ({"id","run",
"verdict","stated_value"}) for `eval-compare --scorer v2`; unknown classes
are rejected and counted.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import random
import re
import sys

ABSTAIN = re.compile(r"could not find this|not (?:found|given|stated|covered) in (?:the )?(?:documents|bylaws)|search is unavailable|"
                     r"do not answer bylaw questions from general knowledge|मुझे यह .* में नहीं मिला|उपलब्ध नहीं", re.I)
FIGURE = re.compile(r"\d")
# lib/eval/scorers.ts isClarification
CLARIFY = re.compile(r"\?\s*$|which (?:state|city|authority)|please (?:tell|share|give) (?:me )?(?:the )?(?:plot|state|city|use)|कौन सा|कृपया .* बताएं", re.I | re.M)
# What the answering code writes in place of an absence claim (lib/rag/absence.ts).
# Only the new code writes it, so it would tell the judge the run: removed.
NEUTRAL = [
    re.compile(r"\s*The passages searched do not show this; the document itself may still have it, so open it to check\."),
    re.compile(r"\s*खोजे गए अंशों में यह नहीं दिखा; दस्तावेज़ में यह फिर भी हो सकता है, इसलिए उसे खोलकर देखें।"),
    re.compile(r"(?<=\|) Not in the passages searched (?=\|)"),
    re.compile(r"(?<=\|) खोजे गए अंशों में नहीं (?=\|)"),
]
CITATION = re.compile(r"\[\s*\d+(?:\s*[,–-]\s*\d+)*\s*\]")
NUMBER = re.compile(r"(?<![\d.,])(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d+))?(?![\d])")


def jl(path: str) -> list[dict]:
    return [json.loads(l) for l in open(path, encoding="utf-8") if l.strip()]


def neutral(answer: str) -> str:
    """The answer without text only one run's code writes (blinding)."""
    for pat in NEUTRAL:
        answer = pat.sub(lambda m: "  " if m.group(0).startswith(" Not") or m.group(0).startswith(" खोजे") else "", answer)
    return answer.strip()


def _numbers(text: str) -> set[float]:
    text = CITATION.sub(" ", text)
    return {float(m.group(1).replace(",", "") + ("." + m.group(2) if m.group(2) else "")) for m in NUMBER.finditer(text)}


def code_scored(item: dict, answer: str) -> bool:
    """Numeric items whose every gold figure the answer states: the code scores them correct.
    The rest (no gold figure stated) go to the judge, who says wrong or abstained."""
    if item.get("type") != "numeric":
        return False
    exp = item.get("expected") or {}
    first = NUMBER.search(CITATION.sub(" ", str(exp.get("value") or "")))
    want = exp.get("numbers") or ([float(first.group(1).replace(",", "") + ("." + first.group(2) if first.group(2) else ""))] if first else [])
    if not want:
        return False
    got = _numbers(answer)
    close = lambda g, w: abs(g - float(w)) <= 1e-6 * max(1, abs(float(w)))
    # An entry may be a list of alternatives, any one of which counts.
    return all(any(close(g, w) for g in got for w in (alts if isinstance(alts, list) else [alts])) for alts in want)


def needs_judge(item: dict) -> bool:
    beh = item.get("expected_behaviour") or "answer"
    if beh == "abstain":
        return False                     # scored in code
    if beh == "clarify":
        return True                      # packed only when the code finds no question back (cmd_pack)
    if item.get("type") == "numeric":
        return not FIGURE.search(str((item.get("expected") or {}).get("value") or ""))
    return True                          # text, boolean, trap


def cmd_pack(a) -> int:
    gold = {g["id"]: g for g in jl(a.gold)}
    out = []
    for spec in a.run:
        run, path = spec.split("=", 1)
        for r in jl(path):
            g = gold.get(r["id"])
            ans = r.get("answer")
            if not g or not isinstance(ans, str) or not ans.strip() or ABSTAIN.search(ans):
                continue
            # Numeric answers without every gold figure go too: the judge says wrong or abstained.
            if not needs_judge(g) and (g.get("type") != "numeric" or code_scored(g, ans)):
                continue
            if (g.get("expected_behaviour") == "clarify") and CLARIFY.search(ans.strip()):
                continue                 # asks back: scored correct in code
            exp = g.get("expected") or {}
            key = hashlib.sha256(f"{run}:{r['id']}".encode()).hexdigest()[:12]
            out.append(({"key": key, "question": g["question"],
                         "gold_answer": exp.get("answer") or exp.get("value"),
                         "gold_quotes": [e.get("quote") for e in g.get("evidence") or [] if e.get("quote")][:4],
                         "answer": neutral(ans)[:4000]},
                        {"key": key, "id": r["id"], "run": run}))
    random.Random(20261209).shuffle(out)
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.out, "items.jsonl"), "w", encoding="utf-8") as f, open(os.path.join(a.out, "key.jsonl"), "w", encoding="utf-8") as k:
        for item, key in out:
            f.write(json.dumps(item, ensure_ascii=False) + "\n")
            k.write(json.dumps(key) + "\n")
    print(json.dumps({"to_judge": len(out)}))
    return 0


def cmd_merge(a) -> int:
    key = {k["key"]: k for k in jl(os.path.join(a.out, "key.jsonl"))}
    n = 0
    with open(os.path.join(a.out, "judge.jsonl"), "w", encoding="utf-8") as f:
        for v in jl(os.path.join(a.out, "verdicts.jsonl")):
            k = key.get(v.get("key"))
            if k and v.get("verdict") in ("correct", "wrong", "abstained"):
                f.write(json.dumps({"id": k["id"], "run": k["run"], "verdict": v["verdict"]}) + "\n")
                n += 1
    print(json.dumps({"merged": n, "keys": len(key)}))
    return 0


HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
UNPINNED = {"", "inherit", "session", "default", "auto"}


class JudgeConfigError(Exception):
    """The judge configuration may not be used (unpinned, prompt changed, same family as the chain)."""


def load_judge_config(config_path: str, chain_path: str) -> dict:
    cfg = json.load(open(config_path, encoding="utf-8"))
    model = str(cfg.get("JUDGE_MODEL") or "").strip()
    if model.lower() in UNPINNED:
        raise JudgeConfigError(f"JUDGE_MODEL must be an explicit model id, not {model!r}")
    family = str(cfg.get("judge_family") or "").strip().lower()
    if not family:
        raise JudgeConfigError("judge_family is required")
    prompt = os.path.join(REPO, cfg.get("JUDGE_PROMPT_FILE") or "")
    if not os.path.isfile(prompt):
        raise JudgeConfigError(f"JUDGE_PROMPT_FILE {cfg.get('JUDGE_PROMPT_FILE')!r} not found")
    sha = hashlib.sha256(open(prompt, "rb").read().replace(b"\r\n", b"\n")).hexdigest()
    if sha != cfg.get("JUDGE_PROMPT_SHA"):
        raise JudgeConfigError(f"JUDGE_PROMPT_SHA does not match {cfg.get('JUDGE_PROMPT_FILE')} ({sha})")
    chain = json.load(open(chain_path, encoding="utf-8"))
    members = chain.get("members") or []
    if not members:
        raise JudgeConfigError("the production chain file lists no members")
    for m in members:
        fams = {str(m.get("family") or "").lower(), *(str(x).lower() for x in m.get("family_candidates") or [])}
        if not m.get("family"):
            raise JudgeConfigError(f"chain member {m.get('model')!r} has no family")
        if family in fams or family in str(m.get("model") or "").lower():
            raise JudgeConfigError(f"judge family {family!r} equals the family of chain member {m.get('model')!r}")
    return dict(cfg, judge_prompt_sha=sha)


def pack_v2(gold_path: str, runs: list[str], out_dir: str, config_path: str, chain_path: str) -> dict:
    cfg = load_judge_config(config_path, chain_path)
    gold = {g["id"]: g for g in jl(gold_path)}
    packed, rows, skipped = [], 0, 0
    for spec in runs:
        run, path = spec.split("=", 1)
        seen = set()
        for r in jl(path):
            g = gold.get(r["id"])
            if not g or r["id"] in seen:
                continue
            seen.add(r["id"])
            rows += 1
            ans = r.get("answer")
            if r.get("error") or not isinstance(ans, str) or not ans.strip():
                skipped += 1
                continue
            exp = g.get("expected") or {}
            beh = g.get("expected_behaviour") or "answer"
            if beh == "abstain" and g.get("category") == "false_premise":
                beh = "false_premise"
            key = hashlib.sha256(f"{run}:{r['id']}:{cfg['pack_seed']}".encode()).hexdigest()[:16]
            item = {"key": key, "question": g["question"], "behaviour": beh,
                    "gold_answer": exp.get("answer") or exp.get("value"),
                    "gold_quotes": [e.get("quote") for e in g.get("evidence") or [] if e.get("quote")][:6],
                    "answer": neutral(ans)[:6000]}
            for k in ("missing_parameters", "trap_resolution"):
                if g.get(k) is not None:
                    item[k] = g[k]
            for k in ("abstain_evidence", "library_has_nothing", "premise_correction", "parts"):
                if exp.get(k) is not None:
                    item[k] = exp[k]
            packed.append((item, {"key": key, "id": r["id"], "run": run}))
    random.Random(cfg["pack_seed"]).shuffle(packed)
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "items.jsonl"), "w", encoding="utf-8") as f, open(os.path.join(out_dir, "key.jsonl"), "w", encoding="utf-8") as k:
        for item, key in packed:
            f.write(json.dumps(item, ensure_ascii=False) + "\n")
            k.write(json.dumps(key) + "\n")
    manifest = {"judge_model": cfg["JUDGE_MODEL"], "judge_family": cfg["judge_family"], "judge_prompt_file": cfg["JUDGE_PROMPT_FILE"],
                "judge_prompt_sha": cfg["judge_prompt_sha"], "seed": cfg["pack_seed"], "runs": len(runs),
                "rows": rows, "packed": len(packed), "not_packed_error_or_empty": skipped}
    with open(os.path.join(out_dir, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=1)
    return manifest


V2_CLASSES = {"CORRECT", "PARTIAL", "WRONG", "ABSTAIN-FALSE", "ABSTAIN-INFORMED", "ABSTAIN-UNINFORMED", "PREMISE-CORRECTED",
              "CASES-RIGHT", "CLARIFY-RIGHT", "CLARIFY-UNNEEDED", "ERROR"}


def merge_v2(out_dir: str) -> dict:
    key = {k["key"]: k for k in jl(os.path.join(out_dir, "key.jsonl"))}
    merged = rejected = 0
    with open(os.path.join(out_dir, "judge.jsonl"), "w", encoding="utf-8") as f:
        for v in jl(os.path.join(out_dir, "verdicts.jsonl")):
            k = key.get(v.get("key"))
            if not k or v.get("verdict") not in V2_CLASSES:
                rejected += 1
                continue
            f.write(json.dumps({"id": k["id"], "run": k["run"], "verdict": v["verdict"], "stated_value": v.get("stated_value"),
                                "citations_ok": v.get("citations_ok")}, ensure_ascii=False) + "\n")
            merged += 1
    return {"merged": merged, "rejected": rejected, "keys": len(key)}


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    p2 = sub.add_parser("pack-v2")
    p2.add_argument("--gold", required=True)
    p2.add_argument("--run", action="append", required=True)
    p2.add_argument("--out", required=True)
    p2.add_argument("--config", default=os.path.join(REPO, "eval", "judge.config.json"))
    p2.add_argument("--chain", default=os.path.join(REPO, "eval", "configs", "prod-chain.json"))
    m2 = sub.add_parser("merge-v2")
    m2.add_argument("--out", required=True)
    p = sub.add_parser("pack")
    p.add_argument("--gold", required=True)
    p.add_argument("--run", action="append", required=True)
    p.add_argument("--out", required=True)
    m = sub.add_parser("merge")
    m.add_argument("--out", required=True)
    a = ap.parse_args()
    if a.cmd == "pack-v2":
        try:
            print(json.dumps(pack_v2(a.gold, a.run, a.out, a.config, a.chain)))
        except JudgeConfigError as e:
            print(f"judge_pack: refused: {e}", file=sys.stderr)
            return 2
        return 0
    if a.cmd == "merge-v2":
        print(json.dumps(merge_v2(a.out)))
        return 0
    return cmd_pack(a) if a.cmd == "pack" else cmd_merge(a)


if __name__ == "__main__":
    sys.exit(main())
