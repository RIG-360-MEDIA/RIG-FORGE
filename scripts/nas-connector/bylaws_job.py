"""
Gap F10: the bylaws backfill as a checkpointed job on TRIJYA-3.

The backfill used to run inside Forge's Render process (lib/rag/bylaws-backfill.ts):
a Render restart killed it mid-run and the next run started over. Here it runs
next to the NAS, the GPU and Qdrant, and every file is a checkpoint: its row
in the job's own SQLite state (BYLAWS_JOB_DB) says what was done, so a run
that is killed (deploy, reboot, crash) carries on where it stopped when
run-bylaws-job.sh (cron, every 5 minutes) starts it again.

Same output as Forge's pipeline: the bylaws collection, Forge's point ids and
payload, Forge's chunking, the same identity-document rules; plus the box
indexer's hidden-content removal (E9), retry classes (E5) and tombstones for
deleted files (A13). No de-duplication (C7): bylaws copies stay as Forge
indexes them.

    python bylaws_job.py request          # queue a run (prints its id)
    python bylaws_job.py run              # work the queued or interrupted run
    python bylaws_job.py status [run-id]  # JSON, as GET /jobs/bylaws returns

Forge's POST /api/nas/bylaws/reindex and the bylaws-sync cron hand the work
here when BYLAWS_BACKFILL_RUNNER=box (lib/rag/bylaws-backfill.ts).
"""
import json
import os
import re
import sqlite3
import sys
import time
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

COLLECTION = os.environ.get("BYLAWS_JOB_COLLECTION", "trijya_bylaws_e5")
JOB_DB = os.path.expanduser(os.environ.get("BYLAWS_JOB_DB", "~/nas-indexer/bylaws.db"))
LOCK_FILE = JOB_DB + ".lock"
HEARTBEAT_STALE_S = int(os.environ.get("BYLAWS_JOB_STALE_S", "900"))



def _configure_indexer():
    """nas_indexer reads these at import: point it at the bylaws collection and
    this job's own state, with the bylaws pipeline's OCR depth (300 pages).
    Only in the job process (the connector imports this module for status)."""
    os.environ["NAS_INDEXER_COLLECTION"] = COLLECTION
    os.environ["NAS_INDEXER_DB"] = JOB_DB
    os.environ["NAS_INDEXER_STATUS"] = os.path.expanduser(os.environ.get("BYLAWS_JOB_STATUS", "~/nas-indexer/bylaws-status.json"))
    os.environ["NAS_INDEXER_DEDUPE"] = "0"
    os.environ["NAS_INDEXER_EXTRA_COLLECTIONS"] = os.environ.get("BYLAWS_JOB_EXTRA_COLLECTIONS", "")
    os.environ["NAS_OCR_MAX_PAGES"] = os.environ.get("BYLAWS_JOB_OCR_MAX_PAGES", "300")

_UTILITY = re.compile(r"(?i)^utility[\s_-]*data$")
_SHARE = re.compile(r"(?i)^trijya[\s_-]*projects?$")
_BYLAWS = re.compile(r"(?i)^bye?[\s_-]*laws?$")


def runs_table(c):
    c.execute("""CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, status TEXT,   -- REQUESTED | RUNNING | DONE | FAILED
        requested_at REAL, started_at REAL, heartbeat_at REAL, finished_at REAL,
        results TEXT, error TEXT, pid INTEGER)""")
    c.commit()


def open_db():
    os.makedirs(os.path.dirname(JOB_DB), exist_ok=True)
    c = sqlite3.connect(JOB_DB, timeout=30)
    runs_table(c)
    return c


def active_run(c):
    return c.execute("SELECT id, status FROM runs WHERE status IN ('REQUESTED','RUNNING') "
                     "ORDER BY requested_at LIMIT 1").fetchone()


def request(c, now=None):
    """Queue a run unless one is queued or running. -> (run id, started)."""
    row = active_run(c)
    if row:
        return row[0], False
    rid = uuid.uuid4().hex[:16]
    c.execute("INSERT INTO runs (id, status, requested_at) VALUES (?, 'REQUESTED', ?)", (rid, now or time.time()))
    c.commit()
    return rid, True


def view(c, rid=None):
    q = "SELECT id, status, requested_at, started_at, heartbeat_at, finished_at, results, error FROM runs "
    row = (c.execute(q + "WHERE id=?", (rid,)).fetchone() if rid
           else c.execute(q + "ORDER BY requested_at DESC LIMIT 1").fetchone())
    if not row:
        return None
    rid, status, req, st, hb, fin, results, err = row
    stale = status == "RUNNING" and hb and time.time() - hb > HEARTBEAT_STALE_S
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t)) if t else None  # noqa: E731
    return {"runId": rid, "status": "interrupted" if stale else status.lower(), "requestedAt": iso(req),
            "startedAt": iso(st), "lastProgressAt": iso(hb), "finishedAt": iso(fin),
            "results": json.loads(results) if results else [], "error": err,
            "resumes": "automatically within 5 minutes (run-bylaws-job.sh)" if stale else None}


def find_bylaws_roots(conn, share):
    """'/utility data/By_Laws' at the share root, or under 'Trijya Projects'
    (same rule as lib/nas/bylaws-crawl.ts findBylawsFolder)."""
    def dirs(p):
        return [f.filename for f in conn.listPath(share, p) if f.isDirectory and f.filename not in (".", "..")]
    out = []
    for top in dirs("/"):
        bases = [f"/{top}"] if _UTILITY.match(top) else ([f"/{top}/{d}" for d in dirs(f"/{top}") if _UTILITY.match(d)]
                                                          if _SHARE.match(top) else [])
        for base in bases:
            out += [f"{base}/{d}" for d in dirs(base) if _BYLAWS.match(d)]
    return out


class Lock:
    """One runner at a time (cron may start a second while one works)."""

    def __enter__(self):
        import fcntl  # POSIX only; the job runs on the box
        self.fcntl = fcntl
        self.f = open(LOCK_FILE, "w")
        try:
            fcntl.flock(self.f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            self.f.close()
            raise SystemExit("bylaws job: another runner holds the lock")
        return self

    def __exit__(self, *a):
        self.fcntl.flock(self.f, self.fcntl.LOCK_UN)
        self.f.close()


_GRAMMAR_ON = ("1", "true")
_GRAMMAR_OFF = ("", "0", "false")


def sync_paused(env=None):
    """S1.08 / waiver M-15: the reason the bylaws sync is paused, or None.

    BYLAWS_SYNC_PAUSED in the one flag grammar (on: 1/true; off: unset, empty,
    0, false; trimmed, any case), same as the app (lib/rag/sync-pause.ts). A
    value outside the grammar pauses: a typo must never let the sync write.
    """
    env = os.environ if env is None else env
    raw = env.get("BYLAWS_SYNC_PAUSED")
    v = (raw or "").strip().lower()
    if v in _GRAMMAR_OFF:
        return None
    reason = f"BYLAWS_SYNC_PAUSED={raw.strip()}" if v in _GRAMMAR_ON else \
        f"BYLAWS_SYNC_PAUSED={raw!r}: not in the flag grammar (on: 1/true; off: unset, empty, 0, false); treated as paused"
    why = (env.get("BYLAWS_SYNC_PAUSED_REASON") or "").strip()[:300]
    return f"{why} ({reason})" if why else reason


def _log_pause(reason):
    print(f"[bylaws-sync] paused: box bylaws job skipped: {reason}", file=sys.stderr, flush=True)


def run(max_files=0):
    paused = sync_paused()
    if paused:  # before the indexer is set up: no Qdrant or index-db write while paused
        _log_pause(paused)
        return None
    _configure_indexer()
    import nas_indexer as ni  # after _configure_indexer

    c = ni.db()
    runs_table(c)
    row = active_run(c)
    if not row:
        return None
    rid, status = row
    now = time.time()
    c.execute("UPDATE runs SET status='RUNNING', started_at=coalesce(started_at, ?), heartbeat_at=?, pid=? WHERE id=?",
              (now, now, os.getpid(), rid))
    c.commit()
    ni.log(f"bylaws job {rid}: {'resumed' if status == 'RUNNING' else 'started'} -> {COLLECTION}")
    ni.ensure_collection()
    try:
        if ni_meta(c, "walked_run") == rid:  # resumed after the listing: carry on indexing
            results = json.loads(ni_meta(c, "walk_results") or "[]")
        else:
            results = _walk_all(c, ni, rid)
        _index_pending(c, ni, rid, results, max_files)
    except Exception as e:
        c.execute("UPDATE runs SET status='FAILED', finished_at=?, error=? WHERE id=?",
                  (time.time(), f"{type(e).__name__}: {str(e)[:300]}", rid))
        c.commit()
        raise
    return rid


def ni_meta(c, k):
    r = c.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    return r[0] if r else None


def _walk_all(c, ni, rid):
    """List the bylaws folders (the run's first checkpoint); queue new and
    changed files; tombstone files gone from a complete listing (A13)."""
    walk_no = int(ni.meta_get(c, "walk_no", "0")) + 1
    results = []
    for server in ni.connector.SERVERS:
        try:
            conn, share = ni.connector._connect(server)
            try:
                roots = find_bylaws_roots(conn, share)
            finally:
                conn.close()
        except Exception as e:
            results.append({"server": server, "error": f"listing failed: {type(e).__name__}"})
            continue
        found, complete = {}, bool(roots)
        for root in roots:
            f, ok = ni.walk(server, root=root, skip_bylaws=False)
            found.update(f)
            complete = complete and ok
        new, changed = ni.record_walk(c, server, found, walk_no)
        removed = ni.remove_missing(c, server, walk_no) if complete else 0
        c.commit()
        results.append({"server": server, "folders": roots, "filesFound": len(found), "listingComplete": complete,
                        "new": new, "changed": changed, "removed": removed})
    ni.meta_set(c, "walk_no", walk_no)
    ni.meta_set(c, "walk_results", json.dumps(results))
    ni.meta_set(c, "walked_run", rid)
    c.execute("UPDATE runs SET results=?, heartbeat_at=? WHERE id=?", (json.dumps({"servers": results}), time.time(), rid))
    c.commit()
    return results


def _index_pending(c, ni, rid, results, max_files):
    done = 0
    while True:
        row = c.execute("SELECT server, path, size FROM files WHERE status IN ('PENDING','FAILED') AND next_try<=? "
                        "ORDER BY status='FAILED', size LIMIT 1", (time.time(),)).fetchone()
        if not row or (max_files and done >= max_files):
            break
        server, path, size = row
        t0 = time.time()
        outcome = ni.index_one(c, server, path, size)
        done += 1
        ni.log(f"bylaws {server}:{path}: {outcome} in {time.time() - t0:.1f}s")
        c.execute("UPDATE runs SET heartbeat_at=? WHERE id=?", (time.time(), rid))
        c.commit()
    counts = dict(c.execute("SELECT status, count(*) FROM files GROUP BY status").fetchall())
    summary = {"servers": results, "files": counts, "indexedThisRun": done}
    if row and max_files:
        c.execute("UPDATE runs SET results=?, heartbeat_at=? WHERE id=?", (json.dumps(summary), time.time(), rid))
    else:
        c.execute("UPDATE runs SET status='DONE', finished_at=?, results=? WHERE id=?", (time.time(), json.dumps(summary), rid))
    c.commit()
    ni.write_status(c, {"run": rid})


def main(argv):
    cmd = argv[1] if len(argv) > 1 else "status"
    if cmd == "request":
        c = open_db()
        rid, started = request(c)
        print(json.dumps({"runId": rid, "started": started}))
    elif cmd == "run":
        max_files = int(argv[2]) if len(argv) > 2 else 0
        with Lock():
            print(json.dumps({"ran": run(max_files)}))
    elif cmd == "status":
        print(json.dumps(view(open_db(), argv[2] if len(argv) > 2 else None)))
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv)
