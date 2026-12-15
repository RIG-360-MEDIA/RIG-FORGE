"""Gold resolver (plan ST0.04.01; definition: plan file 05 section 2.3, eval/METRICS.md).

Maps every evidence unit e = (file, page, quote) of a gold item to G(e, C): the
points of collection C whose normalised text holds the quote, so retrieval is
scored at passage level on any collection version.

  python resolve_gold.py --gold gold-v1.1.jsonl [--gold variants.jsonl] --collection <name>
      (--points dump.jsonl[.gz] | --qdrant-url URL [--dump-to dump.jsonl.gz])
      --out resolved/<collection>.jsonl [--summary resolved/<collection>.summary.json]

Matching (05 section 2.3), per unit, among the points of the cited file and the
files the item lists as byte copies (`source.same_content`):
- text is normalised: NFKC, lower case, any decimal digit (Devanagari too) to
  ASCII, everything but letters, digits and marks removed;
- a point holds the quote when partial_ratio >= 88 (rapidfuzz when installed,
  else an equivalent pure-Python partial ratio), or, for a table row, when
  >= 90% of the row's tokens appear in order with gaps <= 8;
- when the collection has page numbers, only points covering the cited page
  count (a hit on another page is reported as `off_page_hit`, not credited);
- no single point: two consecutive points of one document together (split);
- the copy cluster: every point of C whose normalised text (>= 100 chars)
  hashes the same as a matched point joins G, with one cluster id, so nDCG
  credits it once.
Classes: intact, split, copy (found only in a listed copy file), text-absent
(G empty: a miss in every metric and a data loss for P3; never dropped).

Qdrant is read with scroll only (no writes). The API key, when needed, comes
from QDRANT_API_KEY and is never printed.
"""
from __future__ import annotations

import argparse
import collections
import difflib
import gzip
import hashlib
import json
import os
import sys
import unicodedata
import urllib.request

THRESHOLD = 88.0
ROW_THRESHOLD = 0.90
ROW_GAP = 8
CLUSTER_MIN_CHARS = 100

try:  # rapidfuzz on the boxes; the fallback keeps CI free of installs.
    if os.environ.get("RESOLVE_GOLD_MATCHER") == "difflib":
        raise ImportError("difflib matcher forced")
    from rapidfuzz import fuzz as _rf_fuzz  # type: ignore

    def partial_ratio(a: str, b: str) -> float:
        return float(_rf_fuzz.partial_ratio(a, b))

    MATCHER = "rapidfuzz"
except ImportError:  # pragma: no cover - depends on the host
    def partial_ratio(a: str, b: str) -> float:
        """Best ratio of the shorter string against windows of the longer (fuzzywuzzy's partial_ratio)."""
        if not a or not b:
            return 0.0
        short, long_ = (a, b) if len(a) <= len(b) else (b, a)
        if short in long_:
            return 100.0
        best = 0.0
        for block in difflib.SequenceMatcher(None, short, long_, autojunk=False).get_matching_blocks():
            start = max(0, block.b - block.a)
            window = long_[start:start + len(short)]
            r = difflib.SequenceMatcher(None, short, window, autojunk=False).ratio() * 100
            best = max(best, r)
            if best >= 99.9:
                break
        return round(best, 2)

    MATCHER = "difflib"


def norm(s: str | None) -> str:
    out = []
    for ch in unicodedata.normalize("NFKC", s or "").lower():
        cat = unicodedata.category(ch)
        if cat == "Nd":
            out.append(str(unicodedata.digit(ch, 0)))
        elif cat[0] in "LNM":
            out.append(ch)
    return "".join(out)


def toks(s: str | None) -> list[str]:
    return [t for t in (norm(x) for x in unicodedata.normalize("NFKC", s or "").lower().split()) if t]


def ordered_recall(qt: list[str], ct: list[str], gap: int = ROW_GAP) -> float:
    """Share of the row's tokens found in order in the chunk, each within `gap` tokens of the last."""
    if not qt:
        return 0.0
    best = 0
    for s in [i for i, t in enumerate(ct) if t == qt[0]][:50]:
        pos, hit = s, 1
        for q in qt[1:]:
            nxt = next((j for j in range(pos + 1, min(len(ct), pos + 1 + gap)) if ct[j] == q), None)
            if nxt is not None:
                pos, hit = nxt, hit + 1
        best = max(best, hit)
        if best == len(qt):
            break
    return best / len(qt)


def text_hash(n: str) -> str | None:
    return hashlib.sha256(n.encode("utf-8")).hexdigest()[:16] if len(n) >= CLUSTER_MIN_CHARS else None


class Collection:
    """The points of one collection, indexed by file name and by text hash."""

    def __init__(self, points):
        self.by_file: dict[str, list[dict]] = collections.defaultdict(list)
        self.by_hash: dict[str, list[str]] = collections.defaultdict(list)
        self.hash_of: dict[str, str | None] = {}
        self.key_of: dict[str, str] = {}
        self.has_pages = False
        for p in points:
            q = dict(p)
            q["id"] = str(q["id"])
            q["n"] = norm(q.get("text"))
            h = text_hash(q["n"])
            self.hash_of[q["id"]] = h
            # The harness sees passages, not point ids: path (or file name) + chunk index.
            self.key_of[q["id"]] = f"{(q.get('path') or q.get('fileName') or '').strip().lower()}#{int(q.get('chunkIndex') or 0)}"
            if h:
                self.by_hash[h].append(q["id"])
            self.by_file[(q.get("fileName") or "").strip().lower()].append(q)
            self.has_pages = self.has_pages or q.get("page") is not None
        for lst in self.by_file.values():
            lst.sort(key=lambda x: (str(x.get("docId") or ""), int(x.get("chunkIndex") or 0)))

    def points_of(self, names: list[str]) -> list[tuple[str, list[dict]]]:
        return [(n, self.by_file[n.strip().lower()]) for n in names if self.by_file.get(n.strip().lower())]


def covers(p: dict, page: int) -> bool:
    p0 = p.get("page")
    if p0 is None:
        return False
    return int(p0) <= page <= int(p.get("pageEnd") or p0)


def _single_hits(qn: str, qt: list[str], kind: str | None, pts: list[dict]) -> tuple[list[tuple[str, float]], float]:
    hits, best = [], 0.0
    need = 0.85 * len(qn)
    for p in pts:
        sim = partial_ratio(qn, p["n"]) if len(p["n"]) >= need or qn in p["n"] else 0.0
        if kind == "table_row" and len(qt) >= 3:
            sim = max(sim, ordered_recall(qt, toks(p.get("text"))) * 100)
        best = max(best, sim)
        if sim >= THRESHOLD:
            hits.append((p["id"], sim))
    hits.sort(key=lambda h: -h[1])
    return hits, best


def _pair_hits(qn: str, pts: list[dict]) -> tuple[list[str], float]:
    best, pair = 0.0, []
    for a, b in zip(pts, pts[1:]):
        if a.get("docId") != b.get("docId") or int(b.get("chunkIndex") or 0) != int(a.get("chunkIndex") or 0) + 1:
            continue
        joined = a["n"] + b["n"]
        if len(joined) < 0.85 * len(qn):
            continue
        s = partial_ratio(qn, joined)
        if s > best:
            best, pair = s, [a["id"], b["id"]]
    return (pair if best >= THRESHOLD else []), best


def _search(qn, qt, kind, pts, page, has_pages):
    """Hits on the cited page; returns (class or None, point ids, best similarity, off-page hit)."""
    on_page = [p for p in pts if covers(p, page)] if has_pages else pts
    hits, best = _single_hits(qn, qt, kind, on_page)
    if hits:
        return "intact", [h[0] for h in hits], best, False
    pair, pbest = _pair_hits(qn, on_page)
    if pair:
        return "split", pair, max(best, pbest), False
    off = False
    if has_pages:
        off_pts = [p for p in pts if not covers(p, page)]
        off = bool(_single_hits(qn, qt, kind, off_pts)[0]) or bool(_pair_hits(qn, off_pts)[0])
    return None, [], max(best, pbest), off


def resolve_unit(ev: dict, coll: Collection, same_content: list[str] | None = None) -> dict:
    """G(e, C) for one evidence unit."""
    qn, qt = norm(ev.get("quote")), toks(ev.get("quote"))
    page = int(ev.get("page") or 0)
    files = [ev.get("file") or ""] + [f for f in (same_content or []) if f and f != ev.get("file")]
    found = coll.points_of(files)
    out = {"file": ev.get("file"), "page": page, "class": "text-absent", "point_ids": [], "point_keys": [], "clusters": {}, "best_similarity": 0.0}
    if not found:
        return dict(out, reason="file-absent")
    if len(qn) < 4:
        return dict(out, reason="quote-too-short")
    best, off_page = 0.0, False
    for name, pts in found:
        cls, ids, sim, off = _search(qn, qt, ev.get("kind"), pts, page, coll.has_pages)
        best, off_page = max(best, sim), off_page or off
        if cls:
            if name.strip().lower() != (ev.get("file") or "").strip().lower():
                cls = "copy"
            return dict(out, **{"class": cls, "best_similarity": round(sim, 1), "matched_file": name, **_with_clusters(ids, coll)})
    res = dict(out, best_similarity=round(best, 1), reason="not-found")
    if off_page:
        res["off_page_hit"] = True
    return res


def _with_clusters(ids: list[str], coll: Collection) -> dict:
    """The matched points plus every point with the same text hash; one cluster id per text."""
    point_ids, clusters = [], {}
    for pid in ids:
        h = coll.hash_of.get(pid)
        members = coll.by_hash.get(h, [pid]) if h else [pid]
        for m in [pid, *members]:
            if m not in clusters:
                clusters[m] = h or pid
                point_ids.append(m)
    return {"point_ids": point_ids, "point_keys": [coll.key_of.get(p, "") for p in point_ids], "clusters": clusters}


def resolve_items(items, coll: Collection, collection: str):
    for it in items:
        same = list(((it.get("source") or {}).get("same_content")) or [])
        src_file = (it.get("source") or {}).get("file")
        for i, ev in enumerate(it.get("evidence") or []):
            r = resolve_unit(ev, coll, same if ev.get("file") == src_file else [])
            yield {"item_id": it["id"], "unit": i, "collection": collection, **r}


def summary(rows: list[dict]) -> dict:
    classes = collections.Counter(r["class"] for r in rows)
    items = {r["item_id"] for r in rows}
    return {"units": len(rows), "items": len(items), "classes": dict(sorted(classes.items())), "matcher": MATCHER,
            "threshold": THRESHOLD, "row_threshold": ROW_THRESHOLD}


def read_points(path: str):
    opener = gzip.open if path.endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                yield json.loads(line)


def scroll_qdrant(url: str, collection: str, dump_to: str | None):
    """Read every point's payload (no vectors) with scroll. Read-only."""
    headers = {"Content-Type": "application/json"}
    if os.environ.get("QDRANT_API_KEY"):
        headers["api-key"] = os.environ["QDRANT_API_KEY"]
    fields = ["fileName", "path", "docId", "chunkIndex", "text", "page", "pageEnd", "kind"]
    offset, sink = None, (gzip.open(dump_to, "wt", encoding="utf-8") if dump_to else None)
    try:
        while True:
            body = {"limit": 512, "with_payload": fields, "with_vector": False, **({"offset": offset} if offset is not None else {})}
            req = urllib.request.Request(f"{url.rstrip('/')}/collections/{collection}/points/scroll", data=json.dumps(body).encode(), headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=120) as resp:
                res = json.load(resp)["result"]
            for p in res["points"]:
                row = {"id": p["id"], **(p.get("payload") or {})}
                if sink:
                    sink.write(json.dumps(row, ensure_ascii=False) + "\n")
                yield row
            offset = res.get("next_page_offset")
            if offset is None:
                break
    finally:
        if sink:
            sink.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--gold", action="append", required=True)
    ap.add_argument("--collection", required=True)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--points")
    src.add_argument("--qdrant-url")
    ap.add_argument("--dump-to")
    ap.add_argument("--out", required=True)
    ap.add_argument("--summary")
    a = ap.parse_args()
    points = read_points(a.points) if a.points else scroll_qdrant(a.qdrant_url, a.collection, a.dump_to)
    coll = Collection(points)
    items = [json.loads(l) for g in a.gold for l in open(g, encoding="utf-8") if l.strip()]
    rows = list(resolve_items(items, coll, a.collection))
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    s = summary(rows)
    if a.summary:
        with open(a.summary, "w", encoding="utf-8") as f:
            json.dump(s, f, indent=1)
    print(json.dumps(s))
    return 0


if __name__ == "__main__":
    sys.exit(main())
