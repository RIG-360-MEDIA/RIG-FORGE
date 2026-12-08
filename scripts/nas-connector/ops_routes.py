"""
Box-side routes for Forge's ingestion bookkeeping, included by connector.py
(kept out of it so the connector stays small). Same tunnel + Access check as
every other connector route.

  GET  /indexer/tombstones?since=<unix>&source=nas|bylaws&limit=   gap A13
       Files the box removed from the index after a complete walk. Forge's
       rag-stale-sweep cron drops its own tracking rows for them.
  POST /jobs/bylaws                                                gap F10
       Queue the bylaws backfill on the box (bylaws_job.py) and start it.
  GET  /jobs/bylaws?runId=                                         gap F10
       The run's progress (latest run without runId).

Read-only on the indexer databases except the run queue.
"""
import os
import sqlite3
import subprocess

from fastapi import APIRouter, HTTPException

import bylaws_job
import deletes

router = APIRouter()
HERE = os.path.dirname(os.path.abspath(__file__))
NAS_DB = os.path.expanduser(os.environ.get("NAS_INDEXER_DB", "~/nas-indexer/state.db"))


def _ro(path):
    if not os.path.exists(path):
        raise HTTPException(503, "indexer state not found on this box")
    return sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=10)


@router.get("/indexer/tombstones")
def tombstones(since: float = 0, source: str = "nas", limit: int = 5000):
    if source not in ("nas", "bylaws"):
        raise HTTPException(400, "source must be nas or bylaws")
    c = _ro(NAS_DB if source == "nas" else bylaws_job.JOB_DB)
    try:
        has = c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tombstones'").fetchone()
        items = deletes.since(c, since, limit) if has else []
    finally:
        c.close()
    return {"source": source, "since": since, "count": len(items), "tombstones": items}


@router.post("/jobs/bylaws")
def start_bylaws_job():
    c = bylaws_job.open_db()
    try:
        rid, started = bylaws_job.request(c)
        view = bylaws_job.view(c, rid)
    finally:
        c.close()
    # Start the runner now rather than at the next cron tick; it exits at once
    # if one is already working (lock).
    subprocess.Popen(["bash", os.path.join(HERE, "run-bylaws-job.sh")], stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return {**view, "started": started}


@router.get("/jobs/bylaws")
def bylaws_job_status(runId: str = None):  # noqa: N803 (Forge's query name)
    c = bylaws_job.open_db()
    try:
        view = bylaws_job.view(c, runId)
    finally:
        c.close()
    if not view:
        raise HTTPException(404, "run not found")
    return view
