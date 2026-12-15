"""Copy clusters (plan P2 ST2.05.01, AR2-08; RC-S2, MC-08, gap C7).

40.5% of bylaws chunks have an exact twin (BIS SP 73:2023 copied into 36
state files). Each distinct text is stored once, with the documents and
states that contain it:

  exact   same normalised text (NFKC, whitespace; projection.text_hash):
          merged, status confirmed, confirmedBy 'rule:exact-hash'
  minhash near copies, character 5-gram shingles, 128-permutation MinHash,
          LSH 16 bands x 8 rows for candidates, then the EXACT shingle
          Jaccard decides (>= 0.9). A near cluster is only a PROPOSAL until a
          person confirms it per document pair; a pair whose figures differ
          ("1.5" vs "2.0") is never merged: it is kept as differs_in_figures.

    python -m forge_ingest.near_dup --units units.jsonl --out <dir>
        units.jsonl: one {"docId", "chunkIndex", "text", "state"} per line
    writes clusters.jsonl (rows for RagCopyCluster), near-pairs-review.csv
    (by document pair, for the architect), figure-diff-check.txt (must say 0)
    and clusters-report.md. Reads and writes local files only.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import random
import re
import sys
import unicodedata
from collections import Counter, defaultdict

import numpy as np

from .projection import normalise_text, text_hash

SHINGLE = 5
PERMS = 128
BANDS, ROWS = 16, 8
THRESHOLD = 0.9
_P = (1 << 31) - 1
_rng = random.Random(20261215)
_A = np.array([_rng.randrange(1, _P) for _ in range(PERMS)], dtype=np.uint64)
_B = np.array([_rng.randrange(0, _P) for _ in range(PERMS)], dtype=np.uint64)
_NUM = re.compile(r"\d+(?:[.,]\d+)*")


def shingles(text: str) -> set:
    t = normalise_text(text).lower()
    if len(t) <= SHINGLE:
        return {t} if t else set()
    return {t[i:i + SHINGLE] for i in range(len(t) - SHINGLE + 1)}


def jaccard(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if (a or b) else 1.0


def signature(sh: set) -> np.ndarray:
    if not sh:
        return np.full(PERMS, _P, dtype=np.uint64)
    h = np.array([int.from_bytes(hashlib.blake2b(s.encode("utf-8"), digest_size=4).digest(), "big") % _P for s in sh], dtype=np.uint64)
    return ((_A[:, None] * h[None, :] + _B[:, None]) % _P).min(axis=1)


def _ascii_digits(text: str) -> str:
    return "".join(str(unicodedata.digit(ch)) if ch.isdigit() and not ch.isascii() else ch for ch in text)


def figures(text: str) -> Counter:
    """The numbers in a text as a multiset; thousands separators dropped ("2,000" = "2000")."""
    out = Counter()
    for m in _NUM.findall(_ascii_digits(unicodedata.normalize("NFKC", text))):
        parts = m.split(".")
        out[parts[0].replace(",", "") + ("." + ".".join(parts[1:]) if len(parts) > 1 else "")] += 1
    return out


def _cluster_row(cid: str, method: str, members: list, states: dict, **kw) -> dict:
    docs = sorted({m["docId"] for m in members})
    return {"id": cid, "method": method, "members": members, "docIds": docs,
            "states": sorted({states[d] for d in docs if states.get(d)}), **kw}


def build_clusters(units: list) -> dict:
    texts = {(u["docId"], u["chunkIndex"]): u["text"] for u in units}
    states = {u["docId"]: u.get("state") for u in units}
    clusters, pairs = [], []
    by_hash = defaultdict(list)
    for u in units:
        by_hash[text_hash(u["text"])].append({"docId": u["docId"], "chunkIndex": u["chunkIndex"]})
    reps = []  # one representative unit per distinct text
    for h, members in by_hash.items():
        reps.append((h, members[0]))
        if len({m["docId"] for m in members}) >= 2:
            clusters.append(_cluster_row(f"cc-x-{h[:32]}", "exact", members, states, textHash=h, jaccard=1.0,
                                         status="confirmed", confirmedBy="rule:exact-hash"))
    # near copies among distinct texts, other documents only
    sh = {h: shingles(texts[(m["docId"], m["chunkIndex"])]) for h, m in reps}
    buckets = defaultdict(list)
    for h, _ in reps:
        sig = signature(sh[h])
        for b in range(BANDS):
            buckets[(b, sig[b * ROWS:(b + 1) * ROWS].tobytes())].append(h)
    doc_of = {h: {m["docId"] for m in by_hash[h]} for h, _ in reps}
    seen = set()
    for hs in buckets.values():
        for i in range(len(hs)):
            for j in range(i + 1, len(hs)):
                a, b = sorted((hs[i], hs[j]))
                if (a, b) in seen or doc_of[a] & doc_of[b] == doc_of[a] | doc_of[b]:
                    continue
                seen.add((a, b))
                jac = jaccard(sh[a], sh[b])
                if jac < THRESHOLD:
                    continue
                ma, mb = by_hash[a][0], by_hash[b][0]
                differs = figures(texts[(ma["docId"], ma["chunkIndex"])]) != figures(texts[(mb["docId"], mb["chunkIndex"])])
                pairs.append({"a": a, "b": b, "docA": ma["docId"], "docB": mb["docId"], "jaccard": round(jac, 4), "differsInFigures": differs})
    # union the figure-equal pairs into proposed near clusters
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    for p in pairs:
        if not p["differsInFigures"]:
            parent[find(p["a"])] = find(p["b"])
    groups = defaultdict(set)
    for p in pairs:
        if not p["differsInFigures"]:
            groups[find(p["a"])].update((p["a"], p["b"]))
    for root, hs in groups.items():
        members = [m for h in sorted(hs) for m in by_hash[h]]
        jac = min(p["jaccard"] for p in pairs if not p["differsInFigures"] and p["a"] in hs)
        clusters.append(_cluster_row(f"cc-n-{root[:32]}", "minhash", members, states, textHash=None, jaccard=jac,
                                     status="proposed", confirmedBy=None))
    for p in pairs:
        if p["differsInFigures"]:
            members = by_hash[p["a"]] + by_hash[p["b"]]
            clusters.append(_cluster_row(f"cc-d-{p['a'][:16]}{p['b'][:16]}", "minhash", members, states, textHash=None,
                                         jaccard=p["jaccard"], status="differs_in_figures", confirmedBy=None,
                                         note="figures differ: never merged"))
    return {"clusters": clusters, "pairs": pairs, "texts": texts}


def figure_diff_check(clusters: list, texts: dict) -> list:
    """Ids of MERGED clusters (confirmed or proposed) whose members' figures differ. Must be empty."""
    bad = []
    for c in clusters:
        if c["status"] not in ("confirmed", "proposed"):
            continue
        figs = {json.dumps(sorted(figures(texts[(m["docId"], m["chunkIndex"])]).items())) for m in c["members"]}
        if len(figs) > 1:
            bad.append(c["id"])
    return bad


def review_rows(pairs: list) -> list:
    """Near pairs grouped by document pair (the architect confirms per pair of documents, not per chunk)."""
    by = defaultdict(list)
    for p in pairs:
        by[tuple(sorted((p["docA"], p["docB"])))].append(p)
    rows = []
    for (a, b), ps in sorted(by.items(), key=lambda kv: -len(kv[1])):
        rows.append({"docA": a, "docB": b, "pairs": len(ps), "meanJaccard": round(sum(p["jaccard"] for p in ps) / len(ps), 4),
                     "differsInFigures": sum(1 for p in ps if p["differsInFigures"]), "decision": "", "reviewer": ""})
    return rows


def write_review_csv(rows: list, f) -> None:
    w = csv.DictWriter(f, fieldnames=["docA", "docB", "pairs", "meanJaccard", "differsInFigures", "decision", "reviewer"])
    w.writeheader()
    w.writerows(rows)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--units", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    with open(a.units, encoding="utf-8") as f:
        units = [json.loads(l) for l in f if l.strip()]
    res = build_clusters(units)
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.out, "clusters.jsonl"), "w", encoding="utf-8") as f:
        for c in res["clusters"]:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")
    rows = review_rows(res["pairs"])
    with open(os.path.join(a.out, "near-pairs-review.csv"), "w", encoding="utf-8", newline="") as f:
        write_review_csv(rows, f)
    bad = figure_diff_check(res["clusters"], res["texts"])
    with open(os.path.join(a.out, "figure-diff-check.txt"), "w", encoding="utf-8") as f:
        f.write(f"merged clusters with differing figures: {len(bad)}\n" + "".join(f"{b}\n" for b in bad))
    kinds = Counter((c["method"], c["status"]) for c in res["clusters"])
    in_exact = sum(len(c["members"]) for c in res["clusters"] if c["method"] == "exact")
    with open(os.path.join(a.out, "clusters-report.md"), "w", encoding="utf-8") as f:
        f.write(f"# Copy clusters\n\nunits: {len(units)}\nunits in exact clusters: {in_exact} ({in_exact / max(1, len(units)):.1%})\n")
        f.write("".join(f"{m} {s}: {n}\n" for (m, s), n in sorted(kinds.items())))
        f.write(f"near document pairs for review: {len(rows)}\nmerged clusters with differing figures: {len(bad)}\n")
    print(json.dumps({"units": len(units), "clusters": dict((f"{m}/{s}", n) for (m, s), n in kinds.items()), "figureDiffBad": len(bad)}))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
