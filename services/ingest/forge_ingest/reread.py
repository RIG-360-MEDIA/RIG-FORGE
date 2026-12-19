"""Resumable re-read job (plan AR3-07, ST3.03.04).

For each document with OCR / CONVERT pages, in the given priority order
(Uttarakhand first, ST3.04.01), every such page is rendered, read by the
engine its (route, stratum) maps to, reconciled, scored and written to a
staging sink. Properties the tests hold it to:
  - resumable per page: a kill loses at most the page in progress; a re-run
    starts at the first unfinished page and never writes a point twice
    (point id = document + page + chunk; staging upsert by id);
  - single instance (lock file with a live pid; a stale lock is taken over);
  - never runs while another holder (an answer run) has the t7 slot lock;
    checked before every page, so the job yields within one page;
  - engine unreachable -> the job stops cleanly, pages stay pending;
    per-page timeout or engine crash -> that page REVIEW, the job goes on;
    GPU out of memory -> one retry (smaller batch when the engine offers it),
    then REVIEW; an empty or looping reading -> REVIEW (no OCR loop).
Page images are rendered in memory and dropped after the read (no disk use).

The sink here is SQLite staging (text + quality per page). Writing points
into a staging Qdrant collection goes through the S2.06 builder and S2.04
projection once those exist (plan dependency); this job only needs a sink
with `write_page`.
"""
from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import sys
import time
from dataclasses import dataclass, field

from . import ocr_engines as E
from . import page_quality as PQ
from . import reconcile, triage
from .config import TriageThresholds

SLOT_HOLDER = "reread"
SLOT_MAX_AGE_S = 12 * 3600


class AlreadyRunning(RuntimeError):
    pass


@dataclass(frozen=True)
class RereadPage:
    page: int  # 1-based
    route: str  # ocr | convert | drawing
    stratum: str = "any"  # devanagari | latin | mixed (routing key)
    converter_text: str | None = None
    text_layer: str | None = None
    doc_public: bool = False


@dataclass(frozen=True)
class RereadDoc:
    server: str
    path: str
    pages: list = field(default_factory=list)
    corpus: str = "bylaws"


# ── locks ───────────────────────────────────────────────────────────────────

def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if sys.platform == "win32":  # os.kill(pid, 0) would terminate the process on Windows
        import ctypes

        h = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        ctypes.windll.kernel32.CloseHandle(h)
        return True
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


class SingleInstance:
    def __init__(self, path: str):
        self.path, self.held = path, False

    def __enter__(self):
        for _ in range(2):
            try:
                fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            except FileExistsError:
                try:
                    pid = int((open(self.path).read() or "0").split()[0])
                except (ValueError, IndexError, FileNotFoundError):
                    pid = 0
                if _pid_alive(pid):
                    raise AlreadyRunning(f"another re-read job holds {self.path} (pid {pid})")
                try:
                    os.unlink(self.path)  # stale lock from a killed job
                except FileNotFoundError:
                    pass
                continue
            with os.fdopen(fd, "w") as f:
                f.write(str(os.getpid()))
            self.held = True
            return self
        raise AlreadyRunning(f"could not take {self.path}")

    def __exit__(self, *exc):
        if self.held:
            try:
                os.unlink(self.path)
            except FileNotFoundError:
                pass
        return False


def slot_holder(slot_lock_path: str) -> str | None:
    """Who holds the t7 GPU slot ("<holder> <pid> <epoch>"), or None if free or stale."""
    try:
        raw = open(slot_lock_path).read().split()
    except FileNotFoundError:
        return None
    if not raw:
        return None
    holder = raw[0]
    pid = int(raw[1]) if len(raw) > 1 and raw[1].isdigit() else 0
    since = float(raw[2]) if len(raw) > 2 else os.path.getmtime(slot_lock_path)
    if holder == SLOT_HOLDER and pid == os.getpid():
        return None  # our own claim
    if time.time() - since > SLOT_MAX_AGE_S and not _pid_alive(pid):
        return None
    return holder


# ── state ───────────────────────────────────────────────────────────────────

class RereadState:
    def __init__(self, path: str):
        self.db = sqlite3.connect(path, timeout=120)
        self.db.execute("""CREATE TABLE IF NOT EXISTS reread_pages (
            server TEXT, path TEXT, page INTEGER, route TEXT, status TEXT, engine TEXT, quality REAL,
            quality_status TEXT, text_hash TEXT, attempts INTEGER DEFAULT 0, error TEXT, updated REAL,
            PRIMARY KEY (server, path, page))""")
        self.db.commit()

    def seed(self, doc: RereadDoc):
        self.db.executemany(
            "INSERT OR IGNORE INTO reread_pages (server, path, page, route, status, updated) VALUES (?,?,?,?, 'pending', ?)",
            [(doc.server, doc.path, p.page, p.route, time.time()) for p in doc.pages])
        self.db.commit()

    def status(self, server: str, path: str, page: int) -> str | None:
        r = self.db.execute("SELECT status FROM reread_pages WHERE server=? AND path=? AND page=?", (server, path, page)).fetchone()
        return r[0] if r else None

    def mark(self, server: str, path: str, page: int, status: str, **kw):
        sets = ["status=?", "updated=?", "attempts=attempts+1"]
        vals = [status, time.time()]
        for k in ("engine", "quality", "quality_status", "text_hash", "error"):
            if k in kw:
                sets.append(f"{k}=?")
                vals.append(kw[k])
        self.db.execute(f"UPDATE reread_pages SET {', '.join(sets)} WHERE server=? AND path=? AND page=?",
                        (*vals, server, path, page))
        self.db.commit()

    def status_counts(self) -> dict:
        return dict(self.db.execute("SELECT status, COUNT(*) FROM reread_pages GROUP BY status").fetchall())


class SqliteStagingSink:
    """Staging text per page. One row per point id (document + page + chunk),
    so a page written again after a resume replaces itself."""

    def __init__(self, path: str):
        self.db = sqlite3.connect(path, timeout=120)
        self.db.execute("""CREATE TABLE IF NOT EXISTS staged_points (
            point_id TEXT PRIMARY KEY, server TEXT, path TEXT, page INTEGER, chunk_index INTEGER, text_hash TEXT,
            text TEXT, quality REAL, quality_status TEXT, engine TEXT, sources TEXT, updated REAL)""")
        self.db.commit()

    def write_page(self, doc: RereadDoc, page: int, text: str, *, quality: float, quality_status: str, engine: str,
                   sources: dict) -> str:
        h = hashlib.sha256(text.encode("utf-8")).hexdigest()
        pid = hashlib.sha256(f"{doc.server}:{doc.path}:{page}:0".encode()).hexdigest()[:32]
        self.db.execute("INSERT OR REPLACE INTO staged_points VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                        (pid, doc.server, doc.path, page, 0, h, text, quality, quality_status, engine,
                         json.dumps(sources, ensure_ascii=False), time.time()))
        self.db.commit()
        return h


# ── the job ─────────────────────────────────────────────────────────────────

class Job:
    def __init__(self, *, state: RereadState, sink, engine_for, render, lock_path: str, slot_lock_path: str,
                 quality_store: PQ.PageQualityStore | None = None, thresholds: TriageThresholds | None = None,
                 log=print):
        self.state, self.sink, self.engine_for, self.render = state, sink, engine_for, render
        self.lock_path, self.slot_lock_path = lock_path, slot_lock_path
        self.pq, self.th, self.log = quality_store, thresholds or TriageThresholds(), log

    def _claim_slot(self) -> str | None:
        holder = slot_holder(self.slot_lock_path)
        if holder is not None:
            return holder
        with open(self.slot_lock_path, "w") as f:
            f.write(f"{SLOT_HOLDER} {os.getpid()} {time.time()}")
        return None

    def _release_slot(self):
        try:
            raw = open(self.slot_lock_path).read().split()
            if raw[:2] == [SLOT_HOLDER, str(os.getpid())]:
                os.unlink(self.slot_lock_path)
        except (FileNotFoundError, IndexError):
            pass

    def _read(self, engine, png: bytes, p: RereadPage):
        try:
            return E.read_with_timeout(engine, png, self.th.ocr_timeout_s, doc_public=p.doc_public)
        except E.EngineOOM:
            smaller = getattr(engine, "smaller", None)
            retry = smaller() if callable(smaller) else engine
            return E.read_with_timeout(retry, png, self.th.ocr_timeout_s, doc_public=p.doc_public)

    def _verdict(self, p: RereadPage, res: E.EngineResult) -> tuple:
        """(text, quality, status, reasons, disagreement, digit conflicts)."""
        text, disagreement, conflicts = res.text, None, 0
        if p.route == triage.CONVERT and p.converter_text:
            rec = reconcile.reconcile_convert(p.converter_text, res.text, thresholds=self.th)
            text, disagreement, conflicts = rec.text, rec.disagreement_share, len(rec.digit_conflicts)
        elif p.text_layer:
            conflicts = reconcile.reconcile_digits(p.text_layer, res.text).conflicts
        q = PQ.quality_score(text_layer_score=None, ocr_confidence=res.confidence, disagreement_share=disagreement,
                             garble_ratio=PQ.garble_ratio(text))
        status, reasons = PQ.verdict(q, digit_conflicts=conflicts, table_conflicts=0, catastrophic=res.catastrophic,
                                     thresholds=self.th)
        return text, q, status, reasons, disagreement, conflicts

    def run(self, docs: list) -> dict:
        summary = {"done": 0, "review": 0, "skipped": 0, "stopped": None}
        with SingleInstance(self.lock_path):
            try:
                self._run(docs, summary)
            finally:
                self._release_slot()
        return summary

    def _run(self, docs: list, summary: dict):
        for doc in docs:
            self.state.seed(doc)
        for doc in docs:
            for p in doc.pages:
                if self.state.status(doc.server, doc.path, p.page) in ("done", "review"):
                    summary["skipped"] += 1
                    continue
                holder = self._claim_slot()
                if holder is not None:
                    summary["stopped"] = f"t7 slot held by {holder}"
                    return
                engine = self.engine_for(doc, p)
                png = self.render(doc, p.page)
                try:
                    res = self._read(engine, png, p)
                except E.EngineUnavailable as e:
                    summary["stopped"] = f"engine unavailable: {e}"
                    return
                except (E.PageTimeout, E.EngineOOM, E.RefusedPage, Exception) as e:  # one page, not the job
                    kind = "timeout" if isinstance(e, E.PageTimeout) else type(e).__name__
                    self.state.mark(doc.server, doc.path, p.page, "review", engine=getattr(engine, "name", "?"),
                                    quality_status="review", error=f"{kind}: {str(e)[:200]}")
                    summary["review"] += 1
                    continue
                finally:
                    del png
                text, q, status, reasons, disagreement, conflicts = self._verdict(p, res)
                h = None
                if text.strip() and not res.catastrophic:
                    h = self.sink.write_page(doc, p.page, text, quality=q, quality_status=status, engine=res.engine,
                                             sources={"engine": res.engine, "version": res.version, "route": p.route})
                final = "done" if status == "ok" else "review"
                self.state.mark(doc.server, doc.path, p.page, final, engine=res.engine, quality=q,
                                quality_status=status, text_hash=h, error="; ".join(reasons) or None)
                if self.pq is not None:
                    self.pq.set_quality(doc.corpus, doc.server, doc.path, p.page, quality=q, status=status,
                                        reasons=reasons, engine=res.engine, confidence=res.confidence,
                                        disagreement=disagreement, digit_conflicts=conflicts)
                summary[final] += 1
        self.log(f"re-read: {summary}")
