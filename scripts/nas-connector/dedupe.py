"""
Gap C7: one copy of each document in the index.

The same report or drawing set is often copied to several drives and folders.
Each copy was indexed, so a search returned the same passage three times and
crowded other documents out of the top results. Now the content hash (sha256
of the extracted text, `files.content_hash` in state.db) decides:

  - the first copy indexed is the CANONICAL one: it alone has points;
  - every other copy is status DUPLICATE, with no points of its own, and
    points at the canonical copy (canonical_server, canonical_path);
  - the canonical copy's points carry payload `copies`: every other location
    of the same text, so a result can still show where else it lives.

When a canonical copy is deleted or its text changes, its duplicates are put
back in the queue (`requeue_dependants`): the next one indexed becomes the
new canonical copy. Files with no indexed passage (NO_TEXT, ID_DOC, empty)
never take part. Standard library only; Qdrant calls go through the
`qdrant(method, path, body)` function the caller passes in.
"""

MAX_COPIES_IN_PAYLOAD = 50


def ensure_columns(c):
    have = {r[1] for r in c.execute("PRAGMA table_info(files)")}
    for col in ("canonical_server", "canonical_path"):
        if col not in have:
            c.execute(f"ALTER TABLE files ADD COLUMN {col} TEXT")
    c.execute("CREATE INDEX IF NOT EXISTS files_hash ON files(content_hash)")
    c.execute("CREATE INDEX IF NOT EXISTS files_canonical ON files(canonical_server, canonical_path)")
    c.commit()


def find_canonical(c, content_hash, server, path):
    """The indexed copy with this text (other than server:path), or None."""
    if not content_hash:
        return None
    row = c.execute(
        "SELECT server, path FROM files WHERE content_hash=? AND status='INDEXED' AND coalesce(chunks,0)>0 "
        "AND NOT (server=? AND path=?) ORDER BY coalesce(indexed_at, 0), server, path LIMIT 1",
        (content_hash, server, path)).fetchone()
    return (row[0], row[1]) if row else None


def copies_of(c, server, path):
    return [{"server": s, "path": p} for s, p in c.execute(
        "SELECT server, path FROM files WHERE status='DUPLICATE' AND canonical_server=? AND canonical_path=? "
        "ORDER BY server, path", (server, path))]


def _file_filter(org, server, path):
    return {"must": [
        {"key": "organizationId", "match": {"value": org}},
        {"key": "server", "match": {"value": server}},
        {"key": "path", "match": {"value": path}},
    ]}


def refresh_copies_payload(c, qdrant, collection, org, server, path):
    """Set payload `copies` on the canonical file's points (all its chunks)."""
    copies = copies_of(c, server, path)
    qdrant("POST", f"/collections/{collection}/points/payload?wait=true",
           {"payload": {"copies": copies[:MAX_COPIES_IN_PAYLOAD], "copyCount": len(copies)},
            "filter": _file_filter(org, server, path)})
    return len(copies)


def mark_duplicate(c, server, path, content_hash, canonical, now):
    c.execute("UPDATE files SET status='DUPLICATE', chunks=0, content_hash=?, error=?, attempts=0, next_try=0, "
              "indexed_at=?, canonical_server=?, canonical_path=? WHERE server=? AND path=?",
              (content_hash, f"same text as {canonical[0]}:{canonical[1]} (indexed there once)", now,
               canonical[0], canonical[1], server, path))


def clear_canonical(c, server, path):
    c.execute("UPDATE files SET canonical_server=NULL, canonical_path=NULL WHERE server=? AND path=?", (server, path))


def requeue_dependants(c, server, path):
    """server:path is no longer an indexed canonical copy (deleted, changed,
    unreadable): its duplicates go back in the queue. Returns how many."""
    cur = c.execute(
        "UPDATE files SET status='PENDING', content_hash=NULL, canonical_server=NULL, canonical_path=NULL, "
        "attempts=0, next_try=0 WHERE status='DUPLICATE' AND canonical_server=? AND canonical_path=?", (server, path))
    return cur.rowcount


def plan(c):
    """Existing duplicates among INDEXED files (before C7 every copy was
    indexed): [(canonical, [copies...])], canonical = first indexed."""
    groups = {}
    for h, s, p in c.execute(
            "SELECT content_hash, server, path FROM files WHERE status='INDEXED' AND coalesce(chunks,0)>0 "
            "AND content_hash IN (SELECT content_hash FROM files WHERE status='INDEXED' AND coalesce(chunks,0)>0 "
            "AND content_hash IS NOT NULL GROUP BY content_hash HAVING count(*)>1) "
            "ORDER BY content_hash, coalesce(indexed_at, 0), server, path"):
        groups.setdefault(h, []).append((s, p))
    return [(h, rows[0], rows[1:]) for h, rows in groups.items()]


def apply_plan(c, groups, delete_points, set_copies, now):
    """Collapse existing duplicates: each copy's points are deleted (the
    canonical copy keeps its own) and the copy is marked DUPLICATE. Per group,
    in this order, so a failure leaves the copy indexed, never lost.
    Returns (copies collapsed, groups done, errors)."""
    collapsed = done = 0
    errors = []
    for h, canon, copies in groups:
        try:
            for s, p in copies:
                delete_points(s, p)
                mark_duplicate(c, s, p, h, canon, now)
                collapsed += 1
            c.commit()
            set_copies(canon[0], canon[1])
            done += 1
        except Exception as e:  # keep going; the group is retried on the next run
            c.commit()
            errors.append(f"{canon[0]}:{canon[1]}: {type(e).__name__}: {str(e)[:120]}")
    return collapsed, done, errors


def counts(c):
    dup_files = c.execute("SELECT count(*) FROM files WHERE status='DUPLICATE'").fetchone()[0]
    groups = c.execute("SELECT count(DISTINCT canonical_server || char(10) || canonical_path) FROM files "
                       "WHERE status='DUPLICATE'").fetchone()[0]
    return {"duplicate_files": dup_files, "canonical_with_copies": groups}
