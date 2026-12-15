#!/usr/bin/env python3
"""Bylaws source watcher (RIG Forge). Runs daily on TRIJYA-3.

Keeps the bylaws library current as governments issue new bye-laws, G.O.s and
amendments: it checks each official source in sources.json, finds new or
changed PDFs (by URL and by sha256), downloads them into a QUARANTINE folder
(never the NAS, never search), reads their first pages with forge-ingest (OCR,
Kruti Dev conversion) and sends them to Forge, which files each one as a
"proposed" row in the registry review screen. Nothing is used for answers
until a person approves it there.

    watcher.py check   [--source ID] [--dry]   check sources, queue new files
    watcher.py queue   --source ID --url URL   queue one file by hand (a document from before the baseline)
    watcher.py promote [--dry]                 copy approved files from quarantine to the NAS (connector /upload)
    watcher.py monitor [--dry] [--test-alert]  alert: a state's check overdue, a source broken, the watcher not running
    watcher.py status                          print the local status

Rules (each from an established practice; see README.md):
  - robots.txt is obeyed for every URL (RFC 9309); a disallowed URL is never fetched.
  - One request per host at a time, at least `delay_s` (default 5 s) apart; an
    identifying User-Agent with a contact address; timeouts and size caps.
  - First check of a source = baseline: every link is recorded, nothing is
    queued (changedetection.io / urlwatch behaviour). Later checks queue only
    links not seen before, plus files whose bytes changed.
  - Changed files: a rolling re-check of the oldest-checked known links with a
    conditional GET (If-None-Match / If-Modified-Since, RFC 9110); a 304 costs
    nothing, a 200 is hashed and compared.
  - Page text is data: only <a href> targets and their words are read, matched
    against fixed patterns and passed on as data. Links are followed only to
    the source's own hosts.
"""
from __future__ import annotations

import argparse
import os
import json
import sqlite3
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime
from pathlib import Path

# Re-exports: tests and callers use `import watcher as W` and W.<name>; names
# the commands below do not use themselves are marked noqa.
from check import _take, check_source
from common import HERE, Settings, iso, log, now_utc  # noqa: F401
from fetch import CA_EXTRA, Http, _ist_now, form_variants, tls_context  # noqa: F401
from forge_app import App, flush, report_of, ship_status, with_listed_date, write_status  # noqa: F401
from links import Link, _Links, _clean_url, extract_links, generic_words, latest_date  # noqa: F401
from monitor import decide_alerts, problems_of, send_telegram
from sources import Source, load_sources
from store import extract_text, open_db, quarantine_path, safe_name, store_quarantine  # noqa: F401



def cmd_check(settings: Settings, args, http: Http | None = None, app: App | None = None) -> int:
    sources = [s for s in load_sources(settings.sources) if s.enabled and (not args.source or s.id == args.source)]
    if not sources:
        log("no enabled source matches")
        return 2
    db = open_db(settings.db)
    try:
        return _check_all(settings, args, sources, db, http or Http(settings, db=db), app or App(settings))
    finally:
        db.close()


def _check_all(settings: Settings, args, sources: list[Source], db: sqlite3.Connection, http: Http, app: App) -> int:
    at = iso(now_utc())
    results = []
    for s in sources:
        r = check_source(db, http, settings, s, dry=args.dry)
        results.append(r)
        if not args.dry:
            db.execute("INSERT INTO checks_outbox(id, report, created) VALUES(?,?,?)", (str(uuid.uuid4()), json.dumps(report_of(r, iso(now_utc()))), at))
            db.commit()
    if args.dry:
        return 0
    write_status(settings, results, at)
    ship_status(settings)
    try:
        c, i = flush(db, app)
        log(f"sent {c} check reports and {i} files to Forge")
    except Exception as e:
        log(f"could not reach Forge ({type(e).__name__}: {str(e)[:200]}): kept for the next run")
    return 0


def cmd_queue(settings: Settings, args, http: Http | None = None, app: App | None = None) -> int:
    source = next((s for s in load_sources(settings.sources) if s.id == args.source), None)
    if not source:
        log(f"no source {args.source}")
        return 2
    url = _clean_url(source.url, args.url)
    if not url or not source.allowed_host(url):
        log("the URL is not on this source's own hosts")
        return 2
    db = open_db(settings.db)
    http = http or Http(settings, db=db)
    at = iso(now_utc())
    db.execute("INSERT OR IGNORE INTO seen(url, source, words, first_seen, last_seen) VALUES(?,?,?,?,?)", (url, source.id, args.words or "", at, at))
    db.commit()
    items = _take(db, http, settings, source, Link(url, args.words or ""), None, at, extract_text)
    try:
        flush(db, app or App(settings))
    except Exception as e:
        log(f"could not reach Forge ({type(e).__name__}): kept for the next run")
    print(json.dumps([{k: v for k, v in i.items() if k != "text"} for i in items], ensure_ascii=False, indent=1))
    return 0 if items else 1



def backlog_items(db: sqlite3.Connection, since: str, source: str | None = None) -> list[sqlite3.Row]:
    """Baseline links (recorded, never queued) dated on or after `since`: documents
    published before the watcher started that the library may still lack."""
    rows = db.execute(
        "SELECT * FROM seen WHERE baseline=1 AND sha256 IS NULL" + (" AND source=?" if source else "") + " ORDER BY source, url",
        (source,) if source else (),
    ).fetchall()
    out = []
    for r in rows:
        d = latest_date(f"{r['words'] or ''} {urllib.parse.unquote(r['url'])}")
        if d and d >= since:
            out.append(r)
    return out


def cmd_backlog(settings: Settings, args, http: Http | None = None, app: App | None = None) -> int:
    db = open_db(settings.db)
    sources = {s.id: s for s in load_sources(settings.sources)}
    items = backlog_items(db, args.since, args.source)
    for r in items:
        print(f"{r['source']}\t{latest_date((r['words'] or '') + ' ' + urllib.parse.unquote(r['url']))}\t{r['url']}\t{(r['words'] or '')[:120]}")
    if not args.queue:
        log(f"{len(items)} baseline links dated on or after {args.since} (list only; --queue N to queue the first N)")
        return 0
    http = http or Http(settings, db=db)
    at = iso(now_utc())
    queued = 0
    for r in items[: args.queue]:
        src = sources.get(r["source"])
        if not src or not src.enabled:
            continue
        queued += len(_take(db, http, settings, src, Link(r["url"], r["words"] or ""), None, at, extract_text))
    try:
        flush(db, app or App(settings))
    except Exception as e:
        log(f"could not reach Forge ({type(e).__name__}): kept for the next run")
    log(f"queued {queued} of {min(len(items), args.queue)} backlog links")
    return 0



def _multipart(field_name: str, filename: str, data: bytes) -> tuple[bytes, str]:
    boundary = uuid.uuid4().hex
    safe = filename.replace('"', "_")
    head = f'--{boundary}\r\nContent-Disposition: form-data; name="{field_name}"; filename="{safe}"\r\nContent-Type: application/pdf\r\n\r\n'.encode("utf-8")
    return head + data + f"\r\n--{boundary}--\r\n".encode(), f"multipart/form-data; boundary={boundary}"


_GRAMMAR_ON = ("1", "true")
_GRAMMAR_OFF = ("", "0", "false")


def sync_paused(env=None) -> str | None:
    """S1.08 / waiver M-15: why promote is paused, or None.

    BYLAWS_SYNC_PAUSED (from watch.env, which run.sh sources) in the one flag
    grammar (on: 1/true; off: unset, empty, 0, false; trimmed, any case), the
    same switch as the app (lib/rag/sync-pause.ts) and the box bylaws job. A
    value outside the grammar pauses: a typo must never let a file through.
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


def cmd_promote(settings: Settings, args, app: App | None = None, opener=None) -> int:
    paused = sync_paused()
    if paused:  # before any app or NAS call: no file reaches the bylaws folder while the sync is paused
        log(f"promote paused: {paused}")
        return 0
    app = app or App(settings)
    if not app.configured:
        log("app not configured")
        return 2
    opener = opener or urllib.request.build_opener()
    todo = app.call("GET", "/api/cron/bylaws-watch?promote=1")["data"]["promote"]
    log(f"{len(todo)} approved files to copy to the NAS")
    failed = 0
    for t in todo:
        sha, target = t.get("sha256"), t.get("target")
        src = quarantine_path(settings, sha) if sha else None
        if not target or not src or not src.exists():
            log(f"  {t['id']}: {'no NAS folder known for the state' if not target else 'file not in quarantine'}; skipped")
            failed += 1
            continue
        # The hash prefix keeps two documents with the same file name apart: the
        # NAS copy never overwrites another file (and the registry refuses a taken path).
        name = f"{sha[:8]}-{safe_name('/' + t['fileName'])}"
        if args.dry:
            log(f"  would copy {sha[:12]} to {target['server']}:{target['folder']}/{name}")
            continue
        body, ctype = _multipart("file", name, src.read_bytes())
        q = urllib.parse.urlencode({"server": target["server"], "path": target["folder"]})
        req = urllib.request.Request(f"{settings.connector}/upload?{q}", data=body, method="POST", headers={"Content-Type": ctype})
        try:
            with opener.open(req, timeout=300) as resp:
                up = json.loads(resp.read().decode("utf-8"))
            try:
                res = app.call("PATCH", "/api/cron/bylaws-watch", {"id": t["id"], "server": up["server"], "path": up["path"]})
            except urllib.error.HTTPError as e:  # 409: the path is taken; 400: outside the folder. A person looks.
                res = {"success": False, "error": f"HTTP {e.code}: {e.read(300).decode('utf-8', 'replace')}"}
            if not res.get("success"):
                failed += 1
            log(f"  {t['id']}: copied to {up['server']}:{up['path']} ({'recorded' if res.get('success') else res.get('error')})")
        except Exception as e:
            log(f"  {t['id']}: copy failed: {type(e).__name__}: {str(e)[:200]}")
            failed += 1
    return 1 if failed else 0



def cmd_monitor(settings: Settings, args, app: App | None = None) -> int:
    at = now_utc()
    try:
        status = json.loads(Path(settings.status_in or settings.status).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        status = {}
    checks = None
    app = app or App(settings)
    if app.configured:
        try:
            checks = app.call("GET", "/api/cron/bylaws-watch")["data"]["checks"]
        except Exception as e:
            log(f"Forge did not answer ({type(e).__name__}); using the local status")
    found = problems_of(status, checks, at)
    if args.test_alert:
        found = found + [("test", "test alert from the bylaws watcher")]
    db = open_db(settings.db)
    try:
        return _alert(settings, args, db, found, at)
    finally:
        db.close()


def _alert(settings: Settings, args, db: sqlite3.Connection, found: list[tuple[str, str]], at: datetime) -> int:
    msgs = [] if args.dry else decide_alerts(db, found, at)
    for k, t in found:
        log(f"problem: {t}")
    if msgs:
        text = "[RIG Forge] bylaws sources\n" + "\n".join(f"- {m}" for m in msgs)
        log(text)
        if not args.dry:
            send_telegram(settings, text)
    if args.test_alert and not args.dry:
        db.execute("DELETE FROM alerts WHERE key='test'")
        db.commit()
    return 1 if found else 0


def cmd_status(settings: Settings, _args) -> int:
    try:
        print(settings.status.read_text(encoding="utf-8"))
    except OSError:
        print("{}")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check")
    c.add_argument("--source")
    c.add_argument("--dry", action="store_true")
    q = sub.add_parser("queue")
    q.add_argument("--source", required=True)
    q.add_argument("--url", required=True)
    q.add_argument("--words", default="")
    b = sub.add_parser("backlog")
    b.add_argument("--since", required=True, help="YYYY-MM-DD")
    b.add_argument("--source")
    b.add_argument("--queue", type=int, default=0)
    p = sub.add_parser("promote")
    p.add_argument("--dry", action="store_true")
    m = sub.add_parser("monitor")
    m.add_argument("--dry", action="store_true")
    m.add_argument("--test-alert", action="store_true")
    sub.add_parser("status")
    args = ap.parse_args(argv)
    s = Settings()
    s.home.mkdir(parents=True, exist_ok=True)
    return {"check": cmd_check, "queue": cmd_queue, "backlog": cmd_backlog, "promote": cmd_promote, "monitor": cmd_monitor, "status": cmd_status}[args.cmd](s, args)


if __name__ == "__main__":
    sys.exit(main())

