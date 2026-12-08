#!/usr/bin/env python3
"""
Gap A13 nightly check on TRIJYA-3: deleted files are really gone from the index.

1. Tombstones: every file removed in the last 7 days plus a random sample of
   older ones (both indexer states: whole-NAS and bylaws job) is counted in
   Qdrant; the expected count is 0. A file with points left ("leaked") has
   them deleted again and is reported.
2. Orphans (--orphans): points in the NAS collection whose file the indexer
   does not track (e.g. a Forge upload that was later deleted, indexed by
   Render, never seen by the box). Each candidate is checked on the NAS; only
   files confirmed missing (their folder lists fine, the file is not in it)
   count. With --apply they are deleted, at most --max-delete per run (more
   than that is held and reported).

Writes ~/forge-ops/deletes-check.json; exit 1 when anything leaked or was held.
Run with the connector venv from ~/nas-connector (needs connector.py for SMB):
    cd ~/nas-connector && .venv/bin/python ~/forge-ops/scripts/ops/nas-deletes-check.py [--orphans [--apply]]
Cron: 30 21 * * *  (03:00 IST), with --orphans --apply.
"""
import argparse
import json
import os
import random
import sqlite3
import sys
import time
import urllib.error
import urllib.request

QDRANT = os.environ.get("NAS_INDEXER_QDRANT", "http://127.0.0.1:6333").rstrip("/")
KEY = open(os.path.expanduser(os.environ.get("NAS_INDEXER_QDRANT_KEY_FILE", "~/qdrant/api-key"))).read().strip()
ORG = os.environ.get("NAS_INDEXER_ORG", "trijya")
OUT = os.path.expanduser("~/forge-ops/deletes-check.json")
SOURCES = [  # (state db, collections that must not hold a tombstoned file)
    (os.path.expanduser("~/nas-indexer/state.db"), [os.environ.get("NAS_INDEXER_COLLECTION", "nas_documents_e5")]),
    (os.path.expanduser("~/nas-indexer/bylaws.db"), [os.environ.get("BYLAWS_JOB_COLLECTION", "trijya_bylaws_e5")]),
]


def q(method, path, body=None):
    req = urllib.request.Request(QDRANT + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"api-key": KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read() or b"{}")


def flt(server, path):
    return {"must": [{"key": "organizationId", "match": {"value": ORG}},
                     {"key": "server", "match": {"value": server}},
                     {"key": "path", "match": {"value": path}}]}


def count(coll, server, path):
    return q("POST", f"/collections/{coll}/points/count", {"filter": flt(server, path), "exact": True})["result"]["count"]


def delete(coll, server, path):
    q("POST", f"/collections/{coll}/points/delete?wait=true", {"filter": flt(server, path)})


def check_tombstones(sample):
    out = {"checked": 0, "leaked": [], "sources": {}}
    week = time.time() - 7 * 86400
    for db, colls in SOURCES:
        if not os.path.exists(db):
            continue
        c = sqlite3.connect(db, timeout=30)
        try:
            if not c.execute("SELECT 1 FROM sqlite_master WHERE name='tombstones'").fetchone():
                continue
            recent = c.execute("SELECT server, path, rowid FROM tombstones WHERE removed_at>?", (week,)).fetchall()
            older = c.execute("SELECT server, path, rowid FROM tombstones WHERE removed_at<=?", (week,)).fetchall()
            rows = recent + random.sample(older, min(sample, len(older)))
            n = 0
            for server, path, rowid in rows:
                left = 0
                for coll in colls:
                    try:
                        k = count(coll, server, path)
                    except urllib.error.HTTPError as e:
                        if e.code == 404:
                            continue
                        raise
                    if k:
                        delete(coll, server, path)
                        out["leaked"].append({"collection": coll, "server": server, "path": path, "points": k})
                    left += k
                c.execute("UPDATE tombstones SET checked_at=?, points_after=? WHERE rowid=?", (time.time(), left, rowid))
                n += 1
            c.commit()
            out["sources"][os.path.basename(db)] = {"recent": len(recent), "olderSampled": len(rows) - len(recent), "total": len(recent) + len(older)}
            out["checked"] += n
        finally:
            c.close()
    return out


def scroll_paths(coll):
    """Distinct (server, path) in a collection (payload only, no vectors)."""
    seen, offset = set(), None
    while True:
        body = {"limit": 5000, "with_payload": ["server", "path"], "with_vector": False,
                "filter": {"must": [{"key": "organizationId", "match": {"value": ORG}}]}}
        if offset is not None:
            body["offset"] = offset
        r = q("POST", f"/collections/{coll}/points/scroll", body)["result"]
        for p in r["points"]:
            pl = p.get("payload") or {}
            seen.add((pl.get("server"), pl.get("path")))
        offset = r.get("next_page_offset")
        if offset is None:
            return seen


def _names(connector, server, folder):
    """File names in a NAS folder, or None when it cannot be listed."""
    try:
        conn, share = connector._connect(server)
        try:
            return {f.filename for f in conn.listPath(share, folder or "/")}
        finally:
            conn.close()
    except Exception:
        return None


def missing_on_nas(server, path, cache):
    """True only when the NAS proves the file is gone: its folder lists and
    the file is not in it, or the folder itself is missing from a parent that
    lists. None (unknown, never delete) otherwise."""
    import connector
    folder, name = path.rsplit("/", 1)
    folder = folder or "/"
    if (server, folder) not in cache:
        names = _names(connector, server, folder)
        if names is None and folder != "/":
            parent, leaf = folder.rsplit("/", 1)
            pnames = _names(connector, server, parent or "/")
            names = set() if pnames is not None and leaf not in pnames else None
        cache[(server, folder)] = names
    names = cache[(server, folder)]
    return None if names is None else name not in names


def check_orphans(apply, max_delete):
    sys.path.insert(0, os.path.expanduser("~/nas-connector"))
    coll = SOURCES[0][1][0]
    c = sqlite3.connect(f"file:{SOURCES[0][0]}?mode=ro", uri=True, timeout=30)
    tracked = set(c.execute("SELECT server, path FROM files"))
    c.close()
    in_index = scroll_paths(coll)
    candidates = sorted(p for p in in_index - tracked if p[0] and p[1])
    cache, gone, unknown, present = {}, [], 0, 0
    for server, path in candidates:
        m = missing_on_nas(server, path, cache)
        if m is None:
            unknown += 1
        elif m:
            gone.append((server, path))
        else:
            present += 1
    out = {"collection": coll, "filesInIndex": len(in_index), "untracked": len(candidates),
           "untrackedPresentOnNas": present, "untrackedUnknown": unknown, "orphansConfirmedGone": len(gone),
           "deleted": 0, "held": False, "sample": [f"{s}:{p}" for s, p in gone[:20]]}
    if apply and gone:
        if len(gone) > max_delete:
            out["held"] = True
        else:
            for s, p in gone:
                delete(coll, s, p)
                out["deleted"] += 1
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sample", type=int, default=200, help="older tombstones sampled per source")
    ap.add_argument("--orphans", action="store_true")
    ap.add_argument("--apply", action="store_true", help="delete confirmed orphans (with --orphans)")
    ap.add_argument("--max-delete", type=int, default=500)
    a = ap.parse_args()
    t0 = time.time()
    res = {"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "tombstones": check_tombstones(a.sample)}
    if a.orphans:
        res["orphans"] = check_orphans(a.apply, a.max_delete)
    res["ok"] = not res["tombstones"]["leaked"] and not res.get("orphans", {}).get("held")
    res["seconds"] = round(time.time() - t0)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT + ".tmp", "w") as f:
        json.dump(res, f, indent=1)
    os.replace(OUT + ".tmp", OUT)
    print(json.dumps({k: v for k, v in res.items() if k != "orphans"} | ({"orphans": {k: v for k, v in res["orphans"].items() if k != "sample"}} if a.orphans else {})))
    sys.exit(0 if res["ok"] else 1)


if __name__ == "__main__":
    main()
