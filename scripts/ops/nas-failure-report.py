#!/usr/bin/env python3
"""
Gap E5 weekly failure report on TRIJYA-3: every file the indexers could not
read, by failure class (file_rescue.failure_class), with the reason and what
to do about it. Reads the indexer states read-only.

Writes ~/forge-ops/failure-report-<YYYY>-W<WW>.json and failure-report.json
(the latest). Run from ~/nas-connector with its venv:
    .venv/bin/python ~/forge-ops/scripts/ops/nas-failure-report.py
Cron: 0 22 * * 0  (Monday 03:30 IST).
"""
import collections
import json
import os
import sqlite3
import sys
import time

sys.path.insert(0, os.path.expanduser("~/nas-connector"))
from file_rescue import failure_class  # noqa: E402

OUT_DIR = os.path.expanduser("~/forge-ops")
STATES = {"nas": "~/nas-indexer/state.db", "bylaws": "~/nas-indexer/bylaws.db"}
ACTION = {
    "encrypted": "PDF: add the password to ~/nas-indexer/pdf-passwords.txt (one per line); Office: save an unprotected copy",
    "damaged_pdf": "file is damaged beyond qpdf repair: ask the owner for a fresh copy",
    "bad_office_zip": "not a valid Office file: open and re-save it",
    "old_xls": "old Excel that xlrd cannot read: re-save as .xlsx (or install LibreOffice on the box)",
    "needs_converter": "needs LibreOffice on the box (system package, owner decision)",
    "oversize": "over the size limit: split the file, or raise NAS_INDEXER_HUGE_PDF_MAX_MB",
    "not_a_document": "not a document (resource fork, image, archive): nothing to do",
    "stale_code": "should not recur: report it",
    "nas_unreachable": "retried automatically",
    "other": "look at the reason",
}


def report(name, path):
    path = os.path.expanduser(path)
    if not os.path.exists(path):
        return None
    c = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=30)
    try:
        if not c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='files'").fetchone():
            return None  # e.g. the bylaws job has only queued runs so far
        rows = c.execute("SELECT server, path, status, error, size, attempts FROM files "
                         "WHERE status IN ('SKIPPED','GAVE_UP','FAILED','NO_TEXT') ORDER BY status, path").fetchall()
        totals = dict(c.execute("SELECT status, count(*) FROM files GROUP BY status").fetchall())
        flagged = c.execute("SELECT count(*) FROM files WHERE flags IS NOT NULL AND flags<>''").fetchone()[0] \
            if "flags" in {r[1] for r in c.execute("PRAGMA table_info(files)")} else 0
    finally:
        c.close()
    by_class = collections.defaultdict(list)
    for server, p, status, err, size, attempts in rows:
        cls = "no_text" if status == "NO_TEXT" else failure_class(err or "", p)
        by_class[cls].append({"server": server, "path": p, "status": status, "reason": (err or "")[:300],
                              "sizeMb": round((size or 0) / 1048576, 1), "attempts": attempts})
    return {"source": name, "totals": totals, "hiddenContentFlagged": flagged,
            "classes": {k: {"count": len(v), "action": ACTION.get(k, "OCR or review"),
                            "byExt": dict(collections.Counter(x["path"].rsplit(".", 1)[-1].lower() for x in v)),
                            "files": v} for k, v in sorted(by_class.items(), key=lambda kv: -len(kv[1]))}}


def main():
    now = time.gmtime()
    out = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", now),
           "sources": [r for r in (report(n, p) for n, p in STATES.items()) if r]}
    os.makedirs(OUT_DIR, exist_ok=True)
    week = time.strftime("%G-W%V", now)
    for name in (f"failure-report-{week}.json", "failure-report.json"):
        with open(os.path.join(OUT_DIR, name + ".tmp"), "w") as f:
            json.dump(out, f, indent=1)
        os.replace(os.path.join(OUT_DIR, name + ".tmp"), os.path.join(OUT_DIR, name))
    print(json.dumps({s["source"]: {k: v["count"] for k, v in s["classes"].items()} for s in out["sources"]}))


if __name__ == "__main__":
    main()
