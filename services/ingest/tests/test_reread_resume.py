"""Resumable re-read job (plan ST3.03.04): kill mid-document, resume at the
next unfinished page, no duplicate points by textHash; single instance; the
t7 slot lock; engine down, timeouts and OOM."""
import os
import sqlite3
import time

import pytest

from forge_ingest import ocr_engines as E
from forge_ingest import reread


class FakeEngine:
    name, version = "fake", "1"

    def __init__(self, fail=None):
        self.calls = []
        self.fail = fail or {}

    def read(self, png, **kw):
        page = int(png.decode().split(":")[1])
        self.calls.append(page)
        err = self.fail.get(page)
        if err is not None:
            raise err
        return E.EngineResult("fake", "1", f"Page {page}: front setback {page}.5 m for plots above {page}00 sqm in this zone",
                              (), None, 92.0, 0.01)


class Killer(reread.SqliteStagingSink):
    """Dies (like a kill -9 of the job) after `after` pages are written."""

    def __init__(self, path, after):
        super().__init__(path)
        self.after = after

    def write_page(self, *a, **kw):
        if self.after == 0:
            raise KeyboardInterrupt("killed")
        self.after -= 1
        return super().write_page(*a, **kw)


def _docs(n_pages=6):
    return [reread.RereadDoc("nas1", "/bylaws/uk/zoning_amendment.pdf",
                             [reread.RereadPage(p, "ocr") for p in range(1, n_pages + 1)])]


def _render(doc, page):
    return f"{doc.path}:{page}".encode()


def _job(tmp_path, engine, sink=None, **kw):
    state = reread.RereadState(str(tmp_path / "reread.db"))
    sink = sink or reread.SqliteStagingSink(str(tmp_path / "staging.db"))
    return reread.Job(state=state, sink=sink, engine_for=lambda doc, pg: engine, render=_render,
                      lock_path=str(tmp_path / "reread.lock"), slot_lock_path=str(tmp_path / "t7-slot.lock"), **kw)


def _rows(tmp_path):
    db = sqlite3.connect(str(tmp_path / "staging.db"))
    return db.execute("SELECT path, page, text_hash FROM staged_points ORDER BY page").fetchall()


def test_kill_mid_document_then_resume_without_duplicates(tmp_path):
    eng = FakeEngine()
    with pytest.raises(KeyboardInterrupt):
        _job(tmp_path, eng, sink=Killer(str(tmp_path / "staging.db"), after=3)).run(_docs())
    assert len(_rows(tmp_path)) == 3
    eng2 = FakeEngine()
    summary = _job(tmp_path, eng2).run(_docs())
    # resume restarts at the page that was being written when killed, never earlier
    assert eng2.calls == [4, 5, 6]
    rows = _rows(tmp_path)
    assert [r[1] for r in rows] == [1, 2, 3, 4, 5, 6]
    assert len({r[2] for r in rows}) == len(rows)  # 0 duplicate textHash
    assert summary["done"] == 3 and summary["stopped"] is None
    # a third run reads nothing and writes nothing
    eng3 = FakeEngine()
    _job(tmp_path, eng3).run(_docs())
    assert eng3.calls == [] and len(_rows(tmp_path)) == 6


def test_engine_down_stops_cleanly_and_pages_stay_pending(tmp_path):
    eng = FakeEngine(fail={3: E.EngineUnavailable("t7 unreachable")})
    summary = _job(tmp_path, eng).run(_docs())
    assert summary["stopped"].startswith("engine unavailable")
    st = reread.RereadState(str(tmp_path / "reread.db"))
    assert st.status_counts() == {"done": 2, "pending": 4}


def test_timeout_and_crash_go_to_review_and_the_job_continues(tmp_path):
    eng = FakeEngine(fail={2: E.PageTimeout("120 s"), 4: RuntimeError("engine crash")})
    summary = _job(tmp_path, eng).run(_docs())
    assert summary["review"] == 2 and summary["done"] == 4
    st = reread.RereadState(str(tmp_path / "reread.db"))
    reasons = dict(st.db.execute("SELECT page, error FROM reread_pages WHERE status='review'").fetchall())
    assert "timeout" in reasons[2] and "engine crash" in reasons[4]


def test_oom_is_retried_once_then_review(tmp_path):
    class OomOnce(FakeEngine):
        def read(self, png, **kw):
            page = int(png.decode().split(":")[1])
            if page == 2 and self.calls.count(2) == 0:
                self.calls.append(2)
                raise E.EngineOOM("CUDA out of memory")
            if page == 5:
                self.calls.append(5)
                raise E.EngineOOM("CUDA out of memory")
            return super().read(png, **kw)

    eng = OomOnce()
    summary = _job(tmp_path, eng).run(_docs())
    assert eng.calls.count(2) == 2 and eng.calls.count(5) == 2
    assert summary["done"] == 5 and summary["review"] == 1


def test_blank_reading_goes_to_review_not_an_ocr_loop(tmp_path):
    class Blank(FakeEngine):
        def read(self, png, **kw):
            self.calls.append(1)
            return E.EngineResult("fake", "1", "", (), None, 0.0, 0.01)

    eng = Blank()
    summary = _job(tmp_path, eng).run(_docs(2))
    assert summary["review"] == 2 and len(eng.calls) == 2


def test_second_instance_is_refused(tmp_path):
    lock = tmp_path / "reread.lock"
    lock.write_text(str(os.getpid()))  # a live process holds it
    with pytest.raises(reread.AlreadyRunning):
        _job(tmp_path, FakeEngine()).run(_docs())


def test_stale_instance_lock_is_taken_over(tmp_path):
    (tmp_path / "reread.lock").write_text("999999999")  # no such process
    summary = _job(tmp_path, FakeEngine()).run(_docs(2))
    assert summary["done"] == 2
    assert not (tmp_path / "reread.lock").exists()


def test_job_never_runs_while_an_answer_run_holds_the_t7_slot(tmp_path):
    (tmp_path / "t7-slot.lock").write_text(f"answer-run {os.getpid()} {time.time()}")
    eng = FakeEngine()
    summary = _job(tmp_path, eng).run(_docs())
    assert eng.calls == [] and summary["stopped"].startswith("t7 slot")
    st = reread.RereadState(str(tmp_path / "reread.db"))
    assert st.status_counts() == {"pending": 6}


def test_converter_pages_are_reconciled(tmp_path):
    conv = "Front setback 4.5 m for plots above 100 sqm in this zone"

    class Ocr(FakeEngine):
        def read(self, png, **kw):
            self.calls.append(1)
            return E.EngineResult("fake", "1", "Front setback 1.5 m for plots above 100 sqm in this zone", (), None, 92.0, 0.01)

    docs = [reread.RereadDoc("nas1", "/x.pdf", [reread.RereadPage(1, "convert", converter_text=conv)])]
    summary = _job(tmp_path, Ocr()).run(docs)
    assert summary["review"] == 1  # converter 4.5 vs OCR 1.5 and no second read
