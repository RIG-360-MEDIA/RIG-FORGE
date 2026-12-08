"""
Gap A13: a file deleted or moved on the NAS stops being searchable.

The indexer walks every share; only a COMPLETE walk (every folder listed)
proves a file is gone, so an unreadable folder never looks like deleted files.
A file missing from a complete walk is:

  1. removed from every collection that may hold it (the live collection or
     alias, plus any collection named in NAS_INDEXER_EXTRA_COLLECTIONS, e.g.
     the next index version during a rebuild),
  2. written to `tombstones` (server, path, when, passages) so Forge can drop
     its own tracking rows (GET /indexer/tombstones) and a nightly check can
     prove the points are gone (scripts/ops/nas-deletes-check.py),
  3. deleted from `files`.

Mass-removal guard: a complete walk that would remove more than
MAX_REMOVE_SHARE of a drive's files (and more than MAX_REMOVE_MIN files) is
held, not applied: a share that comes back empty after a NAS fault must not
wipe the index. Touch ~/nas-indexer/ALLOW_MASS_REMOVE to let the next walk
apply it (the file is consumed). Standard library only.
"""
import os
import time

MAX_REMOVE_SHARE = float(os.environ.get("NAS_INDEXER_MAX_REMOVE_SHARE", "0.05"))
MAX_REMOVE_MIN = int(os.environ.get("NAS_INDEXER_MAX_REMOVE_MIN", "200"))
ALLOW_FILE = os.path.expanduser(os.environ.get("NAS_INDEXER_ALLOW_MASS_REMOVE", "~/nas-indexer/ALLOW_MASS_REMOVE"))


def ensure_table(c):
    c.execute("""CREATE TABLE IF NOT EXISTS tombstones (
        server TEXT, path TEXT, removed_at REAL, chunks INTEGER, status TEXT, walk_no INTEGER,
        checked_at REAL, points_after INTEGER,
        PRIMARY KEY (server, path, removed_at))""")
    c.execute("CREATE INDEX IF NOT EXISTS tombstones_at ON tombstones(removed_at)")
    c.commit()


def collections(primary, extra=None):
    extra = extra if extra is not None else os.environ.get("NAS_INDEXER_EXTRA_COLLECTIONS", "")
    out = [primary]
    for name in (x.strip() for x in extra.split(",")):
        if name and name not in out:
            out.append(name)
    return out


def removal_allowed(gone, known, allow_file=ALLOW_FILE):
    """(allowed, reason). Consumes the allow file when it is used."""
    if gone <= MAX_REMOVE_MIN or gone <= MAX_REMOVE_SHARE * max(1, known):
        return True, None
    if os.path.exists(allow_file):
        try:
            os.remove(allow_file)
        except OSError:
            pass
        return True, "mass removal allowed once by ALLOW_MASS_REMOVE"
    return False, (f"held: {gone} of {known} files would be removed (over {MAX_REMOVE_SHARE:.0%}); "
                   f"touch {allow_file} to apply on the next walk")


def remove_gone(c, server, walk_no, delete_points, on_removed=None, now=None):
    """Tombstone every file of `server` not seen in walk `walk_no` (call only
    after a COMPLETE walk). delete_points(server, path) must remove the file's
    points everywhere (raise on failure: the row is kept and tried next walk).
    Returns (removed, held_reason, errors)."""
    now = now or time.time()
    gone = c.execute("SELECT path, coalesce(chunks,0), status FROM files WHERE server=? AND seen_walk<?",
                     (server, walk_no)).fetchall()
    known = c.execute("SELECT count(*) FROM files WHERE server=?", (server,)).fetchone()[0]
    if not gone:
        return 0, None, []
    ok, why = removal_allowed(len(gone), known)
    if not ok:
        return 0, why, []
    removed, errors = 0, [why] if why else []  # an allowed mass removal is reported, not held
    for path, chunks, status in gone:
        try:
            delete_points(server, path)
        except Exception as e:
            errors.append(f"{path}: {type(e).__name__}: {str(e)[:120]}")
            continue
        if on_removed:
            on_removed(server, path)  # before the row goes: it may name a canonical copy
        c.execute("INSERT OR REPLACE INTO tombstones (server, path, removed_at, chunks, status, walk_no) VALUES (?,?,?,?,?,?)",
                  (server, path, now, chunks, status, walk_no))
        c.execute("DELETE FROM files WHERE server=? AND path=?", (server, path))
        removed += 1
    c.commit()
    return removed, None, errors


def since(c, t, limit=5000):
    """Tombstones written after time t (oldest first), for Forge's sweep."""
    return [{"server": s, "path": p, "removedAt": int(at), "passages": n}
            for s, p, at, n in c.execute(
                "SELECT server, path, removed_at, chunks FROM tombstones WHERE removed_at>? ORDER BY removed_at LIMIT ?",
                (t, max(1, min(int(limit), 20000))))]
