#!/usr/bin/env python3
"""Dry run of the NAS indexer's reading path for old Office files (gap E5).

Reads files from the NAS, converts old .doc / .xls with LibreOffice exactly as
the indexer does (nas_indexer.extract), splits the text into passages, and
prints what WOULD be indexed. It writes nothing: no Qdrant, no state.db, no
embedding call.

On the box, from the nas-connector folder (or a staged copy of it):
  .venv/bin/python nas-convert-check.py --find doc --server WD      # list sample files
  .venv/bin/python nas-convert-check.py WD:/path/a.doc Seagate:/path/b.xls
"""
import argparse
import os
import sys
from collections import deque

sys.path.insert(0, os.getcwd())
import nas_indexer as ni  # noqa: E402


def find(server: str, ext: str, limit: int, max_dirs: int) -> list:
    """Breadth-first walk of one share for files with this extension."""
    conn, share = ni._session(server)
    found, queue, seen = [], deque(["/"]), 0
    while queue and len(found) < limit and seen < max_dirs:
        d = queue.popleft()
        seen += 1
        try:
            entries = conn.listPath(share, d)
        except Exception:
            continue
        for e in entries:
            if e.filename in (".", ".."):
                continue
            p = d.rstrip("/") + "/" + e.filename
            if e.isDirectory:
                queue.append(p)
            elif e.filename.lower().endswith("." + ext) and not e.filename.startswith(("~$", "._")) and e.file_size > 0:
                found.append((server, p, e.file_size))
                if len(found) >= limit:
                    break
    return found


def check(server: str, path: str, size: int) -> dict:
    ext = path.rsplit(".", 1)[-1].lower()
    text, note, flags = ni._read(server, path, ext, size)
    chunks = ni.substantive(ni.chunk_text(text))
    return {"server": server, "path": path, "ext": ext, "bytes": size, "chars": len(text), "passages": len(chunks),
            "note": note, "hidden_flags": flags, "sample": (chunks[0][:200] if chunks else "")}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("files", nargs="*", help="SERVER:/path/in/share")
    ap.add_argument("--find", metavar="EXT", help="list sample files with this extension instead")
    ap.add_argument("--server", default="WD")
    ap.add_argument("--limit", type=int, default=5)
    ap.add_argument("--max-dirs", type=int, default=400)
    a = ap.parse_args()
    if a.find:
        for s, p, n in find(a.server, a.find.lower(), a.limit, a.max_dirs):
            print(f"{s}:{p}\t{n}")
        return 0
    bad = 0
    for spec in a.files:
        server, _, path = spec.partition(":")
        conn, share = ni._session(server)
        size = int(conn.getAttributes(share, path).file_size)
        try:
            r = check(server, path, size)
            print(r)
            bad += 0 if r["passages"] else 1
        except Exception as e:
            print({"server": server, "path": path, "error": f"{type(e).__name__}: {e}"})
            bad += 1
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
