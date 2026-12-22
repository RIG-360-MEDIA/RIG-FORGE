"""Many workers at once, one of them killed in the middle: nothing lost, nothing done twice."""

from __future__ import annotations

import multiprocessing as mp
import os
import signal
import time
from collections import Counter

from forge_memory.db import admin, login

JOBS = 2000


def _work(settings, database, out, stop_after: int | None) -> None:
    done = 0
    with login(settings, database, "worker", autocommit=True) as con:
        while True:
            row = con.execute("SELECT hash, token FROM take_work('safe')").fetchone()
            if row is None:
                break
            if stop_after is not None and done >= stop_after:
                os.kill(os.getpid(), signal.SIGKILL)
            if con.execute("SELECT finish_work(%s, 'safe', %s, true)", row).fetchone()[0]:
                out.put(row[0])
            done += 1
    out.put(None)


def test_two_thousand_jobs_and_a_killed_worker(settings, x):
    with x.login("loader") as con, con.transaction(), con.cursor() as cur:
        cur.executemany("INSERT INTO original (hash, place, media) VALUES (%s, 'x', 'pdf')", [(f"job{n:05d}",) for n in range(JOBS)])
    context = mp.get_context("spawn")
    out = context.Queue()
    workers = [context.Process(target=_work, args=(settings, x.database, out, 40 if n == 0 else None)) for n in range(6)]
    for worker in workers:
        worker.start()
    finished, ended, freed = [], 0, False
    deadline = time.monotonic() + 100
    while ended < 5 and time.monotonic() < deadline:
        try:
            got = out.get(timeout=5)
        except Exception:
            continue
        if got is None:
            ended += 1
        else:
            finished.append(got)
    workers[0].join(5)
    assert workers[0].exitcode == -signal.SIGKILL
    # The dead worker's job waits for its lease to end. The clock is moved here; nothing else is touched.
    with admin(settings, x.database) as con:
        left = con.execute("SELECT count(*) FROM work WHERE step = 'safe' AND state = 'running'").fetchone()[0]
        assert left == 1
        con.execute("UPDATE work SET lease_until = now() - interval '1 second' WHERE step = 'safe' AND state = 'running'")
    last = context.Queue()
    _work(settings, x.database, last, None)
    while (got := last.get(timeout=5)) is not None:
        finished.append(got)
        freed = True
    assert freed
    mine = Counter(h for h in finished if h.startswith("job"))
    assert len(mine) == JOBS
    assert max(mine.values()) == 1


def test_a_late_worker_cannot_finish_a_job_taken_by_another(settings, x):
    with x.login("loader") as con:
        con.execute("INSERT INTO original (hash, place, media) VALUES ('late1', 'x', 'pdf')")
    with x.login("worker") as slow, x.login("worker") as fast:
        first = slow.execute("SELECT hash, token FROM take_work('safe')").fetchone()
        with admin(settings, x.database) as con:
            con.execute("UPDATE work SET lease_until = now() - interval '1 second' WHERE hash = %s AND step = 'safe'", (first[0],))
        second = fast.execute("SELECT hash, token FROM take_work('safe')").fetchone()
        assert second[0] == first[0]
        assert slow.execute("SELECT finish_work(%s, 'safe', %s, true)", first).fetchone()[0] is False
        assert fast.execute("SELECT finish_work(%s, 'safe', %s, true)", second).fetchone()[0] is True
