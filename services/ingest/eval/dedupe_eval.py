"""OFFLINE dedupe evaluation: counts before/after, removal by cause, gold check.

  MV=groups python dedupe_eval.py     (reads corpus/<id>/chunks.<MV>.jsonl)

Writes step5/dedupe-<MV>.json, dedupe-map.<MV>.jsonl (canonical id -> members)
and near-duplicates.<MV>.json. No index is touched.
"""
from __future__ import annotations

import collections
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
sys.path.insert(0, HERE)
import score_offline as S  # noqa: E402
from forge_ingest import meaning_dedupe as D  # noqa: E402

VARIANT = S.VARIANT


def main():
    meta = S.load_meta()
    done = [os.path.basename(p) for p in glob.glob(S.CORPUS + "/*") if os.path.exists(f"{p}/chunk.{VARIANT}.done")]
    items, per_doc = [], {}
    for d in done:
        m = meta.get(d, {})
        st, au = m.get("jurisdictionState") or "", m.get("authority") or ""
        per_doc[d] = (st, au)
        for l in open(f"{S.CORPUS}/{d}/chunks.{VARIANT}.jsonl", encoding="utf-8"):
            c = json.loads(l)
            c["chunk_id"] = c["chunk_id"]
            items.append((c, D.Member(c["chunk_id"], d, st, au, c["page"], [])))
    before = len(items)
    can, rows = D.dedupe(items)
    after = len(can)
    cause = collections.Counter()
    for c in can:
        docs = collections.Counter(m.document_id for m in c.members)
        first = c.members[0]
        for m in c.members[1:]:
            if m.document_id == first.document_id or docs[m.document_id] > 1 and m.document_id == first.document_id:
                cause["within_document_repeat"] += 1
            elif m.authority.upper() == "BIS" and first.authority.upper() == "BIS":
                cause["bis_state_copy"] += 1
            else:
                cause["identical_file_or_cross_document_copy"] += 1
    total_chars = sum(len(c[0]["text"]) for c in items)
    overlap_chars = sum(c[0]["overlap_chars"] for c in items)
    res = {"variant": VARIANT, "documents": len(done), "chunks_before": before, "chunks_after": after,
           "removed": before - after, "removed_share_pct": round(100 * (before - after) / max(1, before), 1),
           "removed_by_cause": dict(cause), "overlap_chars_share_pct": round(100 * overlap_chars / max(1, total_chars), 2),
           "canonical_with_multiple_documents": sum(1 for c in can if len({m.document_id for m in c.members}) > 1),
           "canonical_labelled_model_text": sum(1 for c in can if c.label)}
    # production baseline: exact duplicate share of today's chunks for the same files
    names = {meta.get(d, {}).get("fileName") for d in done}
    prod = [json.loads(l) for l in open(S.PROD, encoding="utf-8")]
    prod = [r for r in prod if r["fileName"] in names]
    seen, dup_cross, dup_same = {}, 0, 0
    for r in prod:
        k = D.norm_text(r["text"])
        if k in seen:
            dup_same += seen[k] == r["fileName"]
            dup_cross += seen[k] != r["fileName"]
        else:
            seen[k] = r["fileName"]
    tails = 0
    prev = {}
    for r in sorted(prod, key=lambda r: (r["path"], r["chunkIndex"])):
        p = prev.get(r["path"])
        h = D.norm_text(r["text"])[:80]
        if p and len(h) >= 60 and h in p:
            tails += 1
        prev[r["path"]] = D.norm_text(r["text"])[-300:]
    res["production_same_files"] = {"chunks": len(prod), "exact_duplicates_after_first": dup_same + dup_cross,
                                    "of_which_same_file": dup_same, "of_which_other_file": dup_cross,
                                    "share_pct": round(100 * (dup_same + dup_cross) / max(1, len(prod)), 1),
                                    "chunks_starting_with_previous_chunks_tail": tails, "overlap_share_pct": round(100 * tails / max(1, len(prod)), 1)}
    # gold: every unit found in a pre-dedupe chunk still reaches a canonical chunk from its document and state
    cid = {}
    for c in can:
        for m in c.members:
            cid[(m.document_id, m.chunk_id)] = c
    texts = {d: [(json.loads(l)) for l in open(f"{S.CORPUS}/{d}/chunks.{VARIANT}.jsonl", encoding="utf-8")] for d in done}
    ntext = {d: [S.norm(c["text"]) for c in cs] for d, cs in texts.items()}
    byname = collections.defaultdict(list)
    for d in done:
        byname[meta.get(d, {}).get("fileName")].append(d)
    seen_u, found, reach_doc, reach_state, canon_has = set(), 0, 0, 0, 0
    lost = []
    for l in open(S.GOLD, encoding="utf-8"):
        r = json.loads(l)
        if not r.get("scored"):
            continue
        for e in r.get("evidence") or []:
            if e["file"] not in byname or (e["file"], e["quote"]) in seen_u:
                continue
            seen_u.add((e["file"], e["quote"]))
            qn = S.norm(e["quote"])
            if len(qn) < 4:
                continue
            for d in byname[e["file"]]:
                hit = [i for i, n in enumerate(ntext[d]) if qn in n]
                if not hit:
                    continue
                found += 1
                canon = cid[(d, texts[d][hit[0]]["chunk_id"])]
                st = per_doc[d][0]
                ok_doc = canon.reachable(document_id=d)
                ok_state = canon.reachable(state=st) if st else True
                ok_text = qn in S.norm(canon.chunk["text"])
                reach_doc += ok_doc
                reach_state += ok_state
                canon_has += ok_text
                if not (ok_doc and ok_state and ok_text):
                    lost.append({"file": e["file"], "page": e["page"]})
                break
    res["gold_check"] = {"units_in_one_chunk_before_dedupe": found, "canonical_reachable_from_its_document": reach_doc,
                         "canonical_reachable_from_its_state_scope": reach_state, "canonical_text_still_holds_quote": canon_has,
                         "units_losing_their_chunk": len(lost), "lost": lost[:20]}
    json.dump(res, open(f"{S.OUT}/dedupe-{VARIANT}.json", "w", encoding="utf-8"), indent=1, ensure_ascii=False)
    with open(f"{S.OUT}/dedupe-map.{VARIANT}.jsonl", "w", encoding="utf-8") as f:
        for c, row in zip(can, rows):
            if len(row["members"]) > 1:
                row["states"], row["label"] = c.states, c.label
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
    json.dump(D.near_duplicate_candidates(can), open(f"{S.OUT}/near-duplicates.{VARIANT}.json", "w"))
    print(json.dumps(res, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
